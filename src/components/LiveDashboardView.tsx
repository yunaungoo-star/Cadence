import React, { useMemo, useState } from 'react';
import {
  AlertOctagon,
  AlertTriangle,
  ArrowUpRight,
  Check,
  CheckCircle2,
  Cpu,
  Laptop,
  ListTodo,
  Plus,
  RefreshCw,
  Server,
  ShieldCheck,
} from 'lucide-react';
import type { TelemetryThresholds } from '@/src/hooks/useSystemTelemetry';
import { formatBytes, formatRelativeTime, formatUptime } from '@/src/lib/formatters';
import { useLanguage } from '@/src/lib/i18n';
import type {
  ActiveTab,
  ClientDeviceInfo,
  DeviceSession,
  SecurityScanReport,
  SyncConnectionState,
  SystemSnapshot,
  TaskDraft,
  TaskItem,
  ThresholdEvent,
} from '@/src/types/app';

interface LiveDashboardViewProps {
  snapshot: SystemSnapshot | null;
  streamStatus: 'connecting' | 'live' | 'paused' | 'error';
  thresholds: TelemetryThresholds;
  thresholdEvents: ThresholdEvent[];
  clientDevice: ClientDeviceInfo;
  devices: DeviceSession[];
  tasks: TaskItem[];
  securityScans: SecurityScanReport[];
  syncState: SyncConnectionState;
  userSignedIn: boolean;
  onRefreshNow: () => Promise<void>;
  onOpenTab: (tab: ActiveTab) => void;
  onCreateRemediationTask: (draft: TaskDraft) => Promise<void>;
}

interface AttentionItem {
  id: string;
  severity: 'critical' | 'warning';
  title: string;
  detail: string;
  targetTab: ActiveTab;
  taskDraft?: TaskDraft;
}

