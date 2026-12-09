import type { TelemetryThresholds } from '@/src/hooks/useSystemTelemetry';
import type { SecurityScanReport, SystemSnapshot, TaskItem } from '@/src/types/app';

export type ThemeAppearance = 'light' | 'dark';
export type ThemePreset = 'adaptive' | 'cobalt' | 'emerald' | 'indigo' | 'amber' | 'rose';
export type ResolvedPalette = 'fuchsia' | 'cobalt' | 'emerald' | 'indigo' | 'amber' | 'rose' | 'crimson';

export const THEME_APPEARANCE_KEY = 'cadence_theme';
export const THEME_PRESET_KEY = 'cadence_theme_preset';

export interface ThemeSwatchOption {
  id: Exclude<ThemePreset, 'adaptive'>;
  swatchHex: string;
  swatchEndHex: string;
}

export const THEME_SWATCHES: ThemeSwatchOption[] = [
  { id: 'cobalt', swatchHex: '#2563eb', swatchEndHex: '#06b6d4' },
  { id: 'emerald', swatchHex: '#059669', swatchEndHex: '#0ea5e9' },
  { id: 'indigo', swatchHex: '#4f46e5', swatchEndHex: '#a855f7' },
  { id: 'amber', swatchHex: '#d97706', swatchEndHex: '#f43f5e' },
  { id: 'rose', swatchHex: '#e11d48', swatchEndHex: '#f97316' },
];

export function loadInitialAppearance(): ThemeAppearance {
  try {
    const saved = localStorage.getItem(THEME_APPEARANCE_KEY);
    if (saved === 'dark' || saved === 'light') return saved;
  } catch {
    // ignore storage errors
  }
  return 'light';
}

export function loadInitialPreset(): ThemePreset {
  try {
    const saved = localStorage.getItem(THEME_PRESET_KEY);
    if (
      saved === 'adaptive' ||
      saved === 'cobalt' ||
      saved === 'emerald' ||
      saved === 'indigo' ||
      saved === 'amber' ||
      saved === 'rose'
    ) {
      return saved;
    }
  } catch {
    // ignore storage errors
  }
  return 'adaptive';
}

function getTodayIso(): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export interface AdaptiveThemeState {
  palette: ResolvedPalette;
  moodKey: 'calm' | 'focus' | 'elevated' | 'critical';
}

export function resolveAdaptiveTheme(
  preset: ThemePreset,
  snapshot: SystemSnapshot | null,
  thresholds: TelemetryThresholds,
  tasks: TaskItem[],
  securityScans: SecurityScanReport[]
): AdaptiveThemeState {
  if (preset !== 'adaptive') {
    return { palette: preset, moodKey: 'calm' };
  }

  const cpu = snapshot?.cpu.usagePercent ?? 0;
  const mem = snapshot?.memory.usedPercent ?? 0;
  const latestScan = securityScans[0] ?? null;

  if (
    cpu >= Math.min(95, thresholds.cpuWarning + 15) ||
    mem >= Math.min(96, thresholds.memWarning + 12) ||
    latestScan?.overallStatus === 'at_risk'
  ) {
    return { palette: 'crimson', moodKey: 'critical' };
  }

  const todayIso = getTodayIso();
  const hasOverdue = tasks.some(
    (task) => !task.archived && task.status !== 'done' && Boolean(task.dueDate) && task.dueDate < todayIso
  );

  if (cpu >= thresholds.cpuWarning || mem >= thresholds.memWarning || hasOverdue) {
    return { palette: 'amber', moodKey: 'elevated' };
  }

  const hasInProgress = tasks.some((task) => !task.archived && task.status === 'in_progress');
  if (hasInProgress) {
    return { palette: 'fuchsia', moodKey: 'focus' };
  }

  return { palette: 'fuchsia', moodKey: 'calm' };
}
