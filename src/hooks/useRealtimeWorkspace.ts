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
  getClientDeviceInfo,
  hydrateHighEntropyDeviceInfo,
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

  const currentDeviceIdRef = useRef<string>(getClientDeviceInfo().deviceId);
  const lastAutoSyncAttemptRef = useRef<number>(0);

  if (fatalError) {
    throw fatalError;
  }

  // Ensure /users/{uid} exists before writing or reading subcollections
  const ensureUserProfile = useCallback(async (firebaseUser: User): Promise<boolean> => {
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
    }
  }, []);

  // Register and heartbeat this device session
  const syncCurrentDevice = useCallback(async (firebaseUser: User, isOnline: boolean): Promise<void> => {
    const info = getClientDeviceInfo();
    currentDeviceIdRef.current = info.deviceId;
    const devicePath = `users/${firebaseUser.uid}/devices/${info.deviceId}`;
    const deviceRef = doc(db, 'users', firebaseUser.uid, 'devices', info.deviceId);
    const fullPayload = {
      id: info.deviceId,
      ownerId: firebaseUser.uid,
      deviceName: info.deviceName,
      platform: info.platform,
      browser: info.browser,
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
      cpuCores: info.cpuCores,
      memoryGB: info.memoryGB,
      isOnline,
      lastActiveAt: serverTimestamp(),
    };

    try {
      const snap = await getDoc(deviceRef);
      const existingData = snap.exists() ? snap.data() : null;
      const canUpdateExisting =
        Boolean(existingData) &&
        Boolean(existingData?.createdAt) &&
        existingData?.id === info.deviceId &&
        existingData?.ownerId === firebaseUser.uid;

      if (!canUpdateExisting) {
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
  }, []);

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

      if (!nextUser) {
        setTasks([]);
        setDevices([]);
        setSecurityScans([]);
        setLoadingTasks(false);
        setSyncState('signed_out');
        return;
      }

      setLoadingTasks(true);
      setSyncState(navigator.onLine ? 'syncing' : 'offline');
      const profileOk = await ensureUserProfile(nextUser);
      if (!active || !profileOk || auth.currentUser?.uid !== nextUser.uid) {
        setLoadingTasks(false);
        if (!profileOk) setSyncState('signed_out');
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

  // Network online/offline + periodic device heartbeat (also retries profile setup if initially offline)
  useEffect(() => {
    if (!user) return;

    const retryBootstrapAndSync = async () => {
      if (!profileReady) {
        const ok = await ensureUserProfile(user);
        if (!ok || auth.currentUser?.uid !== user.uid) return;
        await syncCurrentDevice(user, navigator.onLine);
        setProfileReady(true);
        return;
      }
      await syncCurrentDevice(user, navigator.onLine);
    };

    const handleOnline = () => {
      setSyncState('syncing');
      void retryBootstrapAndSync();
    };
    const handleOffline = () => {
      setSyncState('offline');
    };
    const handleResume = () => {
      if (document.visibilityState === 'visible' && navigator.onLine) {
        void retryBootstrapAndSync();
      }
    };

    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);
    window.addEventListener('pageshow', handleResume);
    window.addEventListener('focus', handleResume);
    document.addEventListener('visibilitychange', handleResume);

    const heartbeat = window.setInterval(() => {
      if (navigator.onLine && document.visibilityState === 'visible') {
        void retryBootstrapAndSync();
      }
    }, 30000);

    return () => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
      window.removeEventListener('pageshow', handleResume);
      window.removeEventListener('focus', handleResume);
      document.removeEventListener('visibilitychange', handleResume);
      window.clearInterval(heartbeat);
    };
  }, [user, profileReady, ensureUserProfile, syncCurrentDevice]);

  // Real-time Firestore listeners for Tasks and Devices
  useEffect(() => {
    if (!authReady || !user || !profileReady) return;

    const tasksPath = `users/${user.uid}/tasks`;
    const tasksQuery = query(collection(db, 'users', user.uid, 'tasks'), where('ownerId', '==', user.uid));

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
    const devicesQuery = query(collection(db, 'users', user.uid, 'devices'), where('ownerId', '==', user.uid));

    const unsubDevices = onSnapshot(
      devicesQuery,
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
    const scansQuery = query(collection(db, 'users', user.uid, 'securityScans'), where('ownerId', '==', user.uid));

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

  // Self-heal device registration if current browser session is missing from Firestore list
  useEffect(() => {
    if (!authReady || !user || !profileReady || !devicesLoaded || !navigator.onLine) return;
    const isPresent = devices.some((d) => d.id === currentDeviceIdRef.current);
    if (isPresent) return;

    const now = Date.now();
    if (now - lastAutoSyncAttemptRef.current < 4000) return;
    lastAutoSyncAttemptRef.current = now;
    void syncCurrentDevice(user, true);
  }, [authReady, user, profileReady, devicesLoaded, devices, syncCurrentDevice]);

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
      const msg = error instanceof Error ? error.message : 'Unable to sign in with Google.';
      if (!msg.includes('popup-closed-by-user')) {
        setAuthError(msg);
      }
    }
  }, []);

  const signOutUser = useCallback(async () => {
    setAuthError(null);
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
      const info = getClientDeviceInfo();
      const devicePath = `users/${user.uid}/devices/${info.deviceId}`;
      const deviceRef = doc(db, 'users', user.uid, 'devices', info.deviceId);
      try {
        const snap = await getDoc(deviceRef);
        if (!snap.exists()) {
          await setDoc(deviceRef, {
            id: info.deviceId,
            ownerId: user.uid,
            deviceName: cleanName,
            platform: info.platform,
            browser: info.browser,
            cpuCores: info.cpuCores,
            memoryGB: info.memoryGB,
            isOnline: navigator.onLine,
            createdAt: serverTimestamp(),
            lastActiveAt: serverTimestamp(),
          });
        } else {
          await updateDoc(deviceRef, {
            deviceName: cleanName,
            platform: info.platform,
            browser: info.browser,
            cpuCores: info.cpuCores,
            memoryGB: info.memoryGB,
            isOnline: navigator.onLine,
            lastActiveAt: serverTimestamp(),
          });
        }
      } catch (error) {
        try {
          handleFirestoreError(error, OperationType.UPDATE, devicePath);
        } catch (wrapped) {
          setFatalError(wrapped instanceof Error ? wrapped : new Error(String(wrapped)));
        }
      }
    },
    [user, profileReady],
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
    currentDeviceId: currentDeviceIdRef.current,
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
