import { ReactFlowProvider } from '@xyflow/react';
import {
  AlertCircle,
  ArrowRight,
  CheckCircle2,
  Columns3,
  Eye,
  EyeOff,
  Globe2,
  LayoutGrid,
  Lightbulb,
  LockKeyhole,
  Mail,
  Moon,
  PenTool,
  Sparkles,
  StickyNote,
  Sun,
  User as UserIcon,
} from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import WorkspacePage from '../pages/WorkspacePage';
import DashboardPage from '../pages/DashboardPage';
import { InvitationPage } from '../features/workspaces/InvitationPage';
import { JoinWorkspacePage } from '../features/workspaces/JoinWorkspacePage';
import { getInvitationToken, getJoinToken } from '../features/workspaces/invitationsApi';
import { broadcastLogout, broadcastUserChanged, subscribeSessionSync } from '../features/auth/sessionSync';
import { useSessionSocket } from '../features/realtime/useSessionSocket';
import { api, ApiError, listWorkspaces, setUnauthorizedHandler } from './api';
import type { User, Workspace } from './api';
import { PreferencesProvider, usePreferences } from './Preferences';

const SHOW_DEMO_ACCOUNTS = import.meta.env.DEV || import.meta.env.VITE_SHOW_DEMO_ACCOUNTS === 'true';
const SESSION_REVALIDATE_INTERVAL_MS = 30_000;

