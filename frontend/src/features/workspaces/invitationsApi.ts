import { api } from '../../app/api';

export type SentInvitation = {
  id: string;
  email: string;
  role: 'editor' | 'viewer';
  status: 'pending' | 'accepted' | 'declined' | 'expired' | 'revoked';
  expiresAt: string;
};

export type InvitationPreview = {
  workspace: { id: string; name: string };
  role: 'owner' | 'editor' | 'viewer';
  accepted: boolean;
};

export type WorkspaceJoinLink = {
  id: string;
  token: string;
  role: 'editor' | 'viewer';
  expiresAt: string;
  createdAt: string;
};

export type JoinLinkPreview = {
  workspace: { id: string; name: string };
  role: 'owner' | 'editor' | 'viewer';
  alreadyMember: boolean;
};

export function invitationUrl(token: string) {
  const url = new URL(window.location.href);
  url.hash = `/invite/${token}`;
  return url.href;
}

export function joinLinkUrl(token: string) {
  const url = new URL(window.location.href);
  url.hash = `/join/${token}`;
  return url.href;
}

export function getInvitationToken() {
  return window.location.hash.match(/^#\/invite\/([A-Za-z0-9_-]{43})$/)?.[1] ?? null;
}

export function getJoinToken() {
  return window.location.hash.match(/^#\/join\/([A-Za-z0-9_-]{43})$/)?.[1] ?? null;
}

export function extractPasteLinkTarget(raw: string): { kind: 'join' | 'invite' | 'raw'; token: string } | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const joinMatch = trimmed.match(/\/join\/([A-Za-z0-9_-]{43})(?:$|[/?#&])/);
  if (joinMatch?.[1]) return { kind: 'join', token: joinMatch[1] };
  const inviteMatch = trimmed.match(/\/invite\/([A-Za-z0-9_-]{43})(?:$|[/?#&])/);
  if (inviteMatch?.[1]) return { kind: 'invite', token: inviteMatch[1] };
  if (/^[A-Za-z0-9_-]{43}$/.test(trimmed)) return { kind: 'raw', token: trimmed };
  return null;
}

export function listSentInvitations(workspaceId: string, page: number) {
  return api<{ items: SentInvitation[]; nextPage: number | null }>(`/workspaces/${workspaceId}/invitations?page=${page}`);
}

export function createInvitationLink(workspaceId: string, email: string, role: SentInvitation['role']) {
  return api<{ token: string }>(`/workspaces/${workspaceId}/invitations/links`, {
    method: 'POST', body: JSON.stringify({ email, role }),
  });
}

export function renewInvitationLink(workspaceId: string, id: string) {
  return api<{ token: string }>(`/workspaces/${workspaceId}/invitations/${id}/renew`, { method: 'POST' });
}

export function revokeInvitation(workspaceId: string, id: string) {
  return api<void>(`/workspaces/${workspaceId}/invitations/${id}`, { method: 'DELETE' });
}

export function requestInvitationLink(token: string, action: 'preview' | 'accept' | 'decline') {
  return api<InvitationPreview>(`/invitations/links/${action}`, { method: 'POST', body: JSON.stringify({ token }) });
}

export function getWorkspaceJoinLink(workspaceId: string) {
  return api<{ link: WorkspaceJoinLink | null }>(`/workspaces/${workspaceId}/join-link`);
}

export function createWorkspaceJoinLink(workspaceId: string, role: 'editor' | 'viewer') {
  return api<WorkspaceJoinLink>(`/workspaces/${workspaceId}/join-link`, {
    method: 'POST', body: JSON.stringify({ role }),
  });
}

export function revokeWorkspaceJoinLink(workspaceId: string) {
  return api<void>(`/workspaces/${workspaceId}/join-link`, { method: 'DELETE' });
}

export function requestJoinLink(token: string, action: 'preview' | 'join') {
  return api<JoinLinkPreview>(`/join-links/${action}`, { method: 'POST', body: JSON.stringify({ token }) });
}
