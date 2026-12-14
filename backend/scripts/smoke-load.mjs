import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { performance } from 'node:perf_hooks';
import dotenv from 'dotenv';
import pg from 'pg';

dotenv.config({ quiet: true });
const url = new URL(process.env.DATABASE_URL);
if (url.pathname !== '/collabcanvas') throw new Error('Expected local collabcanvas URL');
url.pathname = '/collabcanvas_test';
const testUrl = url.toString();
const port = '3112';
const origin = 'http://localhost:5173';
const base = `http://127.0.0.1:${port}/api`;
const email = `load-${randomUUID()}@example.test`;
const server = spawn(process.execPath, ['dist/main.js'], {
  cwd: process.cwd(),
  env: { ...process.env, DATABASE_URL: testUrl, PORT: port, FRONTEND_ORIGIN: origin },
  stdio: ['ignore', 'pipe', 'pipe'],
});
let output = '';
server.stdout.on('data', (chunk) => { output += chunk; });
server.stderr.on('data', (chunk) => { output += chunk; });

const client = new pg.Client({ connectionString: testUrl });
let connected = false;
let workspaceId = null;

async function ready() {
  for (let i = 0; i < 60; i += 1) {
    if (server.exitCode !== null) throw new Error(output.slice(-1000));
    try { if ((await fetch(`${base}/health`)).ok) return; } catch { /* waiting */ }
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error(`API timeout: ${output.slice(-800)}`);
}

try {
  await ready();
  await client.connect();
  connected = true;

  const reg = await fetch(`${base}/auth/register`, {
    method: 'POST',
    headers: { origin, 'content-type': 'application/json' },
    body: JSON.stringify({ email, password: 'Long-test-password-123!', displayName: 'Load Tester' }),
  });
  assert.equal(reg.status, 201);
  const user = await reg.json();
  const cookie = reg.headers.get('set-cookie')?.split(';')[0];

  const wsRes = await fetch(`${base}/workspaces`, {
    method: 'POST',
    headers: { origin, cookie, 'content-type': 'application/json' },
    body: JSON.stringify({ name: 'Load Benchmark 100x100' }),
  });
  assert.equal(wsRes.status, 201);
  workspaceId = (await wsRes.json()).id;

  // Seed 100 tasks directly in DB so we stay well below API per-minute throttler while testing API read/write at 100x100 scale
  const taskIds = [];
  for (let i = 0; i < 100; i++) {
    const id = randomUUID();
    taskIds.push(id);
    const status = i < 40 ? 'todo' : i < 75 ? 'in_progress' : 'done';
    await client.query(
      'INSERT INTO tasks (id, workspace_id, title, status, priority, sort_order, created_by_user_id) VALUES ($1, $2, $3, $4, $5, $6, $7)',
      [id, workspaceId, `Benchmark Task #${i + 1}`, status, i % 3 === 0 ? 'high' : 'normal', BigInt((i + 1) * 1000), user.id],
    );
  }

  // Build 100 canvas nodes (80 task nodes + 18 notes + 2 frames) and 40 edges
  const nodes = [];
  for (let i = 0; i < 80; i++) {
    nodes.push({ id: randomUUID(), type: 'task', taskId: taskIds[i], text: null, color: null, x: (i % 10) * 280, y: Math.floor(i / 10) * 180, hidden: false });
  }
  for (let i = 0; i < 18; i++) {
    nodes.push({ id: randomUUID(), type: 'note', taskId: null, text: `Sticky Note ${i + 1}`, color: ['yellow', 'green', 'pink'][i % 3], x: i * 220, y: 1600, hidden: false });
  }
  nodes.push({ id: randomUUID(), type: 'frame', taskId: null, text: 'Frame A', color: 'blue', x: -40, y: -40, width: 1400, height: 800, hidden: false });
  nodes.push({ id: randomUUID(), type: 'frame', taskId: null, text: 'Frame B', color: 'purple', x: 1420, y: -40, width: 1400, height: 800, hidden: false });

  const edges = [];
  for (let i = 0; i < 30; i++) {
    edges.push({ source: nodes[i].id, target: nodes[i + 1].id, kind: 'dependency' });
  }
  for (let i = 0; i < 10; i++) {
    edges.push({ source: nodes[80 + i].id, target: nodes[i].id, kind: 'association' });
  }

  const putStart = performance.now();
  const saveRes = await fetch(`${base}/workspaces/${workspaceId}/canvas`, {
    method: 'PUT',
    headers: { origin, cookie, 'content-type': 'application/json' },
    body: JSON.stringify({ version: '1', nodes, edges }),
  });
  const putMs = Math.round(performance.now() - putStart);
  assert.equal(saveRes.status, 200, await saveRes.clone().text());

  const loadStart = performance.now();
  const pages = [];
  for (let p = 1; p <= 5; p++) {
    pages.push(fetch(`${base}/workspaces/${workspaceId}/tasks?page=${p}`, { headers: { cookie } }));
  }
  const [canvasRes, ...taskPages] = await Promise.all([
    fetch(`${base}/workspaces/${workspaceId}/canvas`, { headers: { cookie } }),
    ...pages,
  ]);
  const loadMs = Math.round(performance.now() - loadStart);
  assert.equal(canvasRes.status, 200);
  for (const tp of taskPages) assert.equal(tp.status, 200);
  const loadedCanvas = await canvasRes.json();
  assert.equal(loadedCanvas.nodes.length, 100);
  assert.equal(loadedCanvas.edges.length, 40);
  assert.ok(putMs < 3000, `Expected 100-node PUT < 3000ms, got ${putMs}ms`);
  assert.ok(loadMs < 2000, `Expected 100-task + 100-node load < 2000ms, got ${loadMs}ms`);

  // Concurrent OCC burst (4 parallel PUTs on version '2' -> exactly 1 succeeds 200, 3 return 409)
  const burst = await Promise.all(
    Array.from({ length: 4 }, (_, idx) =>
      fetch(`${base}/workspaces/${workspaceId}/canvas`, {
        method: 'PUT',
        headers: { origin, cookie, 'content-type': 'application/json' },
        body: JSON.stringify({
          version: loadedCanvas.version,
          nodes: loadedCanvas.nodes.map((n, ni) => ni === 0 ? { ...n, x: 50 + idx } : n),
          edges: loadedCanvas.edges,
        }),
      }),
    ),
  );
  const statuses = burst.map((r) => r.status).sort((a, b) => a - b);
  assert.deepEqual(statuses, [200, 409, 409, 409]);

  console.log(`Load smoke passed (100 tasks, 100 canvas nodes, 40 edges): PUT=${putMs}ms, Load=${loadMs}ms, ConcurrentOCC=${statuses.join(',')}`);
} finally {
  if (connected) {
    if (workspaceId) await client.query('DELETE FROM workspaces WHERE id = $1', [workspaceId]);
    await client.query('DELETE FROM users WHERE email = $1', [email]);
    await client.end();
  }
  server.kill();
}
