import { useEffect, useRef, useState } from 'react';
import { Copy, Crown, Link2, LockKeyhole, RefreshCw, Trash2, Users, X } from 'lucide-react';
import { api, ApiError } from '../../app/api';
import type { Workspace } from '../../app/api';
import { usePreferences } from '../../app/Preferences';
import { listAllMembers } from '../tasks/api';
import type { WorkspaceMember } from '../tasks/api';
import {
  createInvitationLink,
  createWorkspaceJoinLink,
  getWorkspaceJoinLink,
  invitationUrl,
  joinLinkUrl,
  listSentInvitations,
  renewInvitationLink,
  revokeInvitation,
  revokeWorkspaceJoinLink,
} from './invitationsApi';
import type { SentInvitation, WorkspaceJoinLink } from './invitationsApi';

const invitationStatus = {
  pending: 'invitePending', accepted: 'inviteAccepted', declined: 'inviteDeclined', expired: 'inviteExpired', revoked: 'inviteRevoked',
} as const;

type Props = {
  workspace: Workspace;
  currentUserId: string;
  onClose: () => void;
  onMembersChanged: () => void;
  onOwnershipTransferred?: (newOwnerId: string) => void;
};

export function WorkspaceShareDialog({ workspace, currentUserId, onClose, onMembersChanged, onOwnershipTransferred }: Props) {
  const { locale, t } = usePreferences();
  const isOwner = workspace.role === 'owner';
  const [members, setMembers] = useState<WorkspaceMember[]>([]);
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [confirmRemoveId, setConfirmRemoveId] = useState<string | null>(null);
  const [confirmTransferId, setConfirmTransferId] = useState<string | null>(null);
  const [email, setEmail] = useState('');
  const [inviteRole, setInviteRole] = useState<'editor' | 'viewer'>('editor');
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const [share, setShare] = useState<{ url: string; email: string } | null>(null);
  const [sentPage, setSentPage] = useState(1);
  const [sentRevision, setSentRevision] = useState(0);
  const [sentResult, setSentResult] = useState<{ items: SentInvitation[]; nextPage: number | null } | null>(null);
  const [sentError, setSentError] = useState(false);
  const [joinLink, setJoinLink] = useState<WorkspaceJoinLink | null>(null);
  const [joinLinkLoading, setJoinLinkLoading] = useState(isOwner);
  const [joinLinkRole, setJoinLinkRole] = useState<'editor' | 'viewer'>('editor');
  const [showProjectUrl, setShowProjectUrl] = useState(false);
  const dialogRef = useRef<HTMLDialogElement>(null);
  const emailInputRef = useRef<HTMLInputElement>(null);
  const shareResultRef = useRef<HTMLHeadingElement>(null);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (dialog && !dialog.open) dialog.showModal();
    emailInputRef.current?.focus();
  }, []);

  useEffect(() => { if (share) shareResultRef.current?.focus(); }, [share]);

  useEffect(() => {
    let active = true;
    void listAllMembers(workspace.id)
      .then((items) => { if (active) setMembers(items); })
      .catch(() => { if (active) setError(t('membersLoadFailed')); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [workspace.id, t]);

  useEffect(() => {
    if (!isOwner) return;
    let active = true;
    void listSentInvitations(workspace.id, sentPage)
      .then((result) => { if (active) { setSentResult(result); setSentError(false); } })
      .catch(() => { if (active) setSentError(true); });
    return () => { active = false; };
  }, [isOwner, workspace.id, sentPage, sentRevision]);

  useEffect(() => {
    if (!isOwner) return;
    let active = true;
    void getWorkspaceJoinLink(workspace.id)
      .then(({ link }) => {
        if (!active) return;
        setJoinLink(link);
        if (link) setJoinLinkRole(link.role);
      })
      .catch(() => {
        if (active) setJoinLink(null);
      })
      .finally(() => {
        if (active) setJoinLinkLoading(false);
      });
    return () => { active = false; };
  }, [isOwner, workspace.id]);

  async function changeRole(member: WorkspaceMember, role: 'editor' | 'viewer') {
    if (member.role === role) return;
    setBusyId(member.id);
    setError('');
    setMessage('');
    try {
      await api(`/workspaces/${workspace.id}/members/${member.id}`, {
        method: 'PATCH', body: JSON.stringify({ role }),
      });
      setMembers((items) => items.map((item) => item.id === member.id ? { ...item, role } : item));
      setMessage(t('memberRoleUpdated'));
      onMembersChanged();
    } catch {
      setError(t('membersActionFailed'));
    } finally {
      setBusyId(null);
    }
  }

  async function removeMember(memberId: string) {
    setBusyId(memberId);
    setError('');
    setMessage('');
    try {
      await api(`/workspaces/${workspace.id}/members/${memberId}`, { method: 'DELETE' });
      setMembers((items) => items.filter((item) => item.id !== memberId));
      setConfirmRemoveId(null);
      setMessage(t('memberRemoved'));
      onMembersChanged();
    } catch {
      setError(t('membersActionFailed'));
    } finally {
      setBusyId(null);
    }
  }

  async function transferOwnership(memberId: string) {
    setBusyId(memberId);
    setError('');
    setMessage('');
    try {
      await api(`/workspaces/${workspace.id}/transfer-ownership`, {
        method: 'POST',
        body: JSON.stringify({ targetUserId: memberId }),
      });
      setMembers((items) =>
        items.map((item) => {
          if (item.id === memberId) return { ...item, role: 'owner' };
          if (item.id === currentUserId) return { ...item, role: 'editor' };
          return item;
        }),
      );
      setConfirmTransferId(null);
      setMessage(t('ownershipTransferred'));
      onMembersChanged();
      onOwnershipTransferred?.(memberId);
    } catch {
      setError(t('membersActionFailed'));
    } finally {
      setBusyId(null);
    }
  }

  async function inviteMember(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!email.trim()) return;
    await manageInvite('invite', async () => {
      const { token } = await createInvitationLink(workspace.id, email.trim(), inviteRole);
      setEmail('');
      setSentPage(1);
      setShare({ url: invitationUrl(token), email: email.trim() });
    });
  }

  async function manageInvite(id: string, action: () => Promise<void>) {
    setBusyId(id);
    setError('');
    setMessage('');
    setShare(null);
    try {
      await action();
    } catch (cause) {
      setError(t(cause instanceof ApiError && cause.status === 409 ? 'inviteConflict' : 'membersActionFailed'));
    } finally {
      setSentRevision((value) => value + 1);
      setBusyId(null);
    }
  }

  async function copyInvitation() {
    if (!share) return;
    try {
      await navigator.clipboard.writeText(share.url);
      setMessage(t('inviteLinkCopied'));
    } catch { setError(t('membersActionFailed')); }
  }

  async function createOrRotateGroupLink() {
    setBusyId('join-link');
    setError('');
    setMessage('');
    try {
      const created = await createWorkspaceJoinLink(workspace.id, joinLinkRole);
      setJoinLink(created);
      try {
        await navigator.clipboard.writeText(joinLinkUrl(created.token));
        setMessage(t('joinLinkCopied'));
      } catch {
        // Clipboard permission is optional; the link is visible in the input.
      }
    } catch {
      setError(t('membersActionFailed'));
    } finally {
      setBusyId(null);
    }
  }

  async function copyGroupJoinLink() {
    if (!joinLink) return;
    try {
      await navigator.clipboard.writeText(joinLinkUrl(joinLink.token));
      setMessage(t('joinLinkCopied'));
    } catch {
      setError(t('membersActionFailed'));
    }
  }

  async function revokeGroupJoinLink() {
    setBusyId('join-link-revoke');
    setError('');
    setMessage('');
    try {
      await revokeWorkspaceJoinLink(workspace.id);
      setJoinLink(null);
      setMessage(t('joinLinkRevoked'));
    } catch {
      setError(t('membersActionFailed'));
    } finally {
      setBusyId(null);
    }
  }

  const projectUrl = new URL(window.location.href);
  projectUrl.hash = `/workspaces/${workspace.id}`;

  async function copyProjectLink() {
    try {
      await navigator.clipboard.writeText(projectUrl.href);
      setMessage(t('workspaceLinkCopied'));
    } catch {
      setShowProjectUrl(true);
    }
  }

  function closeDialog() {
    dialogRef.current?.close();
    onClose();
  }

  return (
    <dialog ref={dialogRef} aria-labelledby="workspace-members-title" onCancel={(event) => { event.preventDefault(); closeDialog(); }} className="m-auto max-h-[85dvh] w-[calc(100%_-_2rem)] max-w-xl overflow-y-auto rounded-2xl border border-outline-variant/60 bg-surface-container-high p-5 text-on-surface shadow-2xl backdrop:bg-black/65 md:p-6">
        <div className="flex items-start justify-between gap-4">
          <div>
            <h2 id="workspace-members-title" className="text-xl font-semibold">{t('shareWorkspaceTitle')}</h2>
            <p className="mt-1 break-words text-sm text-on-surface-variant">{workspace.name}</p>
          </div>
          <button type="button" onClick={closeDialog} aria-label={t('dashboardClose')} className="grid size-9 shrink-0 place-items-center rounded-lg text-on-surface-variant hover:bg-surface-container"><X size={18} aria-hidden="true" /></button>
        </div>

        {isOwner && (
          <section className="mt-5 border-t border-outline-variant/40 pt-4" aria-labelledby="group-join-link-title">
            <div className="flex items-start gap-2.5">
              <Users size={16} aria-hidden="true" className="mt-0.5 shrink-0 text-primary" />
              <div className="min-w-0 flex-1">
                <h3 id="group-join-link-title" className="text-sm font-semibold">{t('joinLinkTitle')}</h3>
                <p className="mt-1 text-xs text-on-surface-variant">{t('joinLinkHint')}</p>
              </div>
            </div>
            {joinLinkLoading ? (
              <p role="status" className="mt-3 text-xs text-on-surface-variant">{t('loading')}</p>
            ) : joinLink ? (
              <div className="mt-3 space-y-2.5 rounded-xl border border-primary/30 bg-primary/5 p-3">
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-on-surface-variant">
                  <span className="font-semibold text-on-surface">
                    {t('memberRole')}: {t(joinLink.role)}
                  </span>
                  <span>
                    {t('joinLinkExpires')}: <time dateTime={joinLink.expiresAt}>{new Date(joinLink.expiresAt).toLocaleDateString(locale)}</time>
                  </span>
                </div>
                <input
                  readOnly
                  value={joinLinkUrl(joinLink.token)}
                  aria-label={t('joinLinkTitle')}
                  onFocus={(event) => event.currentTarget.select()}
                  className="w-full rounded-lg border border-outline-variant bg-surface px-2.5 py-1.5 text-xs font-mono"
                />
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    disabled={busyId !== null}
                    onClick={() => void copyGroupJoinLink()}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-primary px-3 py-1.5 text-xs font-bold text-on-primary hover:brightness-105 disabled:opacity-50"
                  >
                    <Copy size={13} aria-hidden="true" />
                    {t('joinLinkCopy')}
                  </button>
                  <select
                    aria-label={`${t('joinLinkTitle')} · ${t('memberRole')}`}
                    value={joinLinkRole}
                    disabled={busyId !== null}
                    onChange={(event) => setJoinLinkRole(event.target.value as 'editor' | 'viewer')}
                    className="rounded-lg border border-outline-variant/60 bg-surface-container-high px-2 py-1.5 text-xs"
                  >
                    <option value="editor">{t('editor')}</option>
                    <option value="viewer">{t('viewer')}</option>
                  </select>
                  <button
                    type="button"
                    disabled={busyId !== null}
                    onClick={() => void createOrRotateGroupLink()}
                    className="inline-flex items-center gap-1 rounded-lg border border-outline-variant/60 bg-surface-container px-2.5 py-1.5 text-xs font-semibold hover:border-primary/50 disabled:opacity-50"
                  >
                    <RefreshCw size={12} aria-hidden="true" />
                    {t('joinLinkRotate')}
                  </button>
                  <button
                    type="button"
                    disabled={busyId !== null}
                    onClick={() => void revokeGroupJoinLink()}
                    className="ml-auto inline-flex items-center gap-1 rounded-lg px-2.5 py-1.5 text-xs font-semibold text-error hover:bg-error/10 disabled:opacity-50"
                  >
                    <Trash2 size={12} aria-hidden="true" />
                    {t('joinLinkRevoke')}
                  </button>
                </div>
              </div>
            ) : (
              <div className="mt-3 flex flex-wrap items-center gap-2 rounded-xl border border-outline-variant/45 bg-surface-container p-3">
                <p className="w-full text-xs text-on-surface-variant">{t('joinLinkInactive')}</p>
                <select
                  aria-label={`${t('joinLinkTitle')} · ${t('memberRole')}`}
                  value={joinLinkRole}
                  disabled={busyId !== null}
                  onChange={(event) => setJoinLinkRole(event.target.value as 'editor' | 'viewer')}
                  className="rounded-lg border border-outline-variant/60 bg-surface-container-high px-2.5 py-1.5 text-xs"
                >
                  <option value="editor">{t('editor')}</option>
                  <option value="viewer">{t('viewer')}</option>
                </select>
                <button
                  type="button"
                  disabled={busyId !== null}
                  onClick={() => void createOrRotateGroupLink()}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-primary px-3.5 py-1.5 text-xs font-bold text-on-primary hover:brightness-105 disabled:opacity-50"
                >
                  <Link2 size={13} aria-hidden="true" />
                  {t('joinLinkCreate')}
                </button>
              </div>
            )}
          </section>
        )}

        {isOwner ? <form onSubmit={(event) => void inviteMember(event)} className="mt-5 border-t border-outline-variant/40 pt-4">
          <label htmlFor="invite-member-email" className="block text-sm font-semibold">{t('inviteMember')}</label>
          <div className="mt-2 grid grid-cols-2 gap-2 sm:grid-cols-[minmax(0,1fr)_auto_auto]">
            <input ref={emailInputRef} id="invite-member-email" type="email" required maxLength={254} autoComplete="email" value={email} onChange={(event) => setEmail(event.target.value)} placeholder="name@example.com" className="col-span-2 w-full min-w-0 rounded-lg border border-outline-variant/60 bg-surface-container px-3 py-2 text-sm sm:col-span-1" />
            <select aria-label={t('memberRole')} value={inviteRole} onChange={(event) => setInviteRole(event.target.value as 'editor' | 'viewer')} className="rounded-lg border border-outline-variant/60 bg-surface-container-high px-2 text-sm">
              <option value="editor">{t('editor')}</option><option value="viewer">{t('viewer')}</option>
            </select>
            <button type="submit" disabled={busyId !== null} className="rounded-lg bg-primary px-4 py-2 text-sm font-bold text-on-primary disabled:opacity-50">{t('createInviteLink')}</button>
          </div>
          <p className="mt-2 text-xs text-on-surface-variant">{t('shareRoleHint')}</p>
        </form> : <p className="mt-4 text-sm text-on-surface-variant">{t('shareOwnerOnly')}</p>}

        {isOwner && share && <div className="mt-3 space-y-2 rounded-xl border border-primary/30 bg-primary/5 p-3">
          <h3 ref={shareResultRef} tabIndex={-1} className="text-sm font-semibold">{t('createdInvitationTitle')}</h3>
          <p className="text-sm">{t('inviteShareHint')} <strong className="break-all">{share.email}</strong></p>
          <input readOnly value={share.url} aria-label={t('copyInviteLink')} onFocus={(event) => event.currentTarget.select()} className="w-full rounded-lg border border-outline-variant bg-surface px-2 py-1 text-sm" />
          <div className="flex flex-wrap gap-3 text-sm font-semibold text-primary">
            <a className="underline" href={`mailto:${encodeURIComponent(share.email).replace('%40', '@')}?subject=${encodeURIComponent(`${t('inviteInboxTitle')} · ${workspace.name}`)}&body=${encodeURIComponent(share.url)}`}>{t('inviteOpenEmail')}</a>
            <button type="button" onClick={() => void copyInvitation()} className="underline">{t('copyInviteLink')}</button>
          </div>
        </div>}

        <section className="mt-5 border-t border-outline-variant/40 pt-4" aria-labelledby="workspace-access-title">
          <h3 id="workspace-access-title" className="text-sm font-semibold">{t('workspaceAccess')}</h3>
          {loading ? <p role="status" className="mt-3 text-sm text-on-surface-variant">{t('loading')}</p> : null}
          {!loading && members.length === 0 ? <p className="mt-3 text-sm text-on-surface-variant">{t('membersEmpty')}</p> : null}
          <ul className="mt-2 space-y-2">
            {members.map((member) => (
              <li key={member.id} className="flex flex-wrap items-center gap-2 rounded-xl border border-outline-variant/40 bg-surface-container p-3">
                <div className="w-full min-w-0 sm:w-auto sm:flex-1">
                  <p className="truncate text-sm font-semibold">{member.displayName}</p>
                  {isOwner && <p className="truncate text-xs text-on-surface-variant">{member.email}</p>}
                </div>
                {!isOwner || member.id === currentUserId || member.role === 'owner' ? (
                  <span className="text-xs text-on-surface-variant">{t(member.role)}</span>
                ) : (
                  <>
                    <select aria-label={`${t('memberRole')}: ${member.displayName}`} value={member.role} disabled={busyId !== null} onChange={(event) => void changeRole(member, event.target.value as 'editor' | 'viewer')} className="rounded-lg border border-outline-variant/60 bg-surface-container-high px-2 py-1.5 text-xs">
                      <option value="editor">{t('editor')}</option><option value="viewer">{t('viewer')}</option>
                    </select>
                    {confirmRemoveId === member.id ? (
                      <span className="flex items-center gap-1">
                        <button type="button" disabled={busyId !== null} onClick={() => void removeMember(member.id)} className="rounded-lg bg-error/20 px-2 py-1.5 text-xs font-bold text-error">{t('confirmRemoveMember')}</button>
                        <button type="button" onClick={() => setConfirmRemoveId(null)} className="rounded-lg px-2 py-1.5 text-xs">{t('cancel')}</button>
                      </span>
                    ) : confirmTransferId === member.id ? (
                      <div className="mt-1 flex w-full flex-col gap-2 rounded-lg border border-outline-variant/50 bg-surface-container-high p-2.5 text-xs text-on-surface">
                        <p className="text-on-surface-variant">{t('transferOwnershipHint')}</p>
                        <div className="flex flex-wrap items-center gap-2">
                          <button type="button" disabled={busyId !== null} onClick={() => void transferOwnership(member.id)} className="cc-badge-warn inline-flex items-center gap-1 rounded-lg border px-2.5 py-1.5 font-semibold transition-opacity hover:opacity-90 disabled:opacity-50">
                            <Crown size={13} aria-hidden="true" />
                            {t('confirmTransferOwnership')}
                          </button>
                          <button type="button" disabled={busyId !== null} onClick={() => setConfirmTransferId(null)} className="rounded-lg px-2.5 py-1.5 text-on-surface-variant hover:bg-surface-container disabled:opacity-50">{t('cancel')}</button>
                        </div>
                      </div>
                    ) : (
                      <>
                        <button type="button" disabled={busyId !== null} onClick={() => { setConfirmRemoveId(null); setConfirmTransferId(member.id); }} className="cc-badge-warn inline-flex items-center gap-1 rounded-lg border px-2 py-1.5 text-xs font-medium transition-opacity hover:opacity-90 disabled:opacity-50">
                          <Crown size={13} aria-hidden="true" />
                          {t('transferOwnership')}
                        </button>
                        <button type="button" disabled={busyId !== null} onClick={() => { setConfirmTransferId(null); setConfirmRemoveId(member.id); }} className="rounded-lg px-2 py-1.5 text-xs text-error hover:bg-error/10 disabled:opacity-50">{t('removeMember')}</button>
                      </>
                    )}
                  </>
                )}
              </li>
            ))}
          </ul>
        </section>

        {isOwner && <section className="mt-5 border-t border-outline-variant/40 pt-4" aria-labelledby="sent-invitations-title">
          <h3 id="sent-invitations-title" className="text-sm font-semibold">{t('sentInvitations')}</h3>
          {sentError ? (
            <p role="alert" className="mt-2 text-sm text-error">{t('loadFailed')} <button type="button" className="underline" onClick={() => setSentRevision((value) => value + 1)}>{t('inviteRetry')}</button></p>
          ) : !sentResult ? <p role="status" className="mt-2 text-sm">{t('loading')}</p> : (
            <>
              {sentResult.items.length === 0 && <p className="mt-2 text-sm text-on-surface-variant">{t('noSentInvitations')}</p>}
              <ul className="mt-2 space-y-2">
                {(() => {
                  const activeEmails = new Set([
                    ...members.map((m) => m.email.toLowerCase()),
                    ...sentResult.items.filter((i) => i.status === 'pending').map((i) => i.email.toLowerCase()),
                  ]);
                  return sentResult.items.map((item) => {
                    const canRenew =
                      item.status === 'pending' ||
                      (item.status === 'expired' && !activeEmails.has(item.email.toLowerCase()));
                    return (
                      <li key={item.id} className="rounded-xl border border-outline-variant/40 bg-surface-container p-3 text-sm">
                        <p className="break-all font-semibold">{item.email}</p>
                        <p className="text-xs text-on-surface-variant">
                          {t(item.role)} · {t(invitationStatus[item.status])} · <time dateTime={item.expiresAt}>{new Date(item.expiresAt).toLocaleDateString(locale)}</time>
                        </p>
                        <div className="mt-2 flex flex-wrap gap-3 text-xs">
                          {canRenew && <button type="button" disabled={busyId !== null} className="text-primary underline" onClick={() => void manageInvite(item.id, async () => {
                            const result = await renewInvitationLink(workspace.id, item.id);
                            setSentPage(1);
                            setShare({ url: invitationUrl(result.token), email: item.email });
                          })}>{t('inviteRenew')}</button>}
                          {item.status === 'pending' && <button type="button" disabled={busyId !== null} className="text-error underline" onClick={() => void manageInvite(item.id, () => revokeInvitation(workspace.id, item.id))}>{t('inviteRevoke')}</button>}
                        </div>
                      </li>
                    );
                  });
                })()}
              </ul>
              <div className="mt-2 flex gap-4 text-xs">
                {sentPage > 1 && <button type="button" className="underline" onClick={() => { setSentResult(null); setSentPage(sentPage - 1); }}>{t('dashboardPrevious')}</button>}
                {sentResult.nextPage && <button type="button" className="underline" onClick={() => { setSentResult(null); setSentPage(sentPage + 1); }}>{t('dashboardNext')}</button>}
              </div>
            </>
          )}
        </section>}

        <section className="mt-5 flex flex-wrap items-start gap-3 border-t border-outline-variant/40 pt-4" aria-labelledby="project-link-title">
          <LockKeyhole size={17} aria-hidden="true" className="mt-0.5 shrink-0 text-on-surface-variant" />
          <div className="min-w-40 flex-1">
            <h3 id="project-link-title" className="text-sm font-semibold">{t('workspaceLinkTitle')}</h3>
            <p className="mt-1 text-xs text-on-surface-variant">{t('workspaceLinkHint')}</p>
          </div>
          <button type="button" onClick={() => void copyProjectLink()} className="inline-flex min-h-9 items-center gap-1.5 rounded-lg border border-outline-variant px-2.5 text-xs font-semibold hover:bg-surface-container"><Link2 size={15} aria-hidden="true" />{t('copyWorkspaceLink')}</button>
          {showProjectUrl && <input readOnly value={projectUrl.href} aria-label={t('workspaceLinkTitle')} onFocus={(event) => event.currentTarget.select()} className="w-full rounded-lg border border-outline-variant bg-surface px-2 py-1 text-sm" />}
        </section>
        {error ? <p role="alert" className="mt-4 text-sm text-error">{error}</p> : null}
        {message ? <p role="status" className="mt-4 text-sm text-primary">{message}</p> : null}
    </dialog>
  );
}
