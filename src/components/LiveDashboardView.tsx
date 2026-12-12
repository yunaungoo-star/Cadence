import React, { useId, useMemo, useState } from 'react';
import {
  Activity,
  AlertOctagon,
  AlertTriangle,
  ArrowDown,
  ArrowUp,
  ArrowUpRight,
  BarChart3,
  Bell,
  Check,
  CheckCircle2,
  Clock,
  Cpu,
  Flame,
  Folder,
  HardDrive,
  Laptop,
  Layers,
  ListTodo,
  Lock,
  MemoryStick,
  Minus,
  PauseCircle,
  Plus,
  Radio,
  RefreshCw,
  Server,
  ShieldAlert,
  ShieldCheck,
  Smartphone,
  TrendingDown,
  TrendingUp,
  Users,
  Wifi,
  WifiOff,
  Zap,
} from 'lucide-react';
import { LiveDashboardIcon } from '@/src/components/CadenceIcons';
import type { TelemetryThresholds } from '@/src/hooks/useSystemTelemetry';
import { isAndroidDeviceMeta } from '@/src/lib/device';
import { formatBytes, formatRelativeTime, formatTimeClock, formatUptime } from '@/src/lib/formatters';
import { useLanguage } from '@/src/lib/i18n';
import type {
  ActiveTab,
  ClientDeviceInfo,
  DeviceSession,
  SecurityScanReport,
  SyncConnectionState,
  SystemHistoryPoint,
  SystemSnapshot,
  TaskDraft,
  TaskItem,
  TaskPriority,
  ThresholdEvent,
} from '@/src/types/app';

interface LiveDashboardViewProps {
  snapshot: SystemSnapshot | null;
  history: SystemHistoryPoint[];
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
  onSignIn: () => Promise<void>;
}

interface AttentionItem {
  id: string;
  severity: 'critical' | 'warning';
  title: string;
  detail: string;
  targetTab: ActiveTab;
  taskDraft?: TaskDraft;
}

type SpectrumMetric = 'cpu' | 'memory' | 'loop';
type SpectrumChartMode = 'bars' | 'trend';
type PipelineSliceKey = 'done' | 'in_progress' | 'todo';

