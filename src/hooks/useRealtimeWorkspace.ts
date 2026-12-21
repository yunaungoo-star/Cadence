import { useCallback, useEffect, useRef, useState } from 'react';
import {
  getRedirectResult,
  onAuthStateChanged,
  signInWithPopup,
  signInWithRedirect,
  signOut,
  type User,
} from 'firebase/auth';
import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  limit,
  onSnapshot,
  query,
  serverTimestamp,
  setDoc,
  Timestamp,
  updateDoc,
  where,
} from 'firebase/firestore';
import { auth, db, googleProvider, handleFirestoreError, OperationType } from '@/src/lib/firebase';
import {
  DEVICE_DEAD_PRUNE_WINDOW_MS,
  DEVICE_HEARTBEAT_INTERVAL_MS,
  getClientDeviceInfo,
  hydrateHighEntropyDeviceInfo,
  isDeviceFunctional,
  normalizeDeviceRecord,
  setSavedDeviceName,
} from '@/src/lib/device';
import {
  BLUEPRINT_LIMITS,
  sanitizeDeviceName,
  sanitizeSecuritySummary,
  sanitizeString,
  sanitizeTaskDraft,
} from '@/src/lib/validation';
import type {
  DeviceSession,
  SecurityOverallStatus,
  SecurityScanReport,
  SyncConnectionState,
  TaskDraft,
  TaskItem,
  TaskStatus,
} from '@/src/types/app';

function toDateOrNull(value: unknown): Date | null {
  if (value instanceof Timestamp) {
    return value.toDate();
  }
  if (value instanceof Date) {
    return Number.isNaN(value.getTime()) ? null : value;
  }
  if (typeof value === 'object' && value !== null) {
    const maybeTs = value as {
      toDate?: () => Date;
      seconds?: number;
      _seconds?: number;
    };
    if (typeof maybeTs.toDate === 'function') {
      try {
        const d = maybeTs.toDate();
        return d instanceof Date && !Number.isNaN(d.getTime()) ? d : null;
      } catch {
        return null;
      }
    }
    const sec =
      typeof maybeTs.seconds === 'number'
        ? maybeTs.seconds
        : typeof maybeTs._seconds === 'number'
          ? maybeTs._seconds
          : null;
    if (sec !== null && Number.isFinite(sec)) {
      return new Date(sec * 1000);
    }
  }
  if (typeof value === 'number' && Number.isFinite(value) && value > 0) {
    return new Date(value < 1e12 ? value * 1000 : value);
  }
  if (typeof value === 'string' && value.trim().length > 0) {
    const parsed = new Date(value);
    return Number.isNaN(parsed.getTime()) ? null : parsed;
  }
  return null;
}

const REDIRECT_PENDING_KEY = 'cadence_auth_redirect_pending';
const DEVICE_REQUIRED_KEYS = [
  'id',
  'ownerId',
  'deviceName',
  'platform',
  'browser',
  'cpuCores',
  'memoryGB',
  'isOnline',
  'createdAt',
  'lastActiveAt',
] as const;
const DEVICE_ALLOWED_KEYS = new Set<string>([...DEVICE_REQUIRED_KEYS, 'deviceType']);

function isSchemaCompatibleDeviceDoc(
  data: Record<string, unknown> | null | undefined,
  expectedId: string,
  expectedOwnerId: string,
): boolean {
  if (!data) return false;
  const keys = Object.keys(data);
  if (keys.length < DEVICE_REQUIRED_KEYS.length || keys.length > DEVICE_ALLOWED_KEYS.size) {
    return false;
  }
  for (const key of keys) {
    if (!DEVICE_ALLOWED_KEYS.has(key)) return false;
  }
  for (const reqKey of DEVICE_REQUIRED_KEYS) {
    if (!(reqKey in data)) return false;
  }
  if (
    'deviceType' in data &&
    data.deviceType !== 'mobile' &&
    data.deviceType !== 'tablet' &&
    data.deviceType !== 'desktop'
  ) {
    return false;
  }
  return (
    data.id === expectedId &&
    data.ownerId === expectedOwnerId &&
    typeof data.deviceName === 'string' &&
    data.deviceName.length >= 1 &&
    data.deviceName.length <= BLUEPRINT_LIMITS.DEVICE_NAME_MAX_LEN &&
    typeof data.platform === 'string' &&
    data.platform.length >= 1 &&
    data.platform.length <= BLUEPRINT_LIMITS.DEVICE_PLATFORM_MAX_LEN &&
    typeof data.browser === 'string' &&
    data.browser.length >= 1 &&
    data.browser.length <= BLUEPRINT_LIMITS.DEVICE_BROWSER_MAX_LEN &&
    typeof data.cpuCores === 'number' &&
    Number.isFinite(data.cpuCores) &&
    data.cpuCores >= 0 &&
    data.cpuCores <= 1024 &&
    typeof data.memoryGB === 'number' &&
    Number.isFinite(data.memoryGB) &&
    data.memoryGB >= 0 &&
    data.memoryGB <= 4096 &&
    typeof data.isOnline === 'boolean' &&
    Boolean(data.createdAt) &&
    Boolean(data.lastActiveAt)
  );
}

