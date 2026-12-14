import { useEffect, useState } from 'react';
import { LogOut, Monitor, RefreshCw, Smartphone } from 'lucide-react';
import { api } from '../../app/api';
import { usePreferences } from '../../app/Preferences';

type Session = {
  id: string;
  current: boolean;
  createdAt: string;
  lastUsedAt: string | null;
  expiresAt: string;
  deviceLabel: string | null;
  ipAddress: string | null;
};

function isMobileDevice(deviceLabel: string | null): boolean {
  return Boolean(deviceLabel && /iPhone|Android|Mobile/i.test(deviceLabel));
}

export function SessionSettings() {
  const { locale, t } = usePreferences();
  const [sessions, setSessions] = useState<Session[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<'load' | 'save' | null>(null);
  const [message, setMessage] = useState(false);
  const [revision, setRevision] = useState(0);
  const date = new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeStyle: 'short' });

  useEffect(() => {
    let active = true;
    void api<{ items: Session[] }>('/auth/sessions')
      .then(({ items }) => {
        if (active) {
          setSessions(items);
          setError(null);
        }
      })
      .catch(() => {
        if (active) setError('load');
      })
      .finally(() => {
        if (active) setRefreshing(false);
      });
    return () => {
      active = false;
    };
  }, [revision]);

  function refresh() {
    setRefreshing(true);
    setError(null);
    setMessage(false);
    setRevision((value) => value + 1);
  }

  async function revoke(id?: string) {
    setBusy(true);
    setError(null);
    setMessage(false);
    try {
      await api(id ? `/auth/sessions/${id}` : '/auth/sessions', { method: 'DELETE' });
      setSessions((items) => items?.filter((item) => (id ? item.id !== id : item.current)) ?? []);
      setMessage(true);
    } catch {
      setError('save');
    } finally {
      setBusy(false);
    }
  }

  const others = sessions?.filter((item) => !item.current) ?? [];

  return (
    <section aria-labelledby="active-session-title" className="border-t border-outline-variant/30 pt-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h3 id="active-session-title" className="text-sm font-bold text-on-surface">
          {t('sessionSettingsTitle')}
        </h3>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={busy || refreshing}
            onClick={refresh}
            className="inline-flex items-center gap-1.5 rounded-xl border border-outline-variant/30 bg-surface-container-low/50 px-3 py-1.5 text-xs font-semibold text-on-surface hover:border-outline-variant/60 hover:bg-surface-container transition-colors disabled:opacity-50"
          >
            <RefreshCw size={13} className={refreshing ? 'animate-spin' : undefined} aria-hidden="true" />
            <span>{t('sessionRefresh')}</span>
          </button>
          {others.length > 0 && (
            <button
              type="button"
              disabled={busy || refreshing}
              onClick={() => void revoke()}
              className="inline-flex items-center gap-1.5 rounded-xl border border-error/30 bg-error/5 px-3 py-1.5 text-xs font-semibold text-error hover:bg-error/10 transition-colors disabled:opacity-50"
            >
              <LogOut size={13} aria-hidden="true" />
              <span>{t('sessionRevokeOthers')}</span>
            </button>
          )}
        </div>
      </div>

      {error && (
        <p
          role="alert"
          className="mt-3 flex flex-wrap items-center gap-2 rounded-xl border border-error/30 bg-error/10 px-3.5 py-2.5 text-xs font-medium text-error"
        >
          <span>{t(error === 'load' ? 'loadFailed' : 'saveFailed')}</span>
          <button type="button" onClick={refresh} className="font-semibold underline hover:opacity-80">
            {t('retry')}
          </button>
        </p>
      )}
      {message && (
        <p
          role="status"
          className="mt-3 rounded-xl border border-primary/25 bg-primary/10 px-3.5 py-2.5 text-xs font-medium text-primary"
        >
          {t('sessionRevoked')}
        </p>
      )}
      {!sessions && !error && (
        <p role="status" className="mt-3 text-sm text-on-surface-variant">
          {t('loading')}
        </p>
      )}

      {sessions && (
        <ul className="mt-4 flex flex-col gap-2.5">
          {sessions.map((item) => {
            const DeviceIcon = isMobileDevice(item.deviceLabel) ? Smartphone : Monitor;
            const deviceName = item.deviceLabel || t('sessionDeviceUnknown');

            return (
              <li
                key={item.id}
                data-current={item.current ? 'true' : 'false'}
                className="flex flex-wrap items-start justify-between gap-3 rounded-xl border border-outline-variant/30 bg-surface-container-low/50 p-4 transition-colors"
              >
                <div className="flex min-w-0 flex-1 items-start gap-3">
                  <span
                    aria-hidden="true"
                    className={`mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border ${
                      item.current
                        ? 'border-primary/25 bg-primary/10 text-primary'
                        : 'border-outline-variant/30 bg-surface-container text-on-surface-variant'
                    }`}
                  >
                    <DeviceIcon size={17} />
                  </span>
                  <div className="min-w-0 flex-1 space-y-1.5">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="truncate text-sm font-semibold text-on-surface">{deviceName}</span>
                      <span
                        className={`inline-flex items-center rounded-full px-2.5 py-0.5 text-[11px] font-semibold ${
                          item.current
                            ? 'border border-primary/25 bg-primary/10 text-primary'
                            : 'border border-outline-variant/30 bg-surface-container text-on-surface-variant'
                        }`}
                      >
                        {t(item.current ? 'sessionCurrent' : 'sessionOther')}
                      </span>
                    </div>
                    <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-on-surface-variant">
                      {item.ipAddress && (
                        <span>
                          {t('sessionIp')}: <span className="font-mono text-on-surface/90">{item.ipAddress}</span>
                        </span>
                      )}
                      <span>
                        {t('sessionCreated')}{' '}
                        <time dateTime={item.createdAt}>{date.format(new Date(item.createdAt))}</time>
                      </span>
                      {item.lastUsedAt && (
                        <span>
                          {t('sessionLastUsed')}{' '}
                          <time dateTime={item.lastUsedAt}>{date.format(new Date(item.lastUsedAt))}</time>
                        </span>
                      )}
                      <span>
                        {t('sessionExpiresAt')}{' '}
                        <time dateTime={item.expiresAt}>{date.format(new Date(item.expiresAt))}</time>
                      </span>
                    </div>
                  </div>
                </div>
                {!item.current && (
                  <button
                    type="button"
                    disabled={busy || refreshing}
                    onClick={() => void revoke(item.id)}
                    className="inline-flex shrink-0 items-center gap-1.5 rounded-lg border border-outline-variant/30 px-3 py-1.5 text-xs font-semibold text-error hover:border-error/30 hover:bg-error/10 transition-colors disabled:opacity-50"
                  >
                    <LogOut size={13} aria-hidden="true" />
                    <span>{t('sessionRevoke')}</span>
                  </button>
                )}
              </li>
            );
          })}
        </ul>
      )}

      {sessions?.some((item) => item.current) && !others.length && (
        <p className="mt-3 text-xs text-on-surface-variant">{t('sessionNoOthers')}</p>
      )}
    </section>
  );
}