function getTodayIso(): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export const LiveDashboardView: React.FC<LiveDashboardViewProps> = ({
  snapshot,
  history,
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
  onSignIn,
}) => {
  const { t } = useLanguage();
  const svgBaseId = useId().replace(/[^a-zA-Z0-9_-]/g, '');
  const [refreshing, setRefreshing] = useState(false);
  const [loggingId, setLoggingId] = useState<string | null>(null);
  const [loggedIds, setLoggedIds] = useState<Record<string, boolean>>({});
  const [spectrumMetric, setSpectrumMetric] = useState<SpectrumMetric>('cpu');
  const [spectrumMode, setSpectrumMode] = useState<SpectrumChartMode>('bars');
  const [hoveredBarIdx, setHoveredBarIdx] = useState<number | null>(null);
  const [hoveredSlice, setHoveredSlice] = useState<PipelineSliceKey | null>(null);
  const [problemsOnly, setProblemsOnly] = useState(false);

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
    const todoCount = activeTasks.filter((task) => task.status === 'todo').length;
    const inProgressCount = activeTasks.filter((task) => task.status === 'in_progress').length;
    const doneCount = activeTasks.filter((task) => task.status === 'done').length;
    const overdueTasks = openTasks.filter((task) => task.dueDate && task.dueDate < todayIso);
    const urgentTasks = openTasks.filter((task) => task.priority === 'urgent');

    const priorityCounts: Record<TaskPriority, number> = {
      urgent: openTasks.filter((task) => task.priority === 'urgent').length,
      high: openTasks.filter((task) => task.priority === 'high').length,
      medium: openTasks.filter((task) => task.priority === 'medium').length,
      low: openTasks.filter((task) => task.priority === 'low').length,
    };

    const listMap = new Map<string, { name: string; total: number; done: number; open: number }>();
    for (const task of activeTasks) {
      const name = task.category || 'General';
      const entry = listMap.get(name) ?? { name, total: 0, done: 0, open: 0 };
      entry.total += 1;
      if (task.status === 'done') entry.done += 1;
      else entry.open += 1;
      listMap.set(name, entry);
    }
    const topLists = Array.from(listMap.values())
      .sort((a, b) => b.total - a.total)
      .slice(0, 4);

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

    const completionPct =
      activeTasks.length > 0 ? Math.round((doneCount / activeTasks.length) * 100) : 0;

    return {
      activeCount: activeTasks.length,
      openCount: openTasks.length,
      todoCount,
      inProgressCount,
      doneCount,
      completionPct,
      overdueCount: overdueTasks.length,
      urgentCount: urgentTasks.length,
      priorityCounts,
      topLists,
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

  const spectrumData = useMemo(() => {
    const recent = history.slice(-36);
    const values = recent.map((pt) => {
      const value =
        spectrumMetric === 'cpu'
          ? pt.cpuPercent
          : spectrumMetric === 'memory'
            ? pt.memPercent
            : pt.eventLoopMeanMs;
      return { timestamp: pt.timestamp, value };
    });

    const thresholdVal =
      spectrumMetric === 'cpu'
        ? thresholds.cpuWarning
        : spectrumMetric === 'memory'
          ? thresholds.memWarning
          : 25;

    const unit = spectrumMetric === 'loop' ? 'ms' : '%';
    const decimals = spectrumMetric === 'loop' ? 1 : 0;

    let min = 0;
    let avg = 0;
    let peak = 0;
    if (values.length > 0) {
      let sum = 0;
      min = Infinity;
      peak = -Infinity;
      for (const item of values) {
        sum += item.value;
        if (item.value < min) min = item.value;
        if (item.value > peak) peak = item.value;
      }
      avg = sum / values.length;
    }

    const scaleMax =
      spectrumMetric === 'loop'
        ? Math.max(30, peak * 1.2, thresholdVal * 1.2)
        : 100;

    const latestVal =
      values.length > 0
        ? values[values.length - 1].value
        : spectrumMetric === 'cpu'
          ? snapshot?.cpu.usagePercent ?? 0
          : spectrumMetric === 'memory'
            ? snapshot?.memory.usedPercent ?? 0
            : snapshot?.runtime.eventLoopMeanMs ?? 0;

    const delta = values.length > 1 ? latestVal - avg : 0;
    const trend: 'rising' | 'cooling' | 'steady' =
      Math.abs(delta) < (spectrumMetric === 'loop' ? 1.5 : 2.5)
        ? 'steady'
        : delta > 0
          ? 'rising'
          : 'cooling';

    return {
      points: values,
      thresholdVal,
      unit,
      decimals,
      min,
      avg,
      peak,
      scaleMax,
      latestVal,
      delta,
      trend,
    };
  }, [history, spectrumMetric, thresholds, snapshot]);

  // SVG Trend Curve geometry for the Live Telemetry Trend mode
  const trendGeometry = useMemo(() => {
    const W = 560;
    const H = 148;
    const padL = 8;
    const padR = 8;
    const padT = 12;
    const padB = 14;
    const plotW = W - padL - padR;
    const plotH = H - padT - padB;
    const pts = spectrumData.points;
    if (pts.length === 0) {
      return {
        W,
        H,
        padT,
        plotH,
        linePath: '',
        areaPath: '',
        coords: [] as Array<{ x: number; y: number; timestamp: number; value: number }>,
        thresholdY: padT + plotH * 0.25,
      };
    }
    const maxCount = Math.max(1, pts.length - 1);
    const safeMax = spectrumData.scaleMax > 0 ? spectrumData.scaleMax : 1;
    const coords = pts.map((p, idx) => {
      const x = padL + (pts.length === 1 ? plotW : (idx / maxCount) * plotW);
      const clamped = Math.min(safeMax, Math.max(0, p.value));
      const y = padT + plotH - (clamped / safeMax) * plotH;
      return { x, y, timestamp: p.timestamp, value: p.value };
    });

    const linePath = coords
      .map((c, idx) => `${idx === 0 ? 'M' : 'L'} ${c.x.toFixed(1)} ${c.y.toFixed(1)}`)
      .join(' ');
    const last = coords[coords.length - 1];
    const first = coords[0];
    const areaPath = `${linePath} L ${last.x.toFixed(1)} ${(padT + plotH).toFixed(1)} L ${first.x.toFixed(1)} ${(padT + plotH).toFixed(1)} Z`;
    const thresholdY =
      padT +
      plotH -
      (Math.min(safeMax, Math.max(0, spectrumData.thresholdVal)) / safeMax) * plotH;

    return { W, H, padT, plotH, linePath, areaPath, coords, thresholdY };
  }, [spectrumData]);

  const miniCpuBars = useMemo(() => history.slice(-14), [history]);

  const securityLabel =
    summary.latestScan?.overallStatus === 'at_risk'
      ? t.security.actionRequired
      : summary.latestScan?.overallStatus === 'attention'
        ? t.security.attentionNeeded
        : t.security.protected;

  const securityTone =
    summary.latestScan?.overallStatus === 'at_risk'
      ? 'text-rose-600 dark:text-rose-400'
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

  const secureContextActive = typeof window !== 'undefined' && window.isSecureContext;
  const webCryptoActive = typeof window !== 'undefined' && Boolean(window.crypto?.subtle);

  const clientHeapPct =
    clientDevice.jsHeapUsedBytes && clientDevice.jsHeapLimitBytes
      ? Math.min(100, Math.round((clientDevice.jsHeapUsedBytes / clientDevice.jsHeapLimitBytes) * 100))
      : null;

  const hoveredBar =
    hoveredBarIdx !== null && spectrumData.points[hoveredBarIdx]
      ? spectrumData.points[hoveredBarIdx]
      : null;

  const priorityRows: Array<{
    key: TaskPriority;
    label: string;
    count: number;
    icon: React.ComponentType<{ className?: string }>;
    iconClass: string;
    barClass: string;
    sheen: boolean;
  }> = [
    {
      key: 'urgent',
      label: t.priority.urgent,
      count: summary.priorityCounts.urgent,
      icon: Flame,
      iconClass: 'text-rose-600 dark:text-rose-400',
      barClass: 'bg-gradient-to-r from-rose-500 to-red-500',
      sheen: summary.priorityCounts.urgent > 0,
    },
    {
      key: 'high',
      label: t.priority.high,
      count: summary.priorityCounts.high,
      icon: ArrowUp,
      iconClass: 'text-amber-600 dark:text-amber-400',
      barClass: 'bg-gradient-to-r from-amber-500 to-orange-500',
      sheen: false,
    },
    {
      key: 'medium',
      label: t.priority.medium,
      count: summary.priorityCounts.medium,
      icon: Minus,
      iconClass: 'text-blue-600 dark:text-blue-400',
      barClass: 'bg-gradient-to-r from-blue-500 to-cyan-500',
      sheen: false,
    },
    {
      key: 'low',
      label: t.priority.low,
      count: summary.priorityCounts.low,
      icon: ArrowDown,
      iconClass: 'text-teal-600 dark:text-teal-400',
      barClass: 'bg-gradient-to-r from-teal-500 to-emerald-500',
      sheen: false,
    },
  ];

  const sortedCores = useMemo(() => {
    if (!snapshot) return [];
    return snapshot.cpu.cores.slice(0, 12);
  }, [snapshot]);

  // SVG Radial Ring Math for KPI cards
  const taskRingR = 17;
  const taskRingC = 2 * Math.PI * taskRingR;
  const taskRingOffset = taskRingC * (1 - summary.completionPct / 100);

  const cpuVal = snapshot?.cpu.usagePercent ?? 0;
  const memVal = snapshot?.memory.usedPercent ?? 0;
  const cpuOuterR = 18;
  const cpuOuterC = 2 * Math.PI * cpuOuterR;
  const cpuOuterOffset = cpuOuterC * (1 - Math.min(100, cpuVal) / 100);
  const ramInnerR = 12;
  const ramInnerC = 2 * Math.PI * ramInnerR;
  const ramInnerOffset = ramInnerC * (1 - Math.min(100, memVal) / 100);

  const securityPassRatio = useMemo(() => {
    const scan = summary.latestScan;
    if (scan && scan.totalChecks > 0) {
      return scan.passedChecks / scan.totalChecks;
    }
    const readyCount = [
      secureContextActive,
      webCryptoActive,
      clientDevice.online,
      streamStatus === 'live',
      true,
    ].filter(Boolean).length;
    return readyCount / 5;
  }, [summary.latestScan, secureContextActive, webCryptoActive, clientDevice.online, streamStatus]);

  const secRingR = 17;
  const secRingC = 2 * Math.PI * secRingR;
  const secRingOffset = secRingC * (1 - securityPassRatio);

  // Task Pipeline Donut Chart Segments
  const pipelineDonut = useMemo(() => {
    const r = 38;
    const c = 2 * Math.PI * r;
    const total = summary.activeCount;
    const segments: Array<{
      key: PipelineSliceKey;
      label: string;
      count: number;
      stroke: string;
      dotClass: string;
      length: number;
      offset: number;
    }> = [];

    if (total === 0) {
      return { r, c, total: 0, segments };
    }

    const raw: Array<{
      key: PipelineSliceKey;
      label: string;
      count: number;
      stroke: string;
      dotClass: string;
    }> = [
      {
        key: 'done',
        label: t.status.done,
        count: summary.doneCount,
        stroke: '#10b981',
        dotClass: 'bg-emerald-500',
      },
      {
        key: 'in_progress',
        label: t.status.in_progress,
        count: summary.inProgressCount,
        stroke: '#3b82f6',
        dotClass: 'bg-blue-500',
      },
      {
        key: 'todo',
        label: t.status.todo,
        count: summary.todoCount,
        stroke: '#38bdf8',
        dotClass: 'bg-sky-400',
      },
    ];

    let accumulated = 0;
    for (const seg of raw) {
      const len = (seg.count / total) * c;
      segments.push({
        ...seg,
        length: len,
        offset: -accumulated,
      });
      accumulated += len;
    }

    return { r, c, total, segments };
  }, [summary.activeCount, summary.doneCount, summary.inProgressCount, summary.todoCount, t]);

  // Orbital constellation satellites for Connected Devices KPI card
  const deviceSatellites = useMemo(() => {
    const sample = userSignedIn && devices.length > 0 ? devices.slice(0, 6) : null;
    const count = sample ? sample.length : clientDevice.online ? 3 : 1;
    return Array.from({ length: count }, (_, idx) => {
      const angle = (idx / count) * Math.PI * 2 - Math.PI / 2;
      const cx = 24 + Math.cos(angle) * 16;
      const cy = 24 + Math.sin(angle) * 16;
      const online = sample ? sample[idx].isOnline : clientDevice.online;
      return { cx, cy, online, key: sample ? sample[idx].id : `local-${idx}` };
    });
  }, [userSignedIn, devices, clientDevice.online]);

  const trendStrokeColor =
    spectrumData.latestVal >= spectrumData.thresholdVal * 1.15
      ? '#f43f5e'
      : spectrumData.latestVal >= spectrumData.thresholdVal
        ? '#f59e0b'
        : spectrumMetric === 'cpu'
          ? '#06b6d4'
          : spectrumMetric === 'memory'
            ? '#6366f1'
            : '#10b981';

  return (
    <div className="space-y-6">
      {/* Live Command Header */}
      <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-4">
        <div className="flex items-start gap-3.5 min-w-0">
          <div className="relative shrink-0">
            {streamStatus === 'live' && (
              <span
                className="absolute inset-0 rounded-2xl bg-blue-500/35 cadence-live-halo pointer-events-none"
                aria-hidden="true"
              />
            )}
            <div className="relative w-14 h-14 rounded-2xl overflow-hidden shadow-lg ring-1 ring-white/40 dark:ring-white/20">
              <LiveDashboardIcon variant="hero" />
            </div>
          </div>

          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2.5">
              <h1 className="text-2xl font-bold font-display tracking-tight cadence-heading-embossed">
                {t.dashboard.title}
              </h1>

              {streamStatus === 'live' && (
                <span
                  className="inline-flex items-end gap-[2px] h-3.5 px-1"
                  aria-hidden="true"
                  title={t.system.liveStream}
                >
                  <span
                    className="w-[3px] h-full rounded-full bg-emerald-500 dark:bg-emerald-400 cadence-eq-bar"
                    style={{ animationDelay: '0ms' }}
                  />
                  <span
                    className="w-[3px] h-full rounded-full bg-cyan-500 dark:bg-cyan-400 cadence-eq-bar"
                    style={{ animationDelay: '240ms' }}
                  />
                  <span
                    className="w-[3px] h-full rounded-full bg-blue-500 dark:bg-blue-400 cadence-eq-bar"
                    style={{ animationDelay: '480ms' }}
                  />
                </span>
              )}
            </div>

            <div className="mt-1 flex flex-wrap items-center gap-x-2.5 gap-y-1 text-xs text-slate-500 dark:text-slate-400 font-mono tabular-nums">
              <span
                className={`inline-flex items-center gap-1.5 font-medium ${
                  streamStatus === 'live'
                    ? 'text-emerald-600 dark:text-emerald-400'
                    : streamStatus === 'paused'
                      ? 'text-amber-600 dark:text-amber-400'
                      : 'text-slate-500 dark:text-slate-400'
                }`}
              >
                {streamStatus === 'live' ? (
                  <Radio className="w-3.5 h-3.5 shrink-0" />
                ) : streamStatus === 'paused' ? (
                  <PauseCircle className="w-3.5 h-3.5 shrink-0" />
                ) : (
                  <WifiOff className="w-3.5 h-3.5 shrink-0" />
                )}
                <span>
                  {streamStatus === 'live'
                    ? t.system.liveStream
                    : streamStatus === 'paused'
                      ? t.system.streamPaused
                      : t.system.connectingStream}
                </span>
              </span>

              {snapshot && (
                <>
                  <span aria-hidden="true">·</span>
                  <span className="inline-flex items-center gap-1">
                    <Server className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                    <span>{snapshot.hostname}</span>
                  </span>
                  <span aria-hidden="true">·</span>
                  <span className="inline-flex items-center gap-1">
                    <Clock className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                    <span>
                      {t.dashboard.uptimePrefix} {formatUptime(snapshot.uptimeSeconds)}
                    </span>
                  </span>
                  <span aria-hidden="true">·</span>
                  <span className="inline-flex items-center gap-1">
                    <Users className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                    <span>
                      {snapshot.activeTelemetryClients} {t.dashboard.clientsOnlineSuffix}
                    </span>
                  </span>
                </>
              )}
            </div>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0 self-start md:self-auto">
          <button
            type="button"
            onClick={() => setProblemsOnly((prev) => !prev)}
            aria-pressed={problemsOnly}
            className={`inline-flex items-center gap-1.5 px-3 py-2 min-h-[38px] text-xs font-medium rounded-lg border transition-colors whitespace-nowrap shrink-0 ${
              problemsOnly
                ? 'cadence-btn-primary border-transparent shadow-xs'
                : 'cadence-card text-slate-700 dark:text-slate-200 hover:border-amber-300 dark:hover:border-amber-700'
            }`}
          >
            <AlertTriangle
              className={`w-3.5 h-3.5 ${
                problemsOnly
                  ? 'text-white'
                  : attentionItems.length > 0
                    ? 'text-amber-600 dark:text-amber-400'
                    : 'text-slate-400'
              }`}
            />
            <span>{problemsOnly ? t.dashboard.problemsOnly : t.dashboard.allStates}</span>
            {attentionItems.length > 0 && (
              <span
                className={`font-mono tabular-nums text-[11px] ${
                  problemsOnly ? 'text-white/90' : 'text-amber-600 dark:text-amber-400'
                }`}
              >
                · {attentionItems.length}
              </span>
            )}
          </button>

          <button
            type="button"
            onClick={() => void handleRefresh()}
            disabled={refreshing}
            className="cadence-card inline-flex items-center gap-1.5 px-3.5 py-2 min-h-[38px] text-xs font-medium text-slate-700 dark:text-slate-200 hover:border-blue-300 dark:hover:border-blue-700 rounded-lg transition-colors whitespace-nowrap shrink-0"
          >
            <RefreshCw className={`w-3.5 h-3.5 text-blue-600 dark:text-blue-400 ${refreshing ? 'animate-spin' : ''}`} />
            <span>{refreshing ? t.dashboard.rechecking : t.dashboard.recheckAll}</span>
          </button>
        </div>
      </div>

      {/* 4-Card Workspace Live KPI, Animated SVG Ring & Bar Graphic Strip */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        {/* Card 1: Tasks Pipeline + Animated SVG Completion Ring + Stacked Bar */}
        <button
          type="button"
          onClick={() => onOpenTab('tasks')}
          className="group cadence-stagger-1 text-left cadence-card-interactive rounded-xl p-5 flex flex-col justify-between"
        >
          <div>
            <div className="flex items-center justify-between text-xs text-slate-600 dark:text-slate-300 mb-2">
              <span className="inline-flex items-center gap-1.5 font-medium">
                <ListTodo className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400 shrink-0" />
                <span>{t.nav.tasks}</span>
              </span>
              <span className="font-mono tabular-nums text-[11px] text-blue-600 dark:text-blue-400">
                {summary.doneCount}/{summary.activeCount} {t.dashboard.doneLabel}
              </span>
            </div>

            <div className="flex items-center justify-between gap-3">
              <div>
                <div className="text-2xl font-semibold font-mono tabular-nums text-slate-900 dark:text-slate-100">
                  {summary.openCount} {t.tasks.activeCount}
                </div>
                <div className="text-[11px] font-mono tabular-nums text-slate-500 dark:text-slate-400 mt-0.5">
                  {summary.inProgressCount} {t.status.in_progress}
                </div>
              </div>

              {/* Animated SVG Completion Ring */}
              <svg
                width="46"
                height="46"
                viewBox="0 0 46 46"
                className="shrink-0 transition-transform duration-200 group-hover:scale-105"
                aria-hidden="true"
              >
                <defs>
                  <linearGradient id={`${svgBaseId}-task-ring`} x1="0%" y1="0%" x2="100%" y2="100%">
                    <stop offset="0%" stopColor="#10b981" />
                    <stop offset="55%" stopColor="#06b6d4" />
                    <stop offset="100%" stopColor="#3b82f6" />
                  </linearGradient>
                </defs>
                <circle
                  cx="23"
                  cy="23"
                  r={taskRingR}
                  fill="none"
                  className="stroke-slate-200/80 dark:stroke-slate-800"
                  strokeWidth="4.5"
                />
                <circle
                  cx="23"
                  cy="23"
                  r={taskRingR}
                  fill="none"
                  stroke={`url(#${svgBaseId}-task-ring)`}
                  strokeWidth="4.5"
                  strokeLinecap="round"
                  strokeDasharray={taskRingC}
                  strokeDashoffset={taskRingOffset}
                  transform="rotate(-90 23 23)"
                  className="transition-all duration-500 ease-out"
                />
                <text
                  x="23"
                  y="26"
                  textAnchor="middle"
                  className="fill-slate-800 dark:fill-slate-100 text-[10px] font-mono font-semibold tabular-nums"
                >
                  {summary.completionPct}%
                </text>
              </svg>
            </div>

            {/* 3-Segment Pipeline Stacked Bar Graphic */}
            <div className="mt-3 h-2.5 w-full rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden flex gap-0.5 p-0.5">
              {summary.activeCount > 0 ? (
                <>
                  {summary.doneCount > 0 && (
                    <div
                      className="h-full rounded-full bg-gradient-to-r from-emerald-500 to-teal-400 transition-all duration-300"
                      style={{ width: `${(summary.doneCount / summary.activeCount) * 100}%` }}
                      title={`${summary.doneCount} ${t.status.done}`}
                    />
                  )}
                  {summary.inProgressCount > 0 && (
                    <div
                      className="h-full rounded-full bg-gradient-to-r from-blue-600 to-blue-400 cadence-bar-sheen transition-all duration-300"
                      style={{ width: `${(summary.inProgressCount / summary.activeCount) * 100}%` }}
                      title={`${summary.inProgressCount} ${t.status.in_progress}`}
                    />
                  )}
                  {summary.todoCount > 0 && (
                    <div
                      className="h-full rounded-full bg-sky-300 dark:bg-sky-700/80 transition-all duration-300"
                      style={{ width: `${(summary.todoCount / summary.activeCount) * 100}%` }}
                      title={`${summary.todoCount} ${t.status.todo}`}
                    />
                  )}
                </>
              ) : (
                <div className="h-full w-full rounded-full bg-slate-200/70 dark:bg-slate-700/60" />
              )}
            </div>
          </div>

          <div className="mt-3 flex items-center justify-between gap-2 text-xs text-slate-500 dark:text-slate-400 font-mono tabular-nums">
            <span className="inline-flex items-center gap-1.5 truncate">
              <CheckCircle2 className="w-3.5 h-3.5 text-emerald-500 shrink-0" />
              <span className="truncate">
                {summary.overdueCount > 0
                  ? `${summary.overdueCount} ${t.tasks.overdueSuffix}`
                  : t.tasks.onSchedule}
              </span>
            </span>
            <ArrowUpRight className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400 opacity-60 group-hover:opacity-100 shrink-0" />
          </div>
        </button>

        {/* Card 2: Host Compute + Animated Dual-Arc CPU/RAM Ring + 14-Bar Sparkbar */}
        <button
          type="button"
          onClick={() => onOpenTab('system')}
          className="group cadence-stagger-2 text-left cadence-card-interactive rounded-xl p-5 flex flex-col justify-between"
        >
          <div>
            <div className="flex items-center justify-between text-xs text-slate-600 dark:text-slate-300 mb-2">
              <span className="inline-flex items-center gap-1.5 font-medium">
                <Cpu className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400 shrink-0" />
                <span>{t.nav.system}</span>
              </span>
              <span className="font-mono tabular-nums text-[11px] text-slate-500 dark:text-slate-400">
                {snapshot ? `${snapshot.memory.usedPercent.toFixed(0)}% RAM` : '--'}
              </span>
            </div>

            <div className="flex items-center justify-between gap-3">
              <div>
                <div className="text-2xl font-semibold font-mono tabular-nums text-slate-900 dark:text-slate-100">
                  {snapshot ? `${snapshot.cpu.usagePercent.toFixed(0)}% CPU` : '--'}
                </div>
                <div className="text-[11px] font-mono tabular-nums text-slate-500 dark:text-slate-400 mt-0.5">
                  {snapshot ? `Load ${snapshot.cpu.loadAvg[0].toFixed(2)}` : t.system.connectingStream}
                </div>
              </div>

              {/* Dual Concentric Live Arc Gauge (Outer = CPU, Inner = RAM) */}
              <svg
                width="46"
                height="46"
                viewBox="0 0 46 46"
                className="shrink-0 transition-transform duration-200 group-hover:scale-105"
                aria-hidden="true"
              >
                <circle
                  cx="23"
                  cy="23"
                  r={cpuOuterR}
                  fill="none"
                  className="stroke-slate-200/80 dark:stroke-slate-800"
                  strokeWidth="3.8"
                />
                <circle
                  cx="23"
                  cy="23"
                  r={cpuOuterR}
                  fill="none"
                  stroke={
                    cpuVal >= Math.min(95, thresholds.cpuWarning + 15)
                      ? '#f43f5e'
                      : cpuVal >= thresholds.cpuWarning
                        ? '#f59e0b'
                        : '#10b981'
                  }
                  strokeWidth="3.8"
                  strokeLinecap="round"
                  strokeDasharray={cpuOuterC}
                  strokeDashoffset={cpuOuterOffset}
                  transform="rotate(-90 23 23)"
                  className="transition-all duration-500 ease-out"
                />
                <circle
                  cx="23"
                  cy="23"
                  r={ramInnerR}
                  fill="none"
                  className="stroke-slate-200/70 dark:stroke-slate-800/80"
                  strokeWidth="3.4"
                />
                <circle
                  cx="23"
                  cy="23"
                  r={ramInnerR}
                  fill="none"
                  stroke={memVal >= thresholds.memWarning ? '#f59e0b' : '#6366f1'}
                  strokeWidth="3.4"
                  strokeLinecap="round"
                  strokeDasharray={ramInnerC}
                  strokeDashoffset={ramInnerOffset}
                  transform="rotate(-90 23 23)"
                  className="transition-all duration-500 ease-out"
                />
              </svg>
            </div>

            {/* Live Mini 14-Bar CPU Sparkbar + Animated RAM Progress Strip */}
            <div className="mt-2.5 space-y-1.5">
              <div className="h-5 flex items-end gap-[3px]" aria-hidden="true">
                {(miniCpuBars.length > 0
                  ? miniCpuBars
                  : Array.from({ length: 14 }, (_, idx) => ({ timestamp: idx, cpuPercent: 18 }))
                ).map((pt, idx) => {
                  const pct = Math.min(100, Math.max(12, pt.cpuPercent));
                  const barTone =
                    pt.cpuPercent >= Math.min(95, thresholds.cpuWarning + 15)
                      ? 'bg-rose-500 dark:bg-rose-400'
                      : pt.cpuPercent >= thresholds.cpuWarning
                        ? 'bg-amber-500 dark:bg-amber-400'
                        : 'bg-emerald-500/85 dark:bg-emerald-400/85';
                  return (
                    <span
                      key={`${pt.timestamp}-${idx}`}
                      className={`flex-1 rounded-t-[2px] transition-all duration-200 ${
                        miniCpuBars.length > 0 ? barTone : 'bg-slate-200 dark:bg-slate-800'
                      }`}
                      style={{ height: `${pct}%` }}
                    />
                  );
                })}
              </div>
              <div className="h-1.5 w-full rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
                <div
                  className={`h-full rounded-full bg-gradient-to-r from-emerald-500 via-teal-400 to-cyan-500 transition-all duration-300 ${
                    streamStatus === 'live' ? 'cadence-bar-sheen' : ''
                  }`}
                  style={{ width: `${snapshot ? Math.min(100, snapshot.memory.usedPercent) : 0}%` }}
                />
              </div>
            </div>
          </div>

          <div className="mt-3 flex items-center justify-between gap-2 text-xs font-mono tabular-nums">
            <span className={`inline-flex items-center gap-1.5 ${hostStatusTone}`}>
              <Activity className="w-3.5 h-3.5 shrink-0" />
              <span>
                {hostStatusLabel}
                {snapshot ? ` · ${snapshot.cpu.coreCount}c` : ''}
              </span>
            </span>
            <ArrowUpRight className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400 opacity-60 group-hover:opacity-100 shrink-0" />
          </div>
        </button>

        {/* Card 3: Connected Devices + Animated Orbital Topology + Fleet Presence Bars */}
        <button
          type="button"
          onClick={() => onOpenTab('devices')}
          className="group cadence-stagger-3 text-left cadence-card-interactive rounded-xl p-5 flex flex-col justify-between"
        >
          <div>
            <div className="flex items-center justify-between text-xs text-slate-600 dark:text-slate-300 mb-2">
              <span className="inline-flex items-center gap-1.5 font-medium">
                {isAndroidDeviceMeta(clientDevice.platform, clientDevice.browser, clientDevice.deviceName) ? (
                  <Smartphone className="w-3.5 h-3.5 text-cyan-600 dark:text-cyan-400 shrink-0" />
                ) : (
                  <Laptop className="w-3.5 h-3.5 text-cyan-600 dark:text-cyan-400 shrink-0" />
                )}
                <span>{t.nav.devices}</span>
              </span>
              {clientDevice.downlinkMbps !== null && (
                <span className="text-[11px] font-mono tabular-nums text-cyan-600 dark:text-cyan-400">
                  {clientDevice.downlinkMbps} Mbps
                </span>
              )}
            </div>

            <div className="flex items-center justify-between gap-3">
              <div className="min-w-0">
                <div className="text-2xl font-semibold font-mono tabular-nums text-slate-900 dark:text-slate-100 truncate">
                  {userSignedIn
                    ? `${summary.onlineDevices} / ${summary.totalDevices} ${t.devices.online}`
                    : clientDevice.browser}
                </div>
                <div className="text-[11px] font-mono tabular-nums text-slate-500 dark:text-slate-400 mt-0.5 truncate">
                  {clientDevice.cpuCores > 0
                    ? `${clientDevice.platform} · ${clientDevice.cpuCores}c`
                    : clientDevice.platform}
                </div>
              </div>

              {/* Animated SVG Orbital Hub & Satellite Topology */}
              <svg
                width="48"
                height="48"
                viewBox="0 0 48 48"
                className="shrink-0 transition-transform duration-200 group-hover:scale-105"
                aria-hidden="true"
              >
                <g className={clientDevice.online ? 'cadence-orbit-spin' : ''}>
                  <circle
                    cx="24"
                    cy="24"
                    r="16"
                    fill="none"
                    className="stroke-cyan-500/35 dark:stroke-cyan-400/35"
                    strokeWidth="1.25"
                    strokeDasharray="3 3"
                  />
                  {deviceSatellites.map((sat) => (
                    <g key={sat.key}>
                      <line
                        x1="24"
                        y1="24"
                        x2={sat.cx}
                        y2={sat.cy}
                        className={
                          sat.online
                            ? 'stroke-cyan-500/45 dark:stroke-cyan-400/45'
                            : 'stroke-slate-300 dark:stroke-slate-700'
                        }
                        strokeWidth="1"
                      />
                      <circle
                        cx={sat.cx}
                        cy={sat.cy}
                        r="2.75"
                        className={
                          sat.online
                            ? 'fill-cyan-500 dark:fill-cyan-400'
                            : 'fill-slate-400 dark:fill-slate-600'
                        }
                      />
                    </g>
                  ))}
                </g>
                {clientDevice.online && (
                  <circle
                    cx="24"
                    cy="24"
                    r="6"
                    className="fill-cyan-500/25 dark:fill-cyan-400/25 cadence-live-halo"
                  />
                )}
                <circle
                  cx="24"
                  cy="24"
                  r="4.5"
                  className={
                    clientDevice.online
                      ? 'fill-blue-600 dark:fill-cyan-400'
                      : 'fill-amber-500'
                  }
                />
              </svg>
            </div>

            {/* Segmented Device Fleet Bar Graphic */}
            <div className="mt-3 flex items-center gap-1 h-2.5">
              {userSignedIn && summary.totalDevices > 0 ? (
                devices.slice(0, 10).map((device) => (
                  <span
                    key={device.id}
                    title={`${device.deviceName} · ${device.isOnline ? t.devices.online : t.devices.offline}`}
                    className={`flex-1 h-full rounded-sm transition-all duration-300 ${
                      device.isOnline
                        ? 'bg-gradient-to-r from-cyan-500 to-sky-500 cadence-bar-sheen'
                        : 'bg-slate-200 dark:bg-slate-800'
                    }`}
                  />
                ))
              ) : (
                <div className="h-full w-full rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
                  <div
                    className="h-full rounded-full bg-gradient-to-r from-cyan-500 to-blue-500 cadence-bar-sheen transition-all duration-300"
                    style={{ width: `${clientHeapPct ?? (clientDevice.online ? 100 : 25)}%` }}
                  />
                </div>
              )}
            </div>
          </div>

          <div className="mt-3 flex items-center justify-between gap-2 text-xs text-slate-500 dark:text-slate-400 truncate">
            <span className="inline-flex items-center gap-1.5 truncate">
              {clientDevice.online ? (
                <Wifi className="w-3.5 h-3.5 text-cyan-600 dark:text-cyan-400 shrink-0" />
              ) : (
                <WifiOff className="w-3.5 h-3.5 text-amber-500 shrink-0" />
              )}
              <span className="truncate">{clientDevice.deviceName}</span>
            </span>
            <ArrowUpRight className="w-3.5 h-3.5 text-cyan-600 dark:text-cyan-400 opacity-60 group-hover:opacity-100 shrink-0" />
          </div>
        </button>

        {/* Card 4: Security & Smart Protection + Animated Shield Integrity Gauge */}
        <button
          type="button"
          onClick={() => onOpenTab('security')}
          className="group cadence-stagger-4 text-left cadence-card-interactive rounded-xl p-5 flex flex-col justify-between"
        >
          <div>
            <div className="flex items-center justify-between text-xs text-slate-600 dark:text-slate-300 mb-2">
              <span className="inline-flex items-center gap-1.5 font-medium">
                {summary.latestScan?.overallStatus === 'at_risk' ||
                summary.latestScan?.overallStatus === 'attention' ? (
                  <ShieldAlert className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400 shrink-0" />
                ) : (
                  <ShieldCheck className="w-3.5 h-3.5 text-violet-600 dark:text-violet-400 shrink-0" />
                )}
                <span>{t.nav.security}</span>
              </span>
              {summary.latestScan && (
                <span className="text-[11px] font-mono tabular-nums text-slate-500 dark:text-slate-400 shrink-0">
                  {summary.latestScan.passedChecks}/{summary.latestScan.totalChecks}
                </span>
              )}
            </div>

            <div className="flex items-center justify-between gap-3">
              <div className="min-w-0">
                <div className={`text-xl font-semibold font-display truncate ${securityTone}`}>
                  {securityLabel}
                </div>
                <div className="text-[11px] font-mono tabular-nums text-slate-500 dark:text-slate-400 mt-0.5 truncate">
                  {secureContextActive ? 'TLS · WebCrypto' : 'Local session'}
                </div>
              </div>

              {/* Animated SVG Shield Integrity Ring */}
              <svg
                width="46"
                height="46"
                viewBox="0 0 46 46"
                className="shrink-0 transition-transform duration-200 group-hover:scale-105"
                aria-hidden="true"
              >
                <defs>
                  <linearGradient id={`${svgBaseId}-sec-ring`} x1="0%" y1="0%" x2="100%" y2="100%">
                    <stop
                      offset="0%"
                      stopColor={
                        summary.latestScan?.overallStatus === 'at_risk'
                          ? '#f43f5e'
                          : summary.latestScan?.overallStatus === 'attention'
                            ? '#f59e0b'
                            : '#8b5cf6'
                      }
                    />
                    <stop
                      offset="100%"
                      stopColor={
                        summary.latestScan?.overallStatus === 'at_risk'
                          ? '#ef4444'
                          : summary.latestScan?.overallStatus === 'attention'
                            ? '#f97316'
                            : '#10b981'
                      }
                    />
                  </linearGradient>
                </defs>
                <circle
                  cx="23"
                  cy="23"
                  r={secRingR}
                  fill="none"
                  className="stroke-slate-200/80 dark:stroke-slate-800"
                  strokeWidth="4.5"
                />
                <circle
                  cx="23"
                  cy="23"
                  r={secRingR}
                  fill="none"
                  stroke={`url(#${svgBaseId}-sec-ring)`}
                  strokeWidth="4.5"
                  strokeLinecap="round"
                  strokeDasharray={secRingC}
                  strokeDashoffset={secRingOffset}
                  transform="rotate(-90 23 23)"
                  className="transition-all duration-500 ease-out"
                />
                <text
                  x="23"
                  y="26"
                  textAnchor="middle"
                  className="fill-slate-800 dark:fill-slate-100 text-[10px] font-mono font-semibold tabular-nums"
                >
                  {Math.round(securityPassRatio * 100)}%
                </text>
              </svg>
            </div>

            {/* 5-Segment Safeguard Health Bar Graphic */}
            <div className="mt-3 grid grid-cols-5 gap-1 h-2.5">
              {Array.from({ length: 5 }, (_, idx) => {
                const scan = summary.latestScan;
                let segmentColor = 'bg-slate-200 dark:bg-slate-800';
                if (scan && scan.totalChecks > 0) {
                  const passedSlots = Math.round((scan.passedChecks / scan.totalChecks) * 5);
                  const warningSlots = Math.round((scan.warningChecks / scan.totalChecks) * 5);
                  if (idx < passedSlots) {
                    segmentColor = 'bg-gradient-to-r from-emerald-500 to-teal-400';
                  } else if (idx < passedSlots + warningSlots) {
                    segmentColor = 'bg-amber-500';
                  } else {
                    segmentColor = 'bg-rose-500';
                  }
                } else {
                  const runtimeChecks = [
                    secureContextActive,
                    webCryptoActive,
                    clientDevice.online,
                    streamStatus === 'live',
                    true,
                  ];
                  segmentColor = runtimeChecks[idx]
                    ? 'bg-gradient-to-r from-violet-500 to-emerald-500'
                    : 'bg-amber-500';
                }
                return <span key={idx} className={`h-full rounded-sm transition-colors duration-300 ${segmentColor}`} />;
              })}
            </div>
          </div>

          <div className="mt-3 flex items-center justify-between gap-2 text-xs text-slate-500 dark:text-slate-400">
            <span className="inline-flex items-center gap-1.5 truncate">
              <Lock className="w-3.5 h-3.5 text-violet-600 dark:text-violet-400 shrink-0" />
              <span className="truncate">
                {summary.latestScan
                  ? `${summary.latestScan.passedChecks}/${summary.latestScan.totalChecks} ${t.security.nominalStatus}`
                  : secureContextActive
                    ? 'HTTPS · WebCrypto Active'
                    : 'Local session'}
              </span>
            </span>
            <ArrowUpRight className="w-3.5 h-3.5 text-violet-600 dark:text-violet-400 opacity-60 group-hover:opacity-100 shrink-0" />
          </div>
        </button>
      </div>

      {/* Interactive Live Telemetry Bar Spectrum / Curve & Task Pipeline Donut / Bars */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-stretch">
        {/* Left 7 Cols: Live Telemetry Bar Spectrum & Trend Curve + Per-Core CPU Bars */}
        <section className="lg:col-span-7 cadence-card rounded-xl overflow-hidden flex flex-col justify-between">
          <div>
            <div className="px-5 py-4 border-b border-slate-200/80 dark:border-slate-800/80 flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-3 min-w-0">
                <span className="w-8 h-8 rounded-lg bg-indigo-500/12 dark:bg-indigo-500/20 text-indigo-600 dark:text-indigo-400 flex items-center justify-center shrink-0">
                  <BarChart3 className="w-4 h-4" />
                </span>
                <div className="min-w-0">
                  <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100 font-display truncate">
                    {t.dashboard.liveTelemetrySpectrum}
                  </h2>
                  <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400 truncate">
                    {t.dashboard.liveTelemetrySpectrumDesc}
                  </p>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2 shrink-0">
                {/* Chart Mode Toggle: Bars vs Trend Curve */}
                <div
                  role="tablist"
                  aria-label="Chart visual mode"
                  className="inline-flex items-center p-1 bg-slate-100/90 dark:bg-slate-800/80 rounded-lg"
                >
                  <button
                    type="button"
                    role="tab"
                    aria-selected={spectrumMode === 'bars'}
                    onClick={() => {
                      setSpectrumMode('bars');
                      setHoveredBarIdx(null);
                    }}
                    className={`inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                      spectrumMode === 'bars'
                        ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-xs'
                        : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                    }`}
                  >
                    <BarChart3 className="w-3.5 h-3.5" />
                    <span>{t.dashboard.barsView}</span>
                  </button>
                  <button
                    type="button"
                    role="tab"
                    aria-selected={spectrumMode === 'trend'}
                    onClick={() => {
                      setSpectrumMode('trend');
                      setHoveredBarIdx(null);
                    }}
                    className={`inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                      spectrumMode === 'trend'
                        ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-xs'
                        : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                    }`}
                  >
                    <Activity className="w-3.5 h-3.5" />
                    <span>{t.dashboard.curveView}</span>
                  </button>
                </div>

                {/* Metric Selector: CPU / RAM / Loop */}
                <div
                  role="tablist"
                  aria-label="Telemetry metric selector"
                  className="inline-flex items-center p-1 bg-slate-100/90 dark:bg-slate-800/80 rounded-lg"
                >
                  {(
                    [
                      { id: 'cpu', label: 'CPU' },
                      { id: 'memory', label: 'RAM' },
                      { id: 'loop', label: 'Loop' },
                    ] as const
                  ).map((tab) => {
                    const selected = spectrumMetric === tab.id;
                    return (
                      <button
                        key={tab.id}
                        type="button"
                        role="tab"
                        aria-selected={selected}
                        onClick={() => {
                          setSpectrumMetric(tab.id);
                          setHoveredBarIdx(null);
                        }}
                        className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                          selected
                            ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-xs'
                            : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                        }`}
                      >
                        {tab.label}
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>

            <div className="p-5">
              {/* Live Value + Trend Readout */}
              <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
                <div className="flex items-baseline gap-2.5">
                  <span className="text-3xl font-semibold font-mono tabular-nums text-slate-900 dark:text-slate-100">
                    {spectrumData.latestVal.toFixed(spectrumData.decimals)}
                    <span className="text-sm font-normal text-slate-500 dark:text-slate-400 ml-0.5">
                      {spectrumData.unit}
                    </span>
                  </span>

                  <span
                    className={`inline-flex items-center gap-1 text-xs font-medium font-mono tabular-nums ${
                      spectrumData.trend === 'rising'
                        ? 'text-amber-600 dark:text-amber-400'
                        : spectrumData.trend === 'cooling'
                          ? 'text-emerald-600 dark:text-emerald-400'
                          : 'text-slate-500 dark:text-slate-400'
                    }`}
                  >
                    {spectrumData.trend === 'rising' ? (
                      <TrendingUp className="w-3.5 h-3.5" />
                    ) : spectrumData.trend === 'cooling' ? (
                      <TrendingDown className="w-3.5 h-3.5" />
                    ) : (
                      <Minus className="w-3.5 h-3.5" />
                    )}
                    <span>
                      {spectrumData.trend === 'rising'
                        ? t.dashboard.trendRising
                        : spectrumData.trend === 'cooling'
                          ? t.dashboard.trendCooling
                          : t.dashboard.trendSteady}
                    </span>
                  </span>
                </div>

                <div className="text-xs font-mono tabular-nums text-slate-500 dark:text-slate-400">
                  {hoveredBar ? (
                    <span className="text-slate-900 dark:text-slate-100 font-medium">
                      {formatTimeClock(hoveredBar.timestamp)} · {hoveredBar.value.toFixed(spectrumData.decimals)}
                      {spectrumData.unit}
                    </span>
                  ) : (
                    <span>
                      {spectrumData.points.length} {t.dashboard.samplesSuffix} · {t.dashboard.hoverBarHint}
                    </span>
                  )}
                </div>
              </div>

              {/* Live Chart Viewport: Animated Bar Spectrum OR Interactive SVG Area Trend Curve */}
              {spectrumData.points.length === 0 ? (
                <div className="h-36 flex items-center justify-center text-xs text-slate-500 dark:text-slate-400 border border-dashed border-slate-200 dark:border-slate-800 rounded-lg">
                  {t.system.connectingStream}
                </div>
              ) : spectrumMode === 'bars' ? (
                <div className="relative h-36 pt-2 pb-1">
                  {/* Threshold dashed marker */}
                  <div
                    className="absolute inset-x-0 border-t border-dashed border-amber-500/70 dark:border-amber-400/60 pointer-events-none z-10 flex justify-end"
                    style={{
                      bottom: `${Math.min(96, Math.max(4, (spectrumData.thresholdVal / spectrumData.scaleMax) * 100))}%`,
                    }}
                  >
                    <span className="text-[10px] font-mono tabular-nums text-amber-600 dark:text-amber-400 -mt-4 bg-white/85 dark:bg-slate-900/85 px-1 rounded">
                      {spectrumData.thresholdVal}
                      {spectrumData.unit}
                    </span>
                  </div>

                  <div
                    className="h-full flex items-end gap-[3px]"
                    onMouseLeave={() => setHoveredBarIdx(null)}
                  >
                    {spectrumData.points.map((pt, idx) => {
                      const heightPct = Math.min(100, Math.max(6, (pt.value / spectrumData.scaleMax) * 100));
                      const isCritical = pt.value >= spectrumData.thresholdVal * 1.15;
                      const isElevated = pt.value >= spectrumData.thresholdVal;
                      const barGradient = isCritical
                        ? 'from-rose-600 to-red-400'
                        : isElevated
                          ? 'from-amber-500 to-orange-400'
                          : spectrumMetric === 'cpu'
                            ? 'from-blue-600 via-cyan-500 to-emerald-400'
                            : spectrumMetric === 'memory'
                              ? 'from-violet-600 via-indigo-500 to-cyan-400'
                              : 'from-emerald-600 via-teal-500 to-sky-400';

                      const activeHover = hoveredBarIdx === idx;
                      const isLatest = idx === spectrumData.points.length - 1;
                      return (
                        <button
                          key={`${pt.timestamp}-${idx}`}
                          type="button"
                          onMouseEnter={() => setHoveredBarIdx(idx)}
                          onFocus={() => setHoveredBarIdx(idx)}
                          aria-label={`${formatTimeClock(pt.timestamp)}: ${pt.value.toFixed(spectrumData.decimals)}${spectrumData.unit}`}
                          className="flex-1 h-full flex items-end rounded-xs focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600 focus-visible:ring-offset-1 group/bar"
                        >
                          <span
                            className={`w-full rounded-t-[3px] bg-gradient-to-t ${barGradient} transition-all duration-200 ${
                              activeHover
                                ? 'opacity-100 scale-y-105 brightness-110'
                                : hoveredBarIdx !== null
                                  ? 'opacity-50'
                                  : isLatest
                                    ? 'opacity-100 ring-1 ring-white/50 dark:ring-slate-200/40'
                                    : 'opacity-90 hover:opacity-100'
                            }`}
                            style={{ height: `${heightPct}%` }}
                          />
                        </button>
                      );
                    })}
                  </div>
                </div>
              ) : (
                <div className="relative h-36">
                  <svg
                    viewBox={`0 0 ${trendGeometry.W} ${trendGeometry.H}`}
                    className="w-full h-full overflow-visible select-none"
                    role="img"
                    aria-label={`${t.dashboard.liveTelemetrySpectrum} ${spectrumMetric}`}
                    onMouseLeave={() => setHoveredBarIdx(null)}
                    onMouseMove={(e) => {
                      if (trendGeometry.coords.length === 0) return;
                      const rect = e.currentTarget.getBoundingClientRect();
                      const relX = ((e.clientX - rect.left) / rect.width) * trendGeometry.W;
                      let bestIdx = 0;
                      let bestDist = Infinity;
                      for (let i = 0; i < trendGeometry.coords.length; i++) {
                        const d = Math.abs(trendGeometry.coords[i].x - relX);
                        if (d < bestDist) {
                          bestDist = d;
                          bestIdx = i;
                        }
                      }
                      setHoveredBarIdx(bestIdx);
                    }}
                  >
                    <defs>
                      <linearGradient id={`${svgBaseId}-trend-fill`} x1="0" y1="0" x2="0" y2="1">
                        <stop offset="0%" stopColor={trendStrokeColor} stopOpacity={0.34} />
                        <stop offset="100%" stopColor={trendStrokeColor} stopOpacity={0.02} />
                      </linearGradient>
                    </defs>

                    {/* Subtle horizontal guide lines */}
                    {[0.25, 0.5, 0.75, 1].map((ratio) => {
                      const y = trendGeometry.padT + trendGeometry.plotH * ratio;
                      return (
                        <line
                          key={ratio}
                          x1={8}
                          y1={y}
                          x2={trendGeometry.W - 8}
                          y2={y}
                          className="stroke-slate-100 dark:stroke-slate-800/80"
                          strokeWidth={1}
                        />
                      );
                    })}

                    {/* Threshold line */}
                    <line
                      x1={8}
                      y1={trendGeometry.thresholdY}
                      x2={trendGeometry.W - 8}
                      y2={trendGeometry.thresholdY}
                      className="stroke-amber-500/70 dark:stroke-amber-400/60"
                      strokeWidth={1}
                      strokeDasharray="4 4"
                    />

                    {/* Area & Curve */}
                    {trendGeometry.areaPath && (
                      <path d={trendGeometry.areaPath} fill={`url(#${svgBaseId}-trend-fill)`} />
                    )}
                    {trendGeometry.linePath && (
                      <path
                        d={trendGeometry.linePath}
                        fill="none"
                        stroke={trendStrokeColor}
                        strokeWidth={2.5}
                        strokeLinecap="round"
                        strokeLinejoin="round"
                      />
                    )}

                    {/* Animated Live Endpoint Beacon */}
                    {hoveredBarIdx === null && trendGeometry.coords.length > 0 && (
                      <g>
                        {streamStatus === 'live' && (
                          <circle
                            cx={trendGeometry.coords[trendGeometry.coords.length - 1].x}
                            cy={trendGeometry.coords[trendGeometry.coords.length - 1].y}
                            r={9}
                            fill={trendStrokeColor}
                            className="cadence-live-halo"
                          />
                        )}
                        <circle
                          cx={trendGeometry.coords[trendGeometry.coords.length - 1].x}
                          cy={trendGeometry.coords[trendGeometry.coords.length - 1].y}
                          r={4}
                          fill={trendStrokeColor}
                          className="stroke-white dark:stroke-slate-900"
                          strokeWidth={2}
                        />
                      </g>
                    )}

                    {/* Hover crosshair */}
                    {hoveredBarIdx !== null && trendGeometry.coords[hoveredBarIdx] && (
                      <g>
                        <line
                          x1={trendGeometry.coords[hoveredBarIdx].x}
                          y1={trendGeometry.padT}
                          x2={trendGeometry.coords[hoveredBarIdx].x}
                          y2={trendGeometry.padT + trendGeometry.plotH}
                          className="stroke-slate-400 dark:stroke-slate-500"
                          strokeWidth={1}
                          strokeDasharray="3 3"
                        />
                        <circle
                          cx={trendGeometry.coords[hoveredBarIdx].x}
                          cy={trendGeometry.coords[hoveredBarIdx].y}
                          r={4.5}
                          fill={trendStrokeColor}
                          className="stroke-white dark:stroke-slate-900"
                          strokeWidth={2}
                        />
                      </g>
                    )}
                  </svg>
                </div>
              )}

              {/* Min / Avg / Peak Summary Strip */}
              <div className="mt-3 pt-3 border-t border-slate-100 dark:border-slate-800 flex flex-wrap items-center justify-between gap-3 text-xs font-mono tabular-nums text-slate-500 dark:text-slate-400">
                <div className="flex flex-wrap items-center gap-4">
                  <span>
                    Min{' '}
                    <strong className="font-medium text-slate-900 dark:text-slate-100">
                      {spectrumData.min.toFixed(spectrumData.decimals)}
                      {spectrumData.unit}
                    </strong>
                  </span>
                  <span>
                    Avg{' '}
                    <strong className="font-medium text-slate-900 dark:text-slate-100">
                      {spectrumData.avg.toFixed(spectrumData.decimals)}
                      {spectrumData.unit}
                    </strong>
                  </span>
                  <span>
                    Peak{' '}
                    <strong className="font-medium text-slate-900 dark:text-slate-100">
                      {spectrumData.peak.toFixed(spectrumData.decimals)}
                      {spectrumData.unit}
                    </strong>
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => onOpenTab('system')}
                  className="font-sans text-xs font-medium text-blue-700 dark:text-blue-400 hover:underline inline-flex items-center gap-1 whitespace-nowrap"
                >
                  <span>{t.dashboard.openMonitorBtn}</span>
                  <ArrowUpRight className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>
          </div>

          {/* Per-Core Live CPU Bars (Separated by Hairline Divider) */}
          {sortedCores.length > 0 && (
            <div className="px-5 py-4 border-t border-slate-200/80 dark:border-slate-800/80">
              <div className="flex items-center justify-between gap-2 mb-3">
                <span className="text-xs font-semibold text-slate-800 dark:text-slate-200 flex items-center gap-1.5">
                  <Cpu className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
                  <span>{t.dashboard.perCoreBarsTitle}</span>
                </span>
                <span className="text-[11px] font-mono tabular-nums text-slate-500 dark:text-slate-400">
                  {snapshot?.cpu.coreCount} cores · User / Sys
                </span>
              </div>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-x-4 gap-y-2.5">
                {sortedCores.map((core) => (
                  <div key={core.core} className="space-y-1">
                    <div className="flex items-center justify-between text-[11px] font-mono tabular-nums">
                      <span className="text-slate-500 dark:text-slate-400">C{core.core}</span>
                      <span className="font-medium text-slate-800 dark:text-slate-200">
                        {core.usagePercent.toFixed(0)}%
                      </span>
                    </div>
                    <div className="h-1.5 w-full rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden flex">
                      <div
                        className={`h-full bg-gradient-to-r from-blue-600 to-blue-400 transition-all duration-300 ${
                          core.usagePercent >= 40 ? 'cadence-bar-sheen' : ''
                        }`}
                        style={{ width: `${Math.min(100, core.userPercent)}%` }}
                      />
                      <div
                        className="h-full bg-amber-500 transition-all duration-300"
                        style={{ width: `${Math.min(100 - Math.min(100, core.userPercent), core.sysPercent)}%` }}
                      />
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}
        </section>

        {/* Right 5 Cols: Animated SVG Pipeline Donut, Priority Bars & Host Capacity Bars */}
        <section className="lg:col-span-5 cadence-card rounded-xl overflow-hidden flex flex-col justify-between">
          <div>
            <div className="px-5 py-4 border-b border-slate-200/80 dark:border-slate-800/80 flex items-center justify-between gap-3">
              <div className="flex items-center gap-3 min-w-0">
                <span className="w-8 h-8 rounded-lg bg-cyan-500/12 dark:bg-cyan-500/20 text-cyan-600 dark:text-cyan-400 flex items-center justify-center shrink-0">
                  <Layers className="w-4 h-4" />
                </span>
                <div className="min-w-0">
                  <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100 font-display truncate">
                    {t.dashboard.workloadBreakdownTitle}
                  </h2>
                  <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400 truncate">
                    {t.dashboard.workloadBreakdownDesc}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => onOpenTab('tasks')}
                className="text-xs font-medium text-blue-700 dark:text-blue-400 hover:underline whitespace-nowrap shrink-0"
              >
                {t.dashboard.openTasksBtn}
              </button>
            </div>

            {!userSignedIn ? (
              <div className="p-5 space-y-4">
                <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
                  {t.dashboard.signInToSyncPrompt}
                </p>
                <button
                  type="button"
                  onClick={() => void onSignIn()}
                  className="cadence-btn-primary px-4 py-2 min-h-[38px] text-xs font-medium rounded-lg whitespace-nowrap shadow-xs"
                >
                  {t.nav.signInGoogle}
                </button>
              </div>
            ) : (
              <div className="p-5 space-y-5">
                {/* Interactive Animated SVG Task Pipeline Donut + Legend */}
                <div className="flex items-center gap-5">
                  <svg
                    width="96"
                    height="96"
                    viewBox="0 0 96 96"
                    className="shrink-0"
                    role="img"
                    aria-label={t.dashboard.pipelineMixLabel}
                  >
                    <circle
                      cx="48"
                      cy="48"
                      r={pipelineDonut.r}
                      fill="none"
                      className="stroke-slate-100 dark:stroke-slate-800"
                      strokeWidth="10"
                    />
                    {pipelineDonut.segments.map((seg) => {
                      if (seg.count === 0) return null;
                      const isHovered = hoveredSlice === seg.key;
                      return (
                        <circle
                          key={seg.key}
                          cx="48"
                          cy="48"
                          r={pipelineDonut.r}
                          fill="none"
                          stroke={seg.stroke}
                          strokeWidth={isHovered ? 12 : 10}
                          strokeDasharray={`${seg.length} ${pipelineDonut.c}`}
                          strokeDashoffset={seg.offset}
                          transform="rotate(-90 48 48)"
                          opacity={hoveredSlice && !isHovered ? 0.45 : 1}
                          className="transition-all duration-300 cursor-pointer"
                          onMouseEnter={() => setHoveredSlice(seg.key)}
                          onMouseLeave={() => setHoveredSlice(null)}
                          onClick={() => onOpenTab('tasks')}
                        />
                      );
                    })}
                    <text
                      x="48"
                      y="46"
                      textAnchor="middle"
                      className="fill-slate-900 dark:fill-slate-100 text-sm font-mono font-bold tabular-nums"
                    >
                      {hoveredSlice
                        ? pipelineDonut.segments.find((s) => s.key === hoveredSlice)?.count ?? 0
                        : `${summary.completionPct}%`}
                    </text>
                    <text
                      x="48"
                      y="60"
                      textAnchor="middle"
                      className="fill-slate-500 dark:fill-slate-400 text-[9px] font-sans"
                    >
                      {hoveredSlice
                        ? pipelineDonut.segments.find((s) => s.key === hoveredSlice)?.label
                        : t.dashboard.doneLabel}
                    </text>
                  </svg>

                  <div className="flex-1 min-w-0 space-y-2">
                    <div className="text-xs font-semibold text-slate-800 dark:text-slate-200">
                      {t.dashboard.pipelineMixLabel}
                    </div>
                    {pipelineDonut.segments.map((seg) => (
                      <button
                        key={seg.key}
                        type="button"
                        onMouseEnter={() => setHoveredSlice(seg.key)}
                        onMouseLeave={() => setHoveredSlice(null)}
                        onClick={() => onOpenTab('tasks')}
                        className="w-full flex items-center justify-between text-xs hover:text-slate-900 dark:hover:text-slate-100 transition-colors"
                      >
                        <span className="inline-flex items-center gap-2 text-slate-600 dark:text-slate-300 truncate">
                          <span className={`w-2.5 h-2.5 rounded-xs shrink-0 ${seg.dotClass}`} />
                          <span className="truncate">{seg.label}</span>
                        </span>
                        <span className="font-mono tabular-nums font-medium text-slate-800 dark:text-slate-200">
                          {seg.count}
                        </span>
                      </button>
                    ))}
                  </div>
                </div>

                {/* Priority Mix Horizontal Bar Graphic */}
                <div className="pt-4 border-t border-slate-100 dark:border-slate-800">
                  <div className="flex items-center justify-between text-xs mb-2.5">
                    <span className="font-semibold text-slate-800 dark:text-slate-200">
                      {t.dashboard.priorityMixLabel}
                    </span>
                    <span className="font-mono tabular-nums text-slate-500 dark:text-slate-400">
                      {summary.openCount} {t.tasks.activeCount}
                    </span>
                  </div>
                  <div className="space-y-2.5">
                    {priorityRows.map((row) => {
                      const Icon = row.icon;
                      const pct =
                        summary.openCount > 0 ? Math.round((row.count / summary.openCount) * 100) : 0;
                      return (
                        <button
                          key={row.key}
                          type="button"
                          onClick={() => onOpenTab('tasks')}
                          className="w-full text-left group/prio space-y-1 rounded-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600 focus-visible:ring-offset-2"
                        >
                          <div className="flex items-center justify-between text-xs">
                            <span className="inline-flex items-center gap-1.5 text-slate-700 dark:text-slate-300 group-hover/prio:text-slate-900 dark:group-hover/prio:text-slate-100">
                              <Icon className={`w-3.5 h-3.5 shrink-0 ${row.iconClass}`} />
                              <span>{row.label}</span>
                            </span>
                            <span className="font-mono tabular-nums text-slate-600 dark:text-slate-300">
                              {row.count} · {pct}%
                            </span>
                          </div>
                          <div className="h-2 w-full rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
                            <div
                              className={`h-full rounded-full ${row.barClass} ${
                                row.sheen ? 'cadence-bar-sheen' : ''
                              } transition-all duration-300`}
                              style={{ width: `${row.count > 0 ? Math.max(4, pct) : 0}%` }}
                            />
                          </div>
                        </button>
                      );
                    })}
                  </div>
                </div>

                {/* Top Workspace Lists Stacked Progress Bars */}
                {summary.topLists.length > 0 && (
                  <div className="pt-4 border-t border-slate-100 dark:border-slate-800">
                    <div className="flex items-center justify-between text-xs mb-2.5">
                      <span className="font-semibold text-slate-800 dark:text-slate-200 inline-flex items-center gap-1.5">
                        <Folder className="w-3.5 h-3.5 text-violet-600 dark:text-violet-400" />
                        <span>{t.dashboard.listProgressLabel}</span>
                      </span>
                    </div>
                    <div className="space-y-2.5">
                      {summary.topLists.map((list) => {
                        const donePct = list.total > 0 ? Math.round((list.done / list.total) * 100) : 0;
                        return (
                          <div key={list.name} className="space-y-1">
                            <div className="flex items-center justify-between text-xs">
                              <span className="text-slate-700 dark:text-slate-300 truncate">{list.name}</span>
                              <span className="font-mono tabular-nums text-slate-500 dark:text-slate-400 shrink-0">
                                {list.done}/{list.total}
                              </span>
                            </div>
                            <div className="h-1.5 w-full rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden flex">
                              <div
                                className="h-full bg-gradient-to-r from-emerald-500 to-teal-400 transition-all duration-300"
                                style={{ width: `${donePct}%` }}
                              />
                              <div
                                className="h-full bg-blue-500/70 transition-all duration-300"
                                style={{ width: `${100 - donePct}%` }}
                              />
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                )}
              </div>
            )}
          </div>

          {/* Host Storage & Runtime Micro-Bars (Always live even when signed out) */}
          <div className="px-5 py-4 border-t border-slate-200/80 dark:border-slate-800/80 space-y-3">
            <div className="text-xs font-semibold text-slate-800 dark:text-slate-200">
              {t.dashboard.hostCapacityLabel}
            </div>

            {snapshot ? (
              <div className="space-y-2.5">
                {snapshot.disk && (
                  <div className="space-y-1">
                    <div className="flex items-center justify-between text-xs">
                      <span className="inline-flex items-center gap-1.5 text-slate-600 dark:text-slate-400">
                        <HardDrive className="w-3.5 h-3.5 text-cyan-600 dark:text-cyan-400" />
                        <span>{t.dashboard.diskGaugeLabel}</span>
                      </span>
                      <span className="font-mono tabular-nums text-slate-800 dark:text-slate-200">
                        {snapshot.disk.usedPercent.toFixed(0)}% · {formatBytes(snapshot.disk.freeBytes)} free
                      </span>
                    </div>
                    <div className="h-1.5 w-full rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
                      <div
                        className={`h-full rounded-full transition-all duration-300 ${
                          snapshot.disk.usedPercent >= 90
                            ? 'bg-rose-500 cadence-bar-sheen'
                            : snapshot.disk.usedPercent >= 80
                              ? 'bg-amber-500'
                              : 'bg-gradient-to-r from-cyan-500 to-blue-500'
                        }`}
                        style={{ width: `${Math.min(100, snapshot.disk.usedPercent)}%` }}
                      />
                    </div>
                  </div>
                )}

                <div className="space-y-1">
                  <div className="flex items-center justify-between text-xs">
                    <span className="inline-flex items-center gap-1.5 text-slate-600 dark:text-slate-400">
                      <MemoryStick className="w-3.5 h-3.5 text-violet-600 dark:text-violet-400" />
                      <span>V8 Heap</span>
                    </span>
                    <span className="font-mono tabular-nums text-slate-800 dark:text-slate-200">
                      {formatBytes(snapshot.memory.process.heapUsedBytes)} /{' '}
                      {formatBytes(snapshot.memory.process.heapTotalBytes)}
                    </span>
                  </div>
                  <div className="h-1.5 w-full rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
                    <div
                      className="h-full rounded-full bg-gradient-to-r from-violet-500 to-fuchsia-500 cadence-bar-sheen transition-all duration-300"
                      style={{
                        width: `${
                          snapshot.memory.process.heapTotalBytes > 0
                            ? Math.min(
                                100,
                                Math.round(
                                  (snapshot.memory.process.heapUsedBytes /
                                    snapshot.memory.process.heapTotalBytes) *
                                    100
                                )
                              )
                            : 0
                        }%`,
                      }}
                    />
                  </div>
                </div>

                <div className="space-y-1">
                  <div className="flex items-center justify-between text-xs">
                    <span className="inline-flex items-center gap-1.5 text-slate-600 dark:text-slate-400">
                      <Zap className="w-3.5 h-3.5 text-amber-500" />
                      <span>{t.dashboard.loopGaugeLabel}</span>
                    </span>
                    <span className="font-mono tabular-nums text-slate-800 dark:text-slate-200">
                      {snapshot.runtime.eventLoopMeanMs.toFixed(1)} ms · P99{' '}
                      {snapshot.runtime.eventLoopP99Ms.toFixed(1)} ms
                    </span>
                  </div>
                  <div className="h-1.5 w-full rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
                    <div
                      className={`h-full rounded-full transition-all duration-300 ${
                        snapshot.runtime.eventLoopMeanMs >= 50
                          ? 'bg-rose-500 cadence-bar-sheen'
                          : snapshot.runtime.eventLoopMeanMs >= 25
                            ? 'bg-amber-500'
                            : 'bg-gradient-to-r from-emerald-500 to-teal-400'
                      }`}
                      style={{
                        width: `${Math.min(100, Math.max(5, (snapshot.runtime.eventLoopMeanMs / 50) * 100))}%`,
                      }}
                    />
                  </div>
                </div>
              </div>
            ) : (
              <div className="text-xs text-slate-500 dark:text-slate-400">{t.system.connectingStream}</div>
            )}
          </div>
        </section>
      </div>

      {/* Actionable Attention Queue */}
      <section className="cadence-card rounded-xl overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-200/80 dark:border-slate-800/80 flex items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <span className="w-8 h-8 rounded-lg bg-amber-500/12 dark:bg-amber-500/20 text-amber-600 dark:text-amber-400 flex items-center justify-center shrink-0">
              <AlertTriangle className="w-4 h-4" />
            </span>
            <div>
              <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100 font-display">
                {t.dashboard.attentionQueueTitle}
              </h2>
              <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                {t.dashboard.attentionQueueDesc}
              </p>
            </div>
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
                  className="px-5 py-3.5 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 hover:bg-slate-50/60 dark:hover:bg-slate-800/30 transition-colors"
                >
                  <div className="flex items-start gap-3 min-w-0">
                    <span
                      className={`w-7 h-7 rounded-lg flex items-center justify-center shrink-0 mt-0.5 ${
                        isCritical
                          ? 'bg-rose-500/12 dark:bg-rose-500/20 text-rose-600 dark:text-rose-400'
                          : 'bg-amber-500/12 dark:bg-amber-500/20 text-amber-600 dark:text-amber-400'
                      }`}
                    >
                      {isCritical ? (
                        <AlertOctagon className="w-3.5 h-3.5" />
                      ) : (
                        <AlertTriangle className="w-3.5 h-3.5" />
                      )}
                    </span>
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2 text-sm font-medium text-slate-900 dark:text-slate-100">
                        <span>{item.title}</span>
                        <span
                          className={`text-[11px] font-mono uppercase ${
                            isCritical ? 'text-rose-600 dark:text-rose-400' : 'text-amber-600 dark:text-amber-400'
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
                        {isLogged ? (
                          <Check className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
                        ) : (
                          <Plus className="w-3.5 h-3.5" />
                        )}
                        <span>{t.dashboard.createTaskBtn}</span>
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => onOpenTab(item.targetTab)}
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-blue-700 dark:text-blue-400 hover:bg-blue-50 dark:hover:bg-blue-950/50 rounded-md transition-colors whitespace-nowrap"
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
      {!problemsOnly && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          <section className="cadence-card rounded-xl overflow-hidden flex flex-col justify-between">
            <div>
              <div className="px-5 py-4 border-b border-slate-200/80 dark:border-slate-800/80 flex items-center justify-between">
                <div className="flex items-center gap-2.5">
                  <span className="w-8 h-8 rounded-lg bg-emerald-500/12 dark:bg-emerald-500/20 text-emerald-600 dark:text-emerald-400 flex items-center justify-center shrink-0">
                    <Server className="w-4 h-4" />
                  </span>
                  <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100 font-display">
                    {t.dashboard.hostSummaryTitle}
                  </h2>
                </div>
                <button
                  type="button"
                  onClick={() => onOpenTab('system')}
                  className="text-xs font-medium text-blue-700 dark:text-blue-400 hover:underline whitespace-nowrap"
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
                    <dt className="inline-flex items-center gap-2 text-slate-500 dark:text-slate-400">
                      <Server className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                      <span>Host &amp; OS</span>
                    </dt>
                    <dd className="font-mono text-slate-900 dark:text-slate-100 truncate">
                      {snapshot.hostname} · {snapshot.platform} {snapshot.arch}
                    </dd>
                  </div>
                  <div className="px-5 py-3 flex items-center justify-between gap-4">
                    <dt className="inline-flex items-center gap-2 text-slate-500 dark:text-slate-400">
                      <Cpu className="w-3.5 h-3.5 text-emerald-500 shrink-0" />
                      <span>CPU &amp; Load Avg</span>
                    </dt>
                    <dd className="flex items-center gap-2.5 font-mono tabular-nums text-slate-900 dark:text-slate-100">
                      <span className="hidden sm:inline-block w-16 h-1.5 rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
                        <span
                          className="block h-full rounded-full bg-gradient-to-r from-emerald-500 to-cyan-500 cadence-bar-sheen transition-all duration-300"
                          style={{ width: `${Math.min(100, snapshot.cpu.usagePercent)}%` }}
                        />
                      </span>
                      <span>
                        {snapshot.cpu.usagePercent.toFixed(1)}% ({snapshot.cpu.coreCount}c) ·{' '}
                        {snapshot.cpu.loadAvg[0].toFixed(2)}
                      </span>
                    </dd>
                  </div>
                  <div className="px-5 py-3 flex items-center justify-between gap-4">
                    <dt className="inline-flex items-center gap-2 text-slate-500 dark:text-slate-400">
                      <MemoryStick className="w-3.5 h-3.5 text-violet-500 shrink-0" />
                      <span>Memory &amp; V8 Heap</span>
                    </dt>
                    <dd className="flex items-center gap-2.5 font-mono tabular-nums text-slate-900 dark:text-slate-100">
                      <span className="hidden sm:inline-block w-16 h-1.5 rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
                        <span
                          className="block h-full rounded-full bg-gradient-to-r from-violet-500 to-indigo-500 transition-all duration-300"
                          style={{ width: `${Math.min(100, snapshot.memory.usedPercent)}%` }}
                        />
                      </span>
                      <span>
                        {formatBytes(snapshot.memory.usedBytes)} / {formatBytes(snapshot.memory.totalBytes)}
                      </span>
                    </dd>
                  </div>
                  <div className="px-5 py-3 flex items-center justify-between gap-4">
                    <dt className="inline-flex items-center gap-2 text-slate-500 dark:text-slate-400">
                      <HardDrive className="w-3.5 h-3.5 text-cyan-500 shrink-0" />
                      <span>Loop Lag &amp; Disk</span>
                    </dt>
                    <dd className="font-mono tabular-nums text-slate-900 dark:text-slate-100">
                      {snapshot.runtime.eventLoopMeanMs.toFixed(1)} ms
                      {snapshot.disk ? ` · ${snapshot.disk.usedPercent.toFixed(1)}% (${snapshot.disk.mount})` : ''}
                    </dd>
                  </div>
                  <div className="px-5 py-3 flex items-center justify-between gap-4">
                    <dt className="inline-flex items-center gap-2 text-slate-500 dark:text-slate-400">
                      <Bell className="w-3.5 h-3.5 text-amber-500 shrink-0" />
                      <span>Alert Thresholds</span>
                    </dt>
                    <dd className="font-mono tabular-nums text-slate-600 dark:text-slate-300">
                      CPU {thresholds.cpuWarning}% · RAM {thresholds.memWarning}%
                    </dd>
                  </div>
                </dl>
              )}
            </div>
          </section>

          <section className="cadence-card rounded-xl overflow-hidden flex flex-col justify-between">
            <div>
              <div className="px-5 py-4 border-b border-slate-200/80 dark:border-slate-800/80 flex items-center justify-between gap-3">
                <div className="flex items-center gap-2.5">
                  <span className="w-8 h-8 rounded-lg bg-blue-500/12 dark:bg-blue-500/20 text-blue-600 dark:text-blue-400 flex items-center justify-center shrink-0">
                    <ListTodo className="w-4 h-4" />
                  </span>
                  <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100 font-display">
                    {t.dashboard.recentSyncTitle}
                  </h2>
                </div>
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
                    className="text-blue-700 dark:text-blue-400 hover:underline whitespace-nowrap"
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
                  {summary.recentTasks.map((task) => {
                    const StatusIcon =
                      task.status === 'done'
                        ? CheckCircle2
                        : task.status === 'in_progress'
                          ? Activity
                          : Clock;
                    const statusIconTone =
                      task.status === 'done'
                        ? 'text-emerald-600 dark:text-emerald-400'
                        : task.status === 'in_progress'
                          ? 'text-blue-600 dark:text-blue-400'
                          : 'text-slate-400 dark:text-slate-500';
                    return (
                      <li key={task.id}>
                        <button
                          type="button"
                          onClick={() => onOpenTab('tasks')}
                          className="w-full px-5 py-3 flex items-center justify-between gap-3 text-left hover:bg-slate-50/75 dark:hover:bg-slate-800/40 transition-colors"
                        >
                          <div className="flex items-start gap-2.5 min-w-0">
                            <StatusIcon className={`w-3.5 h-3.5 mt-0.5 shrink-0 ${statusIconTone}`} />
                            <div className="min-w-0">
                              <div className="text-xs font-medium text-slate-900 dark:text-slate-100 truncate">
                                {task.title}
                              </div>
                              <div className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400 truncate">
                                {t.status[task.status]} · {task.category} · {task.updatedByDevice}
                              </div>
                            </div>
                          </div>
                          <span className="text-[11px] font-mono tabular-nums text-slate-400 dark:text-slate-500 shrink-0">
                            {formatRelativeTime(task.updatedAt)}
                          </span>
                        </button>
                      </li>
                    );
                  })}
                </ul>
              )}
            </div>
          </section>
        </div>
      )}
    </div>
  );
};
