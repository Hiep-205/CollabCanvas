import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import dotenv from 'dotenv';
import pg from 'pg';

dotenv.config({ quiet: true });
const databaseUrl = new URL(process.env.DATABASE_URL);
if (databaseUrl.pathname !== '/collabcanvas') throw new Error('Expected the local collabcanvas URL');
databaseUrl.pathname = '/collabcanvas_test';
const testUrl = databaseUrl.toString();
const port = '3102';
const origin = 'http://localhost:5173';
const base = `http://127.0.0.1:${port}/api`;
const emails = [0, 1, 2, 3, 4].map(() => `workspace-${randomUUID()}@example.test`);
const password = 'Long-test-password-123!';
const server = spawn(process.execPath, ['dist/main.js'], {
  cwd: process.cwd(),
  env: { ...process.env, DATABASE_URL: testUrl, PORT: port, FRONTEND_ORIGIN: origin },
  stdio: ['ignore', 'pipe', 'pipe'],
});
let output = '';
server.stdout.on('data', (chunk) => { output += chunk; });
server.stderr.on('data', (chunk) => { output += chunk; });

async function ready() {
  for (let attempt = 0; attempt < 50; attempt += 1) {
    if (server.exitCode !== null) throw new Error(`API exited: ${output.slice(-1000)}`);
    try {
      const response = await fetch(`${base}/health`);
      if (response.ok) return;
    } catch { /* Startup still in progress. */ }
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error(`API did not start: ${output.slice(-1000)}`);
}

async function register(email) {
  const response = await fetch(`${base}/auth/register`, {
    method: 'POST',
    headers: { origin, 'content-type': 'application/json' },
    body: JSON.stringify({ email, password, displayName: 'Workspace Tester' }),
  });
  assert.equal(response.status, 201);
  return response.headers.get('set-cookie')?.split(';')[0];
}

async function createWorkspace(cookie, body, requestOrigin = origin) {
  return fetch(`${base}/workspaces`, {
    method: 'POST',
    headers: { origin: requestOrigin, cookie, 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
}

async function invite(cookie, workspaceId, email, role) {
  return fetch(`${base}/workspaces/${workspaceId}/invitations`, {
    method: 'POST',
    headers: { origin, cookie, 'content-type': 'application/json' },
    body: JSON.stringify({ email, role }),
  });
}

async function respond(cookie, invitationId, action) {
  return fetch(`${base}/invitations/${invitationId}/${action}`, {
    method: 'POST',
    headers: { origin, cookie },
  });
}

async function inboxItems(cookie) {
  const response = await fetch(`${base}/invitations`, { headers: { cookie } });
  assert.equal(response.status, 200);
  return (await response.json()).items;
}

const client = new pg.Client({ connectionString: testUrl });
let connected = false;
let workspaceId;
let transferWorkspaceId;
try {
  await ready();
  await client.connect();
  connected = true;
  assert.equal((await fetch(`${base}/workspaces`)).status, 401);
  assert.equal((await fetch(`${base}/invitations`)).status, 401);
  const ownerCookie = await register(emails[0]);
  const outsiderCookie = await register(emails[1]);
  const viewerCookie = await register(emails[2]);
  const expiringCookie = await register(emails[3]);
  assert.equal((await createWorkspace(ownerCookie, { name: '   ' })).status, 400);
  assert.equal((await createWorkspace(ownerCookie, { name: 'Secret', description: 'Private' }, 'http://evil.example')).status, 403);

  const created = await createWorkspace(ownerCookie, { name: '  Demo project  ', description: '  Notes  ' });
  assert.equal(created.status, 201);
  const workspace = await created.json();
  workspaceId = workspace.id;
  assert.equal(workspace.name, 'Demo project');
  assert.equal(workspace.description, 'Notes');
  assert.equal(workspace.role, 'owner');

  const ownerList = await fetch(`${base}/workspaces`, { headers: { cookie: ownerCookie } });
  assert.equal(ownerList.status, 200);
  assert.equal((await ownerList.json()).items.some((item) => item.id === workspaceId), true);
  const outsiderList = await fetch(`${base}/workspaces`, { headers: { cookie: outsiderCookie } });
  assert.equal(outsiderList.status, 200);
  assert.equal((await outsiderList.json()).items.some((item) => item.id === workspaceId), false);

  assert.equal((await fetch(`${base}/workspaces/${workspaceId}`, { headers: { cookie: ownerCookie } })).status, 200);
  assert.equal((await fetch(`${base}/workspaces/${workspaceId}`, { headers: { cookie: outsiderCookie } })).status, 404);
  assert.equal((await fetch(`${base}/workspaces?page=0`, { headers: { cookie: ownerCookie } })).status, 400);
  assert.equal((await fetch(`${base}/workspaces?page=1e2`, { headers: { cookie: ownerCookie } })).status, 400);
  assert.equal((await fetch(`${base}/workspaces/not-a-uuid`, { headers: { cookie: ownerCookie } })).status, 400);

  assert.equal((await invite(outsiderCookie, workspaceId, emails[2], 'viewer')).status, 404);
  assert.equal((await invite(ownerCookie, workspaceId, emails[1], 'owner')).status, 400);
  assert.equal((await invite(ownerCookie, workspaceId, `missing-${randomUUID()}@example.test`, 'editor')).status, 202);
  const editorInvite = await invite(ownerCookie, workspaceId, emails[1], 'editor');
  assert.equal(editorInvite.status, 202);
  assert.equal((await editorInvite.json()).status, 'processed');
  const editorInviteId = (await inboxItems(outsiderCookie)).find((item) => item.workspace.id === workspaceId)?.id;
  assert.ok(editorInviteId);
  assert.equal((await invite(ownerCookie, workspaceId, emails[1], 'editor')).status, 202);
  assert.equal((await fetch(`${base}/workspaces/${workspaceId}`, { headers: { cookie: outsiderCookie } })).status, 404);
  assert.equal((await inboxItems(outsiderCookie)).some((item) => item.id === editorInviteId), true);
  assert.equal((await respond(viewerCookie, editorInviteId, 'accept')).status, 404);
  assert.equal((await respond(outsiderCookie, editorInviteId, 'accept')).status, 200);
  assert.equal((await respond(outsiderCookie, editorInviteId, 'accept')).status, 409);
  const editorWorkspace = await fetch(`${base}/workspaces/${workspaceId}`, { headers: { cookie: outsiderCookie } });
  assert.equal(editorWorkspace.status, 200);
  assert.equal((await editorWorkspace.json()).role, 'editor');
  assert.equal((await invite(outsiderCookie, workspaceId, emails[2], 'viewer')).status, 403);
  assert.equal((await invite(ownerCookie, workspaceId, emails[1], 'editor')).status, 202);

  const viewerInvite = await invite(ownerCookie, workspaceId, emails[2], 'viewer');
  assert.equal(viewerInvite.status, 202);
  const viewerInviteId = (await inboxItems(viewerCookie)).find((item) => item.workspace.id === workspaceId)?.id;
  assert.ok(viewerInviteId);
  assert.equal((await respond(viewerCookie, viewerInviteId, 'decline')).status, 200);
  assert.equal((await fetch(`${base}/workspaces/${workspaceId}`, { headers: { cookie: viewerCookie } })).status, 404);
  const newViewerInvite = await invite(ownerCookie, workspaceId, emails[2], 'viewer');
  assert.equal(newViewerInvite.status, 202);
  const newViewerInviteId = (await inboxItems(viewerCookie)).find((item) => item.workspace.id === workspaceId)?.id;
  assert.ok(newViewerInviteId);
  assert.equal((await respond(viewerCookie, newViewerInviteId, 'accept')).status, 200);
  const viewerWorkspace = await fetch(`${base}/workspaces/${workspaceId}`, { headers: { cookie: viewerCookie } });
  assert.equal((await viewerWorkspace.json()).role, 'viewer');
  assert.equal((await invite(viewerCookie, workspaceId, emails[3], 'editor')).status, 403);

  const expiringInvite = await invite(ownerCookie, workspaceId, emails[3], 'viewer');
  assert.equal(expiringInvite.status, 202);
  const expiringInviteId = (await inboxItems(expiringCookie)).find((item) => item.workspace.id === workspaceId)?.id;
  assert.ok(expiringInviteId);
  await client.query(
    "UPDATE workspace_invitations SET expires_at = created_at + interval '1 microsecond' WHERE id = $1",
    [expiringInviteId],
  );
  assert.equal((await respond(expiringCookie, expiringInviteId, 'accept')).status, 409);
  const reinvited = await invite(ownerCookie, workspaceId, emails[3], 'viewer');
  assert.equal(reinvited.status, 202);
  const reinvitedId = (await inboxItems(expiringCookie)).find((item) => item.workspace.id === workspaceId)?.id;
  assert.ok(reinvitedId);
  assert.notEqual(reinvitedId, expiringInviteId);
  const oldStatus = await client.query('SELECT status FROM workspace_invitations WHERE id = $1', [expiringInviteId]);
  assert.equal(oldStatus.rows[0].status, 'expired');

  const membersPath = `/workspaces/${workspaceId}/members`;
  assert.equal((await fetch(`${base}${membersPath}`, { headers: { cookie: ownerCookie } })).status, 200);
  assert.equal((await fetch(`${base}${membersPath}`, { headers: { cookie: outsiderCookie } })).status, 200);
  const rolePath = `${membersPath}/${(await client.query('SELECT id FROM users WHERE email = $1', [emails[1]])).rows[0].id}`;
  const ownerRolePath = `${membersPath}/${(await client.query('SELECT id FROM users WHERE email = $1', [emails[0]])).rows[0].id}`;
  assert.equal((await fetch(`${base}${ownerRolePath}`, { method: 'PATCH', headers: { origin, cookie: ownerCookie, 'content-type': 'application/json' }, body: JSON.stringify({ role: 'viewer' }) })).status, 400);
  assert.equal((await fetch(`${base}${ownerRolePath}`, { method: 'DELETE', headers: { origin, cookie: ownerCookie } })).status, 400);
  assert.equal((await fetch(`${base}${rolePath}`, { method: 'PATCH', headers: { origin, cookie: outsiderCookie, 'content-type': 'application/json' }, body: JSON.stringify({ role: 'viewer' }) })).status, 403);
  assert.equal((await fetch(`${base}${rolePath}`, { method: 'PATCH', headers: { origin, cookie: ownerCookie, 'content-type': 'application/json' }, body: JSON.stringify({ role: 'owner' }) })).status, 400);
  assert.equal((await fetch(`${base}${rolePath}`, { method: 'PATCH', headers: { origin, cookie: ownerCookie, 'content-type': 'application/json' }, body: JSON.stringify({ role: 'viewer' }) })).status, 200);
  assert.equal((await (await fetch(`${base}/workspaces/${workspaceId}`, { headers: { cookie: outsiderCookie } })).json()).role, 'viewer');
  assert.equal((await fetch(`${base}${rolePath}`, { method: 'PATCH', headers: { origin, cookie: ownerCookie, 'content-type': 'application/json' }, body: JSON.stringify({ role: 'editor' }) })).status, 200);
  assert.equal((await fetch(`${base}${rolePath}`, { method: 'DELETE', headers: { origin, cookie: viewerCookie } })).status, 403);
  assert.equal((await fetch(`${base}${rolePath}`, { method: 'DELETE', headers: { origin, cookie: ownerCookie } })).status, 200);
  assert.equal((await fetch(`${base}${rolePath}`, { method: 'DELETE', headers: { origin, cookie: ownerCookie } })).status, 404);
  assert.equal((await fetch(`${base}/workspaces/${workspaceId}`, { headers: { cookie: outsiderCookie } })).status, 404);
  const sentPath = `/workspaces/${workspaceId}/invitations`;
  const invitationRequest = (path, cookie, method = 'GET', body) => fetch(`${base}${path}`, {
    method, headers: { origin, ...(cookie ? { cookie } : {}), ...(body ? { 'content-type': 'application/json' } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  const createLink = (email) => invitationRequest(`${sentPath}/links`, ownerCookie, 'POST', { email, role: 'editor' });
  const useLink = (action, token, cookie) => invitationRequest(`/invitations/links/${action}`, cookie, 'POST', { token });
  const sentItems = async () => {
    const response = await invitationRequest(sentPath, ownerCookie);
    assert.equal(response.status, 200);
    return (await response.json()).items;
  };
  assert.equal((await invitationRequest(sentPath, viewerCookie)).status, 403);
  const linkResponse = await createLink(emails[4]);
  assert.equal(linkResponse.status, 201);
  const { token: originalToken } = await linkResponse.json();
  assert.equal((await createLink(emails[4].toUpperCase())).status, 409);
  const pending = (await sentItems()).find((item) => item.email === emails[4]);
  assert.equal(pending?.status, 'pending');
  assert.equal(Object.hasOwn(pending, 'token'), false);
  assert.equal((await useLink('preview', originalToken)).status, 401);
  assert.equal((await useLink('accept', originalToken, outsiderCookie)).status, 403);
  const newUserCookie = await register(emails[4]);
  const initialInbox = await inboxItems(newUserCookie);
  assert.equal(initialInbox.length, 1);
  assert.equal(initialInbox[0].id, pending.id);
  const renewed = await invitationRequest(`${sentPath}/${pending.id}/renew`, ownerCookie, 'POST');
  assert.equal(renewed.status, 200);
  const { token } = await renewed.json();
  assert.notEqual(token, originalToken);
  assert.equal((await inboxItems(newUserCookie)).length, 1);
  assert.equal((await useLink('preview', originalToken, newUserCookie)).status, 404);
  const preview = await useLink('preview', token, newUserCookie);
  assert.equal(preview.status, 200);
  assert.equal((await preview.json()).workspace.name, workspace.name);
  assert.equal((await useLink('accept', token, newUserCookie)).status, 200);
  assert.equal((await useLink('accept', token, newUserCookie)).status, 200);
  assert.equal((await inboxItems(newUserCookie)).length, 0);
  const joined = await invitationRequest(`/workspaces/${workspaceId}`, newUserCookie);
  assert.equal((await joined.json()).role, 'editor');
  assert.equal((await sentItems()).find((item) => item.id === pending.id).status, 'accepted');
  const revokedResponse = await createLink(emails[1]);
  assert.equal(revokedResponse.status, 201);
  const revoked = (await sentItems()).find((item) => item.email === emails[1] && item.status === 'pending');
  assert.equal((await inboxItems(outsiderCookie)).some((item) => item.id === revoked.id), true);
  assert.equal((await invitationRequest(`${sentPath}/${revoked.id}`, ownerCookie, 'DELETE')).status, 204);
  assert.equal((await inboxItems(outsiderCookie)).some((item) => item.id === revoked.id), false);
  assert.equal((await useLink('accept', (await revokedResponse.json()).token, outsiderCookie)).status, 404);
  assert.equal((await sentItems()).find((item) => item.id === revoked.id).status, 'revoked');

  const expiredResponse = await createLink(emails[1]);
  assert.equal(expiredResponse.status, 201);
  const expired = (await sentItems()).find((item) => item.email === emails[1] && item.status === 'pending');
  await client.query("UPDATE workspace_invitations SET expires_at = created_at + interval '1 microsecond' WHERE id = $1", [expired.id]);
  assert.equal((await useLink('accept', (await expiredResponse.json()).token, outsiderCookie)).status, 404);
  assert.equal((await inboxItems(outsiderCookie)).some((item) => item.id === expired.id), false);
  assert.equal((await sentItems()).find((item) => item.id === expired.id).status, 'expired');
  const renewedExpired = await invitationRequest(`${sentPath}/${expired.id}/renew`, ownerCookie, 'POST');
  assert.equal(renewedExpired.status, 200);
  const { token: renewedExpiredToken } = await renewedExpired.json();
  assert.equal((await sentItems()).find((item) => item.id === expired.id).status, 'pending');
  assert.equal((await inboxItems(outsiderCookie)).some((item) => item.id === expired.id), true);
  assert.equal((await respond(outsiderCookie, expired.id, 'accept')).status, 200);
  assert.equal((await sentItems()).find((item) => item.id === expired.id).status, 'accepted');
  const postInboxLinkPreview = await useLink('preview', renewedExpiredToken, outsiderCookie);
  assert.equal(postInboxLinkPreview.status, 200);
  assert.equal((await postInboxLinkPreview.json()).accepted, true);
  assert.equal((await fetch(`${base}${rolePath}`, { method: 'DELETE', headers: { origin, cookie: ownerCookie } })).status, 200);

  const declineResponse = await createLink(emails[1]);
  assert.equal(declineResponse.status, 201);
  assert.equal((await useLink('decline', (await declineResponse.json()).token, outsiderCookie)).status, 200);
  assert.equal((await invitationRequest(`/workspaces/${workspaceId}`, outsiderCookie)).status, 404);
  assert.equal((await sentItems()).some((item) => item.email === emails[1] && item.status === 'declined'), true);

  const transferWsResponse = await createWorkspace(ownerCookie, { name: 'Ownership transfer test' });
  assert.equal(transferWsResponse.status, 201);
  transferWorkspaceId = (await transferWsResponse.json()).id;
  const transferInvite = await invite(ownerCookie, transferWorkspaceId, emails[1], 'editor');
  assert.equal(transferInvite.status, 202);
  const transferInviteId = (await inboxItems(outsiderCookie)).find((item) => item.workspace.id === transferWorkspaceId)?.id;
  assert.ok(transferInviteId);
  assert.equal((await respond(outsiderCookie, transferInviteId, 'accept')).status, 200);

  const ownerUserId = (await client.query('SELECT id FROM users WHERE email = $1', [emails[0]])).rows[0].id;
  const targetUserId = (await client.query('SELECT id FROM users WHERE email = $1', [emails[1]])).rows[0].id;
  const transferPath = `/workspaces/${transferWorkspaceId}/transfer-ownership`;

  assert.equal((await invitationRequest(transferPath, outsiderCookie, 'POST', { targetUserId: ownerUserId })).status, 403);
  assert.equal((await invitationRequest(transferPath, ownerCookie, 'POST', { targetUserId: 'not-a-uuid' })).status, 400);
  assert.equal((await invitationRequest(transferPath, ownerCookie, 'POST', { targetUserId: ownerUserId })).status, 400);
  assert.equal((await invitationRequest(transferPath, ownerCookie, 'POST', { targetUserId: randomUUID() })).status, 404);

  const transferSuccess = await invitationRequest(transferPath, ownerCookie, 'POST', { targetUserId });
  assert.equal(transferSuccess.status, 200);
  assert.deepEqual(await transferSuccess.json(), { previousOwnerId: ownerUserId, newOwnerId: targetUserId });

  const newOwnerWorkspace = await invitationRequest(`/workspaces/${transferWorkspaceId}`, outsiderCookie);
  assert.equal(newOwnerWorkspace.status, 200);
  assert.equal((await newOwnerWorkspace.json()).role, 'owner');

  const formerOwnerWorkspace = await invitationRequest(`/workspaces/${transferWorkspaceId}`, ownerCookie);
  assert.equal(formerOwnerWorkspace.status, 200);
  assert.equal((await formerOwnerWorkspace.json()).role, 'editor');

  assert.equal((await invitationRequest(`/workspaces/${transferWorkspaceId}/leave`, ownerCookie, 'DELETE')).status, 200);
  assert.equal((await invitationRequest(`/workspaces/${transferWorkspaceId}`, ownerCookie)).status, 404);
  assert.equal((await invitationRequest(`/workspaces/${transferWorkspaceId}`, outsiderCookie, 'DELETE')).status, 200);

  // Verify Starter Templates seeding (labels, tasks, spatial frame, notes, dependencies)
  assert.equal((await createWorkspace(ownerCookie, { name: 'Bad template', template: 'unknown' })).status, 400);
  const templatedRes = await createWorkspace(ownerCookie, { name: 'Sprint Starter', template: 'software_sprint', locale: 'vi' });
  assert.equal(templatedRes.status, 201);
  const templatedWs = await templatedRes.json();
  const seededLabels = await (await fetch(`${base}/workspaces/${templatedWs.id}/labels`, { headers: { cookie: ownerCookie } })).json();
  assert.equal(seededLabels.items.length, 4);
  const seededCanvas = await (await fetch(`${base}/workspaces/${templatedWs.id}/canvas`, { headers: { cookie: ownerCookie } })).json();
  assert.equal(seededCanvas.nodes.some((n) => n.type === 'frame' && n.width === 980), true);
  assert.equal(seededCanvas.edges.some((e) => e.kind === 'dependency'), true);
  assert.equal((await invitationRequest(`/workspaces/${templatedWs.id}`, ownerCookie, 'DELETE')).status, 200);

  // Verify V012 shareable group join links (#/join/<token>)
  const joinLinkPath = `/workspaces/${workspaceId}/join-link`;
  assert.equal((await invitationRequest(joinLinkPath, viewerCookie)).status, 403);
  assert.equal((await invitationRequest(joinLinkPath, viewerCookie, 'POST', { role: 'editor' })).status, 403);
  const initialJoinLinkRes = await invitationRequest(joinLinkPath, ownerCookie);
  assert.equal(initialJoinLinkRes.status, 200);
  assert.equal((await initialJoinLinkRes.json()).link, null);

  assert.equal((await invitationRequest(joinLinkPath, ownerCookie, 'POST', { role: 'owner' })).status, 400);
  const createdJoinRes = await invitationRequest(joinLinkPath, ownerCookie, 'POST', { role: 'editor' });
  assert.equal(createdJoinRes.status, 201);
  const createdJoinLink = await createdJoinRes.json();
  assert.equal(createdJoinLink.role, 'editor');
  assert.match(createdJoinLink.token, /^[A-Za-z0-9_-]{43}$/);

  const fetchedJoinLinkRes = await invitationRequest(joinLinkPath, ownerCookie);
  assert.equal(fetchedJoinLinkRes.status, 200);
  assert.equal((await fetchedJoinLinkRes.json()).link?.token, createdJoinLink.token);

  assert.equal((await invitationRequest('/join-links/preview', undefined, 'POST', { token: createdJoinLink.token })).status, 401);
  assert.equal((await invitationRequest('/join-links/preview', outsiderCookie, 'POST', { token: 'bad-token' })).status, 400);

  // Accept full #/join/<token> URL as well as raw token
  const fullJoinUrl = `http://localhost:5173/#/join/${createdJoinLink.token}`;
  const joinPreviewRes = await invitationRequest('/join-links/preview', outsiderCookie, 'POST', { token: fullJoinUrl });
  assert.equal(joinPreviewRes.status, 200);
  const joinPreview = await joinPreviewRes.json();
  assert.equal(joinPreview.workspace.id, workspaceId);
  assert.equal(joinPreview.role, 'editor');
  assert.equal(joinPreview.alreadyMember, false);

  const joinActionRes = await invitationRequest('/join-links/join', outsiderCookie, 'POST', { token: fullJoinUrl });
  assert.equal(joinActionRes.status, 200);
  const joinAction = await joinActionRes.json();
  assert.equal(joinAction.role, 'editor');
  assert.equal(joinAction.alreadyMember, false);
  assert.equal((await (await invitationRequest(`/workspaces/${workspaceId}`, outsiderCookie)).json()).role, 'editor');

  // Existing owner using join link must keep owner role (no downgrade)
  const ownerJoinRes = await invitationRequest('/join-links/join', ownerCookie, 'POST', { token: createdJoinLink.token });
  assert.equal(ownerJoinRes.status, 200);
  const ownerJoin = await ownerJoinRes.json();
  assert.equal(ownerJoin.role, 'owner');
  assert.equal(ownerJoin.alreadyMember, true);

  // Rotate invalidates previous token
  const rotatedJoinRes = await invitationRequest(joinLinkPath, ownerCookie, 'POST', { role: 'viewer' });
  assert.equal(rotatedJoinRes.status, 201);
  const rotatedJoinLink = await rotatedJoinRes.json();
  assert.notEqual(rotatedJoinLink.token, createdJoinLink.token);
  assert.equal(rotatedJoinLink.role, 'viewer');
  assert.equal((await invitationRequest('/join-links/preview', outsiderCookie, 'POST', { token: createdJoinLink.token })).status, 404);
  assert.equal((await invitationRequest('/join-links/preview', outsiderCookie, 'POST', { token: rotatedJoinLink.token })).status, 200);

  // Revoke invalidates active token
  assert.equal((await invitationRequest(joinLinkPath, viewerCookie, 'DELETE')).status, 403);
  assert.equal((await invitationRequest(joinLinkPath, ownerCookie, 'DELETE')).status, 204);
  assert.equal((await (await invitationRequest(joinLinkPath, ownerCookie)).json()).link, null);
  assert.equal((await invitationRequest('/join-links/preview', outsiderCookie, 'POST', { token: rotatedJoinLink.token })).status, 404);

  console.log('Workspace smoke test passed against collabcanvas_test');
} finally {
  if (connected) {
    if (workspaceId) await client.query('DELETE FROM workspaces WHERE id = $1', [workspaceId]);
    if (transferWorkspaceId) await client.query('DELETE FROM workspaces WHERE id = $1', [transferWorkspaceId]);
    await client.query('DELETE FROM users WHERE email = ANY($1::text[])', [emails]);
    await client.end();
  }
  server.kill();
}
