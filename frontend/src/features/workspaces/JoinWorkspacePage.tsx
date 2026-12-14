import { useEffect, useState } from 'react';
import { ArrowLeft, LayoutGrid, Link2, RefreshCw, UserCheck } from 'lucide-react';
import { ApiError } from '../../app/api';
import { usePreferences } from '../../app/Preferences';
import { requestJoinLink } from './invitationsApi';
import type { JoinLinkPreview } from './invitationsApi';

type Props = {
  token: string;
  email: string;
  onJoined: (result: JoinLinkPreview) => void;
  onBack: () => void;
  onSwitchAccount: () => Promise<void>;
};

function errorKey(error: unknown) {
  if (error instanceof ApiError && [400, 404].includes(error.status)) {
    return 'joinByLinkInvalid' as const;
  }
  return 'loadFailed' as const;
}

export function JoinWorkspacePage({ token, email, onJoined, onBack, onSwitchAccount }: Props) {
  const { t } = usePreferences();
  const [preview, setPreview] = useState<JoinLinkPreview | null>(null);
  const [error, setError] = useState<ReturnType<typeof errorKey> | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let active = true;
    void requestJoinLink(token, 'preview')
      .then((value) => { if (active) setPreview(value); })
      .catch((cause) => { if (active) setError(errorKey(cause)); });
    return () => { active = false; };
  }, [token, attempt]);

  async function join() {
    if (preview?.alreadyMember) {
      onJoined(preview);
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const result = await requestJoinLink(token, 'join');
      onJoined(result);
    } catch (cause) {
      const nextError = errorKey(cause);
      if (nextError !== 'loadFailed') setPreview(null);
      setError(nextError);
    } finally {
      setBusy(false);
    }
  }

  async function switchAccount() {
    setBusy(true);
    try { await onSwitchAccount(); }
    catch { setError('loadFailed'); }
    finally { setBusy(false); }
  }

  return (
    <main className="grid min-h-screen place-items-center bg-surface p-4 text-on-surface">
      <section className="cc-floating-panel w-full max-w-md space-y-5 rounded-3xl border border-outline-variant/55 bg-surface-container-low p-7 shadow-xl">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-3">
            <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-primary text-on-primary shadow-xs">
              <LayoutGrid size={20} />
            </span>
            <div>
              <h1 className="text-lg font-extrabold text-on-surface">{t('joinWorkspaceTitle')}</h1>
              <p className="break-all text-xs text-on-surface-variant">{email}</p>
            </div>
          </div>
          <span className="cc-badge-teal flex h-9 w-9 items-center justify-center rounded-xl border">
            <Link2 size={17} />
          </span>
        </div>

        {error && (
          <p role="alert" className="cc-alert-danger rounded-xl p-3 text-xs font-medium">
            {t(error)}
          </p>
        )}

        {preview ? (
          <div className="space-y-4 rounded-2xl border border-outline-variant/45 bg-surface-container p-4">
            <div>
              <p className="break-words text-base font-bold text-on-surface">{preview.workspace.name}</p>
              <p className="mt-1 inline-flex items-center gap-1.5 text-xs font-medium text-on-surface-variant">
                <UserCheck size={14} className="text-primary" />
                <span>{t('memberRole')} · {t(preview.role)}</span>
              </p>
              {preview.alreadyMember && (
                <p className="mt-2 text-xs text-primary">{t('joinWorkspaceAlreadyMember')}</p>
              )}
            </div>
            <div className="flex flex-wrap gap-2.5 pt-1">
              <button
                type="button"
                disabled={busy}
                onClick={() => void join()}
                className="rounded-xl bg-primary px-4 py-2.5 text-xs font-bold text-on-primary shadow-xs hover:brightness-105 disabled:opacity-50"
              >
                {preview.alreadyMember ? t('joinWorkspaceOpen') : t('joinWorkspaceAction')}
              </button>
            </div>
          </div>
        ) : error === 'loadFailed' ? (
          <button
            type="button"
            disabled={busy}
            onClick={() => { setError(null); setAttempt((value) => value + 1); }}
            className="inline-flex items-center gap-1.5 text-xs font-semibold text-primary underline"
          >
            <RefreshCw size={14} />
            <span>{t('inviteRetry')}</span>
          </button>
        ) : !error && (
          <p role="status" className="py-4 text-sm text-on-surface-variant">{t('loading')}</p>
        )}

        <div className="flex flex-wrap items-center justify-between gap-4 border-t border-outline-variant/30 pt-4 text-xs font-semibold">
          <button type="button" disabled={busy} onClick={onBack} className="inline-flex items-center gap-1.5 text-on-surface-variant hover:text-primary transition-colors">
            <ArrowLeft size={14} />
            <span>{t('inviteBackDashboard')}</span>
          </button>
          <button type="button" disabled={busy} onClick={() => void switchAccount()} className="text-primary hover:underline">
            {t('inviteSwitchAccount')}
          </button>
        </div>
      </section>
    </main>
  );
}
