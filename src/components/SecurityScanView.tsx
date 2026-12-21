import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  CheckCircle2,
  Download,
  KeyRound,
  Lock,
  Pause,
  Play,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  Trash2,
  X,
} from 'lucide-react';
import { isDeviceActiveAndFunctional } from '@/src/lib/device';
import { formatRelativeTime, formatTimeClock } from '@/src/lib/formatters';
import { useLanguage, type TranslationSet } from '@/src/lib/i18n';
import {
  clearCachedTaskDrafts,
  countCachedTaskDrafts,
  executeDeviceSecurityAudit,
  findStaleDevices,
  subscribePermissionChanges,
  type ExecutedSecurityAudit,
} from '@/src/lib/securityScan';
import type {
  ClientDeviceInfo,
  DeviceSession,
  SecurityCheckScope,
  SecurityCheckStatus,
  SecurityScanReport,
  SystemSnapshot,
} from '@/src/types/app';
import type { TelemetryThresholds } from '@/src/hooks/useSystemTelemetry';

interface SecurityScanViewProps {
  userSignedIn: boolean;
  emailVerified: boolean;
  clientDevice: ClientDeviceInfo;
  devices: DeviceSession[];
  currentDeviceId: string;
  serverTimeOffsetMs?: number;
  snapshot: SystemSnapshot | null;
  thresholds: TelemetryThresholds;
  securityScans: SecurityScanReport[];
  onSignIn: () => Promise<void>;
  onRecordScan: (report: {
    overallStatus: ExecutedSecurityAudit['overallStatus'];
    passedChecks: number;
    warningChecks: number;
    criticalChecks: number;
    totalChecks: number;
    summary: string;
  }) => Promise<void>;
  onDeleteScan: (scanId: string) => Promise<void>;
  onRemoveDevice: (deviceId: string) => Promise<void>;
  onOpenSystemMonitor: () => void;
}

type FindingsFilter = 'all' | 'issues' | 'passed';
type ScopeFilter = 'all' | SecurityCheckScope;

const LIVE_REFRESH_INTERVAL_SEC = 10;

function getStatusDisplay(status: SecurityCheckStatus, t: TranslationSet) {
  if (status === 'critical') {
    return {
      label: t.security.criticalStatus,
      textClass: 'text-red-600 dark:text-red-400',
      Icon: ShieldAlert,
    };
  }
  if (status === 'warning') {
    return {
      label: t.security.attentionStatus,
      textClass: 'text-amber-600 dark:text-amber-400',
      Icon: AlertTriangle,
    };
  }
  return {
    label: t.security.nominalStatus,
    textClass: 'text-emerald-600 dark:text-emerald-400',
    Icon: CheckCircle2,
  };
}

function getPermissionStateDisplay(
  state: 'granted' | 'prompt' | 'denied' | 'unsupported',
  t: TranslationSet
) {
  if (state === 'granted') {
    return { label: t.security.granted, textClass: 'text-amber-600 dark:text-amber-400' };
  }
  if (state === 'denied') {
    return { label: t.security.blocked, textClass: 'text-emerald-600 dark:text-emerald-400' };
  }
  if (state === 'prompt') {
    return { label: t.security.askBeforeUse, textClass: 'text-slate-700 dark:text-slate-300' };
  }
  return { label: t.security.notExposed, textClass: 'text-slate-500 dark:text-slate-400' };
}

