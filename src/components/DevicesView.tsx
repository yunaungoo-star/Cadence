import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  Check,
  ChevronDown,
  ChevronUp,
  Edit3,
  Laptop,
  Monitor,
  RefreshCw,
  Smartphone,
  Trash2,
  X,
} from 'lucide-react';
import { isAndroidDeviceMeta } from '@/src/lib/device';
import { formatBytes, formatRelativeTime, formatTimeClock } from '@/src/lib/formatters';
import { useLanguage } from '@/src/lib/i18n';
import { BLUEPRINT_LIMITS } from '@/src/lib/validation';
import type {
  ClientDeviceInfo,
  DeviceSession,
  SecurityScanReport,
  TaskItem,
} from '@/src/types/app';

interface DevicesViewProps {
  userSignedIn: boolean;
  userEmail?: string | null;
  authError?: string | null;
  devicesLoaded?: boolean;
  deviceSyncError?: string | null;
  devices: DeviceSession[];
  currentDeviceId: string;
  clientDevice: ClientDeviceInfo;
  tasks?: TaskItem[];
  securityScans?: SecurityScanReport[];
  onSignIn: () => Promise<void>;
  onRenameDevice: (name: string) => Promise<void>;
  onRefreshHeartbeat?: () => Promise<void>;
  onRemoveDevice: (deviceId: string) => Promise<void>;
}

type DevicePresence = 'online' | 'idle' | 'offline';
type DeviceFilter = 'all' | 'online' | 'inactive';

const HEARTBEAT_INTERVAL_SEC = 30;
const STALE_THRESHOLD_MS = 90_000;

function getDeviceIcon(platform: string, browser = '', deviceName = '') {
  if (isAndroidDeviceMeta(platform, browser, deviceName) || /iOS|iPhone|iPad|Mobile/i.test(platform)) {
    return Smartphone;
  }
  if (/macOS|Windows|Linux/i.test(platform)) return Laptop;
  return Monitor;
}

function formatRuntimeSummary(browser: string, platform: string): string {
  const cleanBrowser = browser.trim();
  const cleanPlatform = platform.trim();
  if (!cleanBrowser) return cleanPlatform || 'Unknown';
  if (!cleanPlatform) return cleanBrowser;
  if (/^(?:Android App|Android Client|Native App|Cadence Android)$/i.test(cleanBrowser) || /Android/i.test(cleanBrowser)) {
    return `${cleanBrowser} · ${cleanPlatform}`;
  }
  return `${cleanBrowser} on ${cleanPlatform}`;
}

function getEffectivePresence(
  device: DeviceSession,
  isCurrent: boolean,
  clientOnline: boolean,
  nowMs: number
): DevicePresence {
  if (isCurrent) {
    return clientOnline ? 'online' : 'offline';
  }
  if (!device.isOnline) return 'offline';
  if (!device.lastActiveAt) return 'idle';
  const ageMs = nowMs - device.lastActiveAt.getTime();
  return ageMs <= STALE_THRESHOLD_MS ? 'online' : 'idle';
}

