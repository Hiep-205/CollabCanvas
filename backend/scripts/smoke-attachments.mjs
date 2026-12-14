import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { rm } from 'node:fs/promises';
import * as path from 'node:path';
import dotenv from 'dotenv';
import pg from 'pg';

dotenv.config({ quiet: true });
const url = new URL(process.env.DATABASE_URL);
if ((url.hostname !== '127.0.0.1' && url.hostname !== 'localhost') || url.pathname !== '/collabcanvas') {
  throw new Error('Expected local collabcanvas database');
}
url.pathname = '/collabcanvas_test';
const port = '3111';
const base = `http://127.0.0.1:${port}/api`;
const origin = 'http://localhost:5173';
const emails = [
  `att-owner-${randomUUID()}@example.test`,
  `att-editor-${randomUUID()}@example.test`,
  `att-viewer-${randomUUID()}@example.test`,
  `att-outsider-${randomUUID()}@example.test`,
];

const server = spawn(process.execPath, ['dist/main.js'], {
  cwd: process.cwd(),
  env: { ...process.env, DATABASE_URL: url.toString(), PORT: port, FRONTEND_ORIGIN: origin },
  stdio: ['ignore', 'pipe', 'pipe'],
});

let output = '';
server.stdout.on('data', (chunk) => { output += chunk; });
server.stderr.on('data', (chunk) => { output += chunk; });