function isTransientOfflineError(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false;
  const code = String((error as { code?: unknown }).code || '');
  const msg = error instanceof Error ? error.message.toLowerCase() : String(error).toLowerCase();
  return (
    code === 'unavailable' ||
    msg.includes('client is offline') ||
    msg.includes('network error') ||
    msg.includes('failed to get document because the client is offline')
  );
}

export function useRealtimeWorkspace() {
  const [user, setUser] = useState<User | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [profileReady, setProfileReady] = useState(false);
  const [tasks, setTasks] = useState<TaskItem[]>([]);
  const [devices, setDevices] = useState<DeviceSession[]>([]);
  const [devicesLoaded, setDevicesLoaded] = useState(false);
  const [securityScans, setSecurityScans] = useState<SecurityScanReport[]>([]);
  const [loadingTasks, setLoadingTasks] = useState(false);
  const [syncState, setSyncState] = useState<SyncConnectionState>('signed_out');
  const [lastSyncedAt, setLastSyncedAt] = useState<Date | null>(null);
  const [authError, setAuthError] = useState<string | null>(null);
  const [deviceSyncError, setDeviceSyncError] = useState<string | null>(null);
  const [fatalError, setFatalError] = useState<Error | null>(null);
  const [currentDeviceId, setCurrentDeviceId] = useState<string>(() => getClientDeviceInfo().deviceId);
  const [serverTimeOffsetMs, setServerTimeOffsetMs] = useState<number>(0);

  const currentDeviceIdRef = useRef<string>(currentDeviceId);
  const lastAutoSyncAttemptRef = useRef<number>(0);
  const lastSyncWriteAtRef = useRef<number>(0);
  const serverTimeOffsetMsRef = useRef<number>(0);
  const signingOutRef = useRef<boolean>(false);
  const profileSetupInFlightRef = useRef<{ uid: string; promise: Promise<boolean> } | null>(null);
  const deviceSyncQueueRef = useRef<Promise<void>>(Promise.resolve());
  const prunedDeviceIdsRef = useRef<Set<string>>(new Set());
  const lastBackgroundHeartbeatRef = useRef<number>(0);

  if (fatalError) {
    throw fatalError;
  }

  // Ensure /users/{uid} exists before writing or reading subcollections (deduplicated per UID)
  const ensureUserProfile = useCallback((firebaseUser: User): Promise<boolean> => {
    if (profileSetupInFlightRef.current?.uid === firebaseUser.uid) {
      return profileSetupInFlightRef.current.promise;
    }

    const promise = (async (): Promise<boolean> => {
      const email = sanitizeString(firebaseUser.email || '', BLUEPRINT_LIMITS.EMAIL_MAX_LEN);
      if (email.length < 3) {
        setAuthError('Signed-in account is missing a valid email address required for workspace sync.');
        return false;
      }
      if (!firebaseUser.emailVerified) {
        setAuthError('Your account email is not verified. Please verify your email before syncing workspace data.');
        return false;
      }

      const userPath = `users/${firebaseUser.uid}`;
      const userRef = doc(db, 'users', firebaseUser.uid);
      try {
        const snap = await getDoc(userRef);
        const displayName =
          sanitizeString(firebaseUser.displayName || email.split('@')[0] || 'User', BLUEPRINT_LIMITS.DISPLAY_NAME_MAX_LEN) ||
          'User';
        const rawPhoto = sanitizeString(firebaseUser.photoURL || '', BLUEPRINT_LIMITS.PHOTO_URL_MAX_LEN);
        const photoURL = rawPhoto.startsWith('https://') ? rawPhoto : '';

        if (!snap.exists()) {
          await setDoc(userRef, {
            uid: firebaseUser.uid,
            displayName,
            email,
            photoURL,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          });
        } else {
          const existing = snap.data();
          if (
            existing.displayName !== displayName ||
            existing.email !== email ||
            (existing.photoURL || '') !== photoURL
          ) {
            await updateDoc(userRef, {
              displayName,
              email,
              photoURL,
              updatedAt: serverTimestamp(),
            });
          }
        }
        setAuthError(null);
        return true;
      } catch (error) {
        if (isTransientOfflineError(error)) {
          setSyncState('offline');
          setDeviceSyncError('Waiting for network connection to verify workspace profile.');
          return false;
        }
        try {
          handleFirestoreError(error, OperationType.WRITE, userPath);
        } catch (wrapped) {
          setFatalError(wrapped instanceof Error ? wrapped : new Error(String(wrapped)));
        }
        return false;
      } finally {
        if (profileSetupInFlightRef.current?.uid === firebaseUser.uid) {
          profileSetupInFlightRef.current = null;
        }
      }
    })();

    profileSetupInFlightRef.current = { uid: firebaseUser.uid, promise };
    return promise;
  }, []);

  // Serialize device writes to avoid concurrent getDoc -> setDoc races and heal legacy docs cleanly
  const enqueueDeviceMutation = useCallback((task: () => Promise<void>): Promise<void> => {
    const next = deviceSyncQueueRef.current.then(task, task);
    deviceSyncQueueRef.current = next.catch(() => {});
    return next;
  }, []);

  // Register and heartbeat this device session
  const syncCurrentDevice = useCallback(
    (firebaseUser: User, isOnline: boolean): Promise<void> => {
      return enqueueDeviceMutation(async () => {
        if (auth.currentUser?.uid !== firebaseUser.uid) return;

        const info = getClientDeviceInfo();
        currentDeviceIdRef.current = info.deviceId;
        setCurrentDeviceId((prev) => (prev === info.deviceId ? prev : info.deviceId));

        const devicePath = `users/${firebaseUser.uid}/devices/${info.deviceId}`;
        const deviceRef = doc(db, 'users', firebaseUser.uid, 'devices', info.deviceId);
        const fullPayload = {
          id: info.deviceId,
          ownerId: firebaseUser.uid,
          deviceName: info.deviceName,
          platform: info.platform,
          browser: info.browser,
          deviceType: info.deviceCategory,
          cpuCores: info.cpuCores,
          memoryGB: info.memoryGB,
          isOnline,
          createdAt: serverTimestamp(),
          lastActiveAt: serverTimestamp(),
        };
        const updatePayload = {
          deviceName: info.deviceName,
          platform: info.platform,
          browser: info.browser,
          deviceType: info.deviceCategory,
          cpuCores: info.cpuCores,
          memoryGB: info.memoryGB,
          isOnline,
          lastActiveAt: serverTimestamp(),
        };

        try {
          const snap = await getDoc(deviceRef);
          const existingData = snap.exists() ? (snap.data() as Record<string, unknown>) : null;
          const canUpdateExisting = isSchemaCompatibleDeviceDoc(existingData, info.deviceId, firebaseUser.uid);

          if (!snap.exists()) {
            await setDoc(deviceRef, fullPayload);
          } else if (!canUpdateExisting) {
            await deleteDoc(deviceRef);
            await setDoc(deviceRef, fullPayload);
          } else {
            try {
              await updateDoc(deviceRef, updatePayload);
            } catch (updateErr) {
              const code = String((updateErr as { code?: unknown })?.code || '');
              if (code === 'not-found') {
                await setDoc(deviceRef, fullPayload);
              } else {
                throw updateErr;
              }
            }
          }
          if (isOnline) {
            lastSyncWriteAtRef.current = Date.now();
          }
          setDeviceSyncError(null);
        } catch (error) {
          if (isTransientOfflineError(error)) {
            setSyncState('offline');
            setDeviceSyncError('Waiting for network connection to register this device.');
            return;
          }
          const msg = error instanceof Error ? error.message : String(error);
          setDeviceSyncError(msg);
          try {
            handleFirestoreError(error, OperationType.WRITE, devicePath);
          } catch (wrapped) {
            setFatalError(wrapped instanceof Error ? wrapped : new Error(String(wrapped)));
          }
        }
      });
    },
    [enqueueDeviceMutation],
  );

  // Auth listener
  useEffect(() => {
    let active = true;

    void getRedirectResult(auth)
      .then((result) => {
        if (!active) return;
        let hadPendingRedirect = false;
        try {
          hadPendingRedirect = sessionStorage.getItem(REDIRECT_PENDING_KEY) === '1';
          sessionStorage.removeItem(REDIRECT_PENDING_KEY);
        } catch {
          // ignore storage errors
        }
        if (hadPendingRedirect && !result?.user && !auth.currentUser) {
          setAuthError(
            'Google sign-in redirect did not complete (mobile browser may block cross-site cookies). Allow popups for this site and tap Sign in with Google again.',
          );
        }
      })
      .catch((error) => {
        if (!active) return;
        try {
          sessionStorage.removeItem(REDIRECT_PENDING_KEY);
        } catch {
          // ignore
        }
        const msg = error instanceof Error ? error.message : 'Unable to complete Google sign-in.';
        if (!msg.includes('popup-closed-by-user')) {
          setAuthError(msg);
        }
      });

    const unsub = onAuthStateChanged(auth, async (nextUser) => {
      if (!active) return;
      setUser(nextUser);
      setAuthReady(true);
      setProfileReady(false);
      setDevicesLoaded(false);
      setDeviceSyncError(null);
      prunedDeviceIdsRef.current.clear();

      if (!nextUser) {
        signingOutRef.current = false;
        setTasks([]);
        setDevices([]);
        setSecurityScans([]);
        setLoadingTasks(false);
        setSyncState('signed_out');
        return;
      }

      signingOutRef.current = false;

      setLoadingTasks(true);
      setSyncState(navigator.onLine ? 'syncing' : 'offline');
      const profileOk = await ensureUserProfile(nextUser);
      if (!active || !profileOk || auth.currentUser?.uid !== nextUser.uid) {
        setLoadingTasks(false);
        if (!profileOk && !navigator.onLine) {
          setSyncState('offline');
        }
        return;
      }

      await syncCurrentDevice(nextUser, navigator.onLine);
      if (active && auth.currentUser?.uid === nextUser.uid) {
        setProfileReady(true);
      }

      // Enrich Android model / OS version in background and re-sync if updated
      void hydrateHighEntropyDeviceInfo().then((changed) => {
        if (changed && active && auth.currentUser?.uid === nextUser.uid) {
          void syncCurrentDevice(nextUser, navigator.onLine);
        }
      });
    });

    return () => {
      active = false;
      unsub();
    };
  }, [ensureUserProfile, syncCurrentDevice]);

  // Network online/offline + periodic heartbeat + visibility + unload offline marking
  useEffect(() => {
    if (!user) return;

    const retryBootstrapAndSync = async (isOnlineOverride?: boolean) => {
      const targetOnline = typeof isOnlineOverride === 'boolean' ? isOnlineOverride : navigator.onLine;
      if (!profileReady) {
        const ok = await ensureUserProfile(user);
        if (!ok || auth.currentUser?.uid !== user.uid) return;
        await syncCurrentDevice(user, targetOnline);
        setProfileReady(true);
        return;
      }
      await syncCurrentDevice(user, targetOnline);
    };

    const handleOnline = () => {
      setSyncState('syncing');
      void retryBootstrapAndSync(true);
    };
    const handleOffline = () => {
      setSyncState('offline');
    };
    const handleResume = () => {
      if (document.visibilityState === 'visible' && navigator.onLine) {
        void retryBootstrapAndSync(true);
      } else if (document.visibilityState === 'hidden' && navigator.onLine && profileReady) {
        // Send one throttled heartbeat on backgrounding (e.g., locking mobile screen or switching apps)
        const now = Date.now();
        if (now - lastBackgroundHeartbeatRef.current >= 10_000) {
          lastBackgroundHeartbeatRef.current = now;
          void syncCurrentDevice(user, true);
        }
      }
    };
    const markOfflineOnUnload = (event?: Event) => {
      if (signingOutRef.current) return;
      if (event && 'persisted' in event && Boolean((event as PageTransitionEvent).persisted)) return;
      if (event?.type === 'pagehide' && document.visibilityState === 'visible') return;
      if (!profileReady || !navigator.onLine) return;
      const deviceRef = doc(db, 'users', user.uid, 'devices', currentDeviceIdRef.current);
      void updateDoc(deviceRef, {
        isOnline: false,
        lastActiveAt: serverTimestamp(),
      }).catch(() => {});
    };

    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);
    window.addEventListener('pageshow', handleResume);
    window.addEventListener('focus', handleResume);
    window.addEventListener('pagehide', markOfflineOnUnload);
    window.addEventListener('beforeunload', markOfflineOnUnload);
    document.addEventListener('visibilitychange', handleResume);

    const heartbeat = window.setInterval(() => {
      if (navigator.onLine && document.visibilityState === 'visible') {
        void retryBootstrapAndSync(true);
      }
    }, DEVICE_HEARTBEAT_INTERVAL_MS);

    return () => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
      window.removeEventListener('pageshow', handleResume);
      window.removeEventListener('focus', handleResume);
      window.removeEventListener('pagehide', markOfflineOnUnload);
      window.removeEventListener('beforeunload', markOfflineOnUnload);
      document.removeEventListener('visibilitychange', handleResume);
      window.clearInterval(heartbeat);
    };
  }, [user, profileReady, ensureUserProfile, syncCurrentDevice]);

  // Real-time Firestore listeners for Tasks and Devices
  useEffect(() => {
    if (!authReady || !user || !profileReady) return;

    const tasksPath = `users/${user.uid}/tasks`;
    const tasksQuery = query(collection(db, 'users', user.uid, 'tasks'), where('ownerId', '==', user.uid), limit(200));

    const unsubTasks = onSnapshot(
      tasksQuery,
      { includeMetadataChanges: true },
      (snapshot) => {
        const nextTasks: TaskItem[] = snapshot.docs.map((d) => {
          const data = d.data();
          return {
            id: d.id,
            ownerId: String(data.ownerId || user.uid),
            title: String(data.title || ''),
            description: String(data.description || ''),
            status: (data.status as TaskStatus) || 'todo',
            priority: data.priority || 'medium',
            category: String(data.category || 'General'),
            dueDate: String(data.dueDate || ''),
            archived: Boolean(data.archived),
            updatedByDevice: String(data.updatedByDevice || 'Unknown Device'),
            createdAt: toDateOrNull(data.createdAt),
            updatedAt: toDateOrNull(data.updatedAt),
          };
        });

        nextTasks.sort((a, b) => {
          const ta = a.updatedAt ? a.updatedAt.getTime() : Date.now();
          const tb = b.updatedAt ? b.updatedAt.getTime() : Date.now();
          return tb - ta;
        });

        setTasks(nextTasks);
        setLoadingTasks(false);

        if (!navigator.onLine) {
          setSyncState('offline');
        } else if (snapshot.metadata.hasPendingWrites || snapshot.metadata.fromCache) {
          setSyncState('syncing');
        } else {
          setSyncState('synced');
          setLastSyncedAt(new Date());
        }
      },
      (error) => {
        try {
          handleFirestoreError(error, OperationType.LIST, tasksPath);
        } catch (wrapped) {
          setFatalError(wrapped instanceof Error ? wrapped : new Error(String(wrapped)));
        }
      },
    );

    const devicesPath = `users/${user.uid}/devices`;
    const devicesQuery = query(collection(db, 'users', user.uid, 'devices'), where('ownerId', '==', user.uid), limit(100));

    const unsubDevices = onSnapshot(
      devicesQuery,
      { includeMetadataChanges: true },
      (snapshot) => {
        const nextDevices: DeviceSession[] = snapshot.docs.map((d) => {
          const data = d.data() as Record<string, unknown>;
          const normalized = normalizeDeviceRecord(data);
          const rawCores = Number(data.cpuCores ?? 0);
          const rawMem = Number(data.memoryGB ?? 0);
          const onlineFlag =
            typeof data.isOnline === 'boolean' ? data.isOnline : Boolean(data.online);

          return {
            id: d.id,
            ownerId: String(data.ownerId || user.uid),
            deviceName: normalized.deviceName,
            platform: normalized.platform,
            browser: normalized.browser,
            deviceType: normalized.deviceType,
            cpuCores: Number.isFinite(rawCores) && rawCores >= 0 ? rawCores : 0,
            memoryGB: Number.isFinite(rawMem) && rawMem >= 0 ? rawMem : 0,
            isOnline: onlineFlag,
            createdAt: toDateOrNull(data.createdAt) ?? toDateOrNull(data.registeredAt),
            lastActiveAt:
              toDateOrNull(data.lastActiveAt) ??
              toDateOrNull(data.updatedAt) ??
              toDateOrNull(data.lastSeen),
          };
        });

        nextDevices.sort((a, b) => {
          const ta = a.lastActiveAt ? a.lastActiveAt.getTime() : 0;
          const tb = b.lastActiveAt ? b.lastActiveAt.getTime() : 0;
          return tb - ta;
        });

        if (!snapshot.metadata.fromCache && !snapshot.metadata.hasPendingWrites && lastSyncWriteAtRef.current > 0) {
          const writeMs = lastSyncWriteAtRef.current;
          const selfDoc = nextDevices.find((d) => d.id === currentDeviceIdRef.current);
          const receiveMs = Date.now();
          if (selfDoc?.lastActiveAt && receiveMs - writeMs <= 15_000) {
            lastSyncWriteAtRef.current = 0;
            const measuredOffset = Math.round(writeMs - selfDoc.lastActiveAt.getTime());
            if (Math.abs(measuredOffset - serverTimeOffsetMsRef.current) > 2000) {
              serverTimeOffsetMsRef.current = measuredOffset;
              setServerTimeOffsetMs(measuredOffset);
            }
          }
        }

        setDevices(nextDevices);
        setDevicesLoaded(true);
      },
      (error) => {
        try {
          handleFirestoreError(error, OperationType.LIST, devicesPath);
        } catch (wrapped) {
          setFatalError(wrapped instanceof Error ? wrapped : new Error(String(wrapped)));
        }
      },
    );

    const scansPath = `users/${user.uid}/securityScans`;
    const scansQuery = query(
      collection(db, 'users', user.uid, 'securityScans'),
      where('ownerId', '==', user.uid),
      limit(50),
    );

    const unsubScans = onSnapshot(
      scansQuery,
      (snapshot) => {
        const nextScans: SecurityScanReport[] = snapshot.docs.map((d) => {
          const data = d.data();
          const status = data.overallStatus;
          const overallStatus: SecurityOverallStatus =
            status === 'protected' || status === 'attention' || status === 'at_risk' ? status : 'attention';
          return {
            id: d.id,
            ownerId: String(data.ownerId || user.uid),
            deviceId: String(data.deviceId || ''),
            deviceName: String(data.deviceName || 'Web Browser'),
            overallStatus,
            passedChecks: Number(data.passedChecks || 0),
            warningChecks: Number(data.warningChecks || 0),
            criticalChecks: Number(data.criticalChecks || 0),
            totalChecks: Number(data.totalChecks || 1),
            summary: String(data.summary || ''),
            createdAt: toDateOrNull(data.createdAt),
          };
        });

        nextScans.sort((a, b) => {
          const ta = a.createdAt ? a.createdAt.getTime() : Date.now();
          const tb = b.createdAt ? b.createdAt.getTime() : Date.now();
          return tb - ta;
        });

        setSecurityScans(nextScans);
      },
      (error) => {
        try {
          handleFirestoreError(error, OperationType.LIST, scansPath);
        } catch (wrapped) {
          setFatalError(wrapped instanceof Error ? wrapped : new Error(String(wrapped)));
        }
      },
    );

    return () => {
      unsubTasks();
      unsubDevices();
      unsubScans();
    };
  }, [authReady, user, profileReady]);

  // Self-heal device registration if current browser session is missing or flipped offline on reload
  useEffect(() => {
    if (!authReady || !user || !profileReady || !devicesLoaded || !navigator.onLine || signingOutRef.current) return;
    const current = devices.find((d) => d.id === currentDeviceIdRef.current);
    const needsOnlineRepair = Boolean(current && !current.isOnline && document.visibilityState === 'visible');
    if (current && !needsOnlineRepair) return;

    const now = Date.now();
    if (now - lastAutoSyncAttemptRef.current < 4000) return;
    lastAutoSyncAttemptRef.current = now;
    void syncCurrentDevice(user, true);
  }, [authReady, user, profileReady, devicesLoaded, devices, syncCurrentDevice]);

  // Prune long-dead/malformed device docs in background so inactive ghosts do not accumulate
  useEffect(() => {
    if (!authReady || !user || !profileReady || !devicesLoaded || !navigator.onLine) return;
    const now = Date.now() - serverTimeOffsetMsRef.current;
    const deadCandidates = devices.filter((dev) => {
      if (dev.id === currentDeviceIdRef.current) return false;
      if (prunedDeviceIdsRef.current.has(dev.id)) return false;
      if (!isDeviceFunctional(dev)) return true;
      if (!dev.lastActiveAt) {
        return !dev.isOnline || (dev.createdAt ? now - dev.createdAt.getTime() > 60_000 : false);
      }
      const ageMs = now - dev.lastActiveAt.getTime();
      if (!dev.isOnline && ageMs > 6 * 60 * 60 * 1000) return true;
      return ageMs > DEVICE_DEAD_PRUNE_WINDOW_MS;
    });

    if (deadCandidates.length === 0) return;
    const toPrune = deadCandidates.slice(0, 20);
    for (const dev of toPrune) {
      prunedDeviceIdsRef.current.add(dev.id);
      void deleteDoc(doc(db, 'users', user.uid, 'devices', dev.id)).catch(() => {
        // Ignore transient cleanup failure
      });
    }
  }, [authReady, user, profileReady, devicesLoaded, devices]);

  const signInWithGoogle = useCallback(async () => {
    setAuthError(null);
    try {
      await signInWithPopup(auth, googleProvider);
    } catch (error) {
      const code = (error as { code?: string })?.code || '';
      const isTopLevelWindow = typeof window !== 'undefined' && window.self === window.top;
      if (
        isTopLevelWindow &&
        (code === 'auth/popup-blocked' || code === 'auth/operation-not-supported-in-this-environment')
      ) {
        try {
          sessionStorage.setItem(REDIRECT_PENDING_KEY, '1');
        } catch {
          // ignore
        }
        try {
          await signInWithRedirect(auth, googleProvider);
          return;
        } catch (redirectError) {
          try {
            sessionStorage.removeItem(REDIRECT_PENDING_KEY);
          } catch {
            // ignore
          }
          const redirectMsg =
            redirectError instanceof Error ? redirectError.message : 'Unable to sign in with Google.';
          setAuthError(redirectMsg);
          return;
        }
      }
      if (code === 'auth/popup-blocked') {
        setAuthError(
          'Google sign-in popup was blocked. Allow popups for this site or open Cadence in a full browser tab, then tap Sign in with Google again.',
        );
        return;
      }
      if (code === 'auth/popup-closed-by-user' || code === 'auth/cancelled-popup-request') {
        setAuthError(
          'Google sign-in was closed before finishing. Tap Sign in with Google again and choose your account to connect this device.',
        );
        return;
      }
      const msg = error instanceof Error ? error.message : 'Unable to sign in with Google.';
      setAuthError(msg);
    }
  }, []);

  const signOutUser = useCallback(async () => {
    setAuthError(null);
    signingOutRef.current = true;
    if (user && profileReady) {
      const deviceId = currentDeviceIdRef.current;
      const deviceRef = doc(db, 'users', user.uid, 'devices', deviceId);
      try {
        await updateDoc(deviceRef, {
          isOnline: false,
          lastActiveAt: serverTimestamp(),
        });
      } catch {
        // Ignore offline/signout presence error
      }
    }
    await signOut(auth);
  }, [user, profileReady]);

  const createTask = useCallback(
    async (draft: TaskDraft): Promise<void> => {
      if (!user) return;
      const clean = sanitizeTaskDraft(draft);
      if (!clean.title) return;

      const colRef = collection(db, 'users', user.uid, 'tasks');
      const taskRef = doc(colRef);
      const taskPath = `users/${user.uid}/tasks/${taskRef.id}`;
      const deviceName = sanitizeDeviceName(getClientDeviceInfo().deviceName);

      try {
        await setDoc(taskRef, {
          id: taskRef.id,
          ownerId: user.uid,
          title: clean.title,
          description: clean.description,
          status: clean.status,
          priority: clean.priority,
          category: clean.category,
          dueDate: clean.dueDate,
          archived: false,
          updatedByDevice: deviceName,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      } catch (error) {
        try {
          handleFirestoreError(error, OperationType.CREATE, taskPath);
        } catch (wrapped) {
          setFatalError(wrapped instanceof Error ? wrapped : new Error(String(wrapped)));
        }
      }
    },
    [user],
  );

  const updateTask = useCallback(
    async (taskId: string, draft: TaskDraft): Promise<void> => {
      if (!user) return;
      const clean = sanitizeTaskDraft(draft);
      if (!clean.title) return;

      const taskPath = `users/${user.uid}/tasks/${taskId}`;
      const taskRef = doc(db, 'users', user.uid, 'tasks', taskId);
      const deviceName = sanitizeDeviceName(getClientDeviceInfo().deviceName);

      try {
        await updateDoc(taskRef, {
          title: clean.title,
          description: clean.description,
          status: clean.status,
          priority: clean.priority,
          category: clean.category,
          dueDate: clean.dueDate,
          updatedByDevice: deviceName,
          updatedAt: serverTimestamp(),
        });
      } catch (error) {
        try {
          handleFirestoreError(error, OperationType.UPDATE, taskPath);
        } catch (wrapped) {
          setFatalError(wrapped instanceof Error ? wrapped : new Error(String(wrapped)));
        }
      }
    },
    [user],
  );

  const updateTaskStatus = useCallback(
    async (taskId: string, status: TaskStatus): Promise<void> => {
      if (!user) return;
      const taskPath = `users/${user.uid}/tasks/${taskId}`;
      const taskRef = doc(db, 'users', user.uid, 'tasks', taskId);
      const deviceName = sanitizeDeviceName(getClientDeviceInfo().deviceName);

      try {
        await updateDoc(taskRef, {
          status,
          updatedByDevice: deviceName,
          updatedAt: serverTimestamp(),
        });
      } catch (error) {
        try {
          handleFirestoreError(error, OperationType.UPDATE, taskPath);
        } catch (wrapped) {
          setFatalError(wrapped instanceof Error ? wrapped : new Error(String(wrapped)));
        }
      }
    },
    [user],
  );

  const toggleTaskArchive = useCallback(
    async (taskId: string, archived: boolean): Promise<void> => {
      if (!user) return;
      const taskPath = `users/${user.uid}/tasks/${taskId}`;
      const taskRef = doc(db, 'users', user.uid, 'tasks', taskId);
      const deviceName = sanitizeDeviceName(getClientDeviceInfo().deviceName);

      try {
        await updateDoc(taskRef, {
          archived,
          updatedByDevice: deviceName,
          updatedAt: serverTimestamp(),
        });
      } catch (error) {
        try {
          handleFirestoreError(error, OperationType.UPDATE, taskPath);
        } catch (wrapped) {
          setFatalError(wrapped instanceof Error ? wrapped : new Error(String(wrapped)));
        }
      }
    },
    [user],
  );

  const deleteTask = useCallback(
    async (taskId: string): Promise<void> => {
      if (!user) return;
      const taskPath = `users/${user.uid}/tasks/${taskId}`;
      const taskRef = doc(db, 'users', user.uid, 'tasks', taskId);

      try {
        await deleteDoc(taskRef);
      } catch (error) {
        try {
          handleFirestoreError(error, OperationType.DELETE, taskPath);
        } catch (wrapped) {
          setFatalError(wrapped instanceof Error ? wrapped : new Error(String(wrapped)));
        }
      }
    },
    [user],
  );

  const renameCurrentDevice = useCallback(
    async (nextName: string): Promise<void> => {
      const cleanName = setSavedDeviceName(nextName);
      if (!user || !profileReady) return;
      await enqueueDeviceMutation(async () => {
        const info = getClientDeviceInfo();
        currentDeviceIdRef.current = info.deviceId;
        setCurrentDeviceId((prev) => (prev === info.deviceId ? prev : info.deviceId));
        const devicePath = `users/${user.uid}/devices/${info.deviceId}`;
        const deviceRef = doc(db, 'users', user.uid, 'devices', info.deviceId);
        const fullPayload = {
          id: info.deviceId,
          ownerId: user.uid,
          deviceName: cleanName,
          platform: info.platform,
          browser: info.browser,
          deviceType: info.deviceCategory,
          cpuCores: info.cpuCores,
          memoryGB: info.memoryGB,
          isOnline: navigator.onLine,
          createdAt: serverTimestamp(),
          lastActiveAt: serverTimestamp(),
        };
        try {
          const snap = await getDoc(deviceRef);
          const existingData = snap.exists() ? (snap.data() as Record<string, unknown>) : null;
          if (!snap.exists()) {
            await setDoc(deviceRef, fullPayload);
          } else if (!isSchemaCompatibleDeviceDoc(existingData, info.deviceId, user.uid)) {
            await deleteDoc(deviceRef);
            await setDoc(deviceRef, fullPayload);
          } else {
            await updateDoc(deviceRef, {
              deviceName: cleanName,
              platform: info.platform,
              browser: info.browser,
              deviceType: info.deviceCategory,
              cpuCores: info.cpuCores,
              memoryGB: info.memoryGB,
              isOnline: navigator.onLine,
              lastActiveAt: serverTimestamp(),
            });
          }
          if (navigator.onLine) {
            lastSyncWriteAtRef.current = Date.now();
          }
        } catch (error) {
          try {
            handleFirestoreError(error, OperationType.UPDATE, devicePath);
          } catch (wrapped) {
            setFatalError(wrapped instanceof Error ? wrapped : new Error(String(wrapped)));
          }
        }
      });
    },
    [user, profileReady, enqueueDeviceMutation],
  );

  const refreshDeviceHeartbeat = useCallback(async (): Promise<void> => {
    if (!user) return;
    if (!profileReady) {
      const ok = await ensureUserProfile(user);
      if (!ok) return;
      setProfileReady(true);
    }
    await syncCurrentDevice(user, navigator.onLine);
  }, [user, profileReady, ensureUserProfile, syncCurrentDevice]);

  const removeDeviceSession = useCallback(
    async (deviceId: string): Promise<void> => {
      if (!user) return;
      const devicePath = `users/${user.uid}/devices/${deviceId}`;
      const deviceRef = doc(db, 'users', user.uid, 'devices', deviceId);
      try {
        await deleteDoc(deviceRef);
      } catch (error) {
        try {
          handleFirestoreError(error, OperationType.DELETE, devicePath);
        } catch (wrapped) {
          setFatalError(wrapped instanceof Error ? wrapped : new Error(String(wrapped)));
        }
      }
    },
    [user],
  );

  const recordSecurityScan = useCallback(
    async (report: {
      overallStatus: SecurityOverallStatus;
      passedChecks: number;
      warningChecks: number;
      criticalChecks: number;
      totalChecks: number;
      summary: string;
    }): Promise<void> => {
      if (!user || !profileReady) return;
      const colRef = collection(db, 'users', user.uid, 'securityScans');
      const scanRef = doc(colRef);
      const scanPath = `users/${user.uid}/securityScans/${scanRef.id}`;
      const info = getClientDeviceInfo();
      const clampCount = (n: number, min = 0) => Math.min(100, Math.max(min, Math.round(n)));

      try {
        await setDoc(scanRef, {
          id: scanRef.id,
          ownerId: user.uid,
          deviceId: info.deviceId,
          deviceName: sanitizeDeviceName(info.deviceName),
          overallStatus: report.overallStatus,
          passedChecks: clampCount(report.passedChecks),
          warningChecks: clampCount(report.warningChecks),
          criticalChecks: clampCount(report.criticalChecks),
          totalChecks: clampCount(report.totalChecks, 1),
          summary: sanitizeSecuritySummary(report.summary),
          createdAt: serverTimestamp(),
        });
      } catch (error) {
        try {
          handleFirestoreError(error, OperationType.CREATE, scanPath);
        } catch (wrapped) {
          setFatalError(wrapped instanceof Error ? wrapped : new Error(String(wrapped)));
        }
      }
    },
    [user, profileReady],
  );

  const deleteSecurityScan = useCallback(
    async (scanId: string): Promise<void> => {
      if (!user) return;
      const scanPath = `users/${user.uid}/securityScans/${scanId}`;
      const scanRef = doc(db, 'users', user.uid, 'securityScans', scanId);
      try {
        await deleteDoc(scanRef);
      } catch (error) {
        try {
          handleFirestoreError(error, OperationType.DELETE, scanPath);
        } catch (wrapped) {
          setFatalError(wrapped instanceof Error ? wrapped : new Error(String(wrapped)));
        }
      }
    },
    [user],
  );

  return {
    user,
    authReady,
    tasks,
    devices,
    devicesLoaded,
    securityScans,
    loadingTasks,
    syncState,
    lastSyncedAt,
    authError,
    deviceSyncError,
    currentDeviceId,
    serverTimeOffsetMs,
    signInWithGoogle,
    signOutUser,
    createTask,
    updateTask,
    updateTaskStatus,
    toggleTaskArchive,
    deleteTask,
    renameCurrentDevice,
    refreshDeviceHeartbeat,
    removeDeviceSession,
    recordSecurityScan,
    deleteSecurityScan,
  };
}
