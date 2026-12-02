import React, { useMemo, useState } from 'react';
import { Search, X } from 'lucide-react';
import { formatRelativeTime } from '@/src/lib/formatters';
import { useLanguage } from '@/src/lib/i18n';
import type { SyncConnectionState, TaskItem } from '@/src/types/app';

interface ActivityViewProps {
  userSignedIn: boolean;
  tasks: TaskItem[];
  syncState: SyncConnectionState;
  lastSyncedAt: Date | null;
  onSignIn: () => Promise<void>;
}

type ActivityStatusFilter = 'all' | 'active' | 'done' | 'archived';

export const ActivityView: React.FC<ActivityViewProps> = ({
  userSignedIn,
  tasks,
  syncState,
  lastSyncedAt,
  onSignIn,
}) => {
  const { t } = useLanguage();
  const [searchQuery, setSearchQuery] = useState('');
  const [deviceFilter, setDeviceFilter] = useState<string>('all');
  const [statusFilter, setStatusFilter] = useState<ActivityStatusFilter>('all');

  const deviceNames = useMemo(() => {
    const names = new Set<string>();
    for (const task of tasks) {
      if (task.updatedByDevice) names.add(task.updatedByDevice);
    }
    return Array.from(names).sort((a, b) => a.localeCompare(b));
  }, [tasks]);

  const filteredTasks = useMemo(() => {
    const q = searchQuery.normalize('NFC').trim().toLowerCase();
    return tasks.filter((task) => {
      if (deviceFilter !== 'all' && task.updatedByDevice !== deviceFilter) return false;
      if (statusFilter === 'active' && (task.archived || task.status === 'done')) return false;
      if (statusFilter === 'done' && (task.archived || task.status !== 'done')) return false;
      if (statusFilter === 'archived' && !task.archived) return false;
      if (q) {
        const matched =
          task.title.normalize('NFC').toLowerCase().includes(q) ||
          task.updatedByDevice.normalize('NFC').toLowerCase().includes(q) ||
          task.category.normalize('NFC').toLowerCase().includes(q);
        if (!matched) return false;
      }
      return true;
    });
  }, [tasks, searchQuery, deviceFilter, statusFilter]);

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-end sm:justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold text-slate-900 dark:text-slate-100 font-display tracking-tight">
            {t.activity.title}
          </h1>
          <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">
            {t.activity.subtitle}
          </p>
        </div>

        <div className="text-xs font-mono tabular-nums text-slate-500 dark:text-slate-400">
          {t.activity.statePrefix}{' '}
          {syncState === 'synced'
            ? t.activity.connectedSynced
            : syncState === 'syncing'
              ? t.activity.syncing
              : syncState === 'offline'
                ? t.activity.offline
                : t.activity.signedOut}
          {lastSyncedAt && ` · ${lastSyncedAt.toLocaleTimeString()}`}
        </div>
      </div>

      {userSignedIn && tasks.length > 0 && (
        <div className="flex flex-col md:flex-row md:items-center gap-3">
          <div className="relative flex-1 min-w-0">
            <Search
              className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none"
              aria-hidden="true"
            />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder={t.activity.searchPlaceholder}
              aria-label={t.activity.searchPlaceholder}
              className="w-full pl-10 pr-9 py-2 min-h-[40px] text-xs bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 border border-slate-200 dark:border-slate-800 rounded-xl focus:outline-none focus:ring-2 focus:ring-blue-600"
            />
            {searchQuery && (
              <button
                type="button"
                onClick={() => setSearchQuery('')}
                aria-label="Clear search"
                className="p-1 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 rounded-md absolute right-2.5 top-1/2 -translate-y-1/2"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <select
              aria-label="Filter by device"
              value={deviceFilter}
              onChange={(e) => setDeviceFilter(e.target.value)}
              className="px-3 py-2 min-h-[40px] text-xs bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 border border-slate-200 dark:border-slate-800 rounded-xl focus:outline-none focus:ring-2 focus:ring-blue-600"
            >
              <option value="all">{t.activity.allDevices}</option>
              {deviceNames.map((name) => (
                <option key={name} value={name}>
                  {name}
                </option>
              ))}
            </select>

            <div
              role="group"
              aria-label="Filter sync log by status"
              className="inline-flex items-center p-1 bg-slate-100 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl"
            >
              {(
                [
                  { id: 'all', label: t.tasks.allTab },
                  { id: 'active', label: t.tasks.activeCount },
                  { id: 'done', label: t.status.done },
                  { id: 'archived', label: t.tasks.archivedCount },
                ] as const
              ).map((item) => (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setStatusFilter(item.id)}
                  className={`px-2.5 py-1 text-xs font-medium rounded-lg transition-colors whitespace-nowrap capitalize ${
                    statusFilter === item.id
                      ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 shadow-xs'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
                  }`}
                >
                  {item.label}
                </button>
              ))}
            </div>
          </div>
        </div>
      )}

      <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
        {!userSignedIn ? (
          <div className="px-6 py-12 text-center">
            <p className="text-sm font-medium text-slate-900 dark:text-slate-100">
              {t.activity.signInPrompt}
            </p>
            <button
              type="button"
              onClick={() => void onSignIn()}
              className="mt-4 px-4 py-2 min-h-[40px] text-xs font-medium text-white bg-blue-600 hover:bg-blue-700 rounded-lg transition-colors whitespace-nowrap"
            >
              {t.nav.signInGoogle}
            </button>
          </div>
        ) : tasks.length === 0 ? (
          <div className="px-6 py-12 text-center text-xs text-slate-500 dark:text-slate-400">
            {t.activity.empty}
          </div>
        ) : filteredTasks.length === 0 ? (
          <div className="px-6 py-12 text-center text-xs text-slate-500 dark:text-slate-400">
            {t.activity.noMatches}
          </div>
        ) : (
          <ul className="divide-y divide-slate-100 dark:divide-slate-800">
            {filteredTasks.map((task) => (
              <li
                key={task.id}
                className="px-5 py-3.5 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2"
              >
                <div className="min-w-0">
                  <div className="text-sm font-medium text-slate-900 dark:text-slate-100 truncate">
                    {task.title}
                  </div>
                  <div className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                    {t.activity.updatedBy}{' '}
                    <span className="text-slate-700 dark:text-slate-300 font-medium">{task.updatedByDevice}</span>
                    <span className="mx-1.5" aria-hidden="true">·</span>
                    <span>
                      {t.editor.statusLabel}: {t.status[task.status]}
                    </span>
                    {task.archived && (
                      <>
                        <span className="mx-1.5" aria-hidden="true">·</span>
                        <span className="text-amber-600 dark:text-amber-400">{t.tasks.archivedCount}</span>
                      </>
                    )}
                    <span className="mx-1.5" aria-hidden="true">·</span>
                    <span>{task.category}</span>
                  </div>
                </div>
                <div className="text-xs font-mono tabular-nums text-slate-500 dark:text-slate-400 shrink-0">
                  {task.updatedAt
                    ? `${task.updatedAt.toLocaleTimeString()} (${formatRelativeTime(task.updatedAt)})`
                    : t.activity.pendingWrite}
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
};