async function ready() {
  for (let i = 0; i < 80; i += 1) {
    if (server.exitCode !== null) throw new Error(`API exited: ${output.slice(-800)}`);
    try {
      if ((await fetch(`${base}/health`)).ok) return;
    } catch {
      /* Starting. */
    }
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error(`API did not start: ${output.slice(-800)}`);
}

async function writeJson(method, endpoint, cookie, body) {
  return fetch(`${base}${endpoint}`, {
    method,
    headers: { origin, cookie, 'content-type': 'application/json' },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
}

async function get(endpoint, cookie) {
  return fetch(`${base}${endpoint}`, {
    method: 'GET',
    headers: cookie ? { origin, cookie } : { origin },
  });
}

async function uploadFile(endpoint, cookie, filename, bytes, mimeType) {
  const formData = new FormData();
  formData.append('file', new Blob([bytes], { type: mimeType }), filename);
  return fetch(`${base}${endpoint}`, {
    method: 'POST',
    headers: cookie ? { origin, cookie } : { origin },
    body: formData,
  });
}

async function register(email, displayName) {
  const response = await writeJson('POST', '/auth/register', '', {
    email,
    password: 'Long-test-password-123!',
    displayName,
  });
  assert.equal(response.status, 201);
  const data = await response.json();
  return {
    id: data.id,
    displayName,
    cookie: response.headers.get('set-cookie')?.split(';')[0] ?? '',
  };
}

// Valid 1x1 transparent PNG bytes
const SAMPLE_PNG_BYTES = Buffer.from(
  '89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000a49444154789c63000100000500010d0a2db40000000049454e44ae426082',
  'hex',
);
const SAMPLE_TEXT_BYTES = Buffer.from('Sticky note attachment content\nLine 2', 'utf8');

const client = new pg.Client({ connectionString: url.toString() });
const workspaces = [];
let connected = false;

try {
  await ready();
  await client.connect();
  connected = true;

  const [owner, editor, viewer, outsider] = await Promise.all([
    register(emails[0], 'Owner User'),
    register(emails[1], 'Editor User'),
    register(emails[2], 'Viewer User'),
    register(emails[3], 'Outsider User'),
  ]);

  // 1. Create workspace and assign editor & viewer
  const workspaceResponse = await writeJson('POST', '/workspaces', owner.cookie, { name: 'Attachments Test Workspace' });
  assert.equal(workspaceResponse.status, 201);
  const workspaceId = (await workspaceResponse.json()).id;
  workspaces.push(workspaceId);

  await client.query('INSERT INTO workspace_members(workspace_id, user_id, role) VALUES($1, $2, $3)', [workspaceId, editor.id, 'editor']);
  await client.query('INSERT INTO workspace_members(workspace_id, user_id, role) VALUES($1, $2, $3)', [workspaceId, viewer.id, 'viewer']);

  // 2. Create a task and a Canvas sticky note
  const taskResponse = await writeJson('POST', `/workspaces/${workspaceId}/tasks`, owner.cookie, { title: 'Task with attachments' });
  assert.equal(taskResponse.status, 201);
  const taskId = (await taskResponse.json()).id;

  const noteId = randomUUID();
  const canvasSaveResponse = await writeJson('PUT', `/workspaces/${workspaceId}/canvas`, owner.cookie, {
    version: '1',
    nodes: [
      {
        id: noteId,
        type: 'note',
        taskId: null,
        text: 'Sticky note for attachment test',
        color: 'yellow',
        x: 120,
        y: 160,
        hidden: false,
      },
    ],
    edges: [],
  });
  assert.equal(canvasSaveResponse.status, 200);

  const taskAttachmentsPath = `/workspaces/${workspaceId}/tasks/${taskId}/attachments`;
  const noteAttachmentsPath = `/workspaces/${workspaceId}/notes/${noteId}/attachments`;

  // 3. Unauthenticated request is rejected (401)
  assert.equal((await get(taskAttachmentsPath, '')).status, 401);

  // 4. Upload PNG image to task (201)
  const pngUploadRes = await uploadFile(taskAttachmentsPath, owner.cookie, 'preview-shot.png', SAMPLE_PNG_BYTES, 'image/png');
  assert.equal(pngUploadRes.status, 201);
  const pngAttachment = await pngUploadRes.json();
  assert.equal(pngAttachment.workspaceId, workspaceId);
  assert.equal(pngAttachment.taskId, taskId);
  assert.equal(pngAttachment.noteId, null);
  assert.equal(pngAttachment.originalName, 'preview-shot.png');
  assert.equal(pngAttachment.mimeType, 'image/png');
  assert.equal(pngAttachment.sizeBytes, SAMPLE_PNG_BYTES.length);
  assert.equal(pngAttachment.isImage, true);
  assert.equal(pngAttachment.uploadedBy.id, owner.id);
  assert.equal(pngAttachment.uploadedBy.displayName, owner.displayName);
  assert.ok(pngAttachment.createdAt);
  assert.equal(pngAttachment.contentUrl, `/api/workspaces/${workspaceId}/attachments/${pngAttachment.id}/content`);

  // 5. List task attachments (1 item)
  const taskListRes = await get(taskAttachmentsPath, owner.cookie);
  assert.equal(taskListRes.status, 200);
  const taskListData = await taskListRes.json();
  assert.equal(taskListData.items.length, 1);
  assert.equal(taskListData.items[0].id, pngAttachment.id);

  // 6. Stream content (200, exact bytes, nosniff, inline & download=1)
  const contentEndpoint = `/workspaces/${workspaceId}/attachments/${pngAttachment.id}/content`;
  const streamRes = await get(contentEndpoint, owner.cookie);
  assert.equal(streamRes.status, 200);
  assert.equal(streamRes.headers.get('x-content-type-options'), 'nosniff');
  assert.equal(streamRes.headers.get('content-type'), 'image/png');
  assert.ok((streamRes.headers.get('content-disposition') ?? '').startsWith('inline;'));
  const streamedBytes = Buffer.from(await streamRes.arrayBuffer());
  assert.deepEqual(streamedBytes, SAMPLE_PNG_BYTES);

  const downloadRes = await get(`${contentEndpoint}?download=1`, owner.cookie);
  assert.equal(downloadRes.status, 200);
  assert.ok((downloadRes.headers.get('content-disposition') ?? '').startsWith('attachment;'));

  // 7. Upload text file to Canvas sticky note (201)
  const txtUploadRes = await uploadFile(noteAttachmentsPath, editor.cookie, 'notes.txt', SAMPLE_TEXT_BYTES, 'text/plain');
  assert.equal(txtUploadRes.status, 201);
  const txtAttachment = await txtUploadRes.json();
  assert.equal(txtAttachment.taskId, null);
  assert.equal(txtAttachment.noteId, noteId);
  assert.equal(txtAttachment.mimeType, 'text/plain');
  assert.equal(txtAttachment.sizeBytes, SAMPLE_TEXT_BYTES.length);
  assert.equal(txtAttachment.isImage, false);
  assert.equal(txtAttachment.uploadedBy.id, editor.id);

  const noteListRes = await get(noteAttachmentsPath, editor.cookie);
  assert.equal(noteListRes.status, 200);
  const noteListData = await noteListRes.json();
  assert.equal(noteListData.items.length, 1);
  assert.equal(noteListData.items[0].id, txtAttachment.id);

  const txtContentRes = await get(`/workspaces/${workspaceId}/attachments/${txtAttachment.id}/content`, editor.cookie);
  assert.equal(txtContentRes.status, 200);
  assert.equal(txtContentRes.headers.get('x-content-type-options'), 'nosniff');
  assert.ok((txtContentRes.headers.get('content-disposition') ?? '').startsWith('attachment;'));
  assert.deepEqual(Buffer.from(await txtContentRes.arrayBuffer()), SAMPLE_TEXT_BYTES);

  // 8. Reject image/svg+xml & text/html (400)
  const svgRes = await uploadFile(taskAttachmentsPath, owner.cookie, 'xss.svg', Buffer.from('<svg onload="alert(1)"/>'), 'image/svg+xml');
  assert.equal(svgRes.status, 400);

  const htmlRes = await uploadFile(taskAttachmentsPath, owner.cookie, 'xss.html', Buffer.from('<script>alert(1)</script>'), 'text/html');
  assert.equal(htmlRes.status, 400);

  // 9. Reject 0-byte file (400)
  const emptyRes = await uploadFile(taskAttachmentsPath, owner.cookie, 'empty.png', Buffer.alloc(0), 'image/png');
  assert.equal(emptyRes.status, 400);

  // 10. RBAC checks: viewer cannot upload or delete (403); outsider gets 404
  const viewerUploadTaskRes = await uploadFile(taskAttachmentsPath, viewer.cookie, 'denied.png', SAMPLE_PNG_BYTES, 'image/png');
  assert.equal(viewerUploadTaskRes.status, 403);

  const viewerUploadNoteRes = await uploadFile(noteAttachmentsPath, viewer.cookie, 'denied.txt', SAMPLE_TEXT_BYTES, 'text/plain');
  assert.equal(viewerUploadNoteRes.status, 403);

  const viewerDeleteRes = await writeJson('DELETE', `/workspaces/${workspaceId}/attachments/${pngAttachment.id}`, viewer.cookie);
  assert.equal(viewerDeleteRes.status, 403);

  assert.equal((await get(taskAttachmentsPath, outsider.cookie)).status, 404);
  assert.equal((await get(noteAttachmentsPath, outsider.cookie)).status, 404);
  assert.equal((await get(contentEndpoint, outsider.cookie)).status, 404);
  assert.equal((await uploadFile(taskAttachmentsPath, outsider.cookie, 'denied.png', SAMPLE_PNG_BYTES, 'image/png')).status, 404);
  assert.equal((await writeJson('DELETE', `/workspaces/${workspaceId}/attachments/${pngAttachment.id}`, outsider.cookie)).status, 404);

  // 11. Viewer CAN list & download (200)
  const viewerListRes = await get(taskAttachmentsPath, viewer.cookie);
  assert.equal(viewerListRes.status, 200);
  assert.equal((await viewerListRes.json()).items.length, 1);

  const viewerDownloadRes = await get(contentEndpoint, viewer.cookie);
  assert.equal(viewerDownloadRes.status, 200);
  assert.deepEqual(Buffer.from(await viewerDownloadRes.arrayBuffer()), SAMPLE_PNG_BYTES);

  // 12. Delete attachment (200) -> list empty & content 404
  const deletePngRes = await writeJson('DELETE', `/workspaces/${workspaceId}/attachments/${pngAttachment.id}`, editor.cookie);
  assert.equal(deletePngRes.status, 200);
  assert.deepEqual(await deletePngRes.json(), { success: true });

  const afterDeleteTaskList = await (await get(taskAttachmentsPath, owner.cookie)).json();
  assert.equal(afterDeleteTaskList.items.length, 0);
  assert.equal((await get(contentEndpoint, owner.cookie)).status, 404);

  const deleteTxtRes = await writeJson('DELETE', `/workspaces/${workspaceId}/attachments/${txtAttachment.id}`, owner.cookie);
  assert.equal(deleteTxtRes.status, 200);
  const afterDeleteNoteList = await (await get(noteAttachmentsPath, owner.cookie)).json();
  assert.equal(afterDeleteNoteList.items.length, 0);

  console.log('Attachments smoke test passed against collabcanvas_test!');
} finally {
  for (const id of workspaces) {
    await rm(path.resolve(process.cwd(), 'uploads', id), { recursive: true, force: true }).catch(() => undefined);
  }
  if (connected) {
    for (const id of workspaces) await client.query('DELETE FROM workspaces WHERE id = $1', [id]);
    await client.query('DELETE FROM users WHERE email = ANY($1::text[])', [emails]);
    await client.end();
  }
  server.kill();
}
