import {
  ArrowRight,
  ArrowUpRight,
  CalendarDays,
  CheckCheck,
  ChevronLeft,
  ChevronRight,
  FolderOpen,
  House,
  LayoutGrid,
  Link2,
  LogOut,
  Mail,
  Moon,
  Plus,
  Search,
  Sun,
  X,
} from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { api, ApiError } from '../app/api';
import type { DashboardOverview, User, Workspace, WorkspaceInvitation } from '../app/api';
import { usePreferences } from '../app/Preferences';
import { SettingsPage } from '../features/settings/SettingsPage';
import { NotificationsPopover } from '../features/notifications/NotificationsPopover';
import { localDateKey } from '../features/tasks/dates';
import { StarterTemplatePicker, type WorkspaceStarterTemplate } from '../features/workspaces/StarterTemplatePicker';
import {
  extractPasteLinkTarget,
  requestInvitationLink,
  requestJoinLink,
} from '../features/workspaces/invitationsApi';

type Props = {
  user: User;
  workspaces: Workspace[];
  error: string;
  onOpenWorkspace: (id: string, taskId?: string) => void;
  onJoinedWorkspace: (workspace: { id: string; name: string }, role: 'owner' | 'editor' | 'viewer') => void;
  onCreated: (workspace: Workspace) => void;
  onRefresh: () => Promise<void>;
  onLogout: () => void;
  onUserUpdate: (user: User) => void;
};

type DashboardSection = 'overview' | 'workspaces' | 'tasks' | 'invitations' | 'account';

function currentSection(): DashboardSection {
  const section = new URLSearchParams(window.location.hash.split('?')[1]).get('view');
  return section === 'workspaces' || section === 'tasks' || section === 'invitations' || section === 'account'
    ? section
    : 'overview';
}

