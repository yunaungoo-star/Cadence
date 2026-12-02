import React from 'react';
import { ArrowUpRight, Cpu, HardDrive } from 'lucide-react';
import { formatBytes } from '@/src/lib/formatters';
import { useLanguage } from '@/src/lib/i18n';
import type { SystemSnapshot } from '@/src/types/app';
import type { TelemetryThresholds } from '@/src/hooks/useSystemTelemetry';

interface CompactSystemWidgetProps {
  snapshot: SystemSnapshot | null;
  streamStatus: 'connecting' | 'live' | 'paused' | 'error';
  thresholds: TelemetryThresholds;
  onOpenMonitor: () => void;
}

export const CompactSystemWidget: React.FC<CompactSystemWidgetProps> = ({
  snapshot,
  streamStatus,
  thresholds,
  onOpenMonitor,
}) => {
  const { t } = useLanguage();
  const cpuPct = snapshot?.cpu.usagePercent ?? 0;
  const memPct = snapshot?.memory.usedPercent ?? 0;

  const cpuBarColor =
    cpuPct >= 90
      ? 'bg-red-600 dark:bg-red-500'
      : cpuPct >= thresholds.cpuWarning
        ? 'bg-amber-500'
        : 'bg-blue-600 dark:bg-blue-500';

  const memBarColor =
    memPct >= 92
      ? 'bg-red-600 dark:bg-red-500'
      : memPct >= thresholds.memWarning
        ? 'bg-amber-500'
        : 'bg-emerald-600 dark:bg-emerald-500';

  const streamLabel =
    streamStatus === 'live'
      ? t.compactWidget.live
      : streamStatus === 'paused'
        ? t.compactWidget.paused
        : streamStatus === 'error'
          ? t.compactWidget.reconnecting
          : t.compactWidget.connecting;

  return (
    <button
      type="button"
      onClick={onOpenMonitor}
      className="group w-full text-left border border-slate-200 dark:border-slate-800 hover:border-blue-300 dark:hover:border-blue-800 rounded-xl bg-white dark:bg-slate-900 p-3.5 transition-colors"
    >
      <div className="flex items-center justify-between gap-2 mb-2.5">
        <span className="text-xs font-semibold text-slate-800 dark:text-slate-200 truncate group-hover:text-blue-700 dark:group-hover:text-blue-300 transition-colors">
          {t.compactWidget.title}
        </span>
        <span className="inline-flex items-center gap-1.5 text-[11px] font-medium text-slate-500 dark:text-slate-400 shrink-0">
          {streamStatus === 'live' && (
            <span className="w-1.5 h-1.5 rounded-full bg-emerald-500" aria-hidden="true" />
          )}
          <span>{streamLabel}</span>
          <ArrowUpRight className="w-3 h-3 text-slate-400 group-hover:text-blue-600 dark:group-hover:text-blue-400 transition-colors" aria-hidden="true" />
        </span>
      </div>

      <div className="space-y-2.5">
        <div>
          <div className="flex items-center justify-between text-xs mb-1">
            <span className="inline-flex items-center gap-1.5 text-slate-600 dark:text-slate-400">
              <Cpu className="w-3.5 h-3.5" aria-hidden="true" />
              {t.compactWidget.cpu}
            </span>
            <span className="font-mono tabular-nums font-medium text-slate-900 dark:text-slate-100">
              {snapshot ? `${cpuPct.toFixed(1)}%` : '--'}
            </span>
          </div>
          <div className="h-1.5 w-full rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
            <div
              className={`h-full rounded-full transition-all duration-300 ${cpuBarColor}`}
              style={{ width: `${Math.min(100, Math.max(0, cpuPct))}%` }}
            />
          </div>
        </div>

        <div>
          <div className="flex items-center justify-between text-xs mb-1">
            <span className="inline-flex items-center gap-1.5 text-slate-600 dark:text-slate-400">
              <HardDrive className="w-3.5 h-3.5" aria-hidden="true" />
              {t.compactWidget.memory}
            </span>
            <span className="font-mono tabular-nums font-medium text-slate-900 dark:text-slate-100">
              {snapshot ? `${memPct.toFixed(1)}%` : '--'}
            </span>
          </div>
          <div className="h-1.5 w-full rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
            <div
              className={`h-full rounded-full transition-all duration-300 ${memBarColor}`}
              style={{ width: `${Math.min(100, Math.max(0, memPct))}%` }}
            />
          </div>
          {snapshot && (
            <div className="mt-1 text-[11px] font-mono tabular-nums text-slate-500 dark:text-slate-400">
              {formatBytes(snapshot.memory.usedBytes)} / {formatBytes(snapshot.memory.totalBytes)}
            </div>
          )}
        </div>
      </div>
    </button>
  );
};
