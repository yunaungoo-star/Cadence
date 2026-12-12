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
  { id: 'cobalt', swatchHex: '#2563eb', swatchEndHex: '#0284c7' },
  { id: 'emerald', swatchHex: '#059669', swatchEndHex: '#14b8a6' },
  { id: 'indigo', swatchHex: '#4f46e5', swatchEndHex: '#818cf8' },
  { id: 'amber', swatchHex: '#d97706', swatchEndHex: '#fbbf24' },
  { id: 'rose', swatchHex: '#e11d48', swatchEndHex: '#fb7185' },
];

const META_THEME_COLORS: Record<ResolvedPalette, { light: string; dark: string }> = {
  cobalt: { light: '#cfe2ff', dark: '#070d1c' },
  emerald: { light: '#c7f4df', dark: '#04130d' },
  indigo: { light: '#d9defe', dark: '#080a1e' },
  amber: { light: '#fde4ad', dark: '#150e04' },
  rose: { light: '#fdd2db', dark: '#240c16' },
  crimson: { light: '#fed3d3', dark: '#170808' },
  fuchsia: { light: '#f5d0fe', dark: '#16071c' },
};

export function getThemeMetaColor(palette: ResolvedPalette, appearance: ThemeAppearance): string {
  return META_THEME_COLORS[palette]?.[appearance] ?? META_THEME_COLORS.fuchsia[appearance];
}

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
