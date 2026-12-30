/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useEffect, useMemo, useState } from 'react';
import {
  Activity,
  CheckSquare,
  Cpu,
  Laptop,
  LogOut,
  Menu,
  Moon,
  ShieldCheck,
  Sun,
  X,
} from 'lucide-react';
import { ActivityView } from '@/src/components/ActivityView';
import { LiveDashboardIcon, NetworkObservabilityIcon } from '@/src/components/CadenceIcons';
import { CompactSystemWidget } from '@/src/components/CompactSystemWidget';
import { DevicesView } from '@/src/components/DevicesView';
import { ErrorBoundary } from '@/src/components/ErrorBoundary';
import { LiveDashboardView } from '@/src/components/LiveDashboardView';
import { NetworkObservabilityView } from '@/src/components/NetworkObservabilityView';
import { SecurityScanView } from '@/src/components/SecurityScanView';
import { SystemTelemetryView } from '@/src/components/SystemTelemetryView';
import { TaskEditorModal } from '@/src/components/TaskEditorModal';
import { TasksWorkspace } from '@/src/components/TasksWorkspace';
import { useRealtimeWorkspace } from '@/src/hooks/useRealtimeWorkspace';
import { useSystemTelemetry } from '@/src/hooks/useSystemTelemetry';
import { isDeviceActiveAndFunctional, sortActiveDevices } from '@/src/lib/device';
import { LanguageProvider, useLanguage } from '@/src/lib/i18n';
import {
  getThemeMetaColor,
  loadInitialAppearance,
  loadInitialPreset,
  resolveAdaptiveTheme,
  THEME_APPEARANCE_KEY,
  THEME_PRESET_KEY,
  THEME_SWATCHES,
  type ResolvedPalette,
  type ThemeAppearance,
  type ThemePreset,
} from '@/src/lib/theme';
import type { ActiveTab, TaskDraft, TaskItem } from '@/src/types/app';