export default function DashboardPage({
  user,
  workspaces,
  error,
  onOpenWorkspace,
  onJoinedWorkspace,
  onCreated,
  onRefresh,
  onLogout,
  onUserUpdate,
}: Props) {
  const { t, locale, setLocale, theme, setTheme } = usePreferences();
  const [section, setSection] = useState<DashboardSection>(currentSection);
  const [reload, setReload] = useState(0);
  useEffect(() => {
    const syncSection = () => {
      const next = currentSection();
      setSection(next);
      if (next === 'invitations') {
        setReload((value) => value + 1);
      }
      window.scrollTo({ top: 0 });
    };
    const syncOnVisible = () => {
      if (!document.hidden) {
        setReload((value) => value + 1);
      }
    };
    window.addEventListener('hashchange', syncSection);
    document.addEventListener('visibilitychange', syncOnVisible);
    return () => {
      window.removeEventListener('hashchange', syncSection);
      document.removeEventListener('visibilitychange', syncOnVisible);
    };
  }, []);
  const navigation = [
    { id: 'overview', label: t('dashboardTitle'), icon: House },
    { id: 'workspaces', label: t('navWorkspaces'), icon: FolderOpen },
    { id: 'tasks', label: t('navAssignedTasks'), icon: CheckCheck },
    { id: 'invitations', label: t('dashboardInvitations'), icon: Mail },
  ] as const;
  const sectionTitle =
    section === 'account' ? t('navAccount') : navigation.find((item) => item.id === section)!.label;

  const [query, setQuery] = useState('');
  const [overview, setOverview] = useState<DashboardOverview | null>(null);
  const [page, setPage] = useState(1);
  const [overviewState, setOverviewState] = useState({ key: '', error: false });
  const [invitations, setInvitations] = useState<WorkspaceInvitation[]>([]);
  const [invitationPage, setInvitationPage] = useState(1);
  const [nextInvitationPage, setNextInvitationPage] = useState<number | null>(null);
  const [invitationError, setInvitationError] = useState(false);
  const [loadedInvitationKey, setLoadedInvitationKey] = useState('');
  const [busyInvitation, setBusyInvitation] = useState<string | null>(null);
  const [showCreate, setShowCreate] = useState(false);
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [template, setTemplate] = useState<WorkspaceStarterTemplate>('blank');
  const [creating, setCreating] = useState(false);
  const [createError, setCreateError] = useState(false);
  const [joinInput, setJoinInput] = useState('');
  const [joinBusy, setJoinBusy] = useState(false);
  const [joinError, setJoinError] = useState('');
  const createDialog = useRef<HTMLDialogElement>(null);
  const overviewKey = `${page}:${reload}:${workspaces.map((workspace) => workspace.id).join(',')}`;
  const loading = overviewState.key !== overviewKey;
  const overviewError = !loading && overviewState.error;
  const invitationKey = `${invitationPage}:${reload}`;
  const invitationLoading = loadedInvitationKey !== invitationKey;
  const dueGroups = {
    myTasksOverdue: [], myTasksToday: [], myTasksUpcoming: [], noDueDate: [],
  } as Record<'myTasksOverdue' | 'myTasksToday' | 'myTasksUpcoming' | 'noDueDate', DashboardOverview['tasks']>;
  if (overview) {
    const asOf = new Date(overview.asOf);
    const today = localDateKey(asOf);
    for (const task of overview.tasks) {
      const due = task.dueAt ? new Date(task.dueAt) : null;
      const group = !due ? 'noDueDate' : due < asOf ? 'myTasksOverdue' : localDateKey(due) === today ? 'myTasksToday' : 'myTasksUpcoming';
      dueGroups[group].push(task);
    }
  }

  useEffect(() => {
    let active = true;
    void api<DashboardOverview>(`/dashboard?page=${page}`)
      .then((result) => {
        if (!active) return;
        setOverview(result);
        setOverviewState({ key: overviewKey, error: false });
      })
      .catch(() => {
        if (active) setOverviewState({ key: overviewKey, error: true });
      });
    return () => {
      active = false;
    };
  }, [page, overviewKey]);

  useEffect(() => {
    let active = true;
    void api<{ items: WorkspaceInvitation[]; nextPage: number | null }>(`/invitations?page=${invitationPage}`)
      .then((result) => {
        if (!active) return;
        setInvitations(result.items);
        setNextInvitationPage(result.nextPage);
        setInvitationError(false);
      })
      .catch(() => {
        if (active) setInvitationError(true);
      })
      .finally(() => {
        if (active) setLoadedInvitationKey(invitationKey);
      });
    return () => {
      active = false;
    };
  }, [invitationPage, invitationKey]);

  useEffect(() => {
    if (showCreate) createDialog.current?.showModal();
  }, [showCreate]);

  const refresh = useCallback(() => {
    setReload((value) => value + 1);
    void onRefresh();
  }, [onRefresh]);

  async function respondToInvitation(id: string, action: 'accept' | 'decline') {
    setBusyInvitation(id);
    try {
      await api(`/invitations/${id}/${action}`, { method: 'POST' });
      setInvitations((items) => items.filter((item) => item.id !== id));
      await onRefresh();
      setReload((value) => value + 1);
    } catch {
      setInvitationError(true);
    } finally {
      setBusyInvitation(null);
    }
  }

  async function handleJoinByLink(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const target = extractPasteLinkTarget(joinInput);
    if (!target) {
      setJoinError(t('joinByLinkInvalid'));
      return;
    }
    setJoinError('');
    if (target.kind === 'invite') {
      setJoinInput('');
      window.location.hash = `/invite/${target.token}`;
      return;
    }
    setJoinBusy(true);
    try {
      const result = await requestJoinLink(target.token, 'join');
      setJoinInput('');
      onJoinedWorkspace(result.workspace, result.role);
    } catch (cause) {
      if (target.kind === 'raw' && cause instanceof ApiError && cause.status === 404) {
        try {
          await requestInvitationLink(target.token, 'preview');
          setJoinInput('');
          window.location.hash = `/invite/${target.token}`;
          return;
        } catch (inviteCause) {
          if (inviteCause instanceof ApiError && inviteCause.status === 403) {
            setJoinInput('');
            window.location.hash = `/invite/${target.token}`;
            return;
          }
        }
      }
      setJoinError(
        cause instanceof ApiError && [400, 404].includes(cause.status)
          ? t('joinByLinkInvalid')
          : t('dashboardInvitationFailed'),
      );
    } finally {
      setJoinBusy(false);
    }
  }

  async function createWorkspace(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!name.trim() || creating) return;
    setCreating(true);
    setCreateError(false);
    try {
      const workspace = await api<Workspace>('/workspaces', {
        method: 'POST',
        body: JSON.stringify({
          name: name.trim(),
          description: description.trim() || undefined,
          template,
          locale,
        }),
      });
      onCreated(workspace);
    } catch {
      setCreateError(true);
    } finally {
      setCreating(false);
    }
  }

  const visibleWorkspaces = workspaces.filter((workspace) =>
    `${workspace.name} ${workspace.description ?? ''}`
      .toLocaleLowerCase(locale)
      .includes(query.trim().toLocaleLowerCase(locale)),
  );
  const summary = overview?.summary;
  const statistics = [
    { label: t('dashboardSpaces'), value: summary?.workspaceCount, icon: FolderOpen },
    { label: t('dashboardAllTasks'), value: summary?.taskCount, icon: LayoutGrid },
    { label: t('dashboardMyOpen'), value: summary?.myOpenCount, icon: CheckCheck },
    { label: t('dashboardMyOverdue'), value: summary?.myOverdueCount, icon: CalendarDays },
  ];
  const date = (value: string) =>
    new Intl.DateTimeFormat(locale === 'vi' ? 'vi-VN' : 'en-GB', { day: '2-digit', month: 'short' }).format(
      new Date(value),
    );

  return (
    <div className="dashboard-shell min-h-[100dvh] bg-surface text-on-surface">
      <aside className="dashboard-sidebar flex flex-col gap-8 border-r border-outline-variant/40 bg-surface-container-low px-5 py-7">
        <div className="flex items-center gap-3">
          <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-primary text-on-primary">
            <LayoutGrid size={22} />
          </span>
          <strong className="text-lg font-extrabold">CollabCanvas</strong>
        </div>
        <nav aria-label={t('navigation')} className="flex flex-col gap-2">
          {navigation.map(({ id, label, icon: Icon }) => (
            <a
              key={id}
              href={id === 'overview' ? '#/dashboard' : `#/dashboard?view=${id}`}
              aria-current={section === id ? 'page' : undefined}
              className={`dashboard-nav flex items-center gap-3 rounded-xl px-4 py-3 text-sm font-semibold transition-colors ${section === id ? 'bg-primary/10 text-primary' : 'text-on-surface-variant hover:bg-surface-container hover:text-on-surface'}`}
            >
              <Icon size={18} className="shrink-0" />
              {label}
              {id === 'workspaces' && (
                <span className="ml-auto text-xs tabular-nums">{workspaces.length}</span>
              )}
            </a>
          ))}
        </nav>
        <div className="mt-auto flex flex-col gap-4 border-t border-outline-variant/40 pt-5">
          <a
            href="#/dashboard?view=account"
            aria-label={t('navAccount')}
            aria-current={section === 'account' ? 'page' : undefined}
            className="dashboard-account flex items-center gap-3 rounded-xl"
          >
            <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-primary/15 text-xs font-bold text-primary">
              {(user.displayName || user.email).slice(0, 2).toUpperCase()}
            </span>
            <div className="min-w-0">
              <strong className="block truncate text-xs">{user.displayName || user.email}</strong>
              <span className="block truncate text-[11px] text-on-surface-variant">{user.email}</span>
            </div>
          </a>
          <button
            type="button"
            onClick={onLogout}
            className="flex items-center gap-2 text-xs text-on-surface-variant"
          >
            <LogOut size={15} />
            {t('logout')}
          </button>
        </div>
      </aside>

      <div className="min-w-0">
        <header className="sticky top-0 z-30 flex min-h-16 flex-wrap items-center justify-between gap-3 border-b border-outline-variant/35 bg-surface/85 backdrop-blur-xl px-5 md:px-10">
          <span className="text-xs font-semibold text-on-surface-variant">{t('dashboardPersonalSpace')}</span>
          <div className="flex items-center gap-2.5">
            <div className="flex rounded-xl border border-outline-variant/50 bg-surface-container p-0.5 text-[11px] font-bold" aria-label={t('language')}>
              <button
                type="button"
                aria-pressed={locale === 'vi'}
                onClick={() => setLocale('vi')}
                className={`rounded-lg px-2.5 py-1 transition-all ${locale === 'vi' ? 'bg-primary text-on-primary shadow-xs' : 'text-on-surface-variant hover:text-on-surface'}`}
              >
                VI
              </button>
              <button
                type="button"
                aria-pressed={locale === 'en'}
                onClick={() => setLocale('en')}
                className={`rounded-lg px-2.5 py-1 transition-all ${locale === 'en' ? 'bg-primary text-on-primary shadow-xs' : 'text-on-surface-variant hover:text-on-surface'}`}
              >
                EN
              </button>
            </div>
            <button
              type="button"
              aria-label={t(theme === 'dark' ? 'lightMode' : 'darkMode')}
              onClick={() => setTheme(theme === 'dark' ? 'light' : 'dark')}
              className="flex h-8 w-8 items-center justify-center rounded-xl border border-outline-variant/50 bg-surface-container text-on-surface-variant hover:border-primary/40 hover:text-primary transition-all"
            >
              {theme === 'dark' ? <Sun size={16} /> : <Moon size={16} />}
            </button>
            <NotificationsPopover onOpenTask={onOpenWorkspace} />
          </div>
        </header>

        <main className="mx-auto flex max-w-[1440px] flex-col gap-8 px-5 py-7 md:px-10 md:py-9">
          {section === 'overview' && (
            <section className="dashboard-welcome relative overflow-hidden rounded-3xl border border-primary/20 px-6 py-8 md:px-9 md:py-9 shadow-xs">
              <span className="cc-badge-teal mb-3 inline-flex items-center rounded-full border px-3 py-1 text-[10px] font-bold uppercase tracking-[0.16em]">
                {t('dashboardEyebrow')}
              </span>
              <h1 className="max-w-3xl text-2xl font-extrabold tracking-tight md:text-4xl text-on-surface">
                {t('dashboardGreeting')} {user.displayName || user.email}
              </h1>
              <p className="mt-3 max-w-xl text-sm leading-6 text-on-surface-variant">{t('dashboardIntro')}</p>
              <button
                type="button"
                onClick={() => setShowCreate(true)}
                className="mt-6 inline-flex items-center gap-2 rounded-xl bg-primary px-5 py-2.5 text-sm font-bold text-on-primary shadow-sm hover:brightness-105 active:scale-[0.99] transition-all"
              >
                <Plus size={18} strokeWidth={2.5} />
                {t('createWorkspace')}
              </button>
              <span className="dashboard-hero-mark" aria-hidden="true">
                <LayoutGrid size={132} strokeWidth={0.75} />
              </span>
            </section>
          )}

          {section !== 'overview' && section !== 'account' && (
            <div className="flex flex-wrap items-start justify-between gap-4">
              <div>
                <p className="mb-2 text-xs font-semibold text-primary">{t('dashboardPersonalSpace')}</p>
                <h1>{sectionTitle}</h1>
                <p className="mt-3 max-w-2xl text-sm leading-6 text-on-surface-variant">
                  {t(
                    section === 'workspaces'
                      ? 'dashboardSpacesHint'
                      : section === 'tasks'
                        ? 'dashboardMyTasksHint'
                        : 'navInvitationsHint',
                  )}
                </p>
              </div>
              {section === 'workspaces' && (
                <button
                  type="button"
                  onClick={() => setShowCreate(true)}
                  className="inline-flex items-center gap-2 rounded-xl bg-primary px-4 py-3 text-sm font-bold text-on-primary"
                >
                  <Plus size={18} />
                  {t('createWorkspace')}
                </button>
              )}
            </div>
          )}
          {section === 'account' && (
            <SettingsPage
              user={user}
              onReturnToWorkspace={() => {
                window.location.hash = '/dashboard';
              }}
              onOpenWorkspaceHub={() => {
                window.location.hash = '/dashboard?view=workspaces';
              }}
              onLogout={onLogout}
              onUpdateProfile={async (name) => {
                const updated = await api<User>('/auth/profile', {
                  method: 'PATCH',
                  body: JSON.stringify({ displayName: name }),
                });
                onUserUpdate(updated);
              }}
            />
          )}

          {(error || overviewError) && (
            <div
              role="alert"
              className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-error/30 bg-error/10 p-4 text-sm text-error"
            >
              <span>{error || t('dashboardLoadFailed')}</span>
              <button type="button" onClick={refresh} className="font-bold underline">
                {t('retry')}
              </button>
            </div>
          )}

          {(section === 'overview' || section === 'workspaces' || section === 'invitations') && (
            <form
              onSubmit={(event) => void handleJoinByLink(event)}
              className="rounded-2xl border border-outline-variant/45 bg-surface-container-low p-4 md:px-5"
              aria-labelledby="dashboard-join-by-link-title"
            >
              <div className="flex flex-col gap-3 md:flex-row md:items-center">
                <div className="flex items-center gap-2.5 md:shrink-0">
                  <span className="cc-badge-teal flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border">
                    <Link2 size={16} aria-hidden="true" />
                  </span>
                  <label
                    id="dashboard-join-by-link-title"
                    htmlFor="dashboard-join-link-input"
                    className="text-sm font-bold text-on-surface"
                  >
                    {t('joinByLinkTitle')}
                  </label>
                </div>
                <div className="flex min-w-0 flex-1 flex-col gap-2 sm:flex-row">
                  <input
                    id="dashboard-join-link-input"
                    type="text"
                    value={joinInput}
                    disabled={joinBusy}
                    onChange={(event) => {
                      setJoinInput(event.target.value);
                      if (joinError) setJoinError('');
                    }}
                    placeholder={t('joinByLinkPlaceholder')}
                    className="min-w-0 flex-1 rounded-xl border border-outline-variant/55 bg-surface-container px-3.5 py-2 text-xs text-on-surface placeholder:text-on-surface-variant/65 outline-none focus:border-primary focus:ring-1 focus:ring-primary/30"
                  />
                  <button
                    type="submit"
                    disabled={joinBusy || !joinInput.trim()}
                    className="inline-flex shrink-0 items-center justify-center gap-1.5 rounded-xl bg-primary px-4 py-2 text-xs font-bold text-on-primary shadow-xs hover:brightness-105 disabled:opacity-50"
                  >
                    {joinBusy ? t('loading') : t('joinByLinkButton')}
                    <ArrowRight size={14} aria-hidden="true" />
                  </button>
                </div>
              </div>
              {joinError && (
                <p role="alert" className="mt-2.5 text-xs font-medium text-error">
                  {joinError}
                </p>
              )}
            </form>
          )}
          {section === 'overview' && (
            <section aria-label={t('dashboardStatistics')} className="grid grid-cols-2 gap-4 xl:grid-cols-4">
              {statistics.map(({ label, value, icon: Icon }, idx) => {
                const isOverdueAlert = idx === 3 && Boolean(value && value > 0) && !loading && !overviewError;
                return (
                  <div
                    key={label}
                    className={`flex items-center gap-4 rounded-2xl border bg-surface-container-low p-5 shadow-xs ${
                      isOverdueAlert ? 'border-error/40' : 'border-outline-variant/45'
                    }`}
                  >
                    <span className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border ${
                      isOverdueAlert ? 'cc-badge-danger' : 'cc-badge-teal'
                    }`}>
                      <Icon size={20} className="shrink-0" />
                    </span>
                    <div className="min-w-0">
                      <span className="block truncate text-xs font-medium text-on-surface-variant">{label}</span>
                      <strong className={`mt-1 block text-2xl font-extrabold tabular-nums ${isOverdueAlert ? 'text-error' : 'text-on-surface'}`}>
                        {loading || overviewError ? '—' : (value ?? '—')}
                      </strong>
                    </div>
                  </div>
                );
              })}
            </section>
          )}

          {(section === 'overview' || section === 'workspaces') && (
            <section id="dashboard-workspaces" className="scroll-mt-6">
              <div className="mb-5 flex flex-wrap items-center justify-between gap-4">
                <div>
                  <h2 className="text-lg font-extrabold text-on-surface">{t('dashboardSpaces')}</h2>
                  <p className="mt-1 text-xs text-on-surface-variant">{t('dashboardSpacesHint')}</p>
                </div>
                <label className="flex w-full items-center gap-2 rounded-xl border border-outline-variant/55 bg-surface-container-low px-3.5 py-2 sm:w-72 focus-within:border-primary focus-within:ring-1 focus-within:ring-primary/30 transition-all">
                  <Search size={15} className="text-on-surface-variant shrink-0" />
                  <input
                    type="search"
                    aria-label={t('dashboardSearch')}
                    placeholder={t('dashboardSearch')}
                    value={query}
                    onChange={(event) => setQuery(event.target.value)}
                    className="min-w-0 flex-1 bg-transparent text-xs text-on-surface placeholder:text-on-surface-variant/65 outline-none"
                  />
                </label>
              </div>
              <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
                {visibleWorkspaces.map((workspace, index) => {
                  const accentBar = index % 3 === 0 ? 'bg-primary' : index % 3 === 1 ? 'bg-secondary' : 'bg-emerald-500';
                  const emblemTone = index % 3 === 0 ? 'cc-badge-teal' : index % 3 === 1 ? 'cc-badge-info' : 'cc-badge-done';
                  const roleBadge = workspace.role === 'owner' ? 'cc-badge-teal' : workspace.role === 'editor' ? 'cc-badge-info' : 'cc-badge-neutral';
                  return (
                    <button
                      type="button"
                      key={workspace.id}
                      onClick={() => onOpenWorkspace(workspace.id)}
                      className="dashboard-workspace group flex flex-col overflow-hidden rounded-2xl border border-outline-variant/45 bg-surface-container-low text-left"
                      aria-label={`${t('dashboardOpen')} ${workspace.name}`}
                    >
                      <div className={`h-1.5 w-full ${accentBar} opacity-80 group-hover:opacity-100 transition-opacity`} aria-hidden="true" />
                      <div className="flex flex-1 flex-col p-5">
                        <div className="mb-3.5 flex items-center justify-between gap-3">
                          <span className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border text-xs font-extrabold tracking-tight ${emblemTone}`} aria-hidden="true">
                            {workspace.name.trim().slice(0, 2).toUpperCase()}
                          </span>
                          <div className="flex items-center gap-2">
                            <span className={`rounded-full border px-2.5 py-0.5 text-[11px] font-semibold ${roleBadge}`}>
                              {t(workspace.role)}
                            </span>
                            <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-surface-container text-on-surface-variant group-hover:bg-primary group-hover:text-on-primary transition-colors" aria-hidden="true">
                              <ArrowUpRight size={15} />
                            </span>
                          </div>
                        </div>
                        <h3 className="truncate text-base font-bold text-on-surface group-hover:text-primary transition-colors">
                          {workspace.name}
                        </h3>
                        <p className="mt-1.5 line-clamp-2 min-h-10 text-xs leading-5 text-on-surface-variant">
                          {workspace.description || t('dashboardNoDescription')}
                        </p>
                        <div className="mt-4 flex items-center justify-between gap-2 border-t border-outline-variant/30 pt-3 text-[11px] font-medium text-on-surface-variant">
                          <span>Kanban · Canvas</span>
                          <span className="font-semibold text-primary opacity-80 group-hover:opacity-100">{t('dashboardOpen')} →</span>
                        </div>
                      </div>
                    </button>
                  );
                })}
              </div>
              {visibleWorkspaces.length === 0 && (
                <div className="rounded-2xl border border-dashed border-outline-variant/60 px-6 py-10 text-center">
                  <FolderOpen size={30} className="mx-auto mb-3 text-primary" />
                  <h3 className="text-sm font-bold">{t(query ? 'dashboardNoMatch' : 'dashboardEmpty')}</h3>
                  <p className="mt-2 text-xs text-on-surface-variant">
                    {t(query ? 'dashboardChangeSearch' : 'dashboardEmptyHint')}
                  </p>
                </div>
              )}
            </section>
          )}

          <div
            className={`grid items-start gap-6 ${section === 'overview' ? 'xl:grid-cols-[minmax(0,1.6fr)_minmax(0,1fr)]' : ''}`}
          >
            {(section === 'overview' || section === 'tasks') && (
              <section
                className="min-w-0 rounded-2xl border border-outline-variant/40 bg-surface-container-low p-5 md:p-6"
                aria-labelledby="dashboard-tasks-title"
              >
                <div className="mb-5 flex items-start justify-between gap-4">
                  <div>
                    <h2 id="dashboard-tasks-title" className="text-lg font-extrabold">
                      {t('dashboardMyTasks')}
                    </h2>
                    <p className="mt-1 text-xs leading-5 text-on-surface-variant">
                      {t('dashboardMyTasksHint')}
                    </p>
                  </div>
                  <CheckCheck size={22} className="shrink-0 text-primary" />
                </div>
                {loading ? (
                  <p role="status" className="py-6 text-sm text-on-surface-variant">
                    {t('loading')}
                  </p>
                ) : overviewError ? (
                  <p className="py-6 text-sm text-error">{t('dashboardLoadFailed')}</p>
                ) : overview?.tasks.length ? (
                  <div className="space-y-4">
                    {(Object.keys(dueGroups) as (keyof typeof dueGroups)[]).map((group) => dueGroups[group].length > 0 && (
                      <section key={group} aria-labelledby={`dashboard-${group}`}>
                        <h3 id={`dashboard-${group}`} className={`border-b border-outline-variant/30 pb-2 text-xs font-semibold ${group === 'myTasksOverdue' ? 'text-error' : 'text-on-surface-variant'}`}>{t(group)}</h3>
                        <div className="divide-y divide-outline-variant/30">
                    {dueGroups[group].map((task) => (
                      <button
                        type="button"
                        key={task.id}
                        onClick={() => onOpenWorkspace(task.workspaceId, task.id)}
                        className="dashboard-task flex w-full items-center gap-3 py-4 text-left"
                      >
                        <span className="h-2 w-2 shrink-0 rounded-full bg-primary" />
                        <div className="min-w-0 flex-1">
                          <span className="block truncate text-sm font-semibold">{task.title}</span>
                          <p className="mt-1 truncate text-[11px] text-on-surface-variant">
                            {task.workspaceName} · {t(task.status === 'in_progress' ? 'IN_PROGRESS' : 'TODO')}
                          </p>
                        </div>
                        <span
                          className={`shrink-0 text-[11px] ${task.dueAt && task.dueAt < overview.asOf ? 'text-error' : 'text-on-surface-variant'}`}
                        >
                          {task.dueAt ? date(task.dueAt) : t('noDueDate')}
                        </span>
                        <ArrowRight size={15} className="shrink-0 text-primary" />
                      </button>
                    ))}
                        </div>
                      </section>
                    ))}
                  </div>
                ) : (
                  <p className="py-8 text-sm text-on-surface-variant">{t('dashboardNoTasks')}</p>
                )}
                <div className="mt-4 flex items-center justify-end gap-3">
                  <button
                    type="button"
                    aria-label={t('dashboardPrevious')}
                    disabled={page === 1 || loading}
                    onClick={() => setPage((value) => value - 1)}
                    className="rounded-lg border border-outline-variant/40 p-2 disabled:opacity-30"
                  >
                    <ChevronLeft size={16} />
                  </button>
                  <span className="text-xs text-on-surface-variant">{page}</span>
                  <button
                    type="button"
                    aria-label={t('dashboardNext')}
                    disabled={!overview?.nextPage || loading || overviewError}
                    onClick={() => setPage(overview!.nextPage!)}
                    className="rounded-lg border border-outline-variant/40 p-2 disabled:opacity-30"
                  >
                    <ChevronRight size={16} />
                  </button>
                </div>
              </section>
            )}

            {(section === 'overview' || section === 'invitations') && (
              <section
                id="dashboard-invitations"
                className="scroll-mt-6 rounded-2xl border border-outline-variant/40 bg-surface-container-low p-5 md:p-6"
              >
                <div className="mb-5 flex items-center justify-between">
                  <h2 className="text-lg font-extrabold">{t('dashboardInvitations')}</h2>
                  <Mail size={21} className="text-primary" />
                </div>
                {invitationError ? (
                  <div role="alert" className="text-sm text-error">
                    {t('dashboardInvitationFailed')}{' '}
                    <button
                      type="button"
                      onClick={() => setReload((value) => value + 1)}
                      className="underline"
                    >
                      {t('retry')}
                    </button>
                  </div>
                ) : invitationLoading ? (
                  <p role="status" className="text-sm text-on-surface-variant">
                    {t('loading')}
                  </p>
                ) : invitations.length ? (
                  <div className="flex flex-col gap-3.5">
                    {invitations.map((invitation) => (
                      <div key={invitation.id} className="rounded-xl border border-outline-variant/40 bg-surface-container p-4">
                        <h3 className="text-sm font-bold text-on-surface">
                          {invitation.workspace.name}
                        </h3>
                        <p className="mt-1 text-xs text-on-surface-variant">
                          {invitation.inviterName ? `${invitation.inviterName} · ` : ''}{t(invitation.role === 'editor' ? 'editor' : 'viewer')}
                        </p>
                        <div className="mt-3 flex gap-2.5">
                          <button
                            type="button"
                            disabled={busyInvitation !== null}
                            onClick={() => void respondToInvitation(invitation.id, 'accept')}
                            className="rounded-lg bg-primary px-3.5 py-2 text-xs font-bold text-on-primary shadow-xs hover:brightness-105 disabled:opacity-50"
                          >
                            {t('dashboardAccept')}
                          </button>
                          <button
                            type="button"
                            disabled={busyInvitation !== null}
                            onClick={() => void respondToInvitation(invitation.id, 'decline')}
                            className="rounded-lg border border-outline-variant/50 bg-surface-container-low px-3 py-2 text-xs font-semibold text-on-surface-variant hover:text-on-surface disabled:opacity-50"
                          >
                            {t('dashboardDecline')}
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                ) : (
                  <p className="text-sm leading-6 text-on-surface-variant">{t('dashboardNoInvitations')}</p>
                )}
                {(invitationPage > 1 || nextInvitationPage) && (
                  <div className="mt-4 flex gap-3">
                    <button
                      type="button"
                      disabled={invitationPage === 1 || invitationLoading}
                      onClick={() => setInvitationPage((value) => value - 1)}
                      className="text-xs text-primary disabled:opacity-40"
                    >
                      {t('dashboardPrevious')}
                    </button>
                    <button
                      type="button"
                      disabled={!nextInvitationPage || invitationLoading}
                      onClick={() => setInvitationPage(nextInvitationPage!)}
                      className="text-xs text-primary disabled:opacity-40"
                    >
                      {t('dashboardNext')}
                    </button>
                  </div>
                )}
              </section>
            )}
          </div>
          <footer className="border-t border-outline-variant/30 pt-5 text-[11px] text-on-surface-variant">
            CollabCanvas · {t('dashboardFooter')}
          </footer>
        </main>
      </div>

      {showCreate && (
        <dialog
          ref={createDialog}
          onClose={() => setShowCreate(false)}
          onCancel={(event) => {
            if (creating) event.preventDefault();
          }}
          aria-labelledby="create-workspace-title"
          className="dashboard-create w-[calc(100%-32px)] max-w-lg rounded-3xl border border-outline-variant/50 bg-surface-container-low p-6 text-on-surface shadow-2xl backdrop:bg-surface/80"
        >
          <div className="mb-6 flex items-center justify-between gap-4">
            <h2 id="create-workspace-title" className="text-lg font-extrabold">
              {t('createWorkspace')}
            </h2>
            <button
              type="button"
              aria-label={t('dashboardClose')}
              disabled={creating}
              onClick={() => createDialog.current?.close()}
              className="rounded-lg p-2"
            >
              <X size={20} />
            </button>
          </div>
          <form onSubmit={(event) => void createWorkspace(event)} className="flex flex-col gap-5">
            <label className="flex flex-col gap-2 text-sm font-semibold">
              {t('workspaceName')}
              <input
                required
                autoFocus
                maxLength={120}
                value={name}
                onChange={(event) => setName(event.target.value)}
                className="rounded-xl border border-outline-variant/50 bg-surface-container px-4 py-3 text-sm outline-none focus:border-primary"
              />
            </label>
            <label className="flex flex-col gap-2 text-sm font-semibold">
              {t('dashboardDescription')}
              <textarea
                rows={2}
                maxLength={2000}
                value={description}
                onChange={(event) => setDescription(event.target.value)}
                className="rounded-xl border border-outline-variant/50 bg-surface-container px-4 py-3 text-sm outline-none focus:border-primary"
              />
            </label>
            <StarterTemplatePicker value={template} onChange={setTemplate} disabled={creating} />
            {createError && (
              <p role="alert" className="text-sm text-error">
                {t('createFailed')}
              </p>
            )}
            <button
              type="submit"
              disabled={creating || !name.trim()}
              className="flex items-center justify-center gap-2 rounded-xl bg-primary px-4 py-3 text-sm font-bold text-on-primary disabled:opacity-50"
            >
              {creating ? t('saving') : t('dashboardCreateAndOpen')}
              <ArrowRight size={17} />
            </button>
          </form>
        </dialog>
      )}
    </div>
  );
}
