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
const port = '3103';
const origin = 'http://localhost:5173';
const base = `http://127.0.0.1:${port}/api`;
const emails = [0, 1, 2, 3].map(() => `task-${randomUUID()}@example.test`);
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
    body: JSON.stringify({ email, password, displayName: 'Task Tester' }),
  });
  assert.equal(response.status, 201);
  const user = await response.json();
  return { id: user.id, cookie: response.headers.get('set-cookie')?.split(';')[0] };
}

async function createWorkspace(cookie) {
  const response = await fetch(`${base}/workspaces`, {
    method: 'POST',
    headers: { origin, cookie, 'content-type': 'application/json' },
    body: JSON.stringify({ name: 'Task test workspace' }),
  });
  assert.equal(response.status, 201);
  return (await response.json()).id;
}

function taskUrl(workspaceId, taskId = '') {
  return `${base}/workspaces/${workspaceId}/tasks${taskId ? `/${taskId}` : ''}`;
}

async function write(method, url, cookie, body) {
  return fetch(url, {
    method,
    headers: { origin, cookie, 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
}

const client = new pg.Client({ connectionString: testUrl });
const workspaceIds = [];
let connected = false;
try {
  await ready();
  await client.connect();
  connected = true;
  const [owner, editor, viewer, outsider] = await Promise.all(emails.map(register));
  const workspaceId = await createWorkspace(owner.cookie);
  workspaceIds.push(workspaceId);
  const otherWorkspaceId = await createWorkspace(outsider.cookie);
  workspaceIds.push(otherWorkspaceId);
  for (const [user, role] of [[editor, 'editor'], [viewer, 'viewer']]) {
    await client.query(
      'INSERT INTO workspace_members(workspace_id, user_id, role) VALUES($1, $2, $3)',
      [workspaceId, user.id, role],
    );
  }

  assert.equal((await fetch(`${taskUrl(workspaceId)}?status=todo`)).status, 401);
  assert.equal((await fetch(`${taskUrl(workspaceId)}?status=todo`, { headers: { cookie: outsider.cookie } })).status, 404);
  assert.equal((await write('POST', taskUrl(workspaceId), viewer.cookie, { title: 'Denied' })).status, 403);
  assert.equal((await write('POST', taskUrl(workspaceId), owner.cookie, { title: '  ' })).status, 400);
  assert.equal((await write('POST', taskUrl(workspaceId), owner.cookie, { title: 'Invalid', status: 'blocked' })).status, 400);

  const firstResponse = await write('POST', taskUrl(workspaceId), owner.cookie, {
    title: '  First task  ', sortOrder: '10', priority: 'high', dueAt: '2099-12-01T12:00:00Z',
  });
  assert.equal(firstResponse.status, 201);
  const first = await firstResponse.json();
  assert.equal(first.title, 'First task');
  assert.equal(first.status, 'todo');
  assert.equal(first.priority, 'high');
  assert.equal(first.version, '1');
  assert.equal(first.sortOrder, '10');

  const secondResponse = await write('POST', taskUrl(workspaceId), editor.cookie, {
    title: 'Second task', sortOrder: '2',
  });
  assert.equal(secondResponse.status, 201);
  const second = await secondResponse.json();
  const viewerList = await fetch(`${taskUrl(workspaceId)}?status=todo`, { headers: { cookie: viewer.cookie } });
  assert.equal(viewerList.status, 200);
  assert.deepEqual((await viewerList.json()).items.map((item) => item.id), [second.id, first.id]);
  const filteredList = await fetch(`${taskUrl(workspaceId)}?query=FIRST&priority=high&due=upcoming`, { headers: { cookie: viewer.cookie } });
  assert.equal(filteredList.status, 200);
  assert.deepEqual((await filteredList.json()).items.map((item) => item.id), [first.id]);
  const noDueList = await fetch(`${taskUrl(workspaceId)}?due=none`, { headers: { cookie: owner.cookie } });
  assert.equal(noDueList.status, 200);
  assert.deepEqual((await noDueList.json()).items.map((item) => item.id), [second.id]);
  assert.equal((await fetch(`${taskUrl(workspaceId)}?priority=urgent`, { headers: { cookie: owner.cookie } })).status, 400);
  assert.equal((await fetch(`${taskUrl(workspaceId)}?due=all-time`, { headers: { cookie: owner.cookie } })).status, 400);
  const injectionSearch = await fetch(`${taskUrl(workspaceId)}?query=${encodeURIComponent("' OR 1=1 --")}`, { headers: { cookie: owner.cookie } });
  assert.equal(injectionSearch.status, 200);
  assert.deepEqual((await injectionSearch.json()).items, []);
  assert.equal((await fetch(`${taskUrl(workspaceId)}?status=invalid`, { headers: { cookie: owner.cookie } })).status, 400);
  assert.equal((await fetch(taskUrl(workspaceId, first.id), { headers: { cookie: viewer.cookie } })).status, 200);
  assert.equal((await fetch(taskUrl(workspaceId, first.id), { headers: { cookie: outsider.cookie } })).status, 404);
  assert.equal((await fetch(taskUrl(otherWorkspaceId, first.id), { headers: { cookie: outsider.cookie } })).status, 404);

  assert.equal((await write('PATCH', taskUrl(workspaceId, first.id), viewer.cookie, { version: '1', status: 'done' })).status, 403);
  assert.equal((await write('PATCH', taskUrl(workspaceId, first.id), editor.cookie, { status: 'done' })).status, 400);
  const moved = await write('PATCH', taskUrl(workspaceId, first.id), editor.cookie, {
    version: '1', status: 'in_progress', description: 'Started',
  });
  assert.equal(moved.status, 200);
  assert.equal((await moved.json()).version, '2');
  assert.equal((await write('PATCH', taskUrl(workspaceId, first.id), owner.cookie, { version: '1', title: 'Stale' })).status, 409);
  assert.equal((await write('PATCH', taskUrl(otherWorkspaceId, first.id), outsider.cookie, { version: '2', title: 'Wrong' })).status, 404);

  const [concurrentA, concurrentB] = await Promise.all([
    write('PATCH', taskUrl(workspaceId, first.id), owner.cookie, { version: '2', title: 'Owner edit' }),
    write('PATCH', taskUrl(workspaceId, first.id), editor.cookie, { version: '2', title: 'Editor edit' }),
  ]);
  assert.deepEqual([concurrentA.status, concurrentB.status].sort(), [200, 409]);
  const finalResponse = await fetch(taskUrl(workspaceId, first.id), { headers: { cookie: owner.cookie } });
  assert.equal((await finalResponse.json()).version, '3');
  const todoList = await fetch(`${taskUrl(workspaceId)}?status=todo`, { headers: { cookie: owner.cookie } });
  assert.deepEqual((await todoList.json()).items.map((item) => item.id), [second.id]);
  const membersUrl = `${base}/workspaces/${workspaceId}/members`;
  const membersResponse = await fetch(membersUrl, { headers: { cookie: viewer.cookie } });
  assert.equal(membersResponse.status, 200);
  assert.equal((await membersResponse.json()).items.length, 3);
  assert.equal((await fetch(membersUrl, { headers: { cookie: outsider.cookie } })).status, 404);
  const assigneesUrl = `${taskUrl(workspaceId, first.id)}/assignees`;
  assert.equal((await write('PUT', assigneesUrl, viewer.cookie, { version: '3', userIds: [editor.id] })).status, 403);
  assert.equal((await write('PUT', assigneesUrl, owner.cookie, { version: '3', userIds: [outsider.id] })).status, 400);
  assert.equal((await write('PUT', assigneesUrl, owner.cookie, { version: '3', userIds: [viewer.id] })).status, 400);
  const assigned = await write('PUT', assigneesUrl, owner.cookie, { version: '3', userIds: [owner.id, editor.id] });
  assert.equal(assigned.status, 200);
  assert.deepEqual((await assigned.json()).assigneeIds.sort(), [owner.id, editor.id].sort());
  assert.equal((await write('PUT', assigneesUrl, editor.cookie, { version: '3', userIds: [] })).status, 409);
  const assignedList = await fetch(`${taskUrl(workspaceId)}?assigneeId=${editor.id}`, { headers: { cookie: viewer.cookie } });
  assert.deepEqual((await assignedList.json()).items.map((item) => item.id), [first.id]);
  const blockedUrl = taskUrl(workspaceId, first.id);
  assert.equal((await write('PATCH', blockedUrl, viewer.cookie, { version: '4', blockedReason: 'Waiting for review' })).status, 403);
  assert.equal((await write('PATCH', blockedUrl, owner.cookie, { version: '4', blockedReason: 'x'.repeat(501) })).status, 400);
  const blockedResponse = await write('PATCH', blockedUrl, editor.cookie, { version: '4', blockedReason: '  Waiting for review  ' });
  assert.equal(blockedResponse.status, 200);
  assert.equal((await blockedResponse.json()).blockedReason, 'Waiting for review');
  assert.equal((await write('PATCH', blockedUrl, owner.cookie, { version: '4', blockedReason: null })).status, 409);
  const blockedList = await fetch(`${taskUrl(workspaceId)}?status=in_progress`, { headers: { cookie: viewer.cookie } });
  assert.equal((await blockedList.json()).items[0].blockedReason, 'Waiting for review');
  const completedResponse = await write('PATCH', blockedUrl, owner.cookie, { version: '5', status: 'done' });
  assert.equal(completedResponse.status, 200);
  assert.equal((await completedResponse.json()).blockedReason, null);
  assert.equal((await write('PATCH', blockedUrl, editor.cookie, { version: '6', blockedReason: 'Still blocked' })).status, 400);
  const reopenedResponse = await write('PATCH', blockedUrl, editor.cookie, { version: '6', status: 'in_progress', blockedReason: 'Needs approval' });
  assert.equal(reopenedResponse.status, 200);
  assert.equal((await reopenedResponse.json()).blockedReason, 'Needs approval');
  const clearedResponse = await write('PATCH', blockedUrl, owner.cookie, { version: '7', blockedReason: null });
  assert.equal(clearedResponse.status, 200);
  assert.equal((await clearedResponse.json()).blockedReason, null);
  const notificationsPath = '/me/assignment-notifications';
  const notifications = async (cookie) => {
    const response = await fetch(`${base}${notificationsPath}`, { headers: { cookie } });
    assert.equal(response.status, 200);
    return response.json();
  };
  const repeated = await write('PUT', assigneesUrl, owner.cookie, { version: '8', userIds: [editor.id, owner.id] });
  assert.equal(repeated.status, 200);
  assert.equal((await write('PUT', assigneesUrl, owner.cookie, { version: '8', userIds: [editor.id, owner.id] })).status, 409);
  const received = await notifications(editor.cookie);
  assert.equal(received.unreadCount, 1);
  assert.deepEqual(received.items.map((item) => [item.workspaceId, item.taskId]), [[workspaceId, first.id]]);
  assert.equal((await notifications(owner.cookie)).items.length, 0);
  assert.equal((await write('PATCH', `${base}${notificationsPath}/${received.items[0].id}/read`, outsider.cookie)).status, 404);
  assert.equal((await write('PATCH', `${base}${notificationsPath}/${received.items[0].id}/read`, editor.cookie)).status, 200);
  assert.equal((await notifications(editor.cookie)).unreadCount, 0);
  // Verify B1: downgrading an assignee to viewer strips stale task_assignees cleanly
  const downgrade = await write('PATCH', `${base}/workspaces/${workspaceId}/members/${editor.id}`, owner.cookie, { role: 'viewer' });
  assert.equal(downgrade.status, 200);
  const afterDowngradeTask = await (await fetch(taskUrl(workspaceId, first.id), { headers: { cookie: owner.cookie } })).json();
  assert.deepEqual(afterDowngradeTask.assigneeIds, [owner.id]);
  assert.equal((await write('PATCH', `${base}/workspaces/${workspaceId}/members/${editor.id}`, owner.cookie, { role: 'editor' })).status, 200);

  // Verify B3: due=overdue excludes done tasks
  const doneOverdueRes = await write('POST', `${base}/workspaces/${workspaceId}/tasks`, owner.cookie, {
    title: 'Past due but already done',
    status: 'done',
    dueAt: '2020-01-01T00:00:00Z',
  });
  assert.equal(doneOverdueRes.status, 201);
  const doneOverdue = await doneOverdueRes.json();
  const overdueRes = await fetch(`${taskUrl(workspaceId)}?due=overdue`, { headers: { cookie: owner.cookie } });
  assert.equal(overdueRes.status, 200);
  assert.equal((await overdueRes.json()).items.some((item) => item.id === doneOverdue.id), false);

  assert.equal((await write('DELETE', `${base}/workspaces/${workspaceId}/leave`, editor.cookie)).status, 200);
  assert.equal((await notifications(editor.cookie)).items.length, 0);
  const longDescription = 'Mô tả dài UTF-8: ' + 'ữ'.repeat(8500);
  const longTaskResponse = await write('POST', `${base}/workspaces/${workspaceId}/tasks`, owner.cookie, {
    title: 'Long description task',
    description: longDescription,
  });
  assert.equal(longTaskResponse.status, 201);
  assert.equal((await longTaskResponse.json()).description, longDescription);
  assert.equal(
    (await write('POST', `${base}/workspaces/${workspaceId}/tasks`, owner.cookie, {
      title: 'Oversized payload task',
      description: 'x'.repeat(140_000),
    })).status,
    413,
  );

  // Verify Workspace Labels CRUD, multi-tenant isolation, OCC task labels, and Due Reminders
  const labelsUrl = `${base}/workspaces/${workspaceId}/labels`;
  assert.equal((await fetch(labelsUrl)).status, 401);
  assert.equal((await fetch(labelsUrl, { headers: { cookie: outsider.cookie } })).status, 404);
  assert.equal((await write('POST', labelsUrl, viewer.cookie, { name: 'Bug', color: 'rose' })).status, 403);
  assert.equal((await write('POST', labelsUrl, owner.cookie, { name: '  ', color: 'rose' })).status, 400);
  assert.equal((await write('POST', labelsUrl, owner.cookie, { name: 'Bug', color: 'neon' })).status, 400);
  const labelRes = await write('POST', labelsUrl, owner.cookie, { name: '  Frontend  ', color: 'teal' });
  assert.equal(labelRes.status, 201);
  const label = await labelRes.json();
  assert.equal(label.name, 'Frontend');
  assert.equal(label.color, 'teal');
  // Case-insensitive duplicate rejection
  assert.equal((await write('POST', labelsUrl, owner.cookie, { name: 'frontend', color: 'blue' })).status, 409);
  const patchLabelRes = await write('PATCH', `${labelsUrl}/${label.id}`, owner.cookie, { name: 'UI Core', color: 'blue' });
  assert.equal(patchLabelRes.status, 200);
  assert.equal((await patchLabelRes.json()).name, 'UI Core');
  const otherLabel = await (await write('POST', `${base}/workspaces/${otherWorkspaceId}/labels`, outsider.cookie, { name: 'Secret', color: 'purple' })).json();

  const currentFirst = await (await fetch(taskUrl(workspaceId, first.id), { headers: { cookie: owner.cookie } })).json();
  const taskLabelsUrl = `${taskUrl(workspaceId, first.id)}/labels`;
  assert.equal((await write('PUT', taskLabelsUrl, viewer.cookie, { version: currentFirst.version, labelIds: [label.id] })).status, 403);
  assert.equal((await write('PUT', taskLabelsUrl, owner.cookie, { version: currentFirst.version, labelIds: [otherLabel.id] })).status, 400);
  const setLabelsRes = await write('PUT', taskLabelsUrl, owner.cookie, { version: currentFirst.version, labelIds: [label.id] });
  assert.equal(setLabelsRes.status, 200);
  const labeledTask = await setLabelsRes.json();
  assert.deepEqual(labeledTask.labelIds, [label.id]);
  assert.equal((await write('PUT', taskLabelsUrl, owner.cookie, { version: currentFirst.version, labelIds: [] })).status, 409);

  const byLabelRes = await fetch(`${taskUrl(workspaceId)}?labelId=${label.id}`, { headers: { cookie: viewer.cookie } });
  assert.equal(byLabelRes.status, 200);
  assert.deepEqual((await byLabelRes.json()).items.map((item) => item.id), [first.id]);

  // Verify Due Reminders (/api/me/due-reminders): live calculation, disappears when completed
  const dueSoonIso = new Date(Date.now() + 2 * 60 * 60 * 1000).toISOString();
  const dueTaskRes = await write('POST', taskUrl(workspaceId), owner.cookie, { title: 'Due in 2h task', dueAt: dueSoonIso });
  assert.equal(dueTaskRes.status, 201);
  const dueTask = await dueTaskRes.json();
  await write('PUT', `${taskUrl(workspaceId, dueTask.id)}/assignees`, owner.cookie, { version: dueTask.version, userIds: [owner.id] });
  const remindersBefore = await (await fetch(`${base}/me/due-reminders`, { headers: { cookie: owner.cookie } })).json();
  assert.equal(remindersBefore.items.some((item) => item.taskId === dueTask.id && item.urgency === 'due_soon'), true);
  await write('PATCH', taskUrl(workspaceId, dueTask.id), owner.cookie, { version: '2', status: 'done' });
  const remindersAfter = await (await fetch(`${base}/me/due-reminders`, { headers: { cookie: owner.cookie } })).json();
  assert.equal(remindersAfter.items.some((item) => item.taskId === dueTask.id), false);

  assert.equal((await write('DELETE', `${labelsUrl}/${label.id}`, owner.cookie)).status, 200);
  const afterLabelDelete = await (await fetch(taskUrl(workspaceId, first.id), { headers: { cookie: owner.cookie } })).json();
  assert.deepEqual(afterLabelDelete.labelIds, []);

  console.log('Task smoke test passed against collabcanvas_test');
} finally {
  if (connected) {
    for (const workspaceId of workspaceIds) await client.query('DELETE FROM workspaces WHERE id = $1', [workspaceId]);
    await client.query('DELETE FROM users WHERE email = ANY($1::text[])', [emails]);
    await client.end();
  }
  server.kill();
}
