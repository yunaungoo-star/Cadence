import type { TelemetryThresholds } from '@/src/hooks/useSystemTelemetry';
import type { SecurityScanReport, SystemSnapshot, TaskItem } from '@/src/types/app';

export type ThemeAppearance = 'light' | 'dark';
export type ThemePreset = 'adaptive' | 'azure' | 'mint' | 'orchid' | 'sunset' | 'berry';
export type ResolvedPalette = 'aurora' | 'azure' | 'mint' | 'orchid' | 'sunset' | 'berry' | 'ruby';

export const THEME_APPEARANCE_KEY = 'cadence_theme';
export const THEME_PRESET_KEY = 'cadence_theme_preset';

export interface ThemeSwatchOption {
  id: Exclude<ThemePreset, 'adaptive'>;
  swatchHex: string;
  swatchEndHex: string;
}

export const THEME_SWATCHES: ThemeSwatchOption[] = [
  { id: 'azure', swatchHex: '#0066ff', swatchEndHex: '#00d2ff' },
  { id: 'mint', swatchHex: '#00a86b', swatchEndHex: '#2ee59d' },
  { id: 'orchid', swatchHex: '#7c3aed', swatchEndHex: '#ec4899' },
  { id: 'sunset', swatchHex: '#f97316', swatchEndHex: '#facc15' },
  { id: 'berry', swatchHex: '#e11d74', swatchEndHex: '#ff7a59' },
];

const META_THEME_COLORS: Record<ResolvedPalette, { light: string; dark: string }> = {
  aurora: { light: '#c8f5f0', dark: '#04151a' },
  azure: { light: '#cce6ff', dark: '#041024' },
  mint: { light: '#c5f7df', dark: '#041710' },
  orchid: { light: '#ead6ff', dark: '#140821' },
  sunset: { light: '#ffe6bd', dark: '#1c0f04' },
  berry: { light: '#ffd4e6', dark: '#240b18' },
  ruby: { light: '#ffd4d4', dark: '#1d070a' },
};

const LEGACY_PRESET_MAP: Record<string, ThemePreset> = {
  cobalt: 'azure',
  ocean: 'azure',
  emerald: 'mint',
  sage: 'mint',
  indigo: 'orchid',
  plum: 'orchid',
  amber: 'sunset',
  copper: 'sunset',
  rose: 'berry',
  coral: 'berry',
};

export function getThemeMetaColor(palette: ResolvedPalette, appearance: ThemeAppearance): string {
  return META_THEME_COLORS[palette]?.[appearance] ?? META_THEME_COLORS.aurora[appearance];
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
      saved === 'azure' ||
      saved === 'mint' ||
      saved === 'orchid' ||
      saved === 'sunset' ||
      saved === 'berry'
    ) {
      return saved;
    }
    if (saved && saved in LEGACY_PRESET_MAP) {
      return LEGACY_PRESET_MAP[saved];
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
    return { palette: 'ruby', moodKey: 'critical' };
  }

  const todayIso = getTodayIso();
  const hasOverdue = tasks.some(
    (task) => !task.archived && task.status !== 'done' && Boolean(task.dueDate) && task.dueDate < todayIso
  );

  if (cpu >= thresholds.cpuWarning || mem >= thresholds.memWarning || hasOverdue) {
    return { palette: 'sunset', moodKey: 'elevated' };
  }

  const hasInProgress = tasks.some((task) => !task.archived && task.status === 'in_progress');
  if (hasInProgress) {
    return { palette: 'aurora', moodKey: 'focus' };
  }

  return { palette: 'aurora', moodKey: 'calm' };
}