export const DevicesView: React.FC<DevicesViewProps> = ({
  userSignedIn,
  userEmail = null,
  authError = null,
  devicesLoaded = true,
  deviceSyncError = null,
  devices,
  currentDeviceId,
  clientDevice,
  tasks = [],
  securityScans = [],
  onSignIn,
  onRenameDevice,
  onRefreshHeartbeat,
  onRemoveDevice,
}) => {
  const { t } = useLanguage();
  const [nowMs, setNowMs] = useState<number>(() => Date.now());
  const [filter, setFilter] = useState<DeviceFilter>('all');
  const [toggledDetails, setToggledDetails] = useState<Record<string, boolean>>({});
  const [editingName, setEditingName] = useState(false);
  const [nameInput, setNameInput] = useState(clientDevice.deviceName);
  const [actionError, setActionError] = useState<string | null>(null);
  const [savedNotice, setSavedNotice] = useState(false);
  const [syncingHeartbeat, setSyncingHeartbeat] = useState(false);
  const [confirmRemoveId, setConfirmRemoveId] = useState<string | null>(null);
  const [removingId, setRemovingId] = useState<string | null>(null);

  useEffect(() => {
    const id = window.setInterval(() => setNowMs(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, []);

  useEffect(() => {
    setNameInput(clientDevice.deviceName);
  }, [clientDevice.deviceName]);

  const handleRenameSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setActionError(null);
    try {
      await onRenameDevice(nameInput);
      setEditingName(false);
      setSavedNotice(true);
      window.setTimeout(() => setSavedNotice(false), 2000);
    } catch (error) {
      setActionError(error instanceof Error ? error.message : 'Unable to rename device.');
    }
  };

  const handleRefreshHeartbeat = async () => {
    if (!onRefreshHeartbeat || syncingHeartbeat) return;
    setSyncingHeartbeat(true);
    setActionError(null);
    try {
      await onRefreshHeartbeat();
      setNowMs(Date.now());
    } catch (error) {
      setActionError(error instanceof Error ? error.message : 'Unable to refresh heartbeat.');
    } finally {
      window.setTimeout(() => setSyncingHeartbeat(false), 300);
    }
  };

  const handleConfirmRemove = async (deviceId: string) => {
    setRemovingId(deviceId);
    setActionError(null);
    try {
      await onRemoveDevice(deviceId);
      setConfirmRemoveId(null);
    } catch (error) {
      setActionError(error instanceof Error ? error.message : 'Unable to remove device.');
    } finally {
      setRemovingId(null);
    }
  };

  const tasksByDeviceName = useMemo(() => {
    const map = new Map<string, { count: number; latestTask: TaskItem | null }>();
    for (const task of tasks) {
      const key = task.updatedByDevice;
      const existing = map.get(key);
      if (!existing) {
        map.set(key, { count: 1, latestTask: task });
      } else {
        existing.count += 1;
        const currentLatestMs = existing.latestTask?.updatedAt?.getTime() ?? 0;
        const nextMs = task.updatedAt?.getTime() ?? 0;
        if (nextMs > currentLatestMs) {
          existing.latestTask = task;
        }
      }
    }
    return map;
  }, [tasks]);

  const latestScanByDeviceId = useMemo(() => {
    const map = new Map<string, SecurityScanReport>();
    for (const scan of securityScans) {
      if (!scan.deviceId) continue;
      const existing = map.get(scan.deviceId);
      const existingMs = existing?.createdAt?.getTime() ?? 0;
      const nextMs = scan.createdAt?.getTime() ?? 0;
      if (!existing || nextMs > existingMs) {
        map.set(scan.deviceId, scan);
      }
    }
    return map;
  }, [securityScans]);

  const deviceEntries = useMemo(() => {
    return devices
      .map((device) => {
        const isCurrent = device.id === currentDeviceId;
        const presence = getEffectivePresence(device, isCurrent, clientDevice.online, nowMs);
        return { device, isCurrent, presence };
      })
      .sort((a, b) => {
        if (a.isCurrent !== b.isCurrent) return a.isCurrent ? -1 : 1;
        const rank: Record<DevicePresence, number> = { online: 3, idle: 2, offline: 1 };
        if (rank[b.presence] !== rank[a.presence]) return rank[b.presence] - rank[a.presence];
        const ta = a.device.lastActiveAt ? a.device.lastActiveAt.getTime() : 0;
        const tb = b.device.lastActiveAt ? b.device.lastActiveAt.getTime() : 0;
        return tb - ta;
      });
  }, [devices, currentDeviceId, clientDevice.online, nowMs]);

  const counts = useMemo(() => {
    let online = 0;
    let idle = 0;
    let offline = 0;
    for (const entry of deviceEntries) {
      if (entry.presence === 'online') online++;
      else if (entry.presence === 'idle') idle++;
      else offline++;
    }
    return {
      total: deviceEntries.length,
      online,
      idle,
      offline,
      inactive: idle + offline,
    };
  }, [deviceEntries]);

  const filteredEntries = useMemo(() => {
    if (filter === 'online') return deviceEntries.filter((e) => e.presence === 'online');
    if (filter === 'inactive') return deviceEntries.filter((e) => e.presence !== 'online');
    return deviceEntries;
  }, [deviceEntries, filter]);

  const currentRegistered = deviceEntries.find((e) => e.isCurrent)?.device ?? null;
  const nextHeartbeatSec = useMemo(() => {
    if (!currentRegistered?.lastActiveAt || !clientDevice.online) return null;
    const elapsed = Math.max(0, Math.floor((nowMs - currentRegistered.lastActiveAt.getTime()) / 1000));
    const rem = HEARTBEAT_INTERVAL_SEC - (elapsed % HEARTBEAT_INTERVAL_SEC);
    return rem === HEARTBEAT_INTERVAL_SEC && elapsed > 0 ? 0 : rem;
  }, [currentRegistered, clientDevice.online, nowMs]);

  const jsHeapPercent =
    clientDevice.jsHeapUsedBytes !== null &&
    clientDevice.jsHeapLimitBytes !== null &&
    clientDevice.jsHeapLimitBytes > 0
      ? Math.min(100, (clientDevice.jsHeapUsedBytes / clientDevice.jsHeapLimitBytes) * 100)
      : null;

  const renderRenameControls = () =>
    editingName ? (
      <form onSubmit={handleRenameSubmit} className="flex items-center gap-2 shrink-0">
        <input
          type="text"
          maxLength={BLUEPRINT_LIMITS.DEVICE_NAME_MAX_LEN}
          value={nameInput}
          onChange={(e) => setNameInput(e.target.value)}
          aria-label="Current device name"
          autoFocus
          className="w-44 sm:w-52 px-3 py-1.5 min-h-[34px] text-xs bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100 border border-slate-200 dark:border-slate-700 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600"
        />
        <button
          type="submit"
          className="cadence-btn-primary inline-flex items-center gap-1 px-3 py-1.5 min-h-[34px] text-xs font-medium rounded-lg whitespace-nowrap shadow-xs"
        >
          <Check className="w-3.5 h-3.5" />
          <span>{t.devices.saved === 'Saved' ? 'Save' : t.editor.saveChanges}</span>
        </button>
        <button
          type="button"
          onClick={() => {
            setNameInput(clientDevice.deviceName);
            setEditingName(false);
          }}
          aria-label={t.tasks.cancelBtn}
          className="p-1.5 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 rounded-lg transition-colors"
        >
          <X className="w-4 h-4" />
        </button>
      </form>
    ) : (
      <button
        type="button"
        onClick={() => setEditingName(true)}
        className="inline-flex items-center gap-1.5 px-3 py-1.5 min-h-[34px] text-xs font-medium text-slate-700 dark:text-slate-200 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 rounded-lg transition-colors whitespace-nowrap shrink-0"
      >
        {savedNotice ? (
          <>
            <Check className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
            <span className="text-emerald-600 dark:text-emerald-400">{t.devices.saved}</span>
          </>
        ) : (
          <>
            <Edit3 className="w-3.5 h-3.5" />
            <span>{t.devices.renameDevice}</span>
          </>
        )}
      </button>
    );

  const CurrentIcon = getDeviceIcon(clientDevice.platform, clientDevice.browser, clientDevice.deviceName);

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-end sm:justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold font-display tracking-tight cadence-heading-embossed">
            {t.devices.title}
          </h1>
          <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">
            {t.devices.subtitle}
          </p>
        </div>

        {userSignedIn && onRefreshHeartbeat && (
          <button
            type="button"
            onClick={() => void handleRefreshHeartbeat()}
            disabled={syncingHeartbeat || !clientDevice.online}
            className="cadence-card inline-flex items-center gap-1.5 px-3.5 py-2 min-h-[38px] text-xs font-medium text-slate-700 dark:text-slate-200 hover:border-cyan-300 dark:hover:border-cyan-700 disabled:opacity-50 rounded-lg transition-colors whitespace-nowrap shrink-0 self-start sm:self-auto"
          >
            <RefreshCw className={`w-3.5 h-3.5 text-cyan-600 dark:text-cyan-400 ${syncingHeartbeat ? 'animate-spin' : ''}`} />
            <span>{syncingHeartbeat ? t.devices.syncingHeartbeat : t.devices.syncNow}</span>
          </button>
        )}
      </div>

      {actionError && (
        <div
          role="alert"
          className="px-4 py-3 rounded-xl bg-red-50 dark:bg-red-950/35 border border-red-200 dark:border-red-900/60 flex items-center justify-between gap-3 text-xs text-red-700 dark:text-red-300"
        >
          <span>{actionError}</span>
          <button
            type="button"
            onClick={() => setActionError(null)}
            aria-label="Dismiss error"
            className="p-1 text-red-600 dark:text-red-400 hover:bg-red-100 dark:hover:bg-red-900/40 rounded-md shrink-0"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      <section className="cadence-card rounded-xl overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-200/80 dark:border-slate-800/80 flex flex-col md:flex-row md:items-center md:justify-between gap-3">
          <div className="flex items-start gap-2.5">
            <span className="w-7 h-7 rounded-lg bg-cyan-500/12 dark:bg-cyan-500/20 text-cyan-600 dark:text-cyan-400 flex items-center justify-center shrink-0 mt-0.5">
              <Laptop className="w-3.5 h-3.5" />
            </span>
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100 font-display">
                  {t.devices.accountSyncSessions}
                </h2>
                {userSignedIn && userEmail && (
                  <span className="text-[11px] font-mono text-slate-500 dark:text-slate-400">
                    ({userEmail})
                  </span>
                )}
              </div>
            {userSignedIn && (
              <div className="mt-0.5 flex flex-wrap items-center gap-2 text-xs font-mono tabular-nums text-slate-500 dark:text-slate-400">
                <span>
                  {counts.total} {t.devices.registeredSuffix}
                </span>
                <span aria-hidden="true">·</span>
                <span className="text-emerald-600 dark:text-emerald-400">
                  {counts.online} {t.devices.online}
                </span>
                {counts.idle > 0 && (
                  <>
                    <span aria-hidden="true">·</span>
                    <span className="text-amber-600 dark:text-amber-400">
                      {counts.idle} {t.devices.idle}
                    </span>
                  </>
                )}
                {counts.offline > 0 && (
                  <>
                    <span aria-hidden="true">·</span>
                    <span>
                      {counts.offline} {t.devices.offline}
                    </span>
                  </>
                )}
                {nextHeartbeatSec !== null && (
                  <>
                    <span aria-hidden="true">·</span>
                    <span>
                      {t.devices.nextHeartbeatPrefix} {nextHeartbeatSec}s
                    </span>
                  </>
                )}
              </div>
            )}
            </div>
          </div>

          {userSignedIn && devices.length > 0 && (
            <div
              role="group"
              aria-label="Filter registered devices"
              className="inline-flex items-center p-1 bg-slate-100 dark:bg-slate-800 rounded-lg self-start md:self-auto"
            >
              {(
                [
                  { id: 'all', label: `${t.devices.filterAll} (${counts.total})` },
                  { id: 'online', label: `${t.devices.filterActive} (${counts.online})` },
                  { id: 'inactive', label: `${t.devices.filterIdleOffline} (${counts.inactive})` },
                ] as const
              ).map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setFilter(tab.id)}
                  className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                    filter === tab.id
                      ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-xs'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>
          )}
        </div>

        {!userSignedIn ? (
          <div>
            <div className="px-5 py-4 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4 border-b border-slate-100 dark:border-slate-800">
              <div className="flex items-start gap-3.5 min-w-0">
                <span className="w-9 h-9 rounded-xl bg-cyan-500/12 dark:bg-cyan-500/20 text-cyan-600 dark:text-cyan-400 flex items-center justify-center shrink-0">
                  <CurrentIcon className="w-4 h-4" />
                </span>
                <div className="min-w-0">
                  <div className="text-sm font-medium text-slate-900 dark:text-slate-100 truncate">
                    {clientDevice.deviceName}
                    <span className="ml-2 text-xs font-normal text-blue-700 dark:text-blue-400">
                      {t.devices.thisDeviceTag}
                    </span>
                  </div>
                  <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-slate-500 dark:text-slate-400 font-mono tabular-nums">
                    <span
                      className={`inline-flex items-center gap-1.5 ${
                        clientDevice.online ? 'text-emerald-600 dark:text-emerald-400' : 'text-red-600 dark:text-red-400'
                      }`}
                    >
                      {clientDevice.online && <span className="w-1.5 h-1.5 rounded-full bg-emerald-500" aria-hidden="true" />}
                      {clientDevice.online ? t.devices.online : t.devices.offline}
                    </span>
                    <span aria-hidden="true">·</span>
                    <span>
                      {formatRuntimeSummary(clientDevice.browser, clientDevice.platform)}
                    </span>
                    {clientDevice.cpuCores > 0 && (
                      <>
                        <span aria-hidden="true">·</span>
                        <span>{clientDevice.cpuCores} cores</span>
                      </>
                    )}
                    {clientDevice.memoryGB > 0 && (
                      <>
                        <span aria-hidden="true">·</span>
                        <span>{clientDevice.memoryGB} GB RAM</span>
                      </>
                    )}
                    <span aria-hidden="true">·</span>
                    <span>
                      {clientDevice.viewport} @{clientDevice.pixelRatio}x
                    </span>
                    {clientDevice.connectionType && (
                      <>
                        <span aria-hidden="true">·</span>
                        <span>
                          {clientDevice.connectionType}
                          {clientDevice.rttMs !== null ? ` (${clientDevice.rttMs}ms)` : ''}
                        </span>
                      </>
                    )}
                    {clientDevice.jsHeapUsedBytes !== null && (
                      <>
                        <span aria-hidden="true">·</span>
                        <span>JS Heap {formatBytes(clientDevice.jsHeapUsedBytes)}</span>
                      </>
                    )}
                  </div>
                </div>
              </div>
              {renderRenameControls()}
            </div>

            <div className="px-6 py-10 text-center">
              {authError && (
                <div
                  role="alert"
                  className="mx-auto mb-5 max-w-md px-3.5 py-2.5 rounded-lg bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800 text-xs text-amber-800 dark:text-amber-200 flex items-start gap-2 text-left"
                >
                  <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-amber-600 dark:text-amber-400" />
                  <span>{authError}</span>
                </div>
              )}
              <p className="text-sm font-medium text-slate-900 dark:text-slate-100">
                {t.devices.signInPrompt}
              </p>
              <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                {t.devices.signInDesc}
              </p>
              <button
                type="button"
                onClick={() => void onSignIn()}
                className="cadence-btn-primary mt-5 px-4 py-2 min-h-[40px] text-xs font-medium rounded-lg whitespace-nowrap shadow-xs"
              >
                {t.nav.signInGoogle}
              </button>
            </div>
          </div>
        ) : devices.length === 0 ? (
          <div className="px-6 py-10 text-center space-y-3">
            <p className="text-xs text-slate-500 dark:text-slate-400">
              {deviceSyncError || t.devices.registering}
            </p>
            {onRefreshHeartbeat && (
              <button
                type="button"
                onClick={() => void handleRefreshHeartbeat()}
                disabled={syncingHeartbeat || !clientDevice.online}
                className="cadence-btn-primary inline-flex items-center gap-1.5 px-3.5 py-2 min-h-[36px] text-xs font-medium rounded-lg disabled:opacity-50"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${syncingHeartbeat ? 'animate-spin' : ''}`} />
                <span>Register This Device</span>
              </button>
            )}
          </div>
        ) : filteredEntries.length === 0 ? (
          <div className="px-6 py-10 text-center text-xs text-slate-500 dark:text-slate-400">
            {t.devices.noMatchingDevices}
          </div>
        ) : (
          <div>
            {(deviceSyncError || (devicesLoaded && !currentRegistered)) && (
              <div className="px-5 py-3 bg-amber-50/80 dark:bg-amber-950/30 border-b border-amber-200/80 dark:border-amber-800/70 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 text-xs text-amber-800 dark:text-amber-200">
                <div className="flex items-center gap-2">
                  <AlertCircle className="w-4 h-4 shrink-0 text-amber-600 dark:text-amber-400" />
                  <span>
                    {deviceSyncError ||
                      `This browser session (${clientDevice.deviceName}) is not yet registered in cloud sync.`}
                  </span>
                </div>
                {onRefreshHeartbeat && (
                  <button
                    type="button"
                    onClick={() => void handleRefreshHeartbeat()}
                    disabled={syncingHeartbeat || !clientDevice.online}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 min-h-[32px] text-xs font-medium bg-amber-600 hover:bg-amber-700 text-white rounded-lg disabled:opacity-50 self-start sm:self-auto whitespace-nowrap"
                  >
                    <RefreshCw className={`w-3 h-3 ${syncingHeartbeat ? 'animate-spin' : ''}`} />
                    <span>Register This Device</span>
                  </button>
                )}
              </div>
            )}
            <ul className="divide-y divide-slate-100 dark:divide-slate-800">
            {filteredEntries.map(({ device, isCurrent, presence }) => {
              const browserDisplay = isCurrent ? clientDevice.browser : device.browser;
              const platformDisplay = isCurrent ? clientDevice.platform : device.platform;
              const coresDisplay = isCurrent ? clientDevice.cpuCores : device.cpuCores;
              const ramDisplay = isCurrent ? clientDevice.memoryGB : device.memoryGB;
              const isAndroid = isAndroidDeviceMeta(platformDisplay, browserDisplay, device.deviceName);
              const Icon = getDeviceIcon(platformDisplay, browserDisplay, device.deviceName);
              const isExpanded = toggledDetails[device.id] ?? isCurrent;
              const taskSummary = tasksByDeviceName.get(device.deviceName);
              const deviceScan = latestScanByDeviceId.get(device.id);

              const presenceText =
                presence === 'online'
                  ? t.devices.online
                  : presence === 'idle'
                    ? t.devices.idle
                    : t.devices.offline;

              const presenceClass =
                presence === 'online'
                  ? 'text-emerald-600 dark:text-emerald-400'
                  : presence === 'idle'
                    ? 'text-amber-600 dark:text-amber-400'
                    : 'text-slate-400 dark:text-slate-500';

              return (
                <li key={device.id} className="transition-colors">
                  <div className="px-5 py-4 flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
                    <div className="flex items-start gap-3.5 min-w-0">
                      <span
                        className={`w-9 h-9 rounded-xl flex items-center justify-center shrink-0 ${
                          isCurrent
                            ? 'bg-blue-500/14 dark:bg-blue-500/22 text-blue-600 dark:text-blue-400'
                            : presence === 'online'
                              ? 'bg-cyan-500/12 dark:bg-cyan-500/20 text-cyan-600 dark:text-cyan-400'
                              : 'bg-slate-200/70 dark:bg-slate-800 text-slate-500 dark:text-slate-400'
                        }`}
                      >
                        <Icon className="w-4 h-4" />
                      </span>
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-2 text-sm font-medium text-slate-900 dark:text-slate-100">
                          <span className="truncate">{device.deviceName}</span>
                          <span
                            className={`text-[11px] font-mono font-normal px-1.5 py-0.5 rounded-md border ${
                              isAndroid
                                ? 'bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 border-emerald-500/25'
                                : 'bg-slate-100 dark:bg-slate-800/80 text-slate-600 dark:text-slate-300 border-slate-200/80 dark:border-slate-700/80'
                            }`}
                          >
                            {platformDisplay}
                          </span>
                          {isCurrent && (
                            <span className="text-xs font-normal text-blue-700 dark:text-blue-400">
                              {t.devices.thisDeviceTag}
                            </span>
                          )}
                        </div>

                        <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-slate-500 dark:text-slate-400 font-mono tabular-nums">
                          <span className={`inline-flex items-center gap-1.5 font-medium ${presenceClass}`}>
                            {presence === 'online' && (
                              <span className="w-1.5 h-1.5 rounded-full bg-emerald-500" aria-hidden="true" />
                            )}
                            {presenceText}
                          </span>
                          <span aria-hidden="true">·</span>
                          <span>
                            {formatRuntimeSummary(browserDisplay, platformDisplay)}
                          </span>
                          {coresDisplay > 0 && (
                            <>
                              <span aria-hidden="true">·</span>
                              <span>{coresDisplay} cores</span>
                            </>
                          )}
                          {ramDisplay > 0 && (
                            <>
                              <span aria-hidden="true">·</span>
                              <span>{ramDisplay} GB RAM</span>
                            </>
                          )}
                          {isCurrent && clientDevice.jsHeapUsedBytes !== null && (
                            <>
                              <span aria-hidden="true">·</span>
                              <span>
                                Heap {formatBytes(clientDevice.jsHeapUsedBytes)}
                                {jsHeapPercent !== null ? ` (${jsHeapPercent.toFixed(0)}%)` : ''}
                              </span>
                            </>
                          )}
                          {taskSummary && (
                            <>
                              <span aria-hidden="true">·</span>
                              <span>
                                {taskSummary.count} {t.nav.tasks.toLowerCase()}
                              </span>
                            </>
                          )}
                          <span aria-hidden="true">·</span>
                          <span>
                            {t.devices.lastHeartbeatLabel}{' '}
                            {device.lastActiveAt
                              ? `${formatRelativeTime(device.lastActiveAt, nowMs)} (${formatTimeClock(device.lastActiveAt.getTime())})`
                              : 'Pending'}
                          </span>
                        </div>
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-2 shrink-0 self-end lg:self-center">
                      <button
                        type="button"
                        aria-expanded={isExpanded}
                        onClick={() =>
                          setToggledDetails((prev) => ({ ...prev, [device.id]: !isExpanded }))
                        }
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 min-h-[34px] text-xs font-medium text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-slate-100 hover:bg-slate-100 dark:hover:bg-slate-800 rounded-lg transition-colors whitespace-nowrap"
                      >
                        <span>{isExpanded ? t.devices.hideDetailsBtn : t.devices.detailsBtn}</span>
                        {isExpanded ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
                      </button>

                      {isCurrent ? (
                        renderRenameControls()
                      ) : confirmRemoveId === device.id ? (
                        <div className="flex items-center gap-1.5">
                          <button
                            type="button"
                            disabled={removingId === device.id}
                            onClick={() => void handleConfirmRemove(device.id)}
                            className="px-2.5 py-1.5 min-h-[34px] text-xs font-medium text-white bg-red-600 hover:bg-red-700 disabled:opacity-60 rounded-lg transition-colors whitespace-nowrap"
                          >
                            {t.devices.confirmRemove}
                          </button>
                          <button
                            type="button"
                            onClick={() => setConfirmRemoveId(null)}
                            className="px-2.5 py-1.5 min-h-[34px] text-xs text-slate-500 hover:text-slate-800 dark:hover:text-slate-200 rounded-lg transition-colors whitespace-nowrap"
                          >
                            {t.tasks.cancelBtn}
                          </button>
                        </div>
                      ) : (
                        <button
                          type="button"
                          onClick={() => setConfirmRemoveId(device.id)}
                          aria-label={`Remove ${device.deviceName}`}
                          className="p-2 text-slate-400 hover:text-red-600 dark:hover:text-red-400 hover:bg-slate-100 dark:hover:bg-slate-800 rounded-lg transition-colors shrink-0"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      )}
                    </div>
                  </div>

                  {/* Expanded Dynamic Precision Inspector */}
                  {isExpanded && (
                    <div className="px-5 py-4 border-t border-slate-100 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/40 grid grid-cols-1 md:grid-cols-3 gap-6 text-xs">
                      {/* Column 1: Hardware & Runtime */}
                      <div className="space-y-2">
                        <h3 className="font-semibold text-slate-900 dark:text-slate-100">
                          {t.devices.hardwareRuntime}
                        </h3>
                        <dl className="space-y-1.5">
                          <div className="flex items-center justify-between gap-2">
                            <dt className="text-slate-500 dark:text-slate-400">Client Runtime</dt>
                            <dd className="font-mono text-slate-900 dark:text-slate-100 text-right">
                              {browserDisplay} · {platformDisplay}
                            </dd>
                          </div>
                          <div className="flex items-center justify-between gap-2">
                            <dt className="text-slate-500 dark:text-slate-400">Compute Spec</dt>
                            <dd className="font-mono tabular-nums text-slate-900 dark:text-slate-100 text-right">
                              {coresDisplay > 0 ? `${coresDisplay} cores` : 'Cores N/A'}
                              {ramDisplay > 0 ? ` · ${ramDisplay} GB RAM` : ''}
                            </dd>
                          </div>
                          {isCurrent && (
                            <>
                              <div className="flex items-center justify-between gap-2">
                                <dt className="text-slate-500 dark:text-slate-400">Viewport &amp; TZ</dt>
                                <dd className="font-mono tabular-nums text-slate-900 dark:text-slate-100 text-right truncate">
                                  {clientDevice.viewport} @{clientDevice.pixelRatio}x · {clientDevice.timezone}
                                </dd>
                              </div>
                              {clientDevice.connectionType && (
                                <div className="flex items-center justify-between gap-2">
                                  <dt className="text-slate-500 dark:text-slate-400">Link Quality</dt>
                                  <dd className="font-mono tabular-nums text-slate-900 dark:text-slate-100 text-right">
                                    {clientDevice.connectionType}
                                    {clientDevice.downlinkMbps !== null ? ` · ${clientDevice.downlinkMbps} Mbps` : ''}
                                    {clientDevice.rttMs !== null ? ` · ${clientDevice.rttMs} ms` : ''}
                                  </dd>
                                </div>
                              )}
                              {clientDevice.jsHeapUsedBytes !== null && clientDevice.jsHeapLimitBytes !== null && (
                                <div className="pt-1 space-y-1">
                                  <div className="flex items-center justify-between gap-2">
                                    <dt className="text-slate-500 dark:text-slate-400">JS Heap</dt>
                                    <dd className="font-mono tabular-nums text-slate-900 dark:text-slate-100">
                                      {formatBytes(clientDevice.jsHeapUsedBytes)} / {formatBytes(clientDevice.jsHeapLimitBytes)}
                                    </dd>
                                  </div>
                                  <div className="h-2 w-full rounded-full bg-slate-200 dark:bg-slate-800 overflow-hidden">
                                    <div
                                      className="h-full rounded-full bg-gradient-to-r from-cyan-500 via-blue-500 to-indigo-500 transition-all duration-300"
                                      style={{ width: `${jsHeapPercent ?? 0}%` }}
                                    />
                                  </div>
                                </div>
                              )}
                            </>
                          )}
                        </dl>
                      </div>

                      {/* Column 2: Session & Sync Activity */}
                      <div className="space-y-2">
                        <h3 className="font-semibold text-slate-900 dark:text-slate-100">
                          {t.devices.sessionSync}
                        </h3>
                        <dl className="space-y-1.5">
                          <div className="flex items-center justify-between gap-2">
                            <dt className="text-slate-500 dark:text-slate-400">Session ID</dt>
                            <dd className="font-mono text-slate-700 dark:text-slate-300 truncate max-w-[180px]" title={device.id}>
                              {device.id}
                            </dd>
                          </div>
                          <div className="flex items-center justify-between gap-2">
                            <dt className="text-slate-500 dark:text-slate-400">{t.devices.registeredOnLabel}</dt>
                            <dd className="font-mono tabular-nums text-slate-900 dark:text-slate-100">
                              {device.createdAt
                                ? device.createdAt.toLocaleDateString(undefined, {
                                    month: 'short',
                                    day: 'numeric',
                                    year: 'numeric',
                                  })
                                : '--'}
                            </dd>
                          </div>
                          <div className="flex items-center justify-between gap-2">
                            <dt className="text-slate-500 dark:text-slate-400">{t.devices.lastHeartbeatLabel}</dt>
                            <dd className="font-mono tabular-nums text-slate-900 dark:text-slate-100">
                              {device.lastActiveAt
                                ? `${formatTimeClock(device.lastActiveAt.getTime())} · ${formatRelativeTime(device.lastActiveAt, nowMs)}`
                                : '--'}
                            </dd>
                          </div>
                          <div className="flex items-center justify-between gap-2">
                            <dt className="text-slate-500 dark:text-slate-400">{t.devices.tasksSyncedLabel}</dt>
                            <dd className="font-mono tabular-nums text-slate-900 dark:text-slate-100">
                              {taskSummary?.count ?? 0}
                            </dd>
                          </div>
                          {taskSummary?.latestTask && (
                            <div className="pt-0.5 text-[11px] text-slate-500 dark:text-slate-400 truncate">
                              Latest: <span className="text-slate-700 dark:text-slate-300">{taskSummary.latestTask.title}</span>
                            </div>
                          )}
                        </dl>
                      </div>

                      {/* Column 3: Security Posture */}
                      <div className="space-y-2">
                        <h3 className="font-semibold text-slate-900 dark:text-slate-100">
                          {t.devices.securityAudit}
                        </h3>
                        {deviceScan ? (
                          <dl className="space-y-1.5">
                            <div className="flex items-center justify-between gap-2">
                              <dt className="text-slate-500 dark:text-slate-400">Status</dt>
                              <dd
                                className={`font-medium ${
                                  deviceScan.overallStatus === 'at_risk'
                                    ? 'text-red-600 dark:text-red-400'
                                    : deviceScan.overallStatus === 'attention'
                                      ? 'text-amber-600 dark:text-amber-400'
                                      : 'text-emerald-600 dark:text-emerald-400'
                                }`}
                              >
                                {deviceScan.overallStatus === 'at_risk'
                                  ? t.security.actionRequired
                                  : deviceScan.overallStatus === 'attention'
                                    ? t.security.attentionNeeded
                                    : t.security.protected}
                              </dd>
                            </div>
                            <div className="flex items-center justify-between gap-2">
                              <dt className="text-slate-500 dark:text-slate-400">Checks</dt>
                              <dd className="font-mono tabular-nums text-slate-900 dark:text-slate-100">
                                {deviceScan.passedChecks} / {deviceScan.totalChecks} {t.security.nominalStatus}
                              </dd>
                            </div>
                            <div className="flex items-center justify-between gap-2">
                              <dt className="text-slate-500 dark:text-slate-400">Audited</dt>
                              <dd className="font-mono tabular-nums text-slate-900 dark:text-slate-100">
                                {formatRelativeTime(deviceScan.createdAt, nowMs)}
                              </dd>
                            </div>
                            <p className="pt-0.5 text-[11px] text-slate-500 dark:text-slate-400 line-clamp-2">
                              {deviceScan.summary}
                            </p>
                          </dl>
                        ) : (
                          <p className="text-slate-500 dark:text-slate-400 leading-relaxed">
                            {t.devices.notScanned}
                          </p>
                        )}
                      </div>
                    </div>
                  )}
                </li>
              );
            })}
            </ul>
            {devicesLoaded && counts.total === 1 && currentRegistered && !deviceSyncError && (
              <div className="px-5 py-3 border-t border-slate-100 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-950/30 text-xs text-slate-500 dark:text-slate-400">
                Only this browser session is signed in{userEmail ? ` as ${userEmail}` : ''}. To see your other device here, open this same app link on your laptop or Android phone and tap Sign in with Google inside the app using the same account.
              </div>
            )}
          </div>
        )}
      </section>
    </div>
  );
};