export const SecurityScanView: React.FC<SecurityScanViewProps> = ({
  userSignedIn,
  emailVerified,
  clientDevice,
  devices,
  currentDeviceId,
  serverTimeOffsetMs = 0,
  snapshot,
  thresholds,
  securityScans,
  onSignIn,
  onRecordScan,
  onDeleteScan,
  onRemoveDevice,
  onOpenSystemMonitor,
}) => {
  const { t } = useLanguage();
  const [audit, setAudit] = useState<ExecutedSecurityAudit | null>(null);
  const [scanning, setScanning] = useState(false);
  const [scanStage, setScanStage] = useState<string>('');
  const [liveUpdateEnabled, setLiveUpdateEnabled] = useState(true);
  const [nowMs, setNowMs] = useState<number>(() => Date.now());
  const [nextRefreshSec, setNextRefreshSec] = useState<number>(LIVE_REFRESH_INTERVAL_SEC);
  const [findingsFilter, setFindingsFilter] = useState<FindingsFilter>('all');
  const [scopeFilter, setScopeFilter] = useState<ScopeFilter>('all');
  const [draftCount, setDraftCount] = useState<number>(() => countCachedTaskDrafts());
  const [revokingStale, setRevokingStale] = useState(false);
  const [actionNotice, setActionNotice] = useState<string | null>(null);
  const [liveAlert, setLiveAlert] = useState<{
    message: string;
    tone: 'warning' | 'nominal';
  } | null>(null);

  const cpuPct = snapshot?.cpu.usagePercent ?? 0;
  const memPct = snapshot?.memory.usedPercent ?? 0;
  const telemetryAlert = cpuPct >= thresholds.cpuWarning || memPct >= thresholds.memWarning;

  const activeDevices = useMemo(
    () =>
      userSignedIn
        ? devices.filter((d) => isDeviceActiveAndFunctional(d, currentDeviceId, clientDevice.online, nowMs, serverTimeOffsetMs))
        : [],
    [userSignedIn, devices, currentDeviceId, clientDevice.online, nowMs, serverTimeOffsetMs]
  );

  const staleDevices = useMemo(
    () => (userSignedIn ? findStaleDevices(devices, currentDeviceId) : []),
    [userSignedIn, devices, currentDeviceId]
  );

  const inFlightRef = useRef(false);
  const liveEnabledRef = useRef(liveUpdateEnabled);
  liveEnabledRef.current = liveUpdateEnabled;
  const prevPostureRef = useRef<{
    overallStatus: ExecutedSecurityAudit['overallStatus'];
    warningChecks: number;
    criticalChecks: number;
  } | null>(null);
  const reactiveBootRef = useRef(false);

  const runScan = useCallback(
    async (persistToAccount: boolean, silent = false) => {
      if (inFlightRef.current && silent) return;
      inFlightRef.current = true;
      if (!silent) {
        setScanning(true);
        setActionNotice(null);
      }

      try {
        const result = await executeDeviceSecurityAudit({
          userSignedIn,
          emailVerified,
          clientDevice,
          devices,
          currentDeviceId,
          cpuPercent: cpuPct,
          memPercent: memPct,
          cpuThreshold: thresholds.cpuWarning,
          memThreshold: thresholds.memWarning,
          onProgress: silent ? undefined : (stage) => setScanStage(stage),
        });

        const prev = prevPostureRef.current;
        if (
          silent &&
          prev &&
          (prev.overallStatus !== result.overallStatus ||
            prev.warningChecks !== result.warningChecks ||
            prev.criticalChecks !== result.criticalChecks)
        ) {
          const degraded =
            result.criticalChecks > prev.criticalChecks ||
            result.warningChecks > prev.warningChecks ||
            (prev.overallStatus === 'protected' && result.overallStatus !== 'protected');
          setLiveAlert({
            message: `${t.security.liveChangePrefix} ${result.summary}`,
            tone: degraded ? 'warning' : 'nominal',
          });
        }

        prevPostureRef.current = {
          overallStatus: result.overallStatus,
          warningChecks: result.warningChecks,
          criticalChecks: result.criticalChecks,
        };

        setAudit(result);
        setDraftCount(countCachedTaskDrafts());
        setNextRefreshSec(LIVE_REFRESH_INTERVAL_SEC);
        setNowMs(Date.now());

        if (persistToAccount && userSignedIn && emailVerified) {
          setScanStage('Syncing scan audit report to account');
          await onRecordScan({
            overallStatus: result.overallStatus,
            passedChecks: result.passedChecks,
            warningChecks: result.warningChecks,
            criticalChecks: result.criticalChecks,
            totalChecks: result.totalChecks,
            summary: result.summary,
          });
          setActionNotice('Security scan completed and synced across your devices.');
        } else if (persistToAccount) {
          setActionNotice('Local and host security scan completed.');
        }
      } catch (error) {
        if (!silent) {
          setActionNotice(error instanceof Error ? error.message : 'Unable to complete security scan.');
        }
      } finally {
        inFlightRef.current = false;
        if (!silent) {
          setScanning(false);
          setScanStage('');
        }
      }
    },
    [
      userSignedIn,
      emailVerified,
      clientDevice,
      devices,
      currentDeviceId,
      cpuPct,
      memPct,
      thresholds.cpuWarning,
      thresholds.memWarning,
      onRecordScan,
      t.security.liveChangePrefix,
    ]
  );

  const runScanRef = useRef(runScan);
  runScanRef.current = runScan;

  // Initial audit + live browser permission listener
  useEffect(() => {
    void runScanRef.current(false, false);

    const unsubscribePermissions = subscribePermissionChanges(() => {
      if (liveEnabledRef.current) {
        void runScanRef.current(false, true);
      }
    });

    return () => {
      unsubscribePermissions();
    };
  }, []);

  // 1-second live clock & 10-second live background refresh cycle
  useEffect(() => {
    const timer = window.setInterval(() => {
      setNowMs(Date.now());
      if (!liveEnabledRef.current) return;

      setNextRefreshSec((prev) => {
        if (prev <= 1) {
          void runScanRef.current(false, true);
          return LIVE_REFRESH_INTERVAL_SEC;
        }
        return prev - 1;
      });
    }, 1000);

    return () => window.clearInterval(timer);
  }, []);

  // Reactive live update when connectivity, auth state, device count, or telemetry threshold posture changes
  useEffect(() => {
    if (!reactiveBootRef.current) {
      reactiveBootRef.current = true;
      return;
    }
    if (!liveEnabledRef.current) return;
    void runScanRef.current(false, true);
  }, [clientDevice.online, userSignedIn, emailVerified, telemetryAlert, devices.length]);

  const handleClearDrafts = () => {
    const cleared = clearCachedTaskDrafts();
    setDraftCount(countCachedTaskDrafts());
    setActionNotice(
      cleared > 0
        ? `Removed ${cleared} cached task ${cleared === 1 ? 'draft' : 'drafts'} from local browser storage.`
        : 'No cached task drafts found.'
    );
    void runScan(false, true);
  };

  const handleRevokeStale = async () => {
    if (staleDevices.length === 0) return;
    setRevokingStale(true);
    try {
      await Promise.all(staleDevices.map((dev) => onRemoveDevice(dev.id)));
      setActionNotice(
        `Removed ${staleDevices.length} inactive or offline device ${staleDevices.length === 1 ? 'session' : 'sessions'}.`
      );
      void runScan(false, true);
    } catch (error) {
      setActionNotice(error instanceof Error ? error.message : 'Unable to remove inactive device sessions.');
    } finally {
      setRevokingStale(false);
    }
  };

  const handleExportReport = () => {
    if (!audit) return;
    const payload = {
      exportedAt: new Date().toISOString(),
      scannedAt: new Date(audit.scannedAt).toISOString(),
      overallStatus: audit.overallStatus,
      summary: audit.summary,
      counts: {
        passed: audit.passedChecks,
        warning: audit.warningChecks,
        critical: audit.criticalChecks,
        total: audit.totalChecks,
      },
      device: {
        deviceName: clientDevice.deviceName,
        browser: clientDevice.browser,
        platform: clientDevice.platform,
        online: clientDevice.online,
      },
      httpHeaders: audit.httpHeaders,
      permissions: audit.permissions,
      checks: audit.checks,
    };

    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `cadence-security-audit-${audit.scannedAt}.json`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    setActionNotice('Exported sanitized security audit report (JSON).');
  };

  const filteredChecks = useMemo(() => {
    if (!audit) return [];
    return audit.checks.filter((chk) => {
      if (scopeFilter !== 'all' && chk.scope !== scopeFilter) return false;
      if (findingsFilter === 'issues' && chk.status === 'passed') return false;
      if (findingsFilter === 'passed' && chk.status !== 'passed') return false;
      return true;
    });
  }, [audit, findingsFilter, scopeFilter]);

  const httpPolicyActive = Boolean(
    audit?.httpHeaders &&
      audit.httpHeaders.nosniff &&
      audit.httpHeaders.referrerPolicy &&
      audit.httpHeaders.permissionsPolicy &&
      audit.httpHeaders.poweredByHidden
  );

  const activeSafeguardsCount =
    (typeof window !== 'undefined' && window.isSecureContext ? 1 : 0) +
    (userSignedIn && emailVerified ? 1 : 0) +
    (!telemetryAlert ? 1 : 0) +
    (draftCount === 0 ? 1 : 0) +
    (httpPolicyActive ? 1 : 0);

  const postureText =
    audit?.overallStatus === 'at_risk'
      ? t.security.actionRequired
      : audit?.overallStatus === 'attention'
        ? t.security.attentionNeeded
        : audit
          ? t.security.protected
          : t.security.scanning;

  const postureTone =
    audit?.overallStatus === 'at_risk'
      ? 'text-red-600 dark:text-red-400'
      : audit?.overallStatus === 'attention'
        ? 'text-amber-600 dark:text-amber-400'
        : 'text-emerald-600 dark:text-emerald-400';

  const latestSyncedScan = securityScans[0] ?? null;

  return (
    <div className="space-y-6">
      {/* Header & Live Update Controls */}
      <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold font-display tracking-tight cadence-heading-embossed">
            {t.security.title}
          </h1>
          <div className="mt-1 flex flex-wrap items-center gap-2 text-xs text-slate-500 dark:text-slate-400">
            <span className="inline-flex items-center gap-1.5 font-medium text-slate-700 dark:text-slate-300">
              <span
                className={`w-1.5 h-1.5 rounded-full ${
                  liveUpdateEnabled ? 'bg-emerald-500' : 'bg-slate-400 dark:bg-slate-500'
                }`}
              />
              {liveUpdateEnabled ? t.security.liveUpdateOn : t.security.liveUpdatePaused}
            </span>
            {audit && (
              <>
                <span aria-hidden="true">·</span>
                <span className="font-mono tabular-nums">
                  {t.security.updatedPrefix} {formatRelativeTime(new Date(audit.scannedAt), nowMs)}
                </span>
              </>
            )}
            {liveUpdateEnabled && (
              <>
                <span aria-hidden="true">·</span>
                <span className="font-mono tabular-nums">
                  {t.security.nextRefreshPrefix} {nextRefreshSec}s
                </span>
              </>
            )}
            <span aria-hidden="true">·</span>
            <span>{clientDevice.deviceName}</span>
            <span aria-hidden="true">·</span>
            <span className="font-mono">
              {clientDevice.browser} on {clientDevice.platform}
            </span>
            {snapshot && (
              <>
                <span aria-hidden="true">·</span>
                <span className="font-mono">Host {snapshot.hostname}</span>
              </>
            )}
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <button
            type="button"
            aria-pressed={liveUpdateEnabled}
            onClick={() => {
              setLiveUpdateEnabled((prev) => {
                const next = !prev;
                if (next) setNextRefreshSec(LIVE_REFRESH_INTERVAL_SEC);
                return next;
              });
            }}
            className="cadence-card inline-flex items-center justify-center gap-1.5 px-3 py-2 min-h-[40px] text-xs font-medium text-slate-700 dark:text-slate-200 hover:border-emerald-300 dark:hover:border-emerald-700 rounded-lg transition-colors whitespace-nowrap"
          >
            {liveUpdateEnabled ? (
              <Pause className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
            ) : (
              <Play className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400" />
            )}
            {liveUpdateEnabled ? t.security.liveUpdateOn : t.security.liveUpdatePaused}
          </button>

          <button
            type="button"
            onClick={handleExportReport}
            disabled={!audit}
            className="cadence-card inline-flex items-center justify-center gap-1.5 px-3 py-2 min-h-[40px] text-xs font-medium text-slate-700 dark:text-slate-200 hover:border-cyan-300 dark:hover:border-cyan-700 disabled:opacity-50 rounded-lg transition-colors whitespace-nowrap"
          >
            <Download className="w-3.5 h-3.5 text-cyan-600 dark:text-cyan-400" />
            {t.security.exportReport}
          </button>

          <button
            type="button"
            onClick={() => void runScan(true, false)}
            disabled={scanning}
            className="cadence-btn-primary inline-flex items-center justify-center gap-2 px-4 py-2 min-h-[40px] text-xs font-medium disabled:opacity-60 rounded-lg whitespace-nowrap shadow-xs"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${scanning ? 'animate-spin' : ''}`} />
            {scanning ? t.security.scanning : t.security.runScan}
          </button>
        </div>
      </div>

      {/* Live Posture Change Banner */}
      {liveAlert && (
        <div
          role="status"
          className={`flex items-center justify-between gap-3 px-4 py-3 border rounded-xl text-xs ${
            liveAlert.tone === 'warning'
              ? 'bg-amber-50/70 dark:bg-amber-950/30 border-amber-200 dark:border-amber-800 text-amber-900 dark:text-amber-200'
              : 'bg-emerald-50/70 dark:bg-emerald-950/30 border-emerald-200 dark:border-emerald-800 text-emerald-900 dark:text-emerald-200'
          }`}
        >
          <div className="flex items-center gap-2.5 min-w-0">
            {liveAlert.tone === 'warning' ? (
              <AlertTriangle className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0" />
            ) : (
              <CheckCircle2 className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
            )}
            <span className="truncate">{liveAlert.message}</span>
          </div>
          <button
            type="button"
            onClick={() => setLiveAlert(null)}
            aria-label="Dismiss live security alert"
            className="p-1 rounded-md hover:bg-black/5 dark:hover:bg-white/10 shrink-0"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* Manual Scan Progress or Action Notice */}
      {(scanning || actionNotice) && (
        <div
          role="status"
          className="flex items-center justify-between gap-3 px-4 py-3 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl text-xs text-slate-700 dark:text-slate-300"
        >
          <div className="flex items-center gap-2.5">
            {scanning ? (
              <RefreshCw className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400 animate-spin shrink-0" />
            ) : (
              <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400 shrink-0" />
            )}
            <span>{scanning ? scanStage || 'Evaluating device and host security controls...' : actionNotice}</span>
          </div>
          {!scanning && actionNotice && (
            <button
              type="button"
              onClick={() => setActionNotice(null)}
              aria-label="Dismiss notice"
              className="p-1 text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 rounded-md shrink-0"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          )}
        </div>
      )}

      {/* 4-Column Protection Posture KPI Strip */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="cadence-card-interactive rounded-xl p-5">
          <div className="flex items-center justify-between text-xs text-slate-600 dark:text-slate-300 mb-2">
            <span className="font-medium">{t.security.protectionStatus}</span>
            <span
              className={`w-7 h-7 rounded-lg flex items-center justify-center shrink-0 ${
                audit?.overallStatus === 'at_risk'
                  ? 'bg-rose-500/12 dark:bg-rose-500/20 text-rose-600 dark:text-rose-400'
                  : audit?.overallStatus === 'attention'
                    ? 'bg-amber-500/12 dark:bg-amber-500/20 text-amber-600 dark:text-amber-400'
                    : 'bg-emerald-500/12 dark:bg-emerald-500/20 text-emerald-600 dark:text-emerald-400'
              }`}
            >
              <ShieldCheck className="w-3.5 h-3.5" />
            </span>
          </div>
          <div className={`text-2xl font-semibold font-display ${postureTone}`}>{postureText}</div>
          <div className="mt-2.5 h-1.5 w-full rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
            <div
              className={`h-full rounded-full transition-all duration-300 ${
                audit?.overallStatus === 'at_risk'
                  ? 'bg-gradient-to-r from-rose-500 to-red-500'
                  : audit?.overallStatus === 'attention'
                    ? 'bg-gradient-to-r from-amber-500 to-orange-400'
                    : 'bg-gradient-to-r from-emerald-500 to-teal-400'
              }`}
              style={{
                width: `${audit && audit.totalChecks > 0 ? Math.round((audit.passedChecks / audit.totalChecks) * 100) : 100}%`,
              }}
            />
          </div>
          <div className="mt-2 text-xs font-mono tabular-nums text-slate-500 dark:text-slate-400">
            {audit
              ? `${audit.passedChecks} / ${audit.totalChecks} ${t.security.nominalStatus}`
              : t.security.scanning}
          </div>
        </div>

        <div className="cadence-card-interactive rounded-xl p-5">
          <div className="flex items-center justify-between text-xs text-slate-600 dark:text-slate-300 mb-2">
            <span className="font-medium">{t.security.smartProtections}</span>
            <span className="w-7 h-7 rounded-lg bg-blue-500/12 dark:bg-blue-500/20 text-blue-600 dark:text-blue-400 flex items-center justify-center shrink-0">
              <Lock className="w-3.5 h-3.5" />
            </span>
          </div>
          <div className="text-2xl font-semibold font-mono tabular-nums text-slate-900 dark:text-slate-100">
            {activeSafeguardsCount} / 5
          </div>
          <div className="mt-2.5 grid grid-cols-5 gap-1.5" aria-hidden="true">
            {[0, 1, 2, 3, 4].map((idx) => (
              <span
                key={idx}
                className={`h-1.5 rounded-full transition-colors ${
                  idx < activeSafeguardsCount
                    ? 'bg-gradient-to-r from-emerald-500 to-teal-400'
                    : 'bg-slate-200 dark:bg-slate-800'
                }`}
              />
            ))}
          </div>
          <div className="mt-2 text-xs text-slate-500 dark:text-slate-400">
            {userSignedIn ? 'Account isolation, headers & telemetry guard' : 'Transport & HTTP header guard active'}
          </div>
        </div>

        <div className="cadence-card-interactive rounded-xl p-5">
          <div className="flex items-center justify-between text-xs text-slate-600 dark:text-slate-300 mb-2">
            <span className="font-medium">{t.security.sessionHygiene}</span>
            <span className="w-7 h-7 rounded-lg bg-cyan-500/12 dark:bg-cyan-500/20 text-cyan-600 dark:text-cyan-400 flex items-center justify-center shrink-0">
              <KeyRound className="w-3.5 h-3.5" />
            </span>
          </div>
          <div className="text-2xl font-semibold font-mono tabular-nums text-slate-900 dark:text-slate-100">
            {userSignedIn ? `${activeDevices.length} ${activeDevices.length === 1 ? 'Device' : 'Devices'}` : t.activity.signedOut}
          </div>
          <div className="mt-2.5 text-xs text-slate-500 dark:text-slate-400 font-mono tabular-nums">
            {userSignedIn
              ? staleDevices.length > 0
                ? `${staleDevices.length} inactive awaiting cleanup`
                : 'All active sessions are healthy'
              : 'Sign in to audit synced devices'}
          </div>
        </div>

        <div className="cadence-card-interactive rounded-xl p-5">
          <div className="flex items-center justify-between text-xs text-slate-600 dark:text-slate-300 mb-2">
            <span className="font-medium">{t.security.latestAudit}</span>
            <span className="w-7 h-7 rounded-lg bg-violet-500/12 dark:bg-violet-500/20 text-violet-600 dark:text-violet-400 flex items-center justify-center shrink-0">
              <Activity className="w-3.5 h-3.5" />
            </span>
          </div>
          <div className="text-2xl font-semibold font-mono tabular-nums text-slate-900 dark:text-slate-100">
            {audit ? formatTimeClock(audit.scannedAt) : '--'}
          </div>
          <div className="mt-2.5 text-xs text-slate-500 dark:text-slate-400 truncate">
            {latestSyncedScan
              ? `${formatRelativeTime(latestSyncedScan.createdAt, nowMs)} · ${latestSyncedScan.deviceName}`
              : audit
                ? `${formatRelativeTime(new Date(audit.scannedAt), nowMs)} · Live posture`
                : 'Initializing audit'}
          </div>
        </div>
      </div>

      {/* Smart Protection Safeguards + Browser Sensor Permissions */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        <section className="lg:col-span-2 cadence-card rounded-xl overflow-hidden">
          <div className="px-5 py-4 border-b border-slate-200/80 dark:border-slate-800/80 flex items-center justify-between gap-4">
            <div className="flex items-center gap-3">
              <span className="w-7 h-7 rounded-lg bg-emerald-500/12 dark:bg-emerald-500/20 text-emerald-600 dark:text-emerald-400 flex items-center justify-center shrink-0">
                <ShieldCheck className="w-3.5 h-3.5" />
              </span>
              <div>
                <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100 font-display">
                  {t.security.smartSafeguardsTitle}
                </h2>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                  {t.security.smartSafeguardsDesc}
                </p>
              </div>
            </div>
          </div>

          <div className="divide-y divide-slate-100/90 dark:divide-slate-800/80">
            {/* Safeguard 1: Owner-Isolated Cloud Sync */}
            <div className="px-5 py-4 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
              <div className="min-w-0">
                <div className="flex items-center gap-2">
                  <span className="text-sm font-medium text-slate-900 dark:text-slate-100">
                    Zero-Trust Firestore Owner Isolation
                  </span>
                  <span
                    className={`text-xs font-medium ${
                      userSignedIn && emailVerified
                        ? 'text-emerald-600 dark:text-emerald-400'
                        : 'text-amber-600 dark:text-amber-400'
                    }`}
                  >
                    {userSignedIn && emailVerified ? 'Enforced' : 'Sign-in required'}
                  </span>
                </div>
                <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                  Tasks, device sessions, and scan audits are isolated per verified Google account UID with server-timestamp validation.
                </p>
              </div>
              {!userSignedIn && (
                <button
                  type="button"
                  onClick={() => void onSignIn()}
                  className="cadence-btn-primary px-3.5 py-2 min-h-[36px] text-xs font-medium rounded-lg whitespace-nowrap shrink-0 shadow-xs"
                >
                  {t.nav.signInGoogle}
                </button>
              )}
            </div>

            {/* Safeguard 2: Resource Anomaly Shield */}
            <div className="px-5 py-4 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
              <div className="min-w-0">
                <div className="flex items-center gap-2">
                  <span className="text-sm font-medium text-slate-900 dark:text-slate-100">
                    Host Resource Anomaly Shield
                  </span>
                  <span
                    className={`text-xs font-medium ${
                      telemetryAlert
                        ? 'text-amber-600 dark:text-amber-400'
                        : 'text-emerald-600 dark:text-emerald-400'
                    }`}
                  >
                    {telemetryAlert ? t.security.attentionStatus : t.security.nominalStatus}
                  </span>
                </div>
                <p className="mt-1 text-xs text-slate-500 dark:text-slate-400 font-mono tabular-nums">
                  {snapshot
                    ? `Live CPU ${cpuPct.toFixed(1)}% (limit ${thresholds.cpuWarning}%) · RAM ${memPct.toFixed(1)}% (limit ${thresholds.memWarning}%)`
                    : 'Waiting for server telemetry stream...'}
                </p>
              </div>
              <button
                type="button"
                onClick={onOpenSystemMonitor}
                className="px-3.5 py-2 min-h-[36px] text-xs font-medium text-slate-700 dark:text-slate-200 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 rounded-lg transition-colors whitespace-nowrap shrink-0"
              >
                {t.security.openTelemetry}
              </button>
            </div>

            {/* Safeguard 3: Stale Session Hygiene */}
            <div className="px-5 py-4 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
              <div className="min-w-0">
                <div className="flex items-center gap-2">
                  <span className="text-sm font-medium text-slate-900 dark:text-slate-100">
                    Stale &amp; Offline Device Guard
                  </span>
                  <span
                    className={`text-xs font-medium font-mono tabular-nums ${
                      staleDevices.length > 0
                        ? 'text-amber-600 dark:text-amber-400'
                        : 'text-emerald-600 dark:text-emerald-400'
                    }`}
                  >
                    {staleDevices.length > 0 ? `${staleDevices.length} inactive` : 'Clean'}
                  </span>
                </div>
                <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                  {staleDevices.length > 0
                    ? 'Revoke offline or idle device sessions older than 24 hours from your account sync list.'
                    : 'Only active, recently verified sessions are currently registered.'}
                </p>
              </div>
              {staleDevices.length > 0 && (
                <button
                  type="button"
                  onClick={() => void handleRevokeStale()}
                  disabled={revokingStale}
                  className="px-3.5 py-2 min-h-[36px] text-xs font-medium text-amber-800 dark:text-amber-200 bg-amber-50 dark:bg-amber-950/60 border border-amber-200 dark:border-amber-800 hover:bg-amber-100 dark:hover:bg-amber-900/60 rounded-lg transition-colors whitespace-nowrap shrink-0"
                >
                  {revokingStale ? 'Revoking...' : `Revoke ${staleDevices.length} Stale`}
                </button>
              )}
            </div>

            {/* Safeguard 4: Local Storage Draft Hygiene */}
            <div className="px-5 py-4 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
              <div className="min-w-0">
                <div className="flex items-center gap-2">
                  <span className="text-sm font-medium text-slate-900 dark:text-slate-100">
                    Local Draft Privacy Hygiene
                  </span>
                  <span className="text-xs font-mono tabular-nums text-slate-500 dark:text-slate-400">
                    {draftCount} cached {draftCount === 1 ? 'draft' : 'drafts'}
                  </span>
                </div>
                <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                  Clears unsaved task drafts persisted in unencrypted browser localStorage on shared computers.
                </p>
              </div>
              {draftCount > 0 && (
                <button
                  type="button"
                  onClick={handleClearDrafts}
                  className="px-3.5 py-2 min-h-[36px] text-xs font-medium text-slate-700 dark:text-slate-200 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 rounded-lg transition-colors whitespace-nowrap shrink-0"
                >
                  {t.security.clearCachedDrafts}
                </button>
              )}
            </div>

            {/* Safeguard 5: HTTP Security Headers & Origin Policy */}
            <div className="px-5 py-4 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
              <div className="min-w-0">
                <div className="flex items-center gap-2">
                  <span className="text-sm font-medium text-slate-900 dark:text-slate-100">
                    {t.security.httpPolicyTitle}
                  </span>
                  <span
                    className={`text-xs font-medium ${
                      httpPolicyActive
                        ? 'text-emerald-600 dark:text-emerald-400'
                        : 'text-amber-600 dark:text-amber-400'
                    }`}
                  >
                    {httpPolicyActive ? 'Enforced' : audit ? t.security.attentionStatus : t.security.scanning}
                  </span>
                </div>
                <p className="mt-1 text-xs text-slate-500 dark:text-slate-400 font-mono">
                  {audit?.httpHeaders
                    ? `${audit.httpHeaders.nosniff ? 'nosniff' : 'mime-unrestricted'} · Referrer-Policy (${audit.httpHeaders.referrerPolicy ?? 'unset'}) · Permissions-Policy · CORP (${audit.httpHeaders.corp ?? 'unset'})`
                    : t.security.httpPolicyDesc}
                </p>
              </div>
            </div>
          </div>
        </section>

        {/* Browser Sensor & Permission Posture */}
        <section className="cadence-card rounded-xl overflow-hidden">
          <div className="px-5 py-4 border-b border-slate-200/80 dark:border-slate-800/80 flex items-center gap-2.5">
            <span className="w-7 h-7 rounded-lg bg-amber-500/12 dark:bg-amber-500/20 text-amber-600 dark:text-amber-400 flex items-center justify-center shrink-0">
              <Lock className="w-3.5 h-3.5" />
            </span>
            <div>
              <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100 font-display">
                {t.security.browserPermissionsTitle}
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                {t.security.browserPermissionsDesc}
              </p>
            </div>
          </div>
          <div className="divide-y divide-slate-100/90 dark:divide-slate-800/80 text-sm">
            {(audit?.permissions ?? []).length === 0 ? (
              <div className="px-5 py-6 text-xs text-slate-500 dark:text-slate-400">
                Querying browser permission states...
              </div>
            ) : (
              audit!.permissions.map((perm) => {
                const display = getPermissionStateDisplay(perm.state, t);
                return (
                  <div key={perm.name} className="px-5 py-3 flex items-center justify-between gap-4">
                    <span className="text-slate-700 dark:text-slate-300">{perm.label}</span>
                    <span className={`text-xs font-mono font-medium ${display.textClass}`}>
                      {display.label}
                    </span>
                  </div>
                );
              })
            )}
          </div>
        </section>
      </div>

      {/* Detailed Diagnostic Checks */}
      <section className="cadence-card rounded-xl overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-200/80 dark:border-slate-800/80 flex flex-col md:flex-row md:items-center md:justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <span className="w-7 h-7 rounded-lg bg-cyan-500/12 dark:bg-cyan-500/20 text-cyan-600 dark:text-cyan-400 flex items-center justify-center shrink-0">
              <Activity className="w-3.5 h-3.5" />
            </span>
            <div>
              <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100 font-display">
                {t.security.diagnosticChecksTitle}
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                {t.security.diagnosticChecksDesc}
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {/* Scope Filter */}
            <div
              role="group"
              aria-label="Filter findings by scope"
              className="inline-flex items-center bg-slate-100 dark:bg-slate-800 rounded-lg p-1"
            >
              {(
                [
                  { id: 'all', label: t.security.allScopes },
                  { id: 'device', label: t.security.deviceScope },
                  { id: 'host', label: t.security.hostScope },
                ] as const
              ).map((item) => (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setScopeFilter(item.id)}
                  className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                    scopeFilter === item.id
                      ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-xs'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
                  }`}
                >
                  {item.label}
                </button>
              ))}
            </div>

            {/* Status Filter */}
            <div
              role="group"
              aria-label="Filter findings by status"
              className="inline-flex items-center bg-slate-100 dark:bg-slate-800 rounded-lg p-1"
            >
              {(
                [
                  { id: 'all', label: t.security.allStatus },
                  { id: 'issues', label: t.security.attentionStatus },
                  { id: 'passed', label: t.security.nominalStatus },
                ] as const
              ).map((item) => (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setFindingsFilter(item.id)}
                  className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                    findingsFilter === item.id
                      ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-xs'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
                  }`}
                >
                  {item.label}
                </button>
              ))}
            </div>
          </div>
        </div>

        {!audit ? (
          <div className="px-5 py-8 text-center text-xs text-slate-500 dark:text-slate-400">
            {t.security.scanning}
          </div>
        ) : filteredChecks.length === 0 ? (
          <div className="px-5 py-8 text-center text-xs text-slate-500 dark:text-slate-400">
            No security checks match the selected filter.
          </div>
        ) : (
          <div className="divide-y divide-slate-100 dark:divide-slate-800">
            {filteredChecks.map((check) => {
              const st = getStatusDisplay(check.status, t);
              const StatusIcon = st.Icon;
              return (
                <div
                  key={check.id}
                  className="px-5 py-3.5 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2"
                >
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-sm font-medium text-slate-900 dark:text-slate-100">
                        {check.title}
                      </span>
                      <span className="text-xs text-slate-500 dark:text-slate-400">
                        {check.scope === 'device' ? t.security.deviceScope : t.security.hostScope} · {check.category}
                      </span>
                    </div>
                    <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">{check.detail}</p>
                  </div>
                  <div className={`inline-flex items-center gap-1.5 text-xs font-medium shrink-0 ${st.textClass}`}>
                    <StatusIcon className="w-3.5 h-3.5" />
                    <span>{st.label}</span>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>

      {/* Cross-Device Security Scan History */}
      <section className="cadence-card rounded-xl overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-200/80 dark:border-slate-800/80 flex items-center justify-between gap-4">
          <div className="flex items-center gap-2.5">
            <span className="w-7 h-7 rounded-lg bg-violet-500/12 dark:bg-violet-500/20 text-violet-600 dark:text-violet-400 flex items-center justify-center shrink-0">
              <KeyRound className="w-3.5 h-3.5" />
            </span>
            <div>
              <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100 font-display">
                {t.security.auditHistoryTitle}
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                {t.security.auditHistoryDesc}
              </p>
            </div>
          </div>
          {userSignedIn && (
            <span className="text-xs font-mono tabular-nums text-slate-500 dark:text-slate-400 shrink-0">
              {securityScans.length}
            </span>
          )}
        </div>

        {!userSignedIn ? (
          <div className="px-6 py-10 text-center">
            <p className="text-sm font-medium text-slate-900 dark:text-slate-100">
              {t.security.signInHistoryTitle}
            </p>
            <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
              {t.security.signInHistoryDesc}
            </p>
            <button
              type="button"
              onClick={() => void onSignIn()}
              className="cadence-btn-primary mt-4 px-4 py-2 min-h-[40px] text-xs font-medium rounded-lg whitespace-nowrap shadow-xs"
            >
              {t.nav.signInGoogle}
            </button>
          </div>
        ) : securityScans.length === 0 ? (
          <div className="px-6 py-8 text-center text-xs text-slate-500 dark:text-slate-400">
            {t.security.noSavedScans}
          </div>
        ) : (
          <ul className="divide-y divide-slate-100 dark:divide-slate-800">
            {securityScans.slice(0, 12).map((scan) => {
              const toneClass =
                scan.overallStatus === 'at_risk'
                  ? 'text-red-600 dark:text-red-400'
                  : scan.overallStatus === 'attention'
                    ? 'text-amber-600 dark:text-amber-400'
                    : 'text-emerald-600 dark:text-emerald-400';
              const statusLabel =
                scan.overallStatus === 'at_risk'
                  ? t.security.actionRequired
                  : scan.overallStatus === 'attention'
                    ? t.security.attentionStatus
                    : t.security.protected;

              return (
                <li key={scan.id} className="px-5 py-3.5 flex items-center justify-between gap-4">
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2 text-xs">
                      <span className={`font-semibold ${toneClass}`}>{statusLabel}</span>
                      <span aria-hidden="true" className="text-slate-300 dark:text-slate-700">·</span>
                      <span className="font-medium text-slate-900 dark:text-slate-100">{scan.deviceName}</span>
                      <span aria-hidden="true" className="text-slate-300 dark:text-slate-700">·</span>
                      <span className="font-mono tabular-nums text-slate-500 dark:text-slate-400">
                        {scan.passedChecks}/{scan.totalChecks} nominal
                      </span>
                      <span aria-hidden="true" className="text-slate-300 dark:text-slate-700">·</span>
                      <span className="font-mono tabular-nums text-slate-500 dark:text-slate-400">
                        {formatRelativeTime(scan.createdAt, nowMs)}
                      </span>
                    </div>
                    <p className="mt-1 text-xs text-slate-500 dark:text-slate-400 truncate">{scan.summary}</p>
                  </div>

                  <button
                    type="button"
                    onClick={() => void onDeleteScan(scan.id)}
                    aria-label={`Delete scan record from ${scan.deviceName}`}
                    className="p-2 text-slate-400 hover:text-red-600 dark:hover:text-red-400 hover:bg-slate-100 dark:hover:bg-slate-800 rounded-lg transition-colors shrink-0"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                </li>
              );
            })}
          </ul>
        )}
      </section>
    </div>
  );
};
