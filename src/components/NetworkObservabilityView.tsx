import React, { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  ArrowDownLeft,
  ArrowUpRight,
  Check,
  CheckCircle2,
  Cpu,
  Download,
  Globe,
  Laptop,
  PauseCircle,
  Plus,
  Radio,
  Radar,
  RefreshCw,
  Router,
  Search,
  Server,
  ShieldCheck,
  Wifi,
  WifiOff,
  Zap,
} from 'lucide-react';
import { NetworkObservabilityIcon } from '@/src/components/CadenceIcons';
import { formatBytes, formatTimeClock, formatUptime } from '@/src/lib/formatters';
import { useLanguage } from '@/src/lib/i18n';
import type {
  ActiveTab,
  ClientDeviceInfo,
  NetworkInterfaceMetrics,
  NetworkProbeResult,
  SystemHistoryPoint,
  SystemSnapshot,
  TaskDraft,
} from '@/src/types/app';

interface NetworkObservabilityViewProps {
  snapshot: SystemSnapshot | null;
  history: SystemHistoryPoint[];
  streamStatus: 'connecting' | 'live' | 'paused' | 'error';
  clientDevice: ClientDeviceInfo;
  userSignedIn: boolean;
  onOpenTab: (tab: ActiveTab) => void;
  onCreateRemediationTask: (draft: TaskDraft) => Promise<void>;
  onSignIn: () => Promise<void>;
}

type InterfaceFilter = 'all' | 'external' | 'issues';
type FlowChartMode = 'throughput' | 'packets';
type SelectedTopologyNode =
  | { kind: 'client' }
  | { kind: 'host' }
  | { kind: 'dns' }
  | { kind: 'iface'; name: string }
  | { kind: 'port'; port: number };

function formatBitrate(bytesPerSec: number): string {
  if (!Number.isFinite(bytesPerSec) || bytesPerSec <= 0) return '0 bps';
  const bps = bytesPerSec * 8;
  if (bps < 1000) return `${Math.round(bps)} bps`;
  if (bps < 1_000_000) return `${(bps / 1000).toFixed(bps >= 100_000 ? 0 : 1)} kbps`;
  if (bps < 1_000_000_000) return `${(bps / 1_000_000).toFixed(2)} Mbps`;
  return `${(bps / 1_000_000_000).toFixed(2)} Gbps`;
}

function formatPacketRate(pktsPerSec: number): string {
  if (!Number.isFinite(pktsPerSec) || pktsPerSec <= 0) return '0 pkt/s';
  if (pktsPerSec < 1000) return `${Math.round(pktsPerSec)} pkt/s`;
  return `${(pktsPerSec / 1000).toFixed(1)}k pkt/s`;
}

function getTodayIso(): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function getPortServiceHint(port: number): string {
  switch (port) {
    case 80:
      return 'HTTP';
    case 443:
      return 'HTTPS';
    case 3000:
      return 'Cadence Web / SSE';
    case 5173:
      return 'Vite Dev';
    case 5432:
      return 'PostgreSQL';
    case 6379:
      return 'Redis';
    case 8080:
      return 'HTTP Proxy';
    default:
      return 'TCP Listener';
  }
}