function CadenceWorkspace() {
  const { language, setLanguage, t } = useLanguage();
  const [activeTab, setActiveTab] = useState<ActiveTab>('dashboard');
  const [theme, setTheme] = useState<ThemeAppearance>(loadInitialAppearance);
  const [themePreset, setThemePreset] = useState<ThemePreset>(loadInitialPreset);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [editorOpen, setEditorOpen] = useState(false);
  const [editingTask, setEditingTask] = useState<TaskItem | null>(null);
  const [deviceNowMs, setDeviceNowMs] = useState<number>(() => Date.now());

  const telemetry = useSystemTelemetry();
  const workspace = useRealtimeWorkspace();

  useEffect(() => {
    if (!workspace.user) return;
    setDeviceNowMs(Date.now());
    const id = window.setInterval(() => setDeviceNowMs(Date.now()), 15_000);
    return () => window.clearInterval(id);
  }, [workspace.user]);

  const activeDevices = useMemo(
    () =>
      sortActiveDevices(
        workspace.devices.filter((d) =>
          isDeviceActiveAndFunctional(
            d,
            workspace.currentDeviceId,
            telemetry.clientDevice.online,
            deviceNowMs,
            workspace.serverTimeOffsetMs
          )
        ),
        workspace.currentDeviceId
      ),
    [workspace.devices, workspace.currentDeviceId, workspace.serverTimeOffsetMs, telemetry.clientDevice.online, deviceNowMs]
  );

  const adaptiveTheme = useMemo(
    () =>
      resolveAdaptiveTheme(
        themePreset,
        telemetry.snapshot,
        telemetry.thresholds,
        workspace.tasks,
        workspace.securityScans
      ),
    [themePreset, telemetry.snapshot, telemetry.thresholds, workspace.tasks, workspace.securityScans]
  );

  useEffect(() => {
    const root = document.documentElement;
    root.classList.toggle('dark', theme === 'dark');
    root.setAttribute('data-cadence-palette', adaptiveTheme.palette);

    const metaColor = getThemeMetaColor(adaptiveTheme.palette, theme);
    let themeMeta = document.querySelector('meta[name="theme-color"]');
    if (!themeMeta) {
      themeMeta = document.createElement('meta');
      themeMeta.setAttribute('name', 'theme-color');
      document.head.appendChild(themeMeta);
    }
    themeMeta.setAttribute('content', metaColor);

    try {
      localStorage.setItem(THEME_APPEARANCE_KEY, theme);
      localStorage.setItem(THEME_PRESET_KEY, themePreset);
    } catch {
      // ignore storage errors
    }
  }, [theme, themePreset, adaptiveTheme.palette]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && mobileMenuOpen) {
        setMobileMenuOpen(false);
        return;
      }
      if (e.key !== 'n' || e.metaKey || e.ctrlKey || e.altKey || editorOpen || !workspace.user) return;
      const target = e.target as HTMLElement | null;
      const tag = target?.tagName?.toLowerCase();
      if (tag === 'input' || tag === 'textarea' || tag === 'select' || target?.isContentEditable) {
        return;
      }
      e.preventDefault();
      setEditingTask(null);
      setEditorOpen(true);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [mobileMenuOpen, editorOpen, workspace.user]);

  const categories = useMemo(() => {
    const base = new Set(['General', 'Engineering', 'Operations', 'Personal']);
    for (const task of workspace.tasks) {
      if (task.category) base.add(task.category);
    }
    return Array.from(base).sort((a, b) => a.localeCompare(b));
  }, [workspace.tasks]);

  const handleOpenEditor = (task: TaskItem | null) => {
    setEditingTask(task);
    setEditorOpen(true);
  };

  const handleSaveTask = async (draft: TaskDraft, taskId?: string) => {
    if (taskId) {
      await workspace.updateTask(taskId, draft);
    } else {
      await workspace.createTask(draft);
    }
  };

  const navItems: Array<{
    id: ActiveTab;
    label: string;
    icon: React.ComponentType<{ className?: string }>;
    iconBgClass: string;
    iconTextClass: string;
    activeIconClass: string;
    activeIndicatorClass: string;
    iconHoverClass: string;
    hoverRowClass: string;
    activeRowClass: string;
  }> = [
    {
      id: 'dashboard',
      label: t.nav.dashboard,
      icon: LiveDashboardIcon,
      iconBgClass: 'bg-violet-500/12 dark:bg-violet-500/20',
      iconTextClass: 'text-violet-600 dark:text-violet-400',
      activeIconClass: 'bg-gradient-to-br from-violet-600 to-purple-500 text-white shadow-xs',
      activeIndicatorClass: 'bg-gradient-to-b from-violet-500 to-purple-500',
      iconHoverClass: 'group-hover:text-violet-600 dark:group-hover:text-violet-400',
      hoverRowClass:
        'hover:bg-white/75 dark:hover:bg-violet-950/40 hover:text-violet-700 dark:hover:text-violet-300 hover:border-violet-300/80 dark:hover:border-violet-800/70',
      activeRowClass:
        'bg-gradient-to-r from-violet-500/16 via-white/95 to-white/95 dark:from-violet-500/25 dark:via-slate-900/95 dark:to-slate-900/95 text-violet-950 dark:text-violet-100 border-violet-400/75 dark:border-violet-500/60 shadow-sm font-semibold',
    },
    {
      id: 'network',
      label: t.nav.network,
      icon: NetworkObservabilityIcon,
      iconBgClass: 'bg-sky-500/12 dark:bg-sky-500/20',
      iconTextClass: 'text-sky-600 dark:text-sky-400',
      activeIconClass: 'bg-gradient-to-br from-sky-500 to-cyan-500 text-white shadow-xs',
      activeIndicatorClass: 'bg-gradient-to-b from-sky-500 to-cyan-500',
      iconHoverClass: 'group-hover:text-sky-600 dark:group-hover:text-sky-400',
      hoverRowClass:
        'hover:bg-white/75 dark:hover:bg-sky-950/40 hover:text-sky-700 dark:hover:text-sky-300 hover:border-sky-300/80 dark:hover:border-sky-800/70',
      activeRowClass:
        'bg-gradient-to-r from-sky-500/16 via-white/95 to-white/95 dark:from-sky-500/25 dark:via-slate-900/95 dark:to-slate-900/95 text-sky-950 dark:text-sky-100 border-sky-400/75 dark:border-sky-500/60 shadow-sm font-semibold',
    },
    {
      id: 'tasks',
      label: t.nav.tasks,
      icon: CheckSquare,
      iconBgClass: 'bg-blue-500/12 dark:bg-blue-500/20',
      iconTextClass: 'text-blue-600 dark:text-blue-400',
      activeIconClass: 'bg-gradient-to-br from-blue-600 to-blue-500 text-white shadow-xs',
      activeIndicatorClass: 'bg-gradient-to-b from-blue-600 to-blue-500',
      iconHoverClass: 'group-hover:text-blue-600 dark:group-hover:text-blue-400',
      hoverRowClass:
        'hover:bg-white/75 dark:hover:bg-blue-950/40 hover:text-blue-700 dark:hover:text-blue-300 hover:border-blue-300/80 dark:hover:border-blue-800/70',
      activeRowClass:
        'bg-gradient-to-r from-blue-500/16 via-white/95 to-white/95 dark:from-blue-500/25 dark:via-slate-900/95 dark:to-slate-900/95 text-blue-950 dark:text-blue-100 border-blue-400/75 dark:border-blue-500/60 shadow-sm font-semibold',
    },
    {
      id: 'system',
      label: t.nav.system,
      icon: Cpu,
      iconBgClass: 'bg-emerald-500/12 dark:bg-emerald-500/20',
      iconTextClass: 'text-emerald-600 dark:text-emerald-400',
      activeIconClass: 'bg-gradient-to-br from-emerald-600 to-teal-500 text-white shadow-xs',
      activeIndicatorClass: 'bg-gradient-to-b from-emerald-500 to-teal-500',
      iconHoverClass: 'group-hover:text-emerald-600 dark:group-hover:text-emerald-400',
      hoverRowClass:
        'hover:bg-white/75 dark:hover:bg-emerald-950/40 hover:text-emerald-700 dark:hover:text-emerald-300 hover:border-emerald-300/80 dark:hover:border-emerald-800/70',
      activeRowClass:
        'bg-gradient-to-r from-emerald-500/16 via-white/95 to-white/95 dark:from-emerald-500/25 dark:via-slate-900/95 dark:to-slate-900/95 text-emerald-950 dark:text-emerald-100 border-emerald-400/75 dark:border-emerald-500/60 shadow-sm font-semibold',
    },
    {
      id: 'devices',
      label: t.nav.devices,
      icon: Laptop,
      iconBgClass: 'bg-cyan-500/12 dark:bg-cyan-500/20',
      iconTextClass: 'text-cyan-600 dark:text-cyan-400',
      activeIconClass: 'bg-gradient-to-br from-cyan-600 to-sky-500 text-white shadow-xs',
      activeIndicatorClass: 'bg-gradient-to-b from-cyan-500 to-sky-500',
      iconHoverClass: 'group-hover:text-cyan-600 dark:group-hover:text-cyan-400',
      hoverRowClass:
        'hover:bg-white/75 dark:hover:bg-cyan-950/40 hover:text-cyan-700 dark:hover:text-cyan-300 hover:border-cyan-300/80 dark:hover:border-cyan-800/70',
      activeRowClass:
        'bg-gradient-to-r from-cyan-500/16 via-white/95 to-white/95 dark:from-cyan-500/25 dark:via-slate-900/95 dark:to-slate-900/95 text-cyan-950 dark:text-cyan-100 border-cyan-400/75 dark:border-cyan-500/60 shadow-sm font-semibold',
    },
    {
      id: 'security',
      label: t.nav.security,
      icon: ShieldCheck,
      iconBgClass: 'bg-rose-500/12 dark:bg-rose-500/20',
      iconTextClass: 'text-rose-600 dark:text-rose-400',
      activeIconClass: 'bg-gradient-to-br from-rose-600 to-pink-500 text-white shadow-xs',
      activeIndicatorClass: 'bg-gradient-to-b from-rose-500 to-pink-500',
      iconHoverClass: 'group-hover:text-rose-600 dark:group-hover:text-rose-400',
      hoverRowClass:
        'hover:bg-white/75 dark:hover:bg-rose-950/40 hover:text-rose-700 dark:hover:text-rose-300 hover:border-rose-300/80 dark:hover:border-rose-800/70',
      activeRowClass:
        'bg-gradient-to-r from-rose-500/16 via-white/95 to-white/95 dark:from-rose-500/25 dark:via-slate-900/95 dark:to-slate-900/95 text-rose-950 dark:text-rose-100 border-rose-400/75 dark:border-rose-500/60 shadow-sm font-semibold',
    },
    {
      id: 'activity',
      label: t.nav.activity,
      icon: Activity,
      iconBgClass: 'bg-amber-500/12 dark:bg-amber-500/20',
      iconTextClass: 'text-amber-600 dark:text-amber-400',
      activeIconClass: 'bg-gradient-to-br from-amber-500 to-orange-500 text-white shadow-xs',
      activeIndicatorClass: 'bg-gradient-to-b from-amber-500 to-orange-500',
      iconHoverClass: 'group-hover:text-amber-600 dark:group-hover:text-amber-400',
      hoverRowClass:
        'hover:bg-white/75 dark:hover:bg-amber-950/40 hover:text-amber-700 dark:hover:text-amber-300 hover:border-amber-300/80 dark:hover:border-amber-800/70',
      activeRowClass:
        'bg-gradient-to-r from-amber-500/16 via-white/95 to-white/95 dark:from-amber-500/25 dark:via-slate-900/95 dark:to-slate-900/95 text-amber-950 dark:text-amber-100 border-amber-400/75 dark:border-amber-500/60 shadow-sm font-semibold',
    },
  ];

  const selectTab = (tab: ActiveTab) => {
    setActiveTab(tab);
    setMobileMenuOpen(false);
  };

  const swatchLabelMap: Record<Exclude<ThemePreset, 'adaptive'>, string> = {
    azure: t.nav.themeAzure,
    mint: t.nav.themeMint,
    orchid: t.nav.themeOrchid,
    sunset: t.nav.themeSunset,
    berry: t.nav.themeBerry,
  };

  const paletteLabelMap: Record<ResolvedPalette, string> = {
    ...swatchLabelMap,
    aurora: t.nav.themeAurora,
    ruby: t.nav.themeRuby,
  };

  const liveMoodLabel =
    adaptiveTheme.moodKey === 'critical'
      ? t.nav.moodCritical
      : adaptiveTheme.moodKey === 'elevated'
        ? t.nav.moodElevated
        : adaptiveTheme.moodKey === 'focus'
          ? t.nav.moodFocus
          : t.nav.moodCalm;

  return (
    <div className="min-h-screen overflow-x-clip cadence-frame-shell text-slate-900 dark:text-slate-100 flex flex-col">
      <div className="sticky top-0 z-40 cadence-top-ribbon shrink-0" aria-hidden="true" />
      {/* Top Bar: 3-Zone Contract without duplicate nav tabs */}
      <header className="sticky top-[4px] z-30 h-16 px-4 sm:px-6 cadence-frame-header backdrop-blur-md border-b flex items-center justify-between gap-8">
        {/* Zone 1: Single-element wordmark */}
        <div className="flex items-center gap-3 shrink-0">
          <button
            type="button"
            onClick={() => setMobileMenuOpen((prev) => !prev)}
            aria-label={mobileMenuOpen ? 'Close navigation menu' : 'Open navigation menu'}
            aria-expanded={mobileMenuOpen}
            aria-controls="cadence-sidebar"
            className="lg:hidden min-w-[40px] min-h-[40px] flex items-center justify-center p-2 -ml-2 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 rounded-lg"
          >
            {mobileMenuOpen ? <X className="w-5 h-5" /> : <Menu className="w-5 h-5" />}
          </button>
          <a
            href="#top"
            onClick={(e) => {
              e.preventDefault();
              selectTab('dashboard');
            }}
            className="text-lg font-bold tracking-tight font-display whitespace-nowrap shrink-0 cadence-wordmark"
          >
            Cadence
          </a>
        </div>

        {/* Zone 2: Sign-in action when signed out */}
        <div className="shrink-0">
          {!workspace.user && (
            <button
              type="button"
              onClick={() => void workspace.signInWithGoogle()}
              className="cadence-btn-primary px-4 py-2 min-h-[40px] text-xs font-medium rounded-lg whitespace-nowrap shrink-0 shadow-xs"
            >
              {t.nav.signInGoogle}
            </button>
          )}
        </div>
      </header>

      {/* Mobile Drawer Backdrop */}
      {mobileMenuOpen && (
        <div
          aria-hidden="true"
          onClick={() => setMobileMenuOpen(false)}
          className="fixed inset-0 top-[68px] z-30 bg-slate-950/35 backdrop-blur-[2px] lg:hidden"
        />
      )}

      {/* Main Workspace Shell */}
      <div className="flex-1 flex max-w-[1440px] w-full mx-auto">
        {/* Desktop Sidebar & Mobile Drawer */}
        <aside
          id="cadence-sidebar"
          className={`${
            mobileMenuOpen ? 'fixed inset-y-[68px] left-0 z-40 flex shadow-xl cadence-frame-sidebar-mobile' : 'hidden'
          } overflow-y-auto overscroll-contain lg:sticky lg:top-[68px] lg:h-[calc(100dvh-68px)] lg:flex flex-col justify-between w-64 shrink-0 lg:bg-transparent border-r cadence-frame-sidebar p-4 sm:p-5 gap-6`}
        >
          <div className="space-y-5">
            <nav className="space-y-1.5" aria-label="Workspace sections">
              {navItems.map((item) => {
                const Icon = item.icon;
                const active = activeTab === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => selectTab(item.id)}
                    aria-current={active ? 'page' : undefined}
                    className={`group w-full flex items-center justify-between px-2.5 py-2 min-h-[42px] text-sm rounded-xl border transition-all duration-150 whitespace-nowrap ${
                      active
                        ? item.activeRowClass
                        : `font-medium border-transparent text-slate-700 dark:text-slate-300 ${item.hoverRowClass}`
                    }`}
                  >
                    <span className="flex items-center gap-2.5 min-w-0">
                      <span
                        className={`w-7 h-7 rounded-lg flex items-center justify-center transition-transform duration-150 group-hover:scale-105 shrink-0 ${
                          active
                            ? item.activeIconClass
                            : `${item.iconBgClass} ${item.iconTextClass}`
                        }`}
                      >
                        <Icon className="w-[18px] h-[18px] shrink-0 transition-colors" />
                      </span>
                      <span className="truncate">{item.label}</span>
                    </span>
                    {active && (
                      <span
                        className={`w-1 h-5 rounded-full shrink-0 ${item.activeIndicatorClass}`}
                        aria-hidden="true"
                      />
                    )}
                  </button>
                );
              })}
            </nav>

            <CompactSystemWidget
              snapshot={telemetry.snapshot}
              streamStatus={telemetry.streamStatus}
              thresholds={telemetry.thresholds}
              onOpenMonitor={() => selectTab('system')}
            />
          </div>

          {/* Bottom Sidebar Controls: Language, Dynamic Theme, Appearance & Account */}
          <div className="pt-4 border-t border-slate-200/80 dark:border-slate-800/80 space-y-2.5">
            <div className="flex items-center justify-between px-2 py-1">
              <span className="text-xs font-medium text-slate-600 dark:text-slate-400">
                {t.nav.languageLabel}
              </span>
              <div
                role="group"
                aria-label={t.nav.languageLabel}
                className="inline-flex items-center p-0.5 bg-white/75 dark:bg-slate-900/85 border border-slate-200/80 dark:border-slate-800 rounded-lg"
              >
                <button
                  type="button"
                  onClick={() => setLanguage('en')}
                  aria-pressed={language === 'en'}
                  className={`px-2 py-1 text-[11px] font-medium rounded-md transition-colors whitespace-nowrap ${
                    language === 'en'
                      ? 'bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 shadow-xs'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                  }`}
                >
                  EN
                </button>
                <button
                  type="button"
                  onClick={() => setLanguage('my')}
                  aria-pressed={language === 'my'}
                  className={`px-2 py-1 text-[11px] font-medium rounded-md transition-colors whitespace-nowrap ${
                    language === 'my'
                      ? 'bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 shadow-xs'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                  }`}
                >
                  {t.nav.myanmar}
                </button>
              </div>
            </div>

            <div className="px-2.5 py-2.5 rounded-xl bg-white/65 dark:bg-slate-900/75 border border-slate-200/80 dark:border-slate-800/80 space-y-2">
              <div className="flex items-center justify-between gap-2 text-xs">
                <span className="font-medium text-slate-700 dark:text-slate-300">
                  {t.nav.themeLabel}
                </span>
                <span
                  className="text-[11px] font-medium text-slate-600 dark:text-slate-300 truncate"
                  title={
                    themePreset === 'adaptive'
                      ? `${t.nav.themeLive} · ${liveMoodLabel} (${paletteLabelMap[adaptiveTheme.palette]})`
                      : swatchLabelMap[themePreset]
                  }
                >
                  {themePreset === 'adaptive'
                    ? `${t.nav.themeLive} · ${paletteLabelMap[adaptiveTheme.palette]}`
                    : swatchLabelMap[themePreset]}
                </span>
              </div>

              <div
                className="h-1.5 w-full rounded-full transition-all duration-300"
                style={{ backgroundImage: 'var(--cadence-ribbon)' }}
                aria-hidden="true"
              />

              <div className="flex items-center justify-between gap-1.5 pt-0.5" role="group" aria-label={t.nav.themeLabel}>
                <button
                  type="button"
                  onClick={() => setThemePreset('adaptive')}
                  aria-pressed={themePreset === 'adaptive'}
                  title={`${t.nav.themeLive} (${liveMoodLabel} · ${paletteLabelMap[adaptiveTheme.palette]})`}
                  style={
                    themePreset === 'adaptive'
                      ? { backgroundImage: 'var(--cadence-gradient)' }
                      : undefined
                  }
                  className={`px-2.5 py-1 min-h-[28px] text-[11px] font-medium rounded-md border transition-all whitespace-nowrap shrink-0 ${
                    themePreset === 'adaptive'
                      ? 'text-white border-white/25 shadow-xs'
                      : 'bg-gradient-to-r from-cyan-50 to-emerald-50 dark:from-cyan-950/60 dark:to-emerald-950/50 text-teal-800 dark:text-cyan-300 border-cyan-300/80 dark:border-cyan-700/70 hover:from-cyan-100 hover:to-emerald-100 dark:hover:from-cyan-900/60 dark:hover:to-emerald-900/55'
                  }`}
                >
                  {t.nav.themeLive}
                </button>

                <div className="flex items-center gap-1.5">
                  {THEME_SWATCHES.map((swatch) => {
                    const selected = themePreset === swatch.id;
                    const label = swatchLabelMap[swatch.id];
                    return (
                      <button
                        key={swatch.id}
                        type="button"
                        onClick={() => setThemePreset(swatch.id)}
                        aria-label={label}
                        title={label}
                        aria-pressed={selected}
                        className={`w-6 h-6 rounded-full transition-transform duration-150 hover:scale-110 active:scale-95 ${
                          selected
                            ? 'ring-2 ring-offset-2 ring-slate-900 dark:ring-slate-100 ring-offset-white dark:ring-offset-slate-950 scale-105'
                            : 'opacity-85 hover:opacity-100'
                        }`}
                        style={{
                          backgroundImage: `linear-gradient(135deg, ${swatch.swatchHex}, ${swatch.swatchEndHex})`,
                        }}
                      />
                    );
                  })}
                </div>
              </div>
            </div>

            <button
              type="button"
              onClick={() => setTheme((prev) => (prev === 'light' ? 'dark' : 'light'))}
              className="w-full flex items-center justify-between px-3 py-2 min-h-[40px] text-xs font-medium text-slate-700 dark:text-slate-300 hover:bg-white/75 dark:hover:bg-slate-900/80 rounded-xl transition-colors"
            >
              <span className="flex items-center gap-2">
                {theme === 'light' ? (
                  <Moon className="w-4 h-4 text-violet-600 dark:text-violet-400" />
                ) : (
                  <Sun className="w-4 h-4 text-amber-500" />
                )}
                <span>{theme === 'light' ? t.nav.darkAppearance : t.nav.lightAppearance}</span>
              </span>
            </button>

            {workspace.user && (
              <div className="pt-2 border-t border-slate-200/80 dark:border-slate-800/80">
                <div className="flex items-center gap-2.5 px-1">
                  {workspace.user.photoURL && workspace.user.photoURL.startsWith('https://') ? (
                    <img
                      src={workspace.user.photoURL}
                      alt={workspace.user.displayName || 'Account avatar'}
                      referrerPolicy="no-referrer"
                      className="w-8 h-8 rounded-full object-cover border border-slate-200 dark:border-slate-700 shrink-0"
                    />
                  ) : (
                    <div
                      className="w-8 h-8 rounded-full text-white text-xs font-semibold flex items-center justify-center shrink-0"
                      style={{ backgroundImage: 'var(--cadence-gradient)' }}
                    >
                      {(workspace.user.displayName || workspace.user.email || 'U').slice(0, 1).toUpperCase()}
                    </div>
                  )}
                  <div className="min-w-0 flex-1">
                    <div className="text-xs font-medium text-slate-900 dark:text-slate-100 truncate">
                      {workspace.user.displayName || 'Account'}
                    </div>
                    <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                      {workspace.user.email}
                    </div>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => void workspace.signOutUser()}
                  className="mt-2.5 w-full flex items-center gap-2 px-3 py-2 min-h-[36px] text-xs font-medium text-slate-600 dark:text-slate-400 hover:text-red-600 dark:hover:text-red-400 hover:bg-white/75 dark:hover:bg-slate-900/80 rounded-lg transition-colors"
                >
                  <LogOut className="w-3.5 h-3.5" />
                  <span>{t.nav.signOut}</span>
                </button>
              </div>
            )}
          </div>
        </aside>

        {/* Main Viewport */}
        <main className="flex-1 min-w-0 cadence-frame-main lg:border-r p-4 sm:p-6 lg:p-8">
          {workspace.authError && (
            <div
              role="alert"
              className="mb-6 px-4 py-3 bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-800 rounded-xl text-xs text-red-700 dark:text-red-300"
            >
              {workspace.authError}
            </div>
          )}

          <div key={activeTab} className="cadence-view-enter">
            {activeTab === 'tasks' && (
              <TasksWorkspace
                userSignedIn={Boolean(workspace.user)}
                authReady={workspace.authReady}
                tasks={workspace.tasks}
                loadingTasks={workspace.loadingTasks}
                syncState={workspace.syncState}
                lastSyncedAt={workspace.lastSyncedAt}
                categories={categories}
                onlineDeviceCount={activeDevices.length}
                totalDeviceCount={activeDevices.length}
                onSignIn={workspace.signInWithGoogle}
                onCreateTask={workspace.createTask}
                onUpdateStatus={workspace.updateTaskStatus}
                onToggleArchive={workspace.toggleTaskArchive}
                onDeleteTask={workspace.deleteTask}
                onOpenEditor={handleOpenEditor}
                onOpenDevices={() => selectTab('devices')}
              />
            )}

            {activeTab === 'dashboard' && (
              <LiveDashboardView
                snapshot={telemetry.snapshot}
                history={telemetry.history}
                streamStatus={telemetry.streamStatus}
                thresholds={telemetry.thresholds}
                thresholdEvents={telemetry.thresholdEvents}
                clientDevice={telemetry.clientDevice}
                devices={activeDevices}
                tasks={workspace.tasks}
                securityScans={workspace.securityScans}
                syncState={workspace.syncState}
                userSignedIn={Boolean(workspace.user)}
                onRefreshNow={telemetry.refreshNow}
                onOpenTab={selectTab}
                onCreateRemediationTask={workspace.createTask}
                onSignIn={workspace.signInWithGoogle}
              />
            )}

            {activeTab === 'network' && (
              <NetworkObservabilityView
                snapshot={telemetry.snapshot}
                history={telemetry.history}
                streamStatus={telemetry.streamStatus}
                clientDevice={telemetry.clientDevice}
                userSignedIn={Boolean(workspace.user)}
                onOpenTab={selectTab}
                onCreateRemediationTask={workspace.createTask}
                onSignIn={workspace.signInWithGoogle}
              />
            )}

            {activeTab === 'system' && (
              <SystemTelemetryView
                snapshot={telemetry.snapshot}
                history={telemetry.history}
                streamStatus={telemetry.streamStatus}
                isPaused={telemetry.isPaused}
                onTogglePause={telemetry.togglePause}
                thresholds={telemetry.thresholds}
                onUpdateThresholds={telemetry.updateThresholds}
                thresholdEvents={telemetry.thresholdEvents}
                onClearThresholdEvents={telemetry.clearThresholdEvents}
                clientDevice={telemetry.clientDevice}
                devices={activeDevices}
                userSignedIn={Boolean(workspace.user)}
                onOpenDevices={() => selectTab('devices')}
              />
            )}

            {activeTab === 'devices' && (
              <DevicesView
                userSignedIn={Boolean(workspace.user)}
                userEmail={workspace.user?.email ?? null}
                authError={workspace.authError}
                devicesLoaded={workspace.devicesLoaded}
                deviceSyncError={workspace.deviceSyncError}
                devices={workspace.devices}
                currentDeviceId={workspace.currentDeviceId}
                serverTimeOffsetMs={workspace.serverTimeOffsetMs}
                clientDevice={telemetry.clientDevice}
                tasks={workspace.tasks}
                securityScans={workspace.securityScans}
                onSignIn={workspace.signInWithGoogle}
                onRenameDevice={workspace.renameCurrentDevice}
                onRefreshHeartbeat={workspace.refreshDeviceHeartbeat}
                onRemoveDevice={workspace.removeDeviceSession}
              />
            )}

            {activeTab === 'security' && (
              <SecurityScanView
                userSignedIn={Boolean(workspace.user)}
                emailVerified={Boolean(workspace.user?.emailVerified)}
                clientDevice={telemetry.clientDevice}
                devices={workspace.devices}
                currentDeviceId={workspace.currentDeviceId}
                serverTimeOffsetMs={workspace.serverTimeOffsetMs}
                snapshot={telemetry.snapshot}
                thresholds={telemetry.thresholds}
                securityScans={workspace.securityScans}
                onSignIn={workspace.signInWithGoogle}
                onRecordScan={workspace.recordSecurityScan}
                onDeleteScan={workspace.deleteSecurityScan}
                onRemoveDevice={workspace.removeDeviceSession}
                onOpenSystemMonitor={() => selectTab('system')}
              />
            )}

            {activeTab === 'activity' && (
              <ActivityView
                userSignedIn={Boolean(workspace.user)}
                tasks={workspace.tasks}
                syncState={workspace.syncState}
                lastSyncedAt={workspace.lastSyncedAt}
                onSignIn={workspace.signInWithGoogle}
              />
            )}
          </div>
        </main>
      </div>

      <TaskEditorModal
        isOpen={editorOpen}
        editingTask={editingTask}
        categories={categories}
        onClose={() => {
          setEditorOpen(false);
          setEditingTask(null);
        }}
        onSave={handleSaveTask}
      />
    </div>
  );
}

export default function App() {
  return (
    <ErrorBoundary>
      <LanguageProvider>
        <CadenceWorkspace />
      </LanguageProvider>
    </ErrorBoundary>
  );
}