function getResetPasswordToken(): string | null {
  const match = window.location.hash.match(/^#\/reset-password\/([A-Za-z0-9_-]{43})$/);
  return match?.[1] ?? null;
}

function AppContent() {
  const { locale, setLocale, theme, setTheme, t } = usePreferences();
  const [user, setUser] = useState<User | null>(null);
  const [workspaces, setWorkspaces] = useState<Workspace[]>([]);
  const [workspaceId, setWorkspaceId] = useState<string | null>(null);
  const [initialTaskId, setInitialTaskId] = useState<string | null>(null);
  const [invitationToken, setInvitationToken] = useState(getInvitationToken);
  const [joinToken, setJoinToken] = useState(getJoinToken);
  const [resetToken, setResetToken] = useState(getResetPasswordToken);
  const [forgotMode, setForgotMode] = useState(false);
  const [forgotSent, setForgotSent] = useState(false);
  const [resetNewPassword, setResetNewPassword] = useState('');
  const [resetSuccess, setResetSuccess] = useState(false);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [register, setRegister] = useState(false);
  const [showPassword, setShowPassword] = useState(false);

  // Form input state for controlled management and validation
  const [authEmail, setAuthEmail] = useState('');
  const [authPassword, setAuthPassword] = useState('');
  const [authDisplayName, setAuthDisplayName] = useState('');

  const workspacesRef = useRef(workspaces);
  const userRef = useRef(user);
  const forgotModeRef = useRef(forgotMode);
  const resetTokenRef = useRef(resetToken);
  const tRef = useRef(t);
  const handlingAuthLossRef = useRef(false);
  const authLossAtRef = useRef(0);
  const intentionalLogoutRef = useRef(false);
  const lastSessionCheckRef = useRef(0);

  useEffect(() => {
    workspacesRef.current = workspaces;
  }, [workspaces]);

  useEffect(() => {
    userRef.current = user;
  }, [user]);

  useEffect(() => {
    forgotModeRef.current = forgotMode;
  }, [forgotMode]);

  useEffect(() => {
    resetTokenRef.current = resetToken;
  }, [resetToken]);

  useEffect(() => {
    tRef.current = t;
  }, [t]);

  const currentWorkspace = workspaces.find((item) => item.id === workspaceId);
  const isAuthenticated = user !== null;

  const handleAuthLoss = useCallback((notice?: string) => {
    if (intentionalLogoutRef.current || !userRef.current || handlingAuthLossRef.current) return;
    handlingAuthLossRef.current = true;
    authLossAtRef.current = Date.now();
    userRef.current = null;
    setUser(null);
    workspacesRef.current = [];
    setWorkspaces([]);
    setAuthPassword('');
    setRegister(false);
    setForgotMode(false);
    setForgotSent(false);
    setWorkspaceId(null);
    setInitialTaskId(null);
    window.location.hash = '/dashboard';
    setError(notice ?? tRef.current('sessionExpiredNotice'));
  }, []);

  const handleSessionRevoked = useCallback(() => {
    handleAuthLoss(tRef.current('sessionExpiredNotice'));
  }, [handleAuthLoss]);

  const syncSwitchedUser = useCallback(async (me: User, isCancelled: () => boolean) => {
    try {
      const items = await listWorkspaces();
      if (isCancelled()) return;
      handlingAuthLossRef.current = false;
      lastSessionCheckRef.current = Date.now();
      userRef.current = me;
      setUser(me);
      workspacesRef.current = items;
      setWorkspaces(items);
      setWorkspaceId(null);
      setInitialTaskId(null);
      window.location.hash = '/dashboard';
      setError(tRef.current('sessionSwitchedNotice'));
    } catch (err) {
      if (isCancelled()) return;
      if (err instanceof ApiError && err.status === 401) {
        handleAuthLoss(tRef.current('sessionSwitchedNotice'));
        return;
      }
      handlingAuthLossRef.current = false;
      lastSessionCheckRef.current = Date.now();
      userRef.current = me;
      setUser(me);
      workspacesRef.current = [];
      setWorkspaces([]);
      setWorkspaceId(null);
      setInitialTaskId(null);
      window.location.hash = '/dashboard';
      setError(tRef.current('loadFailed'));
    }
  }, [handleAuthLoss]);

  useSessionSocket(Boolean(user && !currentWorkspace), handleSessionRevoked);

  useEffect(() => {
    if (!isAuthenticated) {
      setUnauthorizedHandler(null);
      return;
    }
    setUnauthorizedHandler(() => {
      handleAuthLoss(tRef.current('sessionExpiredNotice'));
    });
    return () => {
      setUnauthorizedHandler(null);
    };
  }, [isAuthenticated, handleAuthLoss]);

  useEffect(() => {
    let active = true;
    let syncSeq = 0;

    const unsubscribe = subscribeSessionSync((event) => {
      if (event.type === 'LOGOUT') {
        syncSeq += 1;
        if (userRef.current) {
          handleAuthLoss(tRef.current('sessionSwitchedNotice'));
        } else if (handlingAuthLossRef.current && Date.now() - authLossAtRef.current < 10_000) {
          setError(tRef.current('sessionSwitchedNotice'));
        }
        return;
      }

      if (event.type === 'USER_CHANGED') {
        const seq = ++syncSeq;
        const isCancelled = () => !active || seq !== syncSeq;
        void (async () => {
          try {
            const me = await api<User>('/auth/me');
            if (isCancelled()) return;
            if (userRef.current) {
              if (me.id !== userRef.current.id) {
                await syncSwitchedUser(me, isCancelled);
              }
              return;
            }
            if (!forgotModeRef.current && !resetTokenRef.current) {
              const items = await listWorkspaces();
              if (isCancelled() || forgotModeRef.current || resetTokenRef.current) return;
              handlingAuthLossRef.current = false;
              lastSessionCheckRef.current = Date.now();
              userRef.current = me;
              setUser(me);
              workspacesRef.current = items;
              setWorkspaces(items);
              setAuthPassword('');
              setRegister(false);
              setError('');
              const match = window.location.hash.match(/^#\/workspaces\/([^?]+)(?:\?(.*))?$/);
              const targetWorkspaceId = match?.[1];
              if (targetWorkspaceId && items.some((item) => item.id === targetWorkspaceId)) {
                setWorkspaceId(targetWorkspaceId);
                setInitialTaskId(new URLSearchParams(match?.[2]).get('task'));
              } else {
                setWorkspaceId(null);
                setInitialTaskId(null);
              }
            }
          } catch (err) {
            if (isCancelled()) return;
            if (err instanceof ApiError && err.status === 401 && userRef.current) {
              handleAuthLoss(tRef.current('sessionSwitchedNotice'));
            }
          }
        })();
      }
    });

    return () => {
      active = false;
      unsubscribe();
    };
  }, [handleAuthLoss, syncSwitchedUser]);

  useEffect(() => {
    if (!isAuthenticated) return;
    let active = true;
    let inFlight = false;

    const revalidateSession = () => {
      if (!userRef.current || inFlight) return;
      if (document.visibilityState === 'hidden') return;
      const now = Date.now();
      if (now - lastSessionCheckRef.current < SESSION_REVALIDATE_INTERVAL_MS) return;
      lastSessionCheckRef.current = now;
      inFlight = true;
      void (async () => {
        try {
          const me = await api<User>('/auth/me');
          if (!active || !userRef.current) return;
          if (me.id !== userRef.current.id) {
            await syncSwitchedUser(me, () => !active || !userRef.current);
          }
        } catch (err) {
          if (!active) return;
          if (err instanceof ApiError && err.status === 401) {
            handleAuthLoss(tRef.current('sessionExpiredNotice'));
          }
        } finally {
          inFlight = false;
        }
      })();
    };

    document.addEventListener('visibilitychange', revalidateSession);
    window.addEventListener('focus', revalidateSession);
    return () => {
      active = false;
      document.removeEventListener('visibilitychange', revalidateSession);
      window.removeEventListener('focus', revalidateSession);
    };
  }, [isAuthenticated, handleAuthLoss, syncSwitchedUser]);

  useEffect(() => {
    const syncLocation = () => {
      setInvitationToken(getInvitationToken());
      setJoinToken(getJoinToken());
      setResetToken(getResetPasswordToken());
      const match = window.location.hash.match(/^#\/workspaces\/([^?]+)(?:\?(.*))?$/);
      const targetWsId = match?.[1] ?? null;
      if (!targetWsId) {
        setWorkspaceId(null);
        setInitialTaskId(null);
        return;
      }
      const targetTaskId = new URLSearchParams(match?.[2]).get('task');
      if (!user || workspacesRef.current.some((w) => w.id === targetWsId)) {
        setWorkspaceId(targetWsId);
        setInitialTaskId(targetTaskId);
        return;
      }
      void (async () => {
        try {
          const fresh = await listWorkspaces();
          workspacesRef.current = fresh;
          setWorkspaces(fresh);
          if (fresh.some((w) => w.id === targetWsId)) {
            setWorkspaceId(targetWsId);
            setInitialTaskId(targetTaskId);
            setError('');
            return;
          }
        } catch (err) {
          if ((err instanceof ApiError && err.status === 401) || handlingAuthLossRef.current) return;
          // Fall through to access denied redirect
        }
        setWorkspaceId(null);
        setInitialTaskId(null);
        setError(t('accessDeniedWorkspace'));
        window.location.hash = '/dashboard';
      })();
    };
    window.addEventListener('hashchange', syncLocation);
    return () => window.removeEventListener('hashchange', syncLocation);
  }, [t, user]);

  useEffect(() => {
    const activeWorkspace = workspaces.find((workspace) => workspace.id === workspaceId);
    document.title = user
      ? `CollabCanvas · ${activeWorkspace?.name ?? t('dashboardTitle')}`
      : 'CollabCanvas';
  }, [user, workspaceId, workspaces, t]);

  useEffect(() => {
    let active = true;
    void (async () => {
      try {
        const me = await api<User>('/auth/me');
        if (!active) return;
        handlingAuthLossRef.current = false;
        lastSessionCheckRef.current = Date.now();
        userRef.current = me;
        setUser(me);
        const items = await listWorkspaces();
        if (!active) return;
        workspacesRef.current = items;
        setWorkspaces(items);
        const match = window.location.hash.match(/^#\/workspaces\/([^?]+)(?:\?(.*))?$/);
        const targetWorkspaceId = match?.[1];
        if (targetWorkspaceId && items.some((item) => item.id === targetWorkspaceId)) {
          setWorkspaceId(targetWorkspaceId);
          setInitialTaskId(new URLSearchParams(match?.[2]).get('task'));
        } else {
          setWorkspaceId(null);
          setInitialTaskId(null);
          if (targetWorkspaceId) {
            setError(t('accessDeniedWorkspace'));
            window.location.hash = '/dashboard';
          }
        }
      } catch (cause) {
        if (!active) return;
        if (!(cause instanceof ApiError) || cause.status !== 401) {
          setError(t('loadFailed'));
        }
      } finally {
        if (active) {
          setLoading(false);
        }
      }
    })();
    return () => {
      active = false;
    };
  }, [t]);

  const handleWorkspaceChange = (id: string, taskId?: string) => {
    setWorkspaceId(id);
    setInitialTaskId(taskId ?? null);
    window.location.hash = `/workspaces/${id}${taskId ? `?task=${taskId}` : ''}`;
  };

  const openDashboard = (view?: 'account' | 'invitations' | 'workspaces' | 'tasks') => {
    setWorkspaceId(null);
    setInitialTaskId(null);
    window.location.hash = view ? `/dashboard?view=${view}` : '/dashboard';
  };

  const refreshWorkspaces = async () => {
    try {
      const items = await listWorkspaces();
      workspacesRef.current = items;
      setWorkspaces(items);
      setError('');
      if (workspaceId && !items.some((item) => item.id === workspaceId)) openDashboard();
    } catch (err) {
      if ((err instanceof ApiError && err.status === 401) || handlingAuthLossRef.current) return;
      setError(t('loadFailed'));
    }
  };

  const handleWorkspaceAccessRevoked = async () => {
    const remaining = workspacesRef.current.filter((item) => item.id !== workspaceId);
    workspacesRef.current = remaining;
    setWorkspaces(remaining);
    openDashboard();
    setError(t('accessDeniedWorkspace'));
    try {
      const items = await listWorkspaces();
      workspacesRef.current = items;
      setWorkspaces(items);
    } catch {
      // Navigation remains safe even when the dashboard cannot refresh immediately.
    }
  };

  const logout = async () => {
    intentionalLogoutRef.current = true;
    try {
      await api('/auth/logout', { method: 'POST' });
      handlingAuthLossRef.current = false;
      userRef.current = null;
      setUser(null);
      workspacesRef.current = [];
      setWorkspaces([]);
      setAuthPassword('');
      setRegister(false);
      setForgotMode(false);
      setForgotSent(false);
      setError('');
      openDashboard();
      broadcastLogout();
    } catch {
      setError(t('loadFailed'));
    } finally {
      intentionalLogoutRef.current = false;
    }
  };

  async function authenticate(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const email = authEmail.trim().toLowerCase();
    const password = authPassword;
    const displayName = authDisplayName.trim();

    if (!email || !password) {
      setError(locale === 'vi' ? 'Vui lòng điền đầy đủ email và mật khẩu.' : 'Please enter email and password.');
      return;
    }
    if (register && !displayName) {
      setError(locale === 'vi' ? 'Vui lòng nhập họ và tên của bạn.' : 'Please enter your display name.');
      return;
    }
    if (password.length < 12) {
      setError(locale === 'vi' ? 'Mật khẩu phải chứa ít nhất 12 ký tự để đảm bảo an toàn.' : 'Password must be at least 12 characters.');
      return;
    }

    setBusy(true);
    setError('');
    try {
      const me = await api<User>(register ? '/auth/register' : '/auth/login', {
        method: 'POST',
        body: JSON.stringify({
          email,
          password,
          ...(register ? { displayName } : {}),
        }),
      });
      handlingAuthLossRef.current = false;
      lastSessionCheckRef.current = Date.now();
      setAuthPassword('');
      setRegister(false);
      broadcastUserChanged(me.id);
      if (getInvitationToken() || getJoinToken()) {
        await refreshWorkspaces();
        userRef.current = me;
        setUser(me);
        return;
      }
      userRef.current = me;
      setUser(me);
      const items = await listWorkspaces();
      workspacesRef.current = items;
      setWorkspaces(items);

      const match = window.location.hash.match(/^#\/workspaces\/([^?]+)(?:\?(.*))?$/);
      const targetWorkspaceId = match?.[1];
      const targetTaskId = new URLSearchParams(match?.[2]).get('task');

      if (targetWorkspaceId && items.some((item) => item.id === targetWorkspaceId)) {
        handleWorkspaceChange(targetWorkspaceId, targetTaskId ?? undefined);
      } else {
        if (targetWorkspaceId) {
          setError(t('accessDeniedWorkspace'));
        }
        openDashboard();
      }
    } catch (err) {
      if (err instanceof ApiError) {
        if (err.status === 401) {
          setError(locale === 'vi' ? 'Email hoặc mật khẩu không chính xác.' : 'Invalid email or password.');
        } else if (err.status === 409) {
          setError(locale === 'vi' ? 'Email này đã được đăng ký tài khoản. Vui lòng đăng nhập.' : 'This email is already registered.');
        } else if (err.status === 400) {
          setError(locale === 'vi' ? 'Thông tin đăng ký không hợp lệ (mật khẩu tối thiểu 12 ký tự).' : 'Invalid input format.');
        } else {
          setError(locale === 'vi' ? 'Không thể kết nối đến máy chủ.' : 'Authentication error.');
        }
      } else {
        setError(locale === 'vi' ? 'Đã xảy ra lỗi, vui lòng thử lại.' : 'An error occurred.');
      }
    } finally {
      setBusy(false);
    }
  }

  async function submitForgotPassword(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const email = authEmail.trim().toLowerCase();
    if (!email) {
      setError(locale === 'vi' ? 'Vui lòng nhập email của bạn.' : 'Please enter your email.');
      return;
    }
    setBusy(true);
    setError('');
    try {
      await api('/auth/forgot-password', {
        method: 'POST',
        body: JSON.stringify({ email }),
      });
      setForgotSent(true);
    } catch (err) {
      if (err instanceof ApiError && err.status === 400) {
        setError(locale === 'vi' ? 'Địa chỉ email không hợp lệ.' : 'Invalid email address.');
      } else {
        setError(locale === 'vi' ? 'Không thể xử lý yêu cầu. Vui lòng thử lại.' : 'Could not process request.');
      }
    } finally {
      setBusy(false);
    }
  }

  async function submitResetPassword(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!resetToken) return;
    if (resetNewPassword.length < 12) {
      setError(locale === 'vi' ? 'Mật khẩu mới phải chứa ít nhất 12 ký tự.' : 'New password must be at least 12 characters.');
      return;
    }
    setBusy(true);
    setError('');
    try {
      await api('/auth/reset-password', {
        method: 'POST',
        body: JSON.stringify({ token: resetToken, newPassword: resetNewPassword }),
      });
      setResetSuccess(true);
      setResetNewPassword('');
      handlingAuthLossRef.current = false;
      userRef.current = null;
      setUser(null);
      workspacesRef.current = [];
      setWorkspaces([]);
    } catch {
      setError(t('resetPasswordInvalid'));
    } finally {
      setBusy(false);
    }
  }

  if (loading) {
    return (
      <main className="min-h-screen bg-surface flex flex-col items-center justify-center gap-3 text-on-surface">
        <div className="w-12 h-12 rounded-2xl bg-primary text-on-primary flex items-center justify-center shadow-lg animate-pulse">
          <LayoutGrid size={24} />
        </div>
        <span className="text-sm font-semibold text-primary">{t('loading')}</span>
      </main>
    );
  }

  if (resetToken) {
    return (
      <main className="grid min-h-screen place-items-center bg-surface p-4 text-on-surface">
        <section className="cc-floating-panel w-full max-w-md space-y-5 rounded-3xl border border-outline-variant/55 bg-surface-container-low p-7 shadow-xl">
          <div className="flex items-center gap-3">
            <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-primary text-on-primary shadow-xs">
              <LockKeyhole size={20} />
            </span>
            <div>
              <h1 className="text-lg font-extrabold text-on-surface">{t('resetPasswordTitle')}</h1>
              <p className="text-xs text-on-surface-variant">CollabCanvas</p>
            </div>
          </div>

          {resetSuccess ? (
            <div className="space-y-4">
              <div role="status" className="cc-alert-success rounded-xl p-3 text-xs font-medium flex items-center gap-2">
                <CheckCircle2 size={16} className="shrink-0" />
                <span>{t('resetPasswordSuccess')}</span>
              </div>
              <button
                type="button"
                className="auth-submit w-full"
                onClick={() => {
                  setResetSuccess(false);
                  setResetToken(null);
                  window.location.hash = '/';
                }}
              >
                {t('backToLogin')}
                <ArrowRight size={18} />
              </button>
            </div>
          ) : (
            <form className="auth-form" onSubmit={submitResetPassword}>
              <div className="auth-field">
                <label htmlFor="reset-new-password">{t('password')}</label>
                <div className="auth-input">
                  <LockKeyhole size={18} />
                  <input
                    id="reset-new-password"
                    type={showPassword ? 'text' : 'password'}
                    required
                    minLength={12}
                    maxLength={128}
                    placeholder="••••••••••••"
                    value={resetNewPassword}
                    onChange={(e) => setResetNewPassword(e.target.value)}
                  />
                  <button
                    type="button"
                    aria-label={showPassword ? t('authHidePassword') : t('authShowPassword')}
                    onClick={() => setShowPassword(!showPassword)}
                  >
                    {showPassword ? <EyeOff size={18} /> : <Eye size={18} />}
                  </button>
                </div>
              </div>
              {error && (
                <div role="alert" className="cc-alert-danger p-3 rounded-xl text-xs flex items-center gap-2">
                  <AlertCircle size={15} className="shrink-0" />
                  <span>{error}</span>
                </div>
              )}
              <button className="auth-submit" type="submit" disabled={busy}>
                {busy ? t('loading') : t('resetPasswordSubmit')}
                <ArrowRight size={18} />
              </button>
              <button
                type="button"
                className="text-xs font-semibold text-primary hover:underline self-center pt-1"
                onClick={() => {
                  setError('');
                  setResetToken(null);
                  window.location.hash = '/';
                }}
              >
                {t('backToLogin')}
              </button>
            </form>
          )}
        </section>
      </main>
    );
  }

  // ================= 1. AUTH SCREEN (LOGIN / REGISTER) =================
  if (!user) {
    return (
      <main className="auth-shell">
        {/* Left Side: Showcase Visuals */}
        <section className="auth-showcase" aria-label="CollabCanvas">
          <div className="auth-showcase-top">
            <span className="auth-live">
              <span />
              {t('authLive')}
            </span>
            <div className="auth-avatars" aria-hidden="true">
              <i>MH</i>
              <i>AN</i>
              <i>LT</i>
            </div>
          </div>
          <div className="auth-demo" aria-hidden="true">
            <div className="auth-demo-halo" />
            <div className="auth-demo-line line-one" />
            <div className="auth-demo-line line-two" />
            <div className="auth-demo-note">
              <span>
                <Lightbulb size={13} />
                {t('authIdea')}
              </span>
              <strong>{t('authIdeaTitle')}</strong>
              <p>{t('authIdeaBody')}</p>
              <small>{t('authSprint')}</small>
            </div>
            <div className="auth-demo-person person-one">{t('authPersonOne')}</div>
            <div className="auth-demo-person person-two">{t('authPersonTwo')}</div>
            <div className="auth-demo-person person-three">{t('authPersonThree')}</div>
            <div className="auth-demo-note auth-demo-note-secondary">
              <span>
                <StickyNote size={13} />
                {t('authSprintNote')}
              </span>
              <strong>{t('authSprintTitle')}</strong>
              <p>{t('authSprintBody')}</p>
            </div>
            <div className="auth-demo-board">
              <span>{t('authBoard')}</span>
              <div />
              <section>
                <i>
                  <StickyNote size={16} />
                </i>
                <i>
                  <Columns3 size={16} />
                </i>
                <i>
                  <Sparkles size={16} />
                </i>
              </section>
            </div>
            <div className="auth-demo-toolbar">
              <span>
                <PenTool size={14} />
              </span>
              <span>
                <StickyNote size={15} />
              </span>
              <span>
                <Sparkles size={15} />
              </span>
            </div>
          </div>
          <div className="auth-showcase-caption">
            <Sparkles size={18} />
            <p>{t('authQuote')}</p>
          </div>
        </section>

        {/* Right Side: Auth Form */}
        <section className="auth-form-side">
          <div className="auth-form-head">
            <div className="auth-brand flex items-center gap-3">
              <div className="w-10 h-10 rounded-xl bg-primary text-on-primary flex items-center justify-center shadow-sm">
                <LayoutGrid size={20} />
              </div>
              <div>
                <strong className="flex items-center gap-1.5 font-extrabold text-[16px]">
                  CollabCanvas <span className="w-1.5 h-1.5 rounded-full bg-primary" />
                </strong>
                <small className="text-on-surface-variant font-medium text-[11px]">Linear × FigJam Studio</small>
              </div>
            </div>
            <div className="flex items-center gap-2">
              <button
                className="auth-language"
                type="button"
                aria-label={t(theme === 'dark' ? 'lightMode' : 'darkMode')}
                title={t(theme === 'dark' ? 'lightMode' : 'darkMode')}
                onClick={() => setTheme(theme === 'dark' ? 'light' : 'dark')}
              >
                {theme === 'dark' ? <Sun size={14} /> : <Moon size={14} />}
              </button>
              <button
                className="auth-language"
                type="button"
                aria-label={t('language')}
                onClick={() => setLocale(locale === 'vi' ? 'en' : 'vi')}
              >
                <Globe2 size={14} />
                {locale.toUpperCase()}
              </button>
            </div>
          </div>

          <div className="auth-form-wrap">
            {/* Tabs */}
            <div className="auth-tabs" role="tablist" aria-label={t('authAccount')}>
              <button
                type="button"
                role="tab"
                aria-selected={!register && !forgotMode}
                className={!register && !forgotMode ? 'active' : ''}
                onClick={() => {
                  setRegister(false);
                  setForgotMode(false);
                  setForgotSent(false);
                  setError('');
                }}
              >
                {t('login')}
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={register}
                className={register ? 'active' : ''}
                onClick={() => {
                  setRegister(true);
                  setForgotMode(false);
                  setForgotSent(false);
                  setError('');
                }}
              >
                {t('register')}
              </button>
            </div>

            <h1>{forgotMode ? t('forgotPasswordTitle') : register ? t('authWelcomeNew') : t('authWelcomeBack')}</h1>
            <p className="auth-subtitle">{forgotMode ? t('forgotPasswordIntro') : register ? t('authRegisterIntro') : t('authLoginIntro')}</p>
            {invitationToken ? (
              <p className="auth-subtitle">{t('inviteAuthHint')}</p>
            ) : joinToken ? (
              <p className="auth-subtitle">{t('joinAuthHint')}</p>
            ) : null}

            {forgotMode ? (
              <form className="auth-form" onSubmit={submitForgotPassword}>
                <div className="auth-field">
                  <label htmlFor="forgot-email">{t('authWorkEmail')}</label>
                  <div className="auth-input">
                    <Mail size={18} />
                    <input
                      id="forgot-email"
                      name="email"
                      type="email"
                      autoComplete="email"
                      required
                      placeholder="name@example.com"
                      value={authEmail}
                      onChange={(e) => setAuthEmail(e.target.value)}
                    />
                  </div>
                </div>
                {forgotSent && (
                  <div role="status" className="cc-alert-success p-3 rounded-xl text-xs flex items-center gap-2">
                    <CheckCircle2 size={15} className="shrink-0" />
                    <span>{t('forgotPasswordSent')}</span>
                  </div>
                )}
                {error && (
                  <div role="alert" className="cc-alert-danger p-3 rounded-xl text-xs flex items-center gap-2">
                    <AlertCircle size={15} className="shrink-0" />
                    <span>{error}</span>
                  </div>
                )}
                <button className="auth-submit" type="submit" disabled={busy}>
                  {busy ? t('loading') : t('forgotPasswordSubmit')}
                  <ArrowRight size={18} />
                </button>
                <button
                  type="button"
                  className="text-xs font-semibold text-primary hover:underline self-start"
                  onClick={() => {
                    setForgotMode(false);
                    setForgotSent(false);
                    setError('');
                  }}
                >
                  {t('backToLogin')}
                </button>
              </form>
            ) : (
            <form className="auth-form" onSubmit={authenticate}>
              {register && (
                <div className="auth-field">
                  <label htmlFor="display-name">{t('displayName')}</label>
                  <div className="auth-input">
                    <UserIcon size={18} />
                    <input
                      id="display-name"
                      name="displayName"
                      required
                      maxLength={120}
                      autoComplete="name"
                      placeholder="Minh Anh, Quốc Bảo..."
                      value={authDisplayName}
                      onChange={(e) => setAuthDisplayName(e.target.value)}
                    />
                  </div>
                </div>
              )}

              <div className="auth-field">
                <label htmlFor="email">{t('authWorkEmail')}</label>
                <div className="auth-input">
                  <Mail size={18} />
                  <input
                    id="email"
                    name="email"
                    type="email"
                    autoComplete="email"
                    required
                    placeholder="name@example.com"
                    value={authEmail}
                    onChange={(e) => setAuthEmail(e.target.value)}
                  />
                </div>
              </div>

              <div className="auth-field">
                <div className="flex items-center justify-between">
                  <label htmlFor="password">{t('password')}</label>
                  {register && (
                    <span className="text-[11px] text-on-surface-variant font-mono">
                      {authPassword.length}/12+ ký tự
                    </span>
                  )}
                </div>
                <div className="auth-input">
                  <LockKeyhole size={18} />
                  <input
                    id="password"
                    name="password"
                    type={showPassword ? 'text' : 'password'}
                    autoComplete={register ? 'new-password' : 'current-password'}
                    required
                    minLength={12}
                    maxLength={128}
                    placeholder="••••••••••••"
                    value={authPassword}
                    onChange={(e) => setAuthPassword(e.target.value)}
                  />
                  <button
                    type="button"
                    aria-label={showPassword ? t('authHidePassword') : t('authShowPassword')}
                    title={showPassword ? t('authHidePassword') : t('authShowPassword')}
                    onClick={() => setShowPassword(!showPassword)}
                  >
                    {showPassword ? <EyeOff size={18} /> : <Eye size={18} />}
                  </button>
                </div>
                {register && (
                  <small className="auth-field-hint flex items-center gap-1">
                    <CheckCircle2 size={12} className={authPassword.length >= 12 ? 'text-primary' : 'text-slate-500'} />
                    {locale === 'vi' ? 'Tối thiểu 12 ký tự để bảo mật cao' : 'At least 12 characters required'}
                  </small>
                )}
              </div>

              {error && (
                <div role="alert" className="cc-alert-danger p-3 rounded-xl text-xs flex items-center gap-2">
                  <AlertCircle size={15} className="shrink-0" />
                  <span>{error}</span>
                </div>
              )}

              {/* Quick test accounts helper chips (development / explicit demo mode only) */}
              {!register && (
                <div className="flex items-center justify-between gap-2 text-[11px] text-on-surface-variant pt-1">
                  {SHOW_DEMO_ACCOUNTS ? (
                    <div className="flex items-center gap-2">
                      <span>Tài khoản mẫu:</span>
                      <button
                        type="button"
                        className="px-2.5 py-1 rounded-lg bg-surface-container border border-outline-variant/50 hover:border-primary text-on-surface font-medium transition-colors"
                        onClick={() => {
                          setAuthEmail('designer@collabcanvas.io');
                          setAuthPassword('Password123!@#');
                        }}
                      >
                        Minh Anh
                      </button>
                      <button
                        type="button"
                        className="px-2.5 py-1 rounded-lg bg-surface-container border border-outline-variant/50 hover:border-primary text-on-surface font-medium transition-colors"
                        onClick={() => {
                          setAuthEmail('dev@collabcanvas.io');
                          setAuthPassword('Password123!@#');
                        }}
                      >
                        Quốc Bảo
                      </button>
                    </div>
                  ) : <span />}
                  <button
                    type="button"
                    className="font-semibold text-primary hover:underline"
                    onClick={() => {
                      setForgotMode(true);
                      setForgotSent(false);
                      setError('');
                    }}
                  >
                    {t('forgotPasswordLink')}
                  </button>
                </div>
              )}

              <button className="auth-submit" type="submit" disabled={busy}>
                {busy ? t('loading') : register ? t('authCreateAccount') : t('authEnterCanvas')}
                <ArrowRight size={18} />
              </button>
            </form>
            )}

            <p className="auth-switch">
              {register ? t('authHaveAccount') : t('authNoAccount')}{' '}
              <button
                type="button"
                onClick={() => {
                  setRegister(!register);
                  setError('');
                }}
              >
                {register ? t('login') : t('authRegisterFree')}
              </button>
            </p>
          </div>

          <p className="auth-footer">CollabCanvas · {t('authPrivateWorkspace')}</p>
        </section>
      </main>
    );
  }

  const handleWorkspaceJoined = (workspace: { id: string; name: string }, role: 'owner' | 'editor' | 'viewer') => {
    const existing = workspacesRef.current.find((item) => item.id === workspace.id);
    const joinedWorkspace = { ...existing, ...workspace, role };
    const items = existing
      ? workspacesRef.current.map((item) => item.id === workspace.id ? joinedWorkspace : item)
      : [...workspacesRef.current, joinedWorkspace];
    workspacesRef.current = items;
    setWorkspaces(items);
    setError('');
    handleWorkspaceChange(workspace.id);
  };

  const handleSwitchAccount = async () => {
    intentionalLogoutRef.current = true;
    try {
      await api('/auth/logout', { method: 'POST' });
      handlingAuthLossRef.current = false;
      userRef.current = null;
      setUser(null);
      workspacesRef.current = [];
      setWorkspaces([]);
      setAuthEmail('');
      setAuthPassword('');
      setAuthDisplayName('');
      setRegister(false);
      setForgotMode(false);
      setForgotSent(false);
      setError('');
      broadcastLogout();
    } finally {
      intentionalLogoutRef.current = false;
    }
  };

  if (invitationToken) {
    return <InvitationPage
      key={`${user.id}:${invitationToken}`}
      token={invitationToken}
      email={user.email}
      onBack={() => openDashboard()}
      onSwitchAccount={handleSwitchAccount}
      onAccepted={({ workspace, role }) => handleWorkspaceJoined(workspace, role)}
    />;
  }

  if (joinToken) {
    return <JoinWorkspacePage
      key={`${user.id}:${joinToken}`}
      token={joinToken}
      email={user.email}
      onBack={() => openDashboard()}
      onSwitchAccount={handleSwitchAccount}
      onJoined={({ workspace, role }) => handleWorkspaceJoined(workspace, role)}
    />;
  }

  if (!currentWorkspace) {
    return (
      <DashboardPage
        user={user}
        workspaces={workspaces}
        error={error}
        onOpenWorkspace={handleWorkspaceChange}
        onJoinedWorkspace={handleWorkspaceJoined}
        onRefresh={refreshWorkspaces}
        onCreated={(workspace) => {
          const next = [workspace, ...workspacesRef.current.filter((item) => item.id !== workspace.id)];
          workspacesRef.current = next;
          setWorkspaces(next);
          handleWorkspaceChange(workspace.id);
        }}
        onLogout={() => void logout()}
        onUserUpdate={(nextUser) => {
          userRef.current = nextUser;
          setUser(nextUser);
        }}
      />
    );
  }

  return (
    <ReactFlowProvider>
      <WorkspacePage
        key={currentWorkspace.id}
        workspace={currentWorkspace}
        user={user}
        workspaces={workspaces}
        onWorkspaceChange={handleWorkspaceChange}
        onDashboard={() => openDashboard()}
        onAccount={() => openDashboard('account')}
        onInvitations={() => openDashboard('invitations')}
        initialTaskId={initialTaskId}
        onWorkspacesRefresh={refreshWorkspaces}
        onAccessRevoked={handleWorkspaceAccessRevoked}
        onSessionRevoked={handleSessionRevoked}
        onRoleChanged={(role) => {
          setWorkspaces((items) => items.map((item) => item.id === currentWorkspace.id && item.role !== role ? { ...item, role } : item));
        }}
        onLogout={() => void logout()}
      />
    </ReactFlowProvider>
  );
}

export default function App() {
  return (
    <PreferencesProvider>
      <AppContent />
    </PreferencesProvider>
  );
}