export const NetworkObservabilityView: React.FC<NetworkObservabilityViewProps> = ({
  snapshot,
  history,
  streamStatus,
  clientDevice,
  userSignedIn,
  onOpenTab,
  onCreateRemediationTask,
  onSignIn,
}) => {
  const { t } = useLanguage();
  const svgBaseId = useId().replace(/[^a-zA-Z0-9_-]/g, '');
  const mountedRef = useRef(true);

  const [ifaceFilter, setIfaceFilter] = useState<InterfaceFilter>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [flowMode, setFlowMode] = useState<FlowChartMode>('throughput');
  const [hoveredIdx, setHoveredIdx] = useState<number | null>(null);
  const [selectedNode, setSelectedNode] = useState<SelectedTopologyNode>({ kind: 'host' });
  const [probing, setProbing] = useState(false);
  const [probeResult, setProbeResult] = useState<NetworkProbeResult | null>(null);
  const [apiRttMs, setApiRttMs] = useState<number | null>(null);
  const [probeError, setProbeError] = useState<string | null>(null);
  const [loggingIssue, setLoggingIssue] = useState(false);
  const [loggedKey, setLoggedKey] = useState<string | null>(null);

  const net = snapshot?.networkTelemetry ?? null;
  const interfaces = useMemo(() => net?.interfaces ?? [], [net]);
  const sockets = net?.sockets ?? {
    tcpEstablished: 0,
    tcpListen: 0,
    tcpTimeWait: 0,
    tcpTotal: 0,
    udpTotal: 0,
    listeningPorts: [],
  };

  const runDiscoveryProbe = useCallback(async () => {
    setProbing(true);
    setProbeError(null);
    try {
      const healthStart = performance.now();
      const healthRes = await fetch('/api/health', { cache: 'no-store' });
      const measuredRtt = Number((performance.now() - healthStart).toFixed(1));
      if (healthRes.ok && mountedRef.current) {
        setApiRttMs(measuredRtt);
      }

      const res = await fetch('/api/network/probe', { cache: 'no-store' });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = (await res.json()) as NetworkProbeResult;
      if (mountedRef.current) {
        setProbeResult(data);
      }
    } catch {
      if (mountedRef.current) {
        setProbeError(t.network.probeFailed);
      }
    } finally {
      if (mountedRef.current) {
        setProbing(false);
      }
    }
  }, [t.network.probeFailed]);

  useEffect(() => {
    mountedRef.current = true;
    void runDiscoveryProbe();
    return () => {
      mountedRef.current = false;
    };
  }, [runDiscoveryProbe]);

  const externalIfaces = useMemo(
    () => interfaces.filter((iface) => !iface.internal),
    [interfaces]
  );
  const degradedIfaces = useMemo(
    () =>
      interfaces.filter(
        (iface) => iface.status === 'degraded' || iface.rxErrors + iface.txErrors > 0
      ),
    [interfaces]
  );
  const upIfaces = useMemo(
    () => interfaces.filter((iface) => iface.status === 'up'),
    [interfaces]
  );

  const filteredInterfaces = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return interfaces.filter((iface) => {
      if (ifaceFilter === 'external' && iface.internal) return false;
      if (
        ifaceFilter === 'issues' &&
        iface.status !== 'degraded' &&
        iface.rxErrors + iface.txErrors + iface.rxDrops + iface.txDrops === 0
      ) {
        return false;
      }
      if (!q) return true;
      return (
        iface.name.toLowerCase().includes(q) ||
        iface.addresses.some((addr) => addr.toLowerCase().includes(q))
      );
    });
  }, [interfaces, ifaceFilter, searchQuery]);

  // Throughput / Packet Flow Series
  const flowSeries = useMemo(() => {
    const recent = history.slice(-32);
    let maxRx = 0;
    let maxTx = 0;
    let maxPkt = 0;
    let sumRx = 0;
    let sumTx = 0;
    let sumPkt = 0;

    for (const pt of recent) {
      if (pt.rxKbps > maxRx) maxRx = pt.rxKbps;
      if (pt.txKbps > maxTx) maxTx = pt.txKbps;
      if (pt.packetsPerSec > maxPkt) maxPkt = pt.packetsPerSec;
      sumRx += pt.rxKbps;
      sumTx += pt.txKbps;
      sumPkt += pt.packetsPerSec;
    }

    const len = recent.length;
    const scaleBandwidth = Math.max(10, maxRx * 1.2, maxTx * 1.2);
    const scalePackets = Math.max(20, maxPkt * 1.2);

    return {
      points: recent,
      maxRx,
      maxTx,
      maxPkt,
      avgRx: len > 0 ? sumRx / len : 0,
      avgTx: len > 0 ? sumTx / len : 0,
      avgPkt: len > 0 ? sumPkt / len : 0,
      scaleBandwidth,
      scalePackets,
    };
  }, [history]);

  const miniBandwidthBars = useMemo(() => history.slice(-14), [history]);

  const dnsOkCount = useMemo(
    () => probeResult?.dnsTargets.filter((item) => item.ok).length ?? 0,
    [probeResult]
  );
  const dnsTotalCount = probeResult?.dnsTargets.length ?? 0;

  const effectiveLatencyMs = apiRttMs ?? clientDevice.rttMs ?? null;
  const latencyRingR = 17;
  const latencyRingC = 2 * Math.PI * latencyRingR;
  const latencyPct =
    effectiveLatencyMs !== null
      ? Math.min(100, Math.max(8, 100 - (effectiveLatencyMs / 250) * 100))
      : 50;
  const latencyRingOffset = latencyRingC * (1 - latencyPct / 100);

  // Topology SVG Node Layout
  const topologyNodes = useMemo(() => {
    const topoIfaces = interfaces.slice(0, 4);
    const ifaceYCoords =
      topoIfaces.length === 1
        ? [155]
        : topoIfaces.length === 2
          ? [105, 205]
          : topoIfaces.length === 3
            ? [76, 155, 234]
            : [54, 121, 189, 256];

    const ifaceNodes = topoIfaces.map((iface, idx) => ({
      iface,
      x: 245,
      y: ifaceYCoords[idx] ?? 155,
    }));

    const ports = sockets.listeningPorts.slice(0, 3);
    const portYCoords =
      ports.length === 0
        ? []
        : ports.length === 1
          ? [104]
          : ports.length === 2
            ? [76, 146]
            : [56, 114, 172];

    const portNodes = ports.map((port, idx) => ({
      port,
      x: 545,
      y: portYCoords[idx] ?? 114,
    }));

    return {
      client: { x: 84, y: 155 },
      host: { x: 405, y: 155 },
      dns: { x: 545, y: ports.length > 0 ? 244 : 155 },
      ifaceNodes,
      portNodes,
    };
  }, [interfaces, sockets.listeningPorts]);

  const inspectedIface: NetworkInterfaceMetrics | null = useMemo(() => {
    if (selectedNode.kind !== 'iface') return null;
    return interfaces.find((i) => i.name === selectedNode.name) ?? interfaces[0] ?? null;
  }, [selectedNode, interfaces]);

  const handleExportJson = () => {
    const payload = {
      exportedAt: new Date().toISOString(),
      hostname: snapshot?.hostname ?? 'unknown',
      clientDevice: {
        browser: clientDevice.browser,
        online: clientDevice.online,
        connectionType: clientDevice.connectionType,
        downlinkMbps: clientDevice.downlinkMbps,
        rttMs: clientDevice.rttMs,
        measuredApiRttMs: apiRttMs,
      },
      networkTelemetry: net,
      probeResult,
      recentFlowHistory: history.slice(-60),
    };
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `cadence-network-${Date.now()}.json`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  const handleLogNetworkIssue = async () => {
    if (!userSignedIn) {
      await onSignIn();
      return;
    }
    if (loggingIssue) return;

    let title = `Inspect network health on ${snapshot?.hostname ?? 'host'}`;
    let description = `Captured from Network Observability.`;
    let key = 'host';

    if (selectedNode.kind === 'iface' && inspectedIface) {
      key = `iface-${inspectedIface.name}`;
      title = `Inspect NIC ${inspectedIface.name} (${inspectedIface.status})`;
      description = `Interface ${inspectedIface.name} (${inspectedIface.addresses.join(', ') || 'unassigned'}) · RX ${formatBitrate(inspectedIface.rxBytesPerSec)}, TX ${formatBitrate(inspectedIface.txBytesPerSec)}, Errors ${inspectedIface.rxErrors + inspectedIface.txErrors}, Drops ${inspectedIface.rxDrops + inspectedIface.txDrops}.`;
    } else if (selectedNode.kind === 'port') {
      key = `port-${selectedNode.port}`;
      title = `Verify listening port TCP :${selectedNode.port} (${getPortServiceHint(selectedNode.port)})`;
      description = `Listening TCP socket discovered on ${snapshot?.hostname ?? 'host'} port ${selectedNode.port}.`;
    } else if (selectedNode.kind === 'dns') {
      key = 'dns';
      const failed = probeResult?.dnsTargets.filter((d) => !d.ok).map((d) => d.host) ?? [];
      title =
        failed.length > 0
          ? `Resolve DNS lookup failure (${failed.join(', ')})`
          : `Review DNS resolver latency on ${snapshot?.hostname ?? 'host'}`;
      description = probeResult
        ? probeResult.dnsTargets
            .map((d) => `${d.host}: ${d.ok ? `${d.resolvedAddress} (${d.latencyMs}ms)` : 'FAILED'}`)
            .join(' | ')
        : 'DNS probe triggered from Network Observability.';
    } else if (selectedNode.kind === 'client') {
      key = 'client';
      title = `Verify workstation link (${clientDevice.deviceName})`;
      description = `Browser ${clientDevice.browser}, API RTT ${apiRttMs ?? '--'} ms, Downlink ${clientDevice.downlinkMbps ?? '--'} Mbps.`;
    } else {
      key = 'host';
      title = `Network throughput & socket review (${snapshot?.hostname ?? 'host'})`;
      description = `RX ${formatBitrate(net?.totalRxBytesPerSec ?? 0)}, TX ${formatBitrate(net?.totalTxBytesPerSec ?? 0)}, TCP Established ${sockets.tcpEstablished}, Listen ${sockets.tcpListen}.`;
    }

    setLoggingIssue(true);
    try {
      await onCreateRemediationTask({
        title,
        description,
        status: 'todo',
        priority: degradedIfaces.length > 0 || (probeResult && dnsOkCount < dnsTotalCount) ? 'high' : 'medium',
        category: 'Operations',
        dueDate: getTodayIso(),
      });
      setLoggedKey(key);
    } finally {
      setLoggingIssue(false);
    }
  };

  const totalCombinedBps = (net?.totalRxBytesPerSec ?? 0) + (net?.totalTxBytesPerSec ?? 0);
  const totalSocketCount = Math.max(
    1,
    sockets.tcpEstablished + sockets.tcpListen + sockets.tcpTimeWait + sockets.udpTotal
  );
  const hoveredPoint = hoveredIdx !== null && flowSeries.points[hoveredIdx] ? flowSeries.points[hoveredIdx] : null;

  const isSelected = (kind: SelectedTopologyNode['kind'], id?: string | number) => {
    if (selectedNode.kind !== kind) return false;
    if (kind === 'iface' && selectedNode.kind === 'iface') return selectedNode.name === id;
    if (kind === 'port' && selectedNode.kind === 'port') return selectedNode.port === id;
    return true;
  };

  const currentInspectKey =
    selectedNode.kind === 'iface'
      ? `iface-${selectedNode.name}`
      : selectedNode.kind === 'port'
        ? `port-${selectedNode.port}`
        : selectedNode.kind;

  return (
    <div className="space-y-6">
      {/* Single-Pane Network Observability Command Header */}
      <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
        <div className="flex items-start gap-3.5 min-w-0">
          <div className="relative shrink-0">
            {streamStatus === 'live' && (
              <span
                className="absolute inset-0 rounded-2xl bg-cyan-500/35 cadence-live-halo pointer-events-none"
                aria-hidden="true"
              />
            )}
            <div className="relative w-14 h-14 rounded-2xl overflow-hidden shadow-lg ring-1 ring-white/40 dark:ring-white/20">
              <NetworkObservabilityIcon variant="hero" />
            </div>
          </div>

          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2.5">
              <h1 className="text-2xl font-bold font-display tracking-tight cadence-heading-embossed">
                {t.network.title}
              </h1>

              {streamStatus === 'live' && (
                <span
                  className="inline-flex items-end gap-[2px] h-3.5 px-1"
                  aria-hidden="true"
                  title={t.system.liveStream}
                >
                  <span
                    className="w-[3px] h-full rounded-full bg-cyan-500 dark:bg-cyan-400 cadence-eq-bar"
                    style={{ animationDelay: '0ms' }}
                  />
                  <span
                    className="w-[3px] h-full rounded-full bg-emerald-500 dark:bg-emerald-400 cadence-eq-bar"
                    style={{ animationDelay: '220ms' }}
                  />
                  <span
                    className="w-[3px] h-full rounded-full bg-blue-500 dark:bg-blue-400 cadence-eq-bar"
                    style={{ animationDelay: '440ms' }}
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
                  <span>
                    {externalIfaces.length} {t.network.externalNicsSuffix}
                  </span>
                  <span aria-hidden="true">·</span>
                  <span>
                    {sockets.tcpTotal + sockets.udpTotal} {t.network.socketsSuffix}
                  </span>
                  <span aria-hidden="true">·</span>
                  <span>
                    {t.dashboard.uptimePrefix} {formatUptime(snapshot.uptimeSeconds)}
                  </span>
                </>
              )}
            </div>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <div
            role="group"
            aria-label={t.network.interfaceScopeLabel}
            className="inline-flex items-center p-0.5 bg-white/80 dark:bg-slate-900/85 border border-slate-200/80 dark:border-slate-800 rounded-lg"
          >
            {(
              [
                { id: 'all', label: t.network.filterAll },
                { id: 'external', label: t.network.filterExternal },
                { id: 'issues', label: t.network.filterIssues },
              ] as const
            ).map((opt) => (
              <button
                key={opt.id}
                type="button"
                onClick={() => setIfaceFilter(opt.id)}
                aria-pressed={ifaceFilter === opt.id}
                className={`px-2.5 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                  ifaceFilter === opt.id
                    ? 'bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 shadow-xs'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>

          <button
            type="button"
            onClick={() => void runDiscoveryProbe()}
            disabled={probing}
            className="cadence-btn-primary inline-flex items-center gap-1.5 px-3.5 py-2 min-h-[38px] text-xs font-medium rounded-lg whitespace-nowrap shrink-0 shadow-xs"
          >
            <Radar className={`w-3.5 h-3.5 ${probing ? 'animate-spin' : ''}`} />
            <span>{probing ? t.network.probing : t.network.runProbe}</span>
          </button>

          <button
            type="button"
            onClick={handleExportJson}
            className="cadence-card inline-flex items-center gap-1.5 px-3 py-2 min-h-[38px] text-xs font-medium text-slate-700 dark:text-slate-200 hover:border-blue-300 dark:hover:border-blue-700 rounded-lg transition-colors whitespace-nowrap shrink-0"
          >
            <Download className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400" />
            <span>{t.system.exportJson}</span>
          </button>
        </div>
      </div>

      {/* 4-Card Single-Pane Network KPI Strip */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        {/* Card 1: Total Bandwidth (RX / TX) */}
        <div className="cadence-stagger-1 cadence-card-interactive rounded-xl p-5 flex flex-col justify-between">
          <div>
            <div className="flex items-center justify-between text-xs text-slate-600 dark:text-slate-300 mb-2">
              <span className="inline-flex items-center gap-1.5 font-medium">
                <Activity className="w-3.5 h-3.5 text-cyan-600 dark:text-cyan-400 shrink-0" />
                <span>{t.network.totalBandwidth}</span>
              </span>
              <span className="font-mono tabular-nums text-[11px] text-cyan-600 dark:text-cyan-400">
                {formatPacketRate(net?.totalPacketsPerSec ?? 0)}
              </span>
            </div>

            <div className="text-2xl font-semibold font-mono tabular-nums text-slate-900 dark:text-slate-100">
              {formatBitrate(totalCombinedBps)}
            </div>

            <div className="mt-1 flex items-center gap-3 text-[11px] font-mono tabular-nums text-slate-500 dark:text-slate-400">
              <span className="inline-flex items-center gap-1 text-cyan-600 dark:text-cyan-400">
                <ArrowDownLeft className="w-3 h-3" />
                RX {formatBitrate(net?.totalRxBytesPerSec ?? 0)}
              </span>
              <span className="inline-flex items-center gap-1 text-emerald-600 dark:text-emerald-400">
                <ArrowUpRight className="w-3 h-3" />
                TX {formatBitrate(net?.totalTxBytesPerSec ?? 0)}
              </span>
            </div>

            {/* 14-Bar Live Bandwidth Sparkbar */}
            <div className="mt-3 h-5 flex items-end gap-[3px]" aria-hidden="true">
              {(miniBandwidthBars.length > 0
                ? miniBandwidthBars
                : Array.from({ length: 14 }, (_, idx) => ({ timestamp: idx, rxKbps: 1, txKbps: 1 }))
              ).map((pt, idx) => {
                const combined = pt.rxKbps + pt.txKbps;
                const peak = Math.max(5, ...miniBandwidthBars.map((p) => p.rxKbps + p.txKbps));
                const hPct = miniBandwidthBars.length > 0 ? Math.min(100, Math.max(14, (combined / peak) * 100)) : 20;
                return (
                  <span
                    key={`${pt.timestamp}-${idx}`}
                    className={`flex-1 rounded-t-[2px] transition-all duration-200 ${
                      miniBandwidthBars.length > 0
                        ? 'bg-gradient-to-t from-cyan-500 to-blue-500 dark:from-cyan-400 dark:to-sky-400'
                        : 'bg-slate-200 dark:bg-slate-800'
                    }`}
                    style={{ height: `${hPct}%` }}
                  />
                );
              })}
            </div>
          </div>

          <div className="mt-3 flex items-center justify-between text-xs text-slate-500 dark:text-slate-400 font-mono tabular-nums">
            <span>{t.network.liveTrafficWindow}</span>
            <span>{history.length} {t.dashboard.samplesSuffix}</span>
          </div>
        </div>

        {/* Card 2: Discovered Interfaces */}
        <div className="cadence-stagger-2 cadence-card-interactive rounded-xl p-5 flex flex-col justify-between">
          <div>
            <div className="flex items-center justify-between text-xs text-slate-600 dark:text-slate-300 mb-2">
              <span className="inline-flex items-center gap-1.5 font-medium">
                <Router className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400 shrink-0" />
                <span>{t.network.discoveredInterfaces}</span>
              </span>
              <span
                className={`font-mono tabular-nums text-[11px] font-medium ${
                  degradedIfaces.length > 0
                    ? 'text-amber-600 dark:text-amber-400'
                    : 'text-emerald-600 dark:text-emerald-400'
                }`}
              >
                {degradedIfaces.length > 0
                  ? `${degradedIfaces.length} ${t.network.degradedTag}`
                  : t.system.nominal}
              </span>
            </div>

            <div className="text-2xl font-semibold font-mono tabular-nums text-slate-900 dark:text-slate-100">
              {upIfaces.length} / {interfaces.length} {t.network.upLabel}
            </div>
            <div className="mt-1 text-[11px] font-mono tabular-nums text-slate-500 dark:text-slate-400">
              {externalIfaces.length} {t.network.externalLabel} · {interfaces.length - externalIfaces.length} {t.network.loopbackLabel}
            </div>

            <div className="mt-3.5 h-2.5 w-full rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden flex gap-0.5 p-0.5">
              {interfaces.length > 0 ? (
                interfaces.map((iface, idx) => (
                  <span
                    key={`${iface.name}-${idx}`}
                    title={`${iface.name} · ${iface.status}`}
                    className={`flex-1 h-full rounded-full transition-all duration-300 ${
                      iface.status === 'degraded'
                        ? 'bg-amber-500'
                        : iface.internal
                          ? 'bg-sky-400 dark:bg-sky-600'
                          : 'bg-gradient-to-r from-emerald-500 to-teal-400 cadence-bar-sheen'
                    }`}
                  />
                ))
              ) : (
                <div className="h-full w-full rounded-full bg-slate-200 dark:bg-slate-700" />
              )}
            </div>
          </div>

          <div className="mt-3 flex items-center justify-between text-xs font-mono tabular-nums text-slate-500 dark:text-slate-400">
            <span>
              {net?.totalErrors ?? 0} {t.network.errorsLabel} · {net?.totalDrops ?? 0} {t.network.dropsLabel}
            </span>
            <CheckCircle2
              className={`w-3.5 h-3.5 shrink-0 ${
                (net?.totalErrors ?? 0) === 0 ? 'text-emerald-500' : 'text-amber-500'
              }`}
            />
          </div>
        </div>

        {/* Card 3: Transport Sockets */}
        <div className="cadence-stagger-3 cadence-card-interactive rounded-xl p-5 flex flex-col justify-between">
          <div>
            <div className="flex items-center justify-between text-xs text-slate-600 dark:text-slate-300 mb-2">
              <span className="inline-flex items-center gap-1.5 font-medium">
                <Zap className="w-3.5 h-3.5 text-indigo-600 dark:text-indigo-400 shrink-0" />
                <span>{t.network.transportSockets}</span>
              </span>
              <span className="font-mono tabular-nums text-[11px] text-indigo-600 dark:text-indigo-400">
                {sockets.listeningPorts.length} {t.network.portsOpen}
              </span>
            </div>

            <div className="text-2xl font-semibold font-mono tabular-nums text-slate-900 dark:text-slate-100">
              {sockets.tcpTotal + sockets.udpTotal} {t.network.activeLabel}
            </div>
            <div className="mt-1 text-[11px] font-mono tabular-nums text-slate-500 dark:text-slate-400">
              {sockets.tcpEstablished} EST · {sockets.tcpListen} LISTEN · {sockets.udpTotal} UDP
            </div>

            <div className="mt-3.5 h-2.5 w-full rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden flex gap-0.5 p-0.5">
              <div
                className="h-full rounded-full bg-emerald-500 transition-all duration-300"
                style={{ width: `${(sockets.tcpEstablished / totalSocketCount) * 100}%` }}
                title={`TCP ESTABLISHED: ${sockets.tcpEstablished}`}
              />
              <div
                className="h-full rounded-full bg-blue-500 transition-all duration-300"
                style={{ width: `${(sockets.tcpListen / totalSocketCount) * 100}%` }}
                title={`TCP LISTEN: ${sockets.tcpListen}`}
              />
              <div
                className="h-full rounded-full bg-amber-500 transition-all duration-300"
                style={{ width: `${(sockets.tcpTimeWait / totalSocketCount) * 100}%` }}
                title={`TCP TIME_WAIT: ${sockets.tcpTimeWait}`}
              />
              <div
                className="h-full rounded-full bg-indigo-400 transition-all duration-300"
                style={{ width: `${(sockets.udpTotal / totalSocketCount) * 100}%` }}
                title={`UDP: ${sockets.udpTotal}`}
              />
            </div>
          </div>

          <div className="mt-3 flex items-center justify-between text-xs font-mono tabular-nums text-slate-500 dark:text-slate-400">
            <span>{sockets.tcpTimeWait} TIME_WAIT</span>
            <span>{snapshot?.activeTelemetryClients ?? 0} SSE</span>
          </div>
        </div>

        {/* Card 4: Path Latency & DNS Reachability */}
        <div className="cadence-stagger-4 cadence-card-interactive rounded-xl p-5 flex flex-col justify-between">
          <div>
            <div className="flex items-center justify-between text-xs text-slate-600 dark:text-slate-300 mb-2">
              <span className="inline-flex items-center gap-1.5 font-medium">
                <Globe className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400 shrink-0" />
                <span>{t.network.pathLatencyDns}</span>
              </span>
              <span className="font-mono tabular-nums text-[11px] text-slate-500 dark:text-slate-400">
                {clientDevice.connectionType ? clientDevice.connectionType.toUpperCase() : 'HTTP'}
              </span>
            </div>

            <div className="flex items-center justify-between gap-3">
              <div>
                <div className="text-2xl font-semibold font-mono tabular-nums text-slate-900 dark:text-slate-100">
                  {effectiveLatencyMs !== null ? `${effectiveLatencyMs} ms` : '--'}
                </div>
                <div className="text-[11px] font-mono tabular-nums text-slate-500 dark:text-slate-400 mt-0.5">
                  {probeResult
                    ? `${dnsOkCount}/${dnsTotalCount} ${t.network.dnsOk}`
                    : t.network.probing}
                </div>
              </div>

              <svg width="46" height="46" viewBox="0 0 46 46" className="shrink-0" aria-hidden="true">
                <circle
                  cx="23"
                  cy="23"
                  r={latencyRingR}
                  fill="none"
                  className="stroke-slate-200/80 dark:stroke-slate-800"
                  strokeWidth="4.2"
                />
                <circle
                  cx="23"
                  cy="23"
                  r={latencyRingR}
                  fill="none"
                  stroke={
                    effectiveLatencyMs !== null && effectiveLatencyMs > 180
                      ? '#f59e0b'
                      : '#06b6d4'
                  }
                  strokeWidth="4.2"
                  strokeLinecap="round"
                  strokeDasharray={latencyRingC}
                  strokeDashoffset={latencyRingOffset}
                  transform="rotate(-90 23 23)"
                  className="transition-all duration-500 ease-out"
                />
                <text
                  x="23"
                  y="26"
                  textAnchor="middle"
                  className="fill-slate-800 dark:fill-slate-100 text-[10px] font-mono font-semibold tabular-nums"
                >
                  {dnsTotalCount > 0 ? `${dnsOkCount}/${dnsTotalCount}` : '--'}
                </text>
              </svg>
            </div>
          </div>

          <div className="mt-3 flex items-center justify-between text-xs font-mono tabular-nums text-slate-500 dark:text-slate-400">
            <span className="inline-flex items-center gap-1.5">
              <Wifi className={`w-3.5 h-3.5 ${clientDevice.online ? 'text-emerald-500' : 'text-amber-500'}`} />
              <span>
                {clientDevice.downlinkMbps !== null ? `${clientDevice.downlinkMbps} Mbps` : clientDevice.online ? t.devices.online : t.devices.offline}
              </span>
            </span>
            <span>{probeResult ? formatTimeClock(probeResult.probedAt) : '--'}</span>
          </div>
        </div>
      </div>

      {/* Dynamic L2/L3 Topology & Dependency Map + Root-Cause Node Inspector */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        {/* Left: Interactive Dynamic Topology Map */}
        <section className="lg:col-span-7 cadence-card rounded-xl p-5 flex flex-col justify-between">
          <div className="flex flex-wrap items-start justify-between gap-3 mb-4">
            <div>
              <h2 className="text-sm font-semibold font-display cadence-subheading-embossed flex items-center gap-2">
                <NetworkObservabilityIcon variant="nav" className="w-4 h-4 text-cyan-600 dark:text-cyan-400 shrink-0" />
                <span>{t.network.topologyTitle}</span>
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                {t.network.topologyDesc}
              </p>
            </div>
            <span className="text-[11px] font-mono text-slate-500 dark:text-slate-400">
              {t.network.clickNodeHint}
            </span>
          </div>

          <div className="w-full overflow-x-auto">
            <svg
              viewBox="0 0 640 310"
              className="w-full h-auto min-w-[520px] select-none"
              role="img"
              aria-label={t.network.topologyTitle}
            >
              <defs>
                <linearGradient id={`${svgBaseId}-link-active`} x1="0%" y1="0%" x2="100%" y2="0%">
                  <stop offset="0%" stopColor="#06b6d4" stopOpacity="0.85" />
                  <stop offset="100%" stopColor="#3b82f6" stopOpacity="0.85" />
                </linearGradient>
                <linearGradient id={`${svgBaseId}-link-up`} x1="0%" y1="0%" x2="100%" y2="0%">
                  <stop offset="0%" stopColor="#10b981" stopOpacity="0.8" />
                  <stop offset="100%" stopColor="#06b6d4" stopOpacity="0.8" />
                </linearGradient>
              </defs>

              {/* Tier Column Guides */}
              <g className="fill-slate-400 dark:fill-slate-500 text-[10px] font-mono">
                <text x={topologyNodes.client.x} y="22" textAnchor="middle">
                  {t.network.tierClient}
                </text>
                <text x="245" y="22" textAnchor="middle">
                  {t.network.tierInterfaces}
                </text>
                <text x={topologyNodes.host.x} y="22" textAnchor="middle">
                  {t.network.tierHost}
                </text>
                <text x="545" y="22" textAnchor="middle">
                  {t.network.tierServices}
                </text>
              </g>

              {/* Links: Client -> Interfaces */}
              {topologyNodes.ifaceNodes.map(({ iface, x, y }, idx) => {
                const cx1 = (topologyNodes.client.x + x) / 2;
                const d = `M ${topologyNodes.client.x + 36} ${topologyNodes.client.y} C ${cx1} ${topologyNodes.client.y}, ${cx1} ${y}, ${x - 42} ${y}`;
                const activeTraffic = iface.rxBytesPerSec + iface.txBytesPerSec > 0 || !iface.internal;
                return (
                  <path
                    key={`link-c-${iface.name}-${idx}`}
                    d={d}
                    fill="none"
                    stroke={
                      iface.status === 'degraded'
                        ? '#f59e0b'
                        : activeTraffic
                          ? `url(#${svgBaseId}-link-active)`
                          : 'rgba(148,163,184,0.35)'
                    }
                    strokeWidth={iface.internal ? 1.5 : 2.2}
                    strokeDasharray={activeTraffic ? '5 4' : '3 4'}
                    className={activeTraffic && streamStatus === 'live' ? 'cadence-net-flow' : ''}
                  />
                );
              })}

              {/* Links: Interfaces -> Host */}
              {topologyNodes.ifaceNodes.map(({ iface, x, y }, idx) => {
                const cx1 = (x + topologyNodes.host.x) / 2;
                const d = `M ${x + 42} ${y} C ${cx1} ${y}, ${cx1} ${topologyNodes.host.y}, ${topologyNodes.host.x - 42} ${topologyNodes.host.y}`;
                const activeTraffic = iface.rxBytesPerSec + iface.txBytesPerSec > 0 || iface.status === 'up';
                return (
                  <path
                    key={`link-h-${iface.name}-${idx}`}
                    d={d}
                    fill="none"
                    stroke={
                      iface.status === 'degraded'
                        ? '#f59e0b'
                        : activeTraffic
                          ? `url(#${svgBaseId}-link-up)`
                          : 'rgba(148,163,184,0.35)'
                    }
                    strokeWidth={iface.internal ? 1.5 : 2.2}
                    strokeDasharray={activeTraffic ? '5 4' : '3 4'}
                    className={activeTraffic && streamStatus === 'live' ? 'cadence-net-flow' : ''}
                  />
                );
              })}

              {/* Links: Host -> Ports & DNS */}
              {topologyNodes.portNodes.map(({ port, x, y }) => {
                const cx1 = (topologyNodes.host.x + x) / 2;
                const d = `M ${topologyNodes.host.x + 42} ${topologyNodes.host.y} C ${cx1} ${topologyNodes.host.y}, ${cx1} ${y}, ${x - 44} ${y}`;
                return (
                  <path
                    key={`link-p-${port}`}
                    d={d}
                    fill="none"
                    stroke={`url(#${svgBaseId}-link-active)`}
                    strokeWidth="2"
                    strokeDasharray="5 4"
                    className={streamStatus === 'live' ? 'cadence-net-flow' : ''}
                  />
                );
              })}
              <path
                d={`M ${topologyNodes.host.x + 42} ${topologyNodes.host.y} C ${(topologyNodes.host.x + topologyNodes.dns.x) / 2} ${topologyNodes.host.y}, ${(topologyNodes.host.x + topologyNodes.dns.x) / 2} ${topologyNodes.dns.y}, ${topologyNodes.dns.x - 44} ${topologyNodes.dns.y}`}
                fill="none"
                stroke={
                  probeResult && dnsOkCount < dnsTotalCount ? '#f59e0b' : '#10b981'
                }
                strokeWidth="2"
                strokeDasharray="5 4"
                className={streamStatus === 'live' ? 'cadence-net-flow' : ''}
              />

              {/* Client Node */}
              <g
                transform={`translate(${topologyNodes.client.x}, ${topologyNodes.client.y})`}
                role="button"
                tabIndex={0}
                aria-label={`Inspect client browser ${clientDevice.browser}`}
                onClick={() => setSelectedNode({ kind: 'client' })}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    setSelectedNode({ kind: 'client' });
                  }
                }}
                className="cursor-pointer focus:outline-none focus-visible:[&>rect]:stroke-blue-600 focus-visible:[&>rect]:stroke-2"
              >
                <rect
                  x="-40"
                  y="-30"
                  width="80"
                  height="60"
                  rx="12"
                  className={`transition-all ${
                    isSelected('client')
                      ? 'fill-blue-50 dark:fill-blue-950/80 stroke-blue-500 stroke-2'
                      : 'fill-white dark:fill-slate-900 stroke-slate-300 dark:stroke-slate-700 stroke-[1.2]'
                  }`}
                />
                <circle
                  cx="26"
                  cy="-16"
                  r="4"
                  className={clientDevice.online ? 'fill-emerald-500' : 'fill-amber-500'}
                />
                <text
                  x="0"
                  y="-4"
                  textAnchor="middle"
                  className="fill-slate-900 dark:fill-slate-100 text-[11px] font-semibold"
                >
                  {clientDevice.browser}
                </text>
                <text
                  x="0"
                  y="13"
                  textAnchor="middle"
                  className="fill-slate-500 dark:fill-slate-400 text-[10px] font-mono tabular-nums"
                >
                  {effectiveLatencyMs !== null ? `${effectiveLatencyMs} ms RTT` : 'Browser'}
                </text>
              </g>

              {/* Interface Nodes */}
              {topologyNodes.ifaceNodes.map(({ iface, x, y }, idx) => {
                const selected = isSelected('iface', iface.name);
                return (
                  <g
                    key={`node-${iface.name}-${idx}`}
                    transform={`translate(${x}, ${y})`}
                    role="button"
                    tabIndex={0}
                    aria-label={`Inspect network interface ${iface.name} (${iface.status})`}
                    onClick={() => setSelectedNode({ kind: 'iface', name: iface.name })}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault();
                        setSelectedNode({ kind: 'iface', name: iface.name });
                      }
                    }}
                    className="cursor-pointer focus:outline-none focus-visible:[&>rect]:stroke-cyan-600 focus-visible:[&>rect]:stroke-2"
                  >
                    <rect
                      x="-42"
                      y="-24"
                      width="84"
                      height="48"
                      rx="10"
                      className={`transition-all ${
                        selected
                          ? 'fill-cyan-50 dark:fill-cyan-950/80 stroke-cyan-500 stroke-2'
                          : 'fill-white dark:fill-slate-900 stroke-slate-300 dark:stroke-slate-700 stroke-[1.2]'
                      }`}
                    />
                    <circle
                      cx="30"
                      cy="-12"
                      r="3.8"
                      className={
                        iface.status === 'degraded'
                          ? 'fill-amber-500'
                          : iface.status === 'up'
                            ? 'fill-emerald-500'
                            : 'fill-slate-400'
                      }
                    />
                    <text
                      x="-2"
                      y="-4"
                      textAnchor="middle"
                      className="fill-slate-900 dark:fill-slate-100 text-[11px] font-mono font-semibold"
                    >
                      {iface.name}
                    </text>
                    <text
                      x="0"
                      y="12"
                      textAnchor="middle"
                      className="fill-cyan-700 dark:fill-cyan-400 text-[9.5px] font-mono tabular-nums"
                    >
                      {formatBitrate(iface.rxBytesPerSec + iface.txBytesPerSec)}
                    </text>
                  </g>
                );
              })}

              {/* Host Node */}
              <g
                transform={`translate(${topologyNodes.host.x}, ${topologyNodes.host.y})`}
                role="button"
                tabIndex={0}
                aria-label={`Inspect Cadence host ${snapshot?.hostname ?? 'Cadence Host'}`}
                onClick={() => setSelectedNode({ kind: 'host' })}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    setSelectedNode({ kind: 'host' });
                  }
                }}
                className="cursor-pointer focus:outline-none focus-visible:[&>rect]:stroke-emerald-600 focus-visible:[&>rect]:stroke-2"
              >
                <rect
                  x="-42"
                  y="-34"
                  width="84"
                  height="68"
                  rx="14"
                  className={`transition-all ${
                    isSelected('host')
                      ? 'fill-emerald-50 dark:fill-emerald-950/80 stroke-emerald-500 stroke-2'
                      : 'fill-white dark:fill-slate-900 stroke-slate-300 dark:stroke-slate-700 stroke-[1.2]'
                  }`}
                />
                <circle
                  cx="28"
                  cy="-20"
                  r="4"
                  className={streamStatus === 'live' ? 'fill-emerald-500' : 'fill-amber-500'}
                />
                <text
                  x="0"
                  y="-7"
                  textAnchor="middle"
                  className="fill-slate-900 dark:fill-slate-100 text-[11px] font-semibold"
                >
                  {(snapshot?.hostname ?? 'Cadence Host').slice(0, 12)}
                </text>
                <text
                  x="0"
                  y="9"
                  textAnchor="middle"
                  className="fill-slate-500 dark:fill-slate-400 text-[9.5px] font-mono tabular-nums"
                >
                  {snapshot ? `CPU ${snapshot.cpu.usagePercent.toFixed(0)}%` : 'Host'}
                </text>
                <text
                  x="0"
                  y="22"
                  textAnchor="middle"
                  className="fill-emerald-700 dark:fill-emerald-400 text-[9.5px] font-mono tabular-nums"
                >
                  {sockets.tcpEstablished} TCP EST
                </text>
              </g>

              {/* Listening Port Nodes */}
              {topologyNodes.portNodes.map(({ port, x, y }) => {
                const selected = isSelected('port', port);
                return (
                  <g
                    key={`port-node-${port}`}
                    transform={`translate(${x}, ${y})`}
                    role="button"
                    tabIndex={0}
                    aria-label={`Inspect listening TCP port ${port}`}
                    onClick={() => setSelectedNode({ kind: 'port', port })}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault();
                        setSelectedNode({ kind: 'port', port });
                      }
                    }}
                    className="cursor-pointer focus:outline-none focus-visible:[&>rect]:stroke-indigo-600 focus-visible:[&>rect]:stroke-2"
                  >
                    <rect
                      x="-44"
                      y="-21"
                      width="88"
                      height="42"
                      rx="10"
                      className={`transition-all ${
                        selected
                          ? 'fill-indigo-50 dark:fill-indigo-950/80 stroke-indigo-500 stroke-2'
                          : 'fill-white dark:fill-slate-900 stroke-slate-300 dark:stroke-slate-700 stroke-[1.2]'
                      }`}
                    />
                    <text
                      x="0"
                      y="-3"
                      textAnchor="middle"
                      className="fill-slate-900 dark:fill-slate-100 text-[11px] font-mono font-semibold tabular-nums"
                    >
                      TCP :{port}
                    </text>
                    <text
                      x="0"
                      y="12"
                      textAnchor="middle"
                      className="fill-indigo-700 dark:fill-indigo-400 text-[9.5px]"
                    >
                      {getPortServiceHint(port)}
                    </text>
                  </g>
                );
              })}

              {/* DNS Probe Node */}
              <g
                transform={`translate(${topologyNodes.dns.x}, ${topologyNodes.dns.y})`}
                role="button"
                tabIndex={0}
                aria-label="Inspect DNS probe status"
                onClick={() => setSelectedNode({ kind: 'dns' })}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    setSelectedNode({ kind: 'dns' });
                  }
                }}
                className="cursor-pointer focus:outline-none focus-visible:[&>rect]:stroke-blue-600 focus-visible:[&>rect]:stroke-2"
              >
                <rect
                  x="-44"
                  y="-24"
                  width="88"
                  height="48"
                  rx="10"
                  className={`transition-all ${
                    isSelected('dns')
                      ? 'fill-blue-50 dark:fill-blue-950/80 stroke-blue-500 stroke-2'
                      : 'fill-white dark:fill-slate-900 stroke-slate-300 dark:stroke-slate-700 stroke-[1.2]'
                  }`}
                />
                <circle
                  cx="32"
                  cy="-12"
                  r="3.8"
                  className={
                    probeResult && dnsOkCount < dnsTotalCount ? 'fill-amber-500' : 'fill-emerald-500'
                  }
                />
                <text
                  x="-2"
                  y="-4"
                  textAnchor="middle"
                  className="fill-slate-900 dark:fill-slate-100 text-[11px] font-semibold"
                >
                  DNS Probe
                </text>
                <text
                  x="0"
                  y="12"
                  textAnchor="middle"
                  className="fill-slate-500 dark:fill-slate-400 text-[9.5px] font-mono tabular-nums"
                >
                  {probeResult ? `${dnsOkCount}/${dnsTotalCount} OK` : 'Checking...'}
                </text>
              </g>
            </svg>
          </div>
        </section>

        {/* Right: Root-Cause & Node Inspector */}
        <section className="lg:col-span-5 cadence-card rounded-xl p-5 flex flex-col justify-between gap-4">
          <div className="space-y-4">
            <div className="flex items-start justify-between gap-3">
              <div>
                <h2 className="text-sm font-semibold font-display cadence-subheading-embossed flex items-center gap-2">
                  <ShieldCheck className="w-4 h-4 text-blue-600 dark:text-blue-400 shrink-0" />
                  <span>{t.network.inspectorTitle}</span>
                </h2>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                  {t.network.inspectorDesc}
                </p>
              </div>
            </div>

            {selectedNode.kind === 'host' && (
              <div className="space-y-3">
                <div className="flex items-center justify-between py-2 border-b border-slate-200/70 dark:border-slate-800/80">
                  <div className="flex items-center gap-2.5 min-w-0">
                    <Server className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
                    <span className="text-sm font-semibold text-slate-900 dark:text-slate-100 truncate">
                      {snapshot?.hostname ?? 'Cadence Host'}
                    </span>
                  </div>
                  <span className="text-xs font-mono text-emerald-600 dark:text-emerald-400">
                    {snapshot ? `${snapshot.platform} · ${snapshot.arch}` : '--'}
                  </span>
                </div>
                <dl className="grid grid-cols-2 gap-3 text-xs font-mono tabular-nums">
                  <div>
                    <dt className="text-slate-500 dark:text-slate-400">{t.network.rxRateCol}</dt>
                    <dd className="text-sm font-semibold text-cyan-600 dark:text-cyan-400 mt-0.5">
                      {formatBitrate(net?.totalRxBytesPerSec ?? 0)}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-slate-500 dark:text-slate-400">{t.network.txRateCol}</dt>
                    <dd className="text-sm font-semibold text-emerald-600 dark:text-emerald-400 mt-0.5">
                      {formatBitrate(net?.totalTxBytesPerSec ?? 0)}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-slate-500 dark:text-slate-400">TCP Established</dt>
                    <dd className="text-sm font-semibold text-slate-900 dark:text-slate-100 mt-0.5">
                      {sockets.tcpEstablished}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-slate-500 dark:text-slate-400">{t.network.errorsDropsCol}</dt>
                    <dd className="text-sm font-semibold text-slate-900 dark:text-slate-100 mt-0.5">
                      {net?.totalErrors ?? 0} err / {net?.totalDrops ?? 0} drop
                    </dd>
                  </div>
                </dl>
              </div>
            )}

            {selectedNode.kind === 'iface' && inspectedIface && (
              <div className="space-y-3">
                <div className="flex items-center justify-between py-2 border-b border-slate-200/70 dark:border-slate-800/80">
                  <div className="flex items-center gap-2.5 min-w-0">
                    <Router className="w-4 h-4 text-cyan-600 dark:text-cyan-400 shrink-0" />
                    <span className="text-sm font-mono font-semibold text-slate-900 dark:text-slate-100">
                      {inspectedIface.name}
                    </span>
                  </div>
                  <span
                    className={`text-xs font-mono font-medium uppercase ${
                      inspectedIface.status === 'degraded'
                        ? 'text-amber-600 dark:text-amber-400'
                        : inspectedIface.status === 'up'
                          ? 'text-emerald-600 dark:text-emerald-400'
                          : 'text-slate-500'
                    }`}
                  >
                    {inspectedIface.status}
                  </span>
                </div>
                <div className="text-xs font-mono text-slate-600 dark:text-slate-300 break-all">
                  {inspectedIface.addresses.length > 0
                    ? inspectedIface.addresses.join(' · ')
                    : t.network.noIpAssigned}
                </div>
                <dl className="grid grid-cols-2 gap-3 text-xs font-mono tabular-nums">
                  <div>
                    <dt className="text-slate-500 dark:text-slate-400">RX Rate / Packets</dt>
                    <dd className="text-sm font-semibold text-cyan-600 dark:text-cyan-400 mt-0.5">
                      {formatBitrate(inspectedIface.rxBytesPerSec)} ({inspectedIface.rxPacketsPerSec}/s)
                    </dd>
                  </div>
                  <div>
                    <dt className="text-slate-500 dark:text-slate-400">TX Rate / Packets</dt>
                    <dd className="text-sm font-semibold text-emerald-600 dark:text-emerald-400 mt-0.5">
                      {formatBitrate(inspectedIface.txBytesPerSec)} ({inspectedIface.txPacketsPerSec}/s)
                    </dd>
                  </div>
                  <div>
                    <dt className="text-slate-500 dark:text-slate-400">Cumulative RX / TX</dt>
                    <dd className="text-sm font-semibold text-slate-900 dark:text-slate-100 mt-0.5">
                      {formatBytes(inspectedIface.totalRxBytes)} / {formatBytes(inspectedIface.totalTxBytes)}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-slate-500 dark:text-slate-400">{t.network.errorsDropsCol}</dt>
                    <dd className="text-sm font-semibold text-slate-900 dark:text-slate-100 mt-0.5">
                      {inspectedIface.rxErrors + inspectedIface.txErrors} / {inspectedIface.rxDrops + inspectedIface.txDrops}
                    </dd>
                  </div>
                </dl>
              </div>
            )}

            {selectedNode.kind === 'client' && (
              <div className="space-y-3">
                <div className="flex items-center justify-between py-2 border-b border-slate-200/70 dark:border-slate-800/80">
                  <div className="flex items-center gap-2.5 min-w-0">
                    <Laptop className="w-4 h-4 text-blue-600 dark:text-blue-400 shrink-0" />
                    <span className="text-sm font-semibold text-slate-900 dark:text-slate-100 truncate">
                      {clientDevice.deviceName}
                    </span>
                  </div>
                  <span
                    className={`text-xs font-mono ${
                      clientDevice.online ? 'text-emerald-600 dark:text-emerald-400' : 'text-amber-600'
                    }`}
                  >
                    {clientDevice.online ? t.devices.online : t.devices.offline}
                  </span>
                </div>
                <dl className="grid grid-cols-2 gap-3 text-xs font-mono tabular-nums">
                  <div>
                    <dt className="text-slate-500 dark:text-slate-400">API Health RTT</dt>
                    <dd className="text-sm font-semibold text-cyan-600 dark:text-cyan-400 mt-0.5">
                      {apiRttMs !== null ? `${apiRttMs} ms` : '--'}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-slate-500 dark:text-slate-400">Browser RTT / Type</dt>
                    <dd className="text-sm font-semibold text-slate-900 dark:text-slate-100 mt-0.5">
                      {clientDevice.rttMs !== null ? `${clientDevice.rttMs} ms` : '--'}{' '}
                      {clientDevice.connectionType ? `(${clientDevice.connectionType})` : ''}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-slate-500 dark:text-slate-400">Est. Downlink</dt>
                    <dd className="text-sm font-semibold text-slate-900 dark:text-slate-100 mt-0.5">
                      {clientDevice.downlinkMbps !== null ? `${clientDevice.downlinkMbps} Mbps` : '--'}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-slate-500 dark:text-slate-400">Browser / Platform</dt>
                    <dd className="text-sm font-semibold text-slate-900 dark:text-slate-100 mt-0.5 truncate">
                      {clientDevice.browser} · {clientDevice.platform}
                    </dd>
                  </div>
                </dl>
              </div>
            )}

            {selectedNode.kind === 'port' && (
              <div className="space-y-3">
                <div className="flex items-center justify-between py-2 border-b border-slate-200/70 dark:border-slate-800/80">
                  <div className="flex items-center gap-2.5 min-w-0">
                    <Zap className="w-4 h-4 text-indigo-600 dark:text-indigo-400 shrink-0" />
                    <span className="text-sm font-mono font-semibold text-slate-900 dark:text-slate-100 tabular-nums">
                      TCP :{selectedNode.port}
                    </span>
                  </div>
                  <span className="text-xs font-mono text-emerald-600 dark:text-emerald-400">
                    LISTEN
                  </span>
                </div>
                <p className="text-xs text-slate-600 dark:text-slate-300">
                  {getPortServiceHint(selectedNode.port)} — {t.network.listeningSocketDesc}
                </p>
                <div className="text-xs font-mono tabular-nums text-slate-500 dark:text-slate-400">
                  {t.network.hostActiveListeners}: {sockets.listeningPorts.map((p) => `:${p}`).join(', ')}
                </div>
              </div>
            )}

            {selectedNode.kind === 'dns' && (
              <div className="space-y-2.5">
                <div className="flex items-center justify-between py-2 border-b border-slate-200/70 dark:border-slate-800/80">
                  <div className="flex items-center gap-2.5">
                    <Globe className="w-4 h-4 text-blue-600 dark:text-blue-400 shrink-0" />
                    <span className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                      {t.network.dnsReachabilityTitle}
                    </span>
                  </div>
                  <span className="text-xs font-mono tabular-nums text-slate-500 dark:text-slate-400">
                    {dnsTotalCount > 0 ? `${dnsOkCount}/${dnsTotalCount} OK` : '--'}
                  </span>
                </div>
                <div className="space-y-2">
                  {(probeResult?.dnsTargets ?? []).map((target, idx) => (
                    <div
                      key={`${target.host}-${idx}`}
                      className="flex items-center justify-between text-xs font-mono tabular-nums"
                    >
                      <span className="text-slate-700 dark:text-slate-200 truncate">
                        {target.host}
                      </span>
                      <span
                        className={
                          target.ok
                            ? 'text-emerald-600 dark:text-emerald-400'
                            : 'text-rose-600 dark:text-rose-400'
                        }
                      >
                        {target.ok ? `${target.resolvedAddress} · ${target.latencyMs}ms` : 'FAILED'}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>

          <div className="pt-3 border-t border-slate-200/70 dark:border-slate-800/80 flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => void handleLogNetworkIssue()}
              disabled={loggingIssue}
              className="cadence-btn-primary inline-flex items-center gap-1.5 px-3 py-2 min-h-[36px] text-xs font-medium rounded-lg whitespace-nowrap shrink-0"
            >
              {loggedKey === currentInspectKey ? (
                <>
                  <Check className="w-3.5 h-3.5" />
                  <span>{t.network.taskLogged}</span>
                </>
              ) : (
                <>
                  <Plus className="w-3.5 h-3.5" />
                  <span>{userSignedIn ? t.network.logIssueBtn : t.nav.signInGoogle}</span>
                </>
              )}
            </button>

            <button
              type="button"
              onClick={() => onOpenTab('system')}
              className="cadence-card inline-flex items-center gap-1.5 px-3 py-2 min-h-[36px] text-xs font-medium text-slate-700 dark:text-slate-200 hover:border-blue-300 dark:hover:border-blue-700 rounded-lg transition-colors whitespace-nowrap shrink-0"
            >
              <Cpu className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
              <span>{t.dashboard.openMonitorBtn}</span>
            </button>
          </div>
        </section>
      </div>

      {/* Traffic Flow Analytics & Socket / Probe Panel */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        {/* Left: RX vs TX Traffic Flow Bars */}
        <section className="lg:col-span-7 cadence-card rounded-xl p-5 space-y-4">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <h2 className="text-sm font-semibold font-display cadence-subheading-embossed flex items-center gap-2">
                <Activity className="w-4 h-4 text-cyan-600 dark:text-cyan-400 shrink-0" />
                <span>{t.network.trafficAnalyticsTitle}</span>
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                {t.network.trafficAnalyticsDesc}
              </p>
            </div>

            <div
              role="group"
              aria-label={t.network.trafficAnalyticsTitle}
              className="inline-flex items-center p-0.5 bg-slate-100/90 dark:bg-slate-800/80 rounded-lg border border-slate-200/80 dark:border-slate-700/80"
            >
              <button
                type="button"
                onClick={() => setFlowMode('throughput')}
                aria-pressed={flowMode === 'throughput'}
                className={`px-2.5 py-1 text-[11px] font-medium rounded-md transition-colors whitespace-nowrap ${
                  flowMode === 'throughput'
                    ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-xs'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                }`}
              >
                {t.network.modeThroughput}
              </button>
              <button
                type="button"
                onClick={() => setFlowMode('packets')}
                aria-pressed={flowMode === 'packets'}
                className={`px-2.5 py-1 text-[11px] font-medium rounded-md transition-colors whitespace-nowrap ${
                  flowMode === 'packets'
                    ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-xs'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                }`}
              >
                {t.network.modePackets}
              </button>
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 text-xs font-mono tabular-nums text-slate-500 dark:text-slate-400">
            {flowMode === 'throughput' ? (
              <div className="flex items-center gap-4">
                <span className="inline-flex items-center gap-1.5 text-cyan-600 dark:text-cyan-400">
                  <span className="w-2.5 h-2.5 rounded-xs bg-cyan-500" />
                  RX {hoveredPoint ? `${hoveredPoint.rxKbps.toFixed(1)} kbps` : `${flowSeries.avgRx.toFixed(1)} avg kbps`}
                </span>
                <span className="inline-flex items-center gap-1.5 text-emerald-600 dark:text-emerald-400">
                  <span className="w-2.5 h-2.5 rounded-xs bg-emerald-500" />
                  TX {hoveredPoint ? `${hoveredPoint.txKbps.toFixed(1)} kbps` : `${flowSeries.avgTx.toFixed(1)} avg kbps`}
                </span>
              </div>
            ) : (
              <span className="text-indigo-600 dark:text-indigo-400">
                {hoveredPoint
                  ? `${hoveredPoint.packetsPerSec} pkt/s`
                  : `${Math.round(flowSeries.avgPkt)} avg pkt/s · Peak ${flowSeries.maxPkt} pkt/s`}
              </span>
            )}
            <span>
              {hoveredPoint ? formatTimeClock(hoveredPoint.timestamp) : t.dashboard.hoverBarHint}
            </span>
          </div>

          <div className="h-44 flex items-end gap-1 pt-2 border-b border-slate-200/80 dark:border-slate-800/80">
            {flowSeries.points.length > 0 ? (
              flowSeries.points.map((pt, idx) => {
                const isHovered = hoveredIdx === idx;
                if (flowMode === 'throughput') {
                  const rxPct = Math.min(100, Math.max(4, (pt.rxKbps / flowSeries.scaleBandwidth) * 100));
                  const txPct = Math.min(100, Math.max(4, (pt.txKbps / flowSeries.scaleBandwidth) * 100));
                  return (
                    <div
                      key={`${pt.timestamp}-${idx}`}
                      onMouseEnter={() => setHoveredIdx(idx)}
                      onMouseLeave={() => setHoveredIdx(null)}
                      className={`flex-1 h-full flex items-end justify-center gap-[1px] px-[1px] rounded-t transition-colors ${
                        isHovered ? 'bg-slate-100/80 dark:bg-slate-800/70' : ''
                      }`}
                    >
                      <span
                        className="w-1/2 rounded-t-[2px] bg-gradient-to-t from-cyan-600 to-sky-400 transition-all duration-200"
                        style={{ height: `${rxPct}%` }}
                      />
                      <span
                        className="w-1/2 rounded-t-[2px] bg-gradient-to-t from-emerald-600 to-teal-400 transition-all duration-200"
                        style={{ height: `${txPct}%` }}
                      />
                    </div>
                  );
                }

                const pktPct = Math.min(100, Math.max(5, (pt.packetsPerSec / flowSeries.scalePackets) * 100));
                return (
                  <div
                    key={`${pt.timestamp}-${idx}`}
                    onMouseEnter={() => setHoveredIdx(idx)}
                    onMouseLeave={() => setHoveredIdx(null)}
                    className={`flex-1 h-full flex items-end px-[1px] rounded-t transition-colors ${
                      isHovered ? 'bg-slate-100/80 dark:bg-slate-800/70' : ''
                    }`}
                  >
                    <span
                      className="w-full rounded-t-[2px] bg-gradient-to-t from-indigo-600 via-blue-500 to-cyan-400 transition-all duration-200"
                      style={{ height: `${pktPct}%` }}
                    />
                  </div>
                );
              })
            ) : (
              <div className="w-full h-full flex items-center justify-center text-xs text-slate-500 dark:text-slate-400">
                {t.system.connectingStream}
              </div>
            )}
          </div>
        </section>

        {/* Right: Socket Distribution & Active DNS Probes */}
        <section className="lg:col-span-5 cadence-card rounded-xl p-5 space-y-4">
          <div className="flex items-start justify-between gap-2">
            <div>
              <h2 className="text-sm font-semibold font-display cadence-subheading-embossed flex items-center gap-2">
                <Radar className="w-4 h-4 text-indigo-600 dark:text-indigo-400 shrink-0" />
                <span>{t.network.socketsAndProbesTitle}</span>
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                {t.network.socketsAndProbesDesc}
              </p>
            </div>
            <button
              type="button"
              onClick={() => void runDiscoveryProbe()}
              disabled={probing}
              aria-label={t.network.runProbe}
              className="p-1.5 rounded-lg text-slate-500 hover:text-blue-600 dark:text-slate-400 dark:hover:text-blue-400 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${probing ? 'animate-spin' : ''}`} />
            </button>
          </div>

          <div className="space-y-2.5 text-xs font-mono tabular-nums">
            {(
              [
                {
                  label: 'TCP ESTABLISHED',
                  count: sockets.tcpEstablished,
                  barClass: 'bg-emerald-500',
                },
                {
                  label: 'TCP LISTEN',
                  count: sockets.tcpListen,
                  barClass: 'bg-blue-500',
                },
                {
                  label: 'TCP TIME_WAIT',
                  count: sockets.tcpTimeWait,
                  barClass: 'bg-amber-500',
                },
                {
                  label: 'UDP SOCKETS',
                  count: sockets.udpTotal,
                  barClass: 'bg-indigo-500',
                },
              ] as const
            ).map((row) => (
              <div key={row.label} className="space-y-1">
                <div className="flex items-center justify-between text-slate-600 dark:text-slate-300">
                  <span>{row.label}</span>
                  <span className="font-semibold text-slate-900 dark:text-slate-100">{row.count}</span>
                </div>
                <div className="h-1.5 w-full rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
                  <div
                    className={`h-full rounded-full ${row.barClass} transition-all duration-300`}
                    style={{ width: `${Math.min(100, (row.count / totalSocketCount) * 100)}%` }}
                  />
                </div>
              </div>
            ))}
          </div>

          <div className="pt-3 border-t border-slate-200/70 dark:border-slate-800/80 space-y-2">
            <div className="flex items-center justify-between text-xs font-medium text-slate-700 dark:text-slate-200">
              <span>{t.network.dnsReachabilityTitle}</span>
              <span className="font-mono tabular-nums text-[11px] text-slate-500 dark:text-slate-400">
                API RTT {apiRttMs !== null ? `${apiRttMs} ms` : '--'}
              </span>
            </div>

            {probeError ? (
              <div className="text-xs text-rose-600 dark:text-rose-400 flex items-center gap-1.5">
                <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                <span>{probeError}</span>
              </div>
            ) : (
              <div className="space-y-1.5">
                {(probeResult?.dnsTargets ?? []).map((target, idx) => (
                  <div
                    key={`${target.host}-${idx}`}
                    className="flex items-center justify-between text-xs font-mono tabular-nums"
                  >
                    <span className="text-slate-600 dark:text-slate-300 truncate">{target.host}</span>
                    <span
                      className={
                        target.ok
                          ? 'text-emerald-600 dark:text-emerald-400'
                          : 'text-rose-600 dark:text-rose-400'
                      }
                    >
                      {target.ok ? `${target.resolvedAddress} · ${target.latencyMs} ms` : 'Unresolved'}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>
        </section>
      </div>

      {/* Interface Health Matrix Table */}
      <section className="cadence-card rounded-xl p-5 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
          <div>
            <h2 className="text-sm font-semibold font-display cadence-subheading-embossed">
              {t.network.matrixTitle}
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              {t.network.matrixDesc}
            </p>
          </div>

          <div className="relative w-full sm:w-64">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder={t.network.searchIfacePlaceholder}
              className="w-full pl-8 pr-3 py-2 min-h-[36px] text-xs bg-white/80 dark:bg-slate-900/80 border border-slate-200/80 dark:border-slate-700/80 rounded-lg text-slate-900 dark:text-slate-100 placeholder:text-slate-400"
            />
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-slate-200/80 dark:border-slate-800 text-[11px] font-medium uppercase tracking-wider text-slate-500 dark:text-slate-400">
                <th className="py-2.5 pr-3">{t.dashboard.colState}</th>
                <th className="py-2.5 pr-3">{t.network.interfaceCol}</th>
                <th className="py-2.5 pr-3">{t.network.ipAddressCol}</th>
                <th className="py-2.5 pr-3 text-right">{t.network.rxRateCol}</th>
                <th className="py-2.5 pr-3 text-right">{t.network.txRateCol}</th>
                <th className="py-2.5 pr-3 text-right">{t.network.packetsCol}</th>
                <th className="py-2.5 pr-3 text-right">{t.network.errorsDropsCol}</th>
                <th className="py-2.5 text-right">{t.network.cumulativeCol}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200/60 dark:divide-slate-800/70 text-xs">
              {filteredInterfaces.length > 0 ? (
                filteredInterfaces.map((iface, idx) => {
                  const selected = isSelected('iface', iface.name);
                  return (
                    <tr
                      key={`${iface.name}-${idx}`}
                      onClick={() => setSelectedNode({ kind: 'iface', name: iface.name })}
                      className={`h-[44px] cursor-pointer transition-colors ${
                        selected
                          ? 'bg-cyan-50/70 dark:bg-cyan-950/35'
                          : 'hover:bg-slate-50/80 dark:hover:bg-slate-800/40'
                      }`}
                    >
                      <td className="py-2 pr-3 whitespace-nowrap">
                        <span
                          className={`inline-flex items-center gap-1.5 font-mono text-[11px] font-medium uppercase ${
                            iface.status === 'degraded'
                              ? 'text-amber-600 dark:text-amber-400'
                              : iface.status === 'up'
                                ? 'text-emerald-600 dark:text-emerald-400'
                                : 'text-slate-500 dark:text-slate-400'
                          }`}
                        >
                          <span
                            className={`w-2 h-2 rounded-full ${
                              iface.status === 'degraded'
                                ? 'bg-amber-500'
                                : iface.status === 'up'
                                  ? 'bg-emerald-500'
                                  : 'bg-slate-400'
                            }`}
                          />
                          {iface.status}
                        </span>
                      </td>
                      <td className="py-2 pr-3 font-mono font-semibold text-slate-900 dark:text-slate-100 whitespace-nowrap">
                        {iface.name}{' '}
                        <span className="font-normal text-[11px] text-slate-400">
                          {iface.internal ? `(${t.network.internalTag})` : `(${t.network.externalTag})`}
                        </span>
                      </td>
                      <td className="py-2 pr-3 font-mono text-slate-600 dark:text-slate-300">
                        {iface.addresses.length > 0 ? iface.addresses.join(', ') : '--'}
                      </td>
                      <td className="py-2 pr-3 text-right font-mono tabular-nums text-cyan-600 dark:text-cyan-400 whitespace-nowrap">
                        {formatBitrate(iface.rxBytesPerSec)}
                      </td>
                      <td className="py-2 pr-3 text-right font-mono tabular-nums text-emerald-600 dark:text-emerald-400 whitespace-nowrap">
                        {formatBitrate(iface.txBytesPerSec)}
                      </td>
                      <td className="py-2 pr-3 text-right font-mono tabular-nums text-slate-700 dark:text-slate-300 whitespace-nowrap">
                        {iface.rxPacketsPerSec + iface.txPacketsPerSec}/s
                      </td>
                      <td className="py-2 pr-3 text-right font-mono tabular-nums text-slate-700 dark:text-slate-300 whitespace-nowrap">
                        {iface.rxErrors + iface.txErrors} / {iface.rxDrops + iface.txDrops}
                      </td>
                      <td className="py-2 text-right font-mono tabular-nums text-slate-600 dark:text-slate-400 whitespace-nowrap">
                        {formatBytes(iface.totalRxBytes)} / {formatBytes(iface.totalTxBytes)}
                      </td>
                    </tr>
                  );
                })
              ) : (
                <tr>
                  <td colSpan={8} className="py-8 text-center text-xs text-slate-500 dark:text-slate-400">
                    {t.network.noMatchingInterfaces}
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
};