function getTodayIso(): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export const LiveDashboardView: React.FC<LiveDashboardViewProps> = ({
  snapshot,
  streamStatus,
  thresholds,
  thresholdEvents,
  clientDevice,
  devices,
  tasks,
  securityScans,
  syncState,
  userSignedIn,
  onRefreshNow,
  onOpenTab,
  onCreateRemediationTask,
}) => {
  const { t } = useLanguage();
  const [refreshing, setRefreshing] = useState(false);
  const [loggingId, setLoggingId] = useState<string | null>(null);
  const [loggedIds, setLoggedIds] = useState<Record<string, boolean>>({});

  const handleRefresh = async () => {
    setRefreshing(true);
    try {
      await onRefreshNow();
    } finally {
      window.setTimeout(() => setRefreshing(false), 300);
    }
  };

  const handleLogTask = async (item: AttentionItem) => {
    if (!item.taskDraft || loggingId) return;
    setLoggingId(item.id);
    try {
      await onCreateRemediationTask(item.taskDraft);
      setLoggedIds((prev) => ({ ...prev, [item.id]: true }));
    } finally {
      setLoggingId(null);
    }
  };

  const summary = useMemo(() => {
    const todayIso = getTodayIso();
    const activeTasks = tasks.filter((task) => !task.archived);
    const openTasks = activeTasks.filter((task) => task.status !== 'done');
    const inProgressCount = activeTasks.filter((task) => task.status === 'in_progress').length;
    const overdueTasks = openTasks.filter((task) => task.dueDate && task.dueDate < todayIso);
    const urgentTasks = openTasks.filter((task) => task.priority === 'urgent');

    const onlineDevices = devices.filter((d) => d.isOnline).length;
    const offlineDevices = devices.filter((d) => !d.isOnline);
    const latestScan = securityScans[0] ?? null;

    const recentTasks = [...activeTasks]
      .sort((a, b) => {
        const ta = a.updatedAt ? a.updatedAt.getTime() : 0;
        const tb = b.updatedAt ? b.updatedAt.getTime() : 0;
        return tb - ta;
      })
      .slice(0, 5);

    return {
      activeCount: activeTasks.length,
      openCount: openTasks.length,
      inProgressCount,
      overdueCount: overdueTasks.length,
      urgentCount: urgentTasks.length,
      onlineDevices,
      totalDevices: devices.length,
      offlineDevices,
      latestScan,
      recentTasks,
    };
  }, [tasks, devices, securityScans]);

  const attentionItems = useMemo<AttentionItem[]>(() => {
    const items: AttentionItem[] = [];

    if (snapshot) {
      const cpu = snapshot.cpu.usagePercent;
      if (cpu >= thresholds.cpuWarning) {
        const isCritical = cpu >= Math.min(95, thresholds.cpuWarning + 15);
        items.push({
          id: 'host-cpu',
          severity: isCritical ? 'critical' : 'warning',
          title: `Host CPU at ${cpu.toFixed(1)}%`,
          detail: `Exceeds configured ${thresholds.cpuWarning}% alert limit across ${snapshot.cpu.coreCount} cores.`,
          targetTab: 'system',
          taskDraft: {
            title: `Investigate host CPU load (${cpu.toFixed(1)}%)`,
            description: `Triggered from Live Dashboard. CPU load reached ${cpu.toFixed(1)}% against a ${thresholds.cpuWarning}% warning threshold on ${snapshot.hostname}.`,
            status: 'todo',
            priority: isCritical ? 'urgent' : 'high',
            category: 'Operations',
            dueDate: getTodayIso(),
          },
        });
      }

      const mem = snapshot.memory.usedPercent;
      if (mem >= thresholds.memWarning) {
        const isCritical = mem >= Math.min(96, thresholds.memWarning + 12);
        items.push({
          id: 'host-mem',
          severity: isCritical ? 'critical' : 'warning',
          title: `Host Memory at ${mem.toFixed(1)}%`,
          detail: `${formatBytes(snapshot.memory.usedBytes)} of ${formatBytes(snapshot.memory.totalBytes)} used (limit ${thresholds.memWarning}%).`,
          targetTab: 'system',
          taskDraft: {
            title: `Audit host memory consumption (${mem.toFixed(1)}%)`,
            description: `Memory reached ${mem.toFixed(1)}% (${formatBytes(snapshot.memory.usedBytes)} used / ${formatBytes(snapshot.memory.totalBytes)} total) on ${snapshot.hostname}.`,
            status: 'todo',
            priority: isCritical ? 'urgent' : 'high',
            category: 'Operations',
            dueDate: getTodayIso(),
          },
        });
      }

      const loopLag = snapshot.runtime.eventLoopMeanMs;
      if (loopLag >= 25) {
        const isCritical = loopLag >= 60;
        items.push({
          id: 'event-loop',
          severity: isCritical ? 'critical' : 'warning',
          title: `Node.js Event Loop lag ${loopLag.toFixed(1)} ms`,
          detail: `Runtime latency elevated above nominal 25 ms operating band.`,
          targetTab: 'system',
          taskDraft: {
            title: `Profile Node.js event loop latency (${loopLag.toFixed(1)} ms)`,
            description: `Observed event loop delay of ${loopLag.toFixed(1)} ms on ${snapshot.hostname} (${snapshot.nodeVersion}).`,
            status: 'todo',
            priority: isCritical ? 'urgent' : 'high',
            category: 'Engineering',
            dueDate: getTodayIso(),
          },
        });
      }

      if (snapshot.disk && snapshot.disk.usedPercent >= 85) {
        const isCritical = snapshot.disk.usedPercent >= 92;
        items.push({
          id: 'host-disk',
          severity: isCritical ? 'critical' : 'warning',
          title: `Root filesystem at ${snapshot.disk.usedPercent.toFixed(1)}%`,
          detail: `${formatBytes(snapshot.disk.freeBytes)} remaining on ${snapshot.disk.mount}.`,
          targetTab: 'system',
          taskDraft: {
            title: `Free disk space on ${snapshot.disk.mount} (${snapshot.disk.usedPercent.toFixed(1)}% full)`,
            description: `Root filesystem on ${snapshot.hostname} has ${formatBytes(snapshot.disk.freeBytes)} free out of ${formatBytes(snapshot.disk.totalBytes)}.`,
            status: 'todo',
            priority: isCritical ? 'urgent' : 'high',
            category: 'Operations',
            dueDate: getTodayIso(),
          },
        });
      }
    }

    if (summary.overdueCount > 0) {
      items.push({
        id: 'overdue-tasks',
        severity: 'warning',
        title: `${summary.overdueCount} overdue ${summary.overdueCount === 1 ? 'task' : 'tasks'}`,
        detail: `Past due date and still open in your workspace.`,
        targetTab: 'tasks',
      });
    }

    if (userSignedIn && syncState === 'offline') {
      items.push({
        id: 'sync-offline',
        severity: 'warning',
        title: t.tasks.offlineQueue,
        detail: `Local edits are preserved and will replicate automatically when connection returns.`,
        targetTab: 'activity',
      });
    }

    if (userSignedIn && summary.offlineDevices.length > 0) {
      items.push({
        id: 'offline-devices',
        severity: 'warning',
        title: `${summary.offlineDevices.length} offline registered ${summary.offlineDevices.length === 1 ? 'device' : 'devices'}`,
        detail: summary.offlineDevices
          .slice(0, 3)
          .map((d) => d.deviceName)
          .join(', '),
        targetTab: 'devices',
      });
    }

    if (summary.latestScan && summary.latestScan.overallStatus !== 'protected') {
      const isCritical = summary.latestScan.overallStatus === 'at_risk';
      items.push({
        id: 'security-posture',
        severity: isCritical ? 'critical' : 'warning',
        title: isCritical ? t.security.actionRequired : t.security.attentionNeeded,
        detail: summary.latestScan.summary,
        targetTab: 'security',
      });
    }

    if (items.length === 0 && thresholdEvents.length > 0) {
      const latestEvent = thresholdEvents[0];
      items.push({
        id: `recent-crossing-${latestEvent.id}`,
        severity: 'warning',
        title: `Recent ${latestEvent.metric.toUpperCase()} threshold crossing (${latestEvent.value.toFixed(1)}%)`,
        detail: `Crossed ${latestEvent.threshold}% limit at ${new Date(latestEvent.timestamp).toLocaleTimeString()} and returned to nominal.`,
        targetTab: 'system',
      });
    }

    return items.sort((a, b) => (a.severity === b.severity ? 0 : a.severity === 'critical' ? -1 : 1));
  }, [snapshot, thresholds, summary, userSignedIn, syncState, thresholdEvents, t]);

  const securityLabel =
    summary.latestScan?.overallStatus === 'at_risk'
      ? t.security.actionRequired
      : summary.latestScan?.overallStatus === 'attention'
        ? t.security.attentionNeeded
        : t.security.protected;

  const securityTone =
    summary.latestScan?.overallStatus === 'at_risk'
      ? 'text-red-600 dark:text-red-400'
      : summary.latestScan?.overallStatus === 'attention'
        ? 'text-amber-600 dark:text-amber-400'
        : 'text-emerald-600 dark:text-emerald-400';

  const hostStatusLabel = !snapshot
    ? t.system.connectingStream
    : snapshot.cpu.usagePercent >= thresholds.cpuWarning || snapshot.memory.usedPercent >= thresholds.memWarning
      ? t.system.elevated
      : t.system.nominal;

  const hostStatusTone = !snapshot
    ? 'text-slate-500 dark:text-slate-400'
    : snapshot.cpu.usagePercent >= thresholds.cpuWarning || snapshot.memory.usedPercent >= thresholds.memWarning
      ? 'text-amber-600 dark:text-amber-400'
      : 'text-emerald-600 dark:text-emerald-400';

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold text-slate-900 dark:text-slate-100 font-display tracking-tight">
            {t.dashboard.title}
          </h1>
          <div className="mt-1 flex flex-wrap items-center gap-2 text-xs text-slate-500 dark:text-slate-400 font-mono tabular-nums">
            <span
              className={
                streamStatus === 'live'
                  ? 'text-emerald-600 dark:text-emerald-400 font-medium'
                  : streamStatus === 'paused'
                    ? 'text-amber-600 dark:text-amber-400 font-medium'
                    : 'text-slate-500 dark:text-slate-400'
              }
            >
              {streamStatus === 'live'
                ? t.system.liveStream
                : streamStatus === 'paused'
                  ? t.system.streamPaused
                  : t.system.connectingStream}
            </span>
            {snapshot && (
              <>
                <span aria-hidden="true">·</span>
                <span>{snapshot.hostname}</span>
                <span aria-hidden="true">·</span>
                <span>{t.dashboard.uptimePrefix} {formatUptime(snapshot.uptimeSeconds)}</span>
              </>
            )}
          </div>
        </div>

        <button
          type="button"
          onClick={() => void handleRefresh()}
          disabled={refreshing}
          className="inline-flex items-center gap-1.5 px-3.5 py-2 min-h-[38px] text-xs font-medium text-slate-700 dark:text-slate-200 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 hover:bg-slate-50 dark:hover:bg-slate-800 rounded-lg transition-colors whitespace-nowrap shrink-0 self-start sm:self-auto"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${refreshing ? 'animate-spin' : ''}`} />
          <span>{refreshing ? t.dashboard.rechecking : t.dashboard.recheckAll}</span>
        </button>
      </div>

      {/* 4-Card Workspace Health Grid */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <button
          type="button"
          onClick={() => onOpenTab('tasks')}
          className="group text-left bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 hover:border-slate-300 dark:hover:border-slate-700 rounded-xl p-5 transition-all hover:-translate-y-0.5"
        >
          <div className="flex items-center justify-between text-xs text-slate-500 dark:text-slate-400 mb-2">
            <span>{t.nav.tasks}</span>
            <ListTodo className="w-4 h-4 text-blue-600 dark:text-blue-400" />
          </div>
          <div className="text-2xl font-semibold font-mono tabular-nums text-slate-900 dark:text-slate-100">
            {summary.openCount} {t.tasks.activeCount}
          </div>
          <div className="mt-2 flex items-center justify-between gap-2 text-xs text-slate-500 dark:text-slate-400 font-mono tabular-nums">
            <span className="truncate">
              {summary.inProgressCount} {t.status.in_progress}
              {summary.overdueCount > 0 && ` · ${summary.overdueCount} ${t.tasks.overdueSuffix}`}
            </span>
            <ArrowUpRight className="w-3.5 h-3.5 opacity-60 group-hover:opacity-100 shrink-0" />
          </div>
        </button>

        <button
          type="button"
          onClick={() => onOpenTab('system')}
          className="group text-left bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 hover:border-slate-300 dark:hover:border-slate-700 rounded-xl p-5 transition-all hover:-translate-y-0.5"
        >
          <div className="flex items-center justify-between text-xs text-slate-500 dark:text-slate-400 mb-2">
            <span>{t.nav.system}</span>
            <Cpu className="w-4 h-4 text-slate-400" />
          </div>
          <div className="text-2xl font-semibold font-mono tabular-nums text-slate-900 dark:text-slate-100">
            {snapshot ? `${snapshot.cpu.usagePercent.toFixed(0)}% CPU · ${snapshot.memory.usedPercent.toFixed(0)}% RAM` : '--'}
          </div>
          <div className="mt-2 flex items-center justify-between gap-2 text-xs font-mono tabular-nums">
            <span className={hostStatusTone}>{hostStatusLabel}</span>
            <ArrowUpRight className="w-3.5 h-3.5 text-slate-400 opacity-60 group-hover:opacity-100 shrink-0" />
          </div>
        </button>

        <button
          type="button"
          onClick={() => onOpenTab('devices')}
          className="group text-left bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 hover:border-slate-300 dark:hover:border-slate-700 rounded-xl p-5 transition-all hover:-translate-y-0.5"
        >
          <div className="flex items-center justify-between text-xs text-slate-500 dark:text-slate-400 mb-2">
            <span>{t.nav.devices}</span>
            <Laptop className="w-4 h-4 text-slate-400" />
          </div>
          <div className="text-2xl font-semibold font-mono tabular-nums text-slate-900 dark:text-slate-100">
            {userSignedIn ? `${summary.onlineDevices} / ${summary.totalDevices} ${t.devices.online}` : clientDevice.browser}
          </div>
          <div className="mt-2 flex items-center justify-between gap-2 text-xs text-slate-500 dark:text-slate-400 truncate">
            <span className="truncate">{clientDevice.deviceName}</span>
            <ArrowUpRight className="w-3.5 h-3.5 opacity-60 group-hover:opacity-100 shrink-0" />
          </div>
        </button>

        <button
          type="button"
          onClick={() => onOpenTab('security')}
          className="group text-left bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 hover:border-slate-300 dark:hover:border-slate-700 rounded-xl p-5 transition-all hover:-translate-y-0.5"
        >
          <div className="flex items-center justify-between text-xs text-slate-500 dark:text-slate-400 mb-2">
            <span>{t.nav.security}</span>
            <ShieldCheck className="w-4 h-4 text-slate-400" />
          </div>
          <div className={`text-2xl font-semibold font-display ${securityTone}`}>{securityLabel}</div>
          <div className="mt-2 flex items-center justify-between gap-2 text-xs text-slate-500 dark:text-slate-400">
            <span className="truncate">
              {summary.latestScan
                ? `${summary.latestScan.passedChecks}/${summary.latestScan.totalChecks} ${t.security.nominalStatus}`
                : typeof window !== 'undefined' && window.isSecureContext
                  ? 'HTTPS · Active'
                  : 'Local session'}
            </span>
            <ArrowUpRight className="w-3.5 h-3.5 opacity-60 group-hover:opacity-100 shrink-0" />
          </div>
        </button>
      </div>

      {/* Actionable Attention Queue */}
      <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-4">
          <div>
            <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100 font-display">
              {t.dashboard.attentionQueueTitle}
            </h2>
            <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
              {t.dashboard.attentionQueueDesc}
            </p>
          </div>
          <span className="text-xs font-mono tabular-nums text-slate-500 dark:text-slate-400">
            {attentionItems.length}
          </span>
        </div>

        {attentionItems.length === 0 ? (
          <div className="px-5 py-5 flex items-center gap-3 text-xs text-slate-600 dark:text-slate-300">
            <CheckCircle2 className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
            <span>{t.dashboard.noActiveEvents}</span>
          </div>
        ) : (
          <ul className="divide-y divide-slate-100 dark:divide-slate-800">
            {attentionItems.map((item) => {
              const isCritical = item.severity === 'critical';
              const isLogged = Boolean(loggedIds[item.id]);
              return (
                <li
                  key={item.id}
                  className="px-5 py-3.5 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3"
                >
                  <div className="flex items-start gap-3 min-w-0">
                    {isCritical ? (
                      <AlertOctagon className="w-4 h-4 text-red-600 dark:text-red-400 mt-0.5 shrink-0" />
                    ) : (
                      <AlertTriangle className="w-4 h-4 text-amber-600 dark:text-amber-400 mt-0.5 shrink-0" />
                    )}
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2 text-sm font-medium text-slate-900 dark:text-slate-100">
                        <span>{item.title}</span>
                        <span
                          className={`text-[11px] font-mono uppercase ${
                            isCritical ? 'text-red-600 dark:text-red-400' : 'text-amber-600 dark:text-amber-400'
                          }`}
                        >
                          {isCritical ? 'CRIT' : 'WARN'}
                        </span>
                      </div>
                      <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">{item.detail}</p>
                    </div>
                  </div>

                  <div className="flex items-center gap-2 shrink-0 self-end sm:self-center">
                    {item.taskDraft && userSignedIn && (
                      <button
                        type="button"
                        disabled={loggingId === item.id || isLogged}
                        onClick={() => void handleLogTask(item)}
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 disabled:opacity-60 rounded-md transition-colors whitespace-nowrap"
                      >
                        {isLogged ? <Check className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" /> : <Plus className="w-3.5 h-3.5" />}
                        <span>{t.dashboard.createTaskBtn}</span>
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => onOpenTab(item.targetTab)}
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-blue-600 dark:text-blue-400 hover:bg-blue-50 dark:hover:bg-blue-950/50 rounded-md transition-colors whitespace-nowrap"
                    >
                      <span>{t.dashboard.inspectBtn}</span>
                      <ArrowUpRight className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </section>

      {/* 2-Column Bottom Summary: Host Summary & Recent Synced Tasks */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden flex flex-col justify-between">
          <div>
            <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Server className="w-4 h-4 text-slate-400" />
                <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100 font-display">
                  {t.dashboard.hostSummaryTitle}
                </h2>
              </div>
              <button
                type="button"
                onClick={() => onOpenTab('system')}
                className="text-xs font-medium text-blue-600 dark:text-blue-400 hover:underline whitespace-nowrap"
              >
                {t.dashboard.openMonitorBtn}
              </button>
            </div>

            {!snapshot ? (
              <div className="px-5 py-8 text-center text-xs text-slate-500 dark:text-slate-400">
                {t.system.connectingStream}
              </div>
            ) : (
              <dl className="divide-y divide-slate-100 dark:divide-slate-800 text-xs">
                <div className="px-5 py-3 flex items-center justify-between gap-4">
                  <dt className="text-slate-500 dark:text-slate-400">Host &amp; OS</dt>
                  <dd className="font-mono text-slate-900 dark:text-slate-100 truncate">
                    {snapshot.hostname} · {snapshot.platform} {snapshot.arch}
                  </dd>
                </div>
                <div className="px-5 py-3 flex items-center justify-between gap-4">
                  <dt className="text-slate-500 dark:text-slate-400">CPU &amp; Load Avg</dt>
                  <dd className="font-mono tabular-nums text-slate-900 dark:text-slate-100">
                    {snapshot.cpu.usagePercent.toFixed(1)}% ({snapshot.cpu.coreCount}c) · {snapshot.cpu.loadAvg[0].toFixed(2)}
                  </dd>
                </div>
                <div className="px-5 py-3 flex items-center justify-between gap-4">
                  <dt className="text-slate-500 dark:text-slate-400">Memory &amp; V8 Heap</dt>
                  <dd className="font-mono tabular-nums text-slate-900 dark:text-slate-100">
                    {formatBytes(snapshot.memory.usedBytes)} / {formatBytes(snapshot.memory.totalBytes)} · Heap {formatBytes(snapshot.memory.process.heapUsedBytes)}
                  </dd>
                </div>
                <div className="px-5 py-3 flex items-center justify-between gap-4">
                  <dt className="text-slate-500 dark:text-slate-400">Loop Lag &amp; Disk</dt>
                  <dd className="font-mono tabular-nums text-slate-900 dark:text-slate-100">
                    {snapshot.runtime.eventLoopMeanMs.toFixed(1)} ms
                    {snapshot.disk ? ` · ${snapshot.disk.usedPercent.toFixed(1)}% (${snapshot.disk.mount})` : ''}
                  </dd>
                </div>
                <div className="px-5 py-3 flex items-center justify-between gap-4">
                  <dt className="text-slate-500 dark:text-slate-400">Alert Thresholds</dt>
                  <dd className="font-mono tabular-nums text-slate-600 dark:text-slate-300">
                    CPU {thresholds.cpuWarning}% · RAM {thresholds.memWarning}%
                  </dd>
                </div>
              </dl>
            )}
          </div>
        </section>

        <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden flex flex-col justify-between">
          <div>
            <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-3">
              <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100 font-display">
                {t.dashboard.recentSyncTitle}
              </h2>
              <div className="flex items-center gap-3 text-xs font-medium">
                <button
                  type="button"
                  onClick={() => onOpenTab('activity')}
                  className="text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100 whitespace-nowrap"
                >
                  {t.dashboard.openSyncLogBtn}
                </button>
                <button
                  type="button"
                  onClick={() => onOpenTab('tasks')}
                  className="text-blue-600 dark:text-blue-400 hover:underline whitespace-nowrap"
                >
                  {t.dashboard.openTasksBtn}
                </button>
              </div>
            </div>

            {!userSignedIn ? (
              <div className="px-5 py-8 text-center text-xs text-slate-500 dark:text-slate-400">
                {t.activity.signInPrompt}
              </div>
            ) : summary.recentTasks.length === 0 ? (
              <div className="px-5 py-8 text-center text-xs text-slate-500 dark:text-slate-400">
                {t.tasks.emptyActiveTitle}
              </div>
            ) : (
              <ul className="divide-y divide-slate-100 dark:divide-slate-800">
                {summary.recentTasks.map((task) => (
                  <li key={task.id} className="px-5 py-3 flex items-center justify-between gap-3">
                    <div className="min-w-0">
                      <div className="text-xs font-medium text-slate-900 dark:text-slate-100 truncate">
                        {task.title}
                      </div>
                      <div className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400 truncate">
                        {t.status[task.status]} · {task.category} · {task.updatedByDevice}
                      </div>
                    </div>
                    <span className="text-[11px] font-mono tabular-nums text-slate-400 dark:text-slate-500 shrink-0">
                      {formatRelativeTime(task.updatedAt)}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </section>
      </div>
    </div>
  );
};
