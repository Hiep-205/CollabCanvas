import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import dotenv from 'dotenv';
import pg from 'pg';
import { extractSessionMetadata, parseDeviceLabel } from '../dist/modules/auth/auth.service.js';

dotenv.config({ quiet: true });
const databaseUrl = new URL(process.env.DATABASE_URL);
if (databaseUrl.pathname !== '/collabcanvas') throw new Error('Expected the local collabcanvas URL');
databaseUrl.pathname = '/collabcanvas_test';
const testUrl = databaseUrl.toString();
const port = '3113';
const origin = 'http://localhost:5173';
const base = `http://127.0.0.1:${port}/api`;
const email = `lifecycle-${randomUUID()}@example.test`;
const cleanupEmail = `cleanup-${randomUUID()}@example.test`;
const password = 'Long-test-password-123!';

let output = '';
let server = null;

async function ready() {
  for (let attempt = 0; attempt < 50; attempt += 1) {
    if (server.exitCode !== null) throw new Error(`API exited: ${output.slice(-1000)}`);
    try {
      const response = await fetch(`${base}/health`);
      if (response.ok) return;
    } catch { /* waiting */ }
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error(`API did not start: ${output.slice(-1000)}`);
}

async function post(path, body, cookie, extraHeaders = {}) {
  return fetch(`${base}/auth/${path}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', origin, ...(cookie ? { cookie } : {}), ...extraHeaders },
    body: JSON.stringify(body),
  });
}

function sha256Hex(value) {
  return createHash('sha256').update(value).digest('hex');
}

function parseMaxAge(setCookieHeader) {
  const match = /Max-Age=(\d+)/i.exec(setCookieHeader ?? '');
  return match ? Number(match[1]) : null;
}

const client = new pg.Client({ connectionString: testUrl });
let connected = false;
let ownedWorkspaceId = null;

try {
  // 0a. Verify metadata extraction & device label parsing
  assert.equal(
    parseDeviceLabel(
      'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36 Edg/131.0.0.0',
    ),
    'Edge · Windows',
  );
  assert.equal(
    parseDeviceLabel(
      'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
    ),
    'Chrome · macOS',
  );
  assert.equal(
    parseDeviceLabel(
      'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36',
    ),
    'Chrome · Android',
  );
  assert.equal(
    parseDeviceLabel(
      'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1',
    ),
    'Safari · iPhone',
  );
  assert.equal(
    parseDeviceLabel('Mozilla/5.0 (X11; Ubuntu; Linux x86_64; rv:132.0) Gecko/20100101 Firefox/132.0'),
    'Firefox · Linux',
  );
  assert.equal(parseDeviceLabel('node'), 'Node.js / API Client');
  assert.equal(parseDeviceLabel('Playwright/1.49.0'), 'Playwright');
  assert.equal(parseDeviceLabel(''), 'Unknown device');

  const metaSanitized = extractSessionMetadata(`Mozilla/5.0\r\n\x00\x7f ${'x'.repeat(600)}`, '::ffff:192.0.2.10');
  assert.equal(metaSanitized.userAgent.length, 512);
  assert.equal(/[\x00-\x1f\x7f]/.test(metaSanitized.userAgent), false);
  assert.equal(metaSanitized.ipAddress, '192.0.2.10');
  assert.equal(extractSessionMetadata('node', '::1').ipAddress, '127.0.0.1');
  assert.equal(extractSessionMetadata('node', 'not-an-ip').ipAddress, null);

  // 0b. Seed expired & revoked session fixtures before server startup to verify cleanupExpiredSessions
  await client.connect();
  connected = true;

  const cleanupUser = await client.query(
    'INSERT INTO users (email, password_hash, display_name) VALUES ($1, $2, $3) RETURNING id',
    [cleanupEmail, 'cleanup-hash', 'Cleanup User'],
  );
  const cleanupUserId = cleanupUser.rows[0].id;

  const expiredOldId = (
    await client.query(
      "INSERT INTO user_sessions (user_id, refresh_token_hash, created_at, expires_at) VALUES ($1, $2, NOW() - interval '15 days', NOW() - interval '8 days') RETURNING id",
      [cleanupUserId, sha256Hex(randomBytes(32).toString('base64url'))],
    )
  ).rows[0].id;
  const revokedOldId = (
    await client.query(
      "INSERT INTO user_sessions (user_id, refresh_token_hash, created_at, expires_at, revoked_at) VALUES ($1, $2, NOW() - interval '35 days', NOW() + interval '1 day', NOW() - interval '31 days') RETURNING id",
      [cleanupUserId, sha256Hex(randomBytes(32).toString('base64url'))],
    )
  ).rows[0].id;
  const expiredGraceId = (
    await client.query(
      "INSERT INTO user_sessions (user_id, refresh_token_hash, created_at, expires_at) VALUES ($1, $2, NOW() - interval '9 days', NOW() - interval '2 days') RETURNING id",
      [cleanupUserId, sha256Hex(randomBytes(32).toString('base64url'))],
    )
  ).rows[0].id;
  const revokedGraceId = (
    await client.query(
      "INSERT INTO user_sessions (user_id, refresh_token_hash, created_at, expires_at, revoked_at) VALUES ($1, $2, NOW() - interval '15 days', NOW() + interval '1 day', NOW() - interval '10 days') RETURNING id",
      [cleanupUserId, sha256Hex(randomBytes(32).toString('base64url'))],
    )
  ).rows[0].id;

  server = spawn(process.execPath, ['dist/main.js'], {
    cwd: process.cwd(),
    env: { ...process.env, DATABASE_URL: testUrl, PORT: port, FRONTEND_ORIGIN: origin },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  server.stdout.on('data', (chunk) => { output += chunk; });
  server.stderr.on('data', (chunk) => { output += chunk; });

  await ready();

  // Wait briefly for non-blocking onModuleInit cleanupExpiredSessions to finish
  let remainingIds = [];
  for (let i = 0; i < 40; i += 1) {
    const res = await client.query('SELECT id FROM user_sessions WHERE user_id = $1', [cleanupUserId]);
    remainingIds = res.rows.map((r) => r.id);
    if (!remainingIds.includes(expiredOldId) && !remainingIds.includes(revokedOldId)) {
      break;
    }
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  assert.equal(remainingIds.includes(expiredOldId), false, 'Expected >7d expired session to be purged');
  assert.equal(remainingIds.includes(revokedOldId), false, 'Expected >30d revoked session to be purged');
  assert.equal(remainingIds.includes(expiredGraceId), true, 'Expected 2d expired session within grace period to remain');
  assert.equal(remainingIds.includes(revokedGraceId), true, 'Expected 10d revoked session within grace period to remain');

  // 1. Register & login with distinct User-Agents and verify session metadata
  const edgeUa =
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36 Edg/131.0.0.0';
  const safariUa =
    'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1';

  const reg = await post(
    'register',
    { email, password, displayName: 'Lifecycle User' },
    undefined,
    { 'user-agent': edgeUa },
  );
  assert.equal(reg.status, 201);
  const user = await reg.json();
  const cookie = reg.headers.get('set-cookie')?.split(';')[0];

  const secondLogin = await post(
    'login',
    { email, password },
    undefined,
    { 'user-agent': safariUa, 'x-forwarded-for': '203.0.113.42' },
  );
  assert.equal(secondLogin.status, 200);
  const safariCookie = secondLogin.headers.get('set-cookie')?.split(';')[0];
  const safariToken = safariCookie?.split('=')[1];
  const safariHash = sha256Hex(safariToken);

  const sessionsRes = await fetch(`${base}/auth/sessions`, { headers: { cookie } });
  assert.equal(sessionsRes.status, 200);
  const sessionsBody = await sessionsRes.json();
  assert.equal(sessionsBody.items.length, 2);
  const currentSession = sessionsBody.items.find((item) => item.current);
  const otherSession = sessionsBody.items.find((item) => !item.current);
  assert.equal(currentSession.deviceLabel, 'Edge · Windows');
  assert.equal(currentSession.ipAddress, '127.0.0.1');
  assert(Date.parse(currentSession.expiresAt) > Date.now() + 6 * 24 * 60 * 60 * 1000);
  assert.equal(otherSession.deviceLabel, 'Safari · iPhone');
  assert.equal(otherSession.ipAddress, '203.0.113.42');
  assert(Date.parse(otherSession.expiresAt) > Date.now() + 6 * 24 * 60 * 60 * 1000);

  // 2. Sliding window renewal via /auth/me and SessionGuard (/auth/sessions)
  await client.query(
    "UPDATE user_sessions SET expires_at = NOW() + interval '1 day' WHERE refresh_token_hash = $1",
    [safariHash],
  );
  const renewedMe = await fetch(`${base}/auth/me`, { headers: { cookie: safariCookie } });
  assert.equal(renewedMe.status, 200);
  const renewedSetCookie = renewedMe.headers.get('set-cookie');
  assert.match(renewedSetCookie ?? '', /^cc_session=/);
  assert.match(renewedSetCookie ?? '', /HttpOnly/);
  assert.match(renewedSetCookie ?? '', /SameSite=Lax/i);
  const renewedMaxAge = parseMaxAge(renewedSetCookie);
  assert(renewedMaxAge !== null && renewedMaxAge > 6 * 86400 && renewedMaxAge <= 7 * 86400);

  const afterRenewRow = (
    await client.query('SELECT expires_at, last_used_at FROM user_sessions WHERE refresh_token_hash = $1', [safariHash])
  ).rows[0];
  assert(afterRenewRow.expires_at.getTime() > Date.now() + 6.5 * 86400 * 1000);

  // Also verify SessionGuard triggers sliding cookie refresh
  await client.query(
    "UPDATE user_sessions SET expires_at = NOW() + interval '1 day' WHERE refresh_token_hash = $1",
    [safariHash],
  );
  const renewedViaGuard = await fetch(`${base}/auth/sessions`, { headers: { cookie: safariCookie } });
  assert.equal(renewedViaGuard.status, 200);
  assert.match(renewedViaGuard.headers.get('set-cookie') ?? '', /^cc_session=/);

  // 3. Debounced last_used_at: immediate second call preserves last_used_at; >6 min old updates it
  const initialLastUsed = (
    await client.query('SELECT last_used_at FROM user_sessions WHERE refresh_token_hash = $1', [safariHash])
  ).rows[0].last_used_at;

  const immediateMe = await fetch(`${base}/auth/me`, { headers: { cookie: safariCookie } });
  assert.equal(immediateMe.status, 200);
  assert.equal(immediateMe.headers.get('set-cookie'), null, 'Non-expiring session should not reissue cookie');
  const secondLastUsed = (
    await client.query('SELECT last_used_at FROM user_sessions WHERE refresh_token_hash = $1', [safariHash])
  ).rows[0].last_used_at;
  assert.equal(secondLastUsed.getTime(), initialLastUsed.getTime(), 'Immediate call should preserve last_used_at');

  await client.query(
    "UPDATE user_sessions SET last_used_at = NOW() - interval '6 minutes' WHERE refresh_token_hash = $1",
    [safariHash],
  );
  const throttledElapsedMe = await fetch(`${base}/auth/me`, { headers: { cookie: safariCookie } });
  assert.equal(throttledElapsedMe.status, 200);
  const refreshedLastUsed = (
    await client.query('SELECT last_used_at FROM user_sessions WHERE refresh_token_hash = $1', [safariHash])
  ).rows[0].last_used_at;
  assert(refreshedLastUsed.getTime() > Date.now() - 10_000, 'Stale last_used_at (>5 min) should update');

  // 4. Sliding renewal capped by created_at + 30 days
  await client.query(
    "UPDATE user_sessions SET created_at = NOW() - interval '28 days', expires_at = NOW() + interval '1 day' WHERE refresh_token_hash = $1",
    [safariHash],
  );
  const cappedRenewMe = await fetch(`${base}/auth/me`, { headers: { cookie: safariCookie } });
  assert.equal(cappedRenewMe.status, 200);
  const cappedSetCookie = cappedRenewMe.headers.get('set-cookie');
  assert.match(cappedSetCookie ?? '', /^cc_session=/);
  const cappedMaxAge = parseMaxAge(cappedSetCookie);
  assert(cappedMaxAge !== null && cappedMaxAge > 1.5 * 86400 && cappedMaxAge < 2.5 * 86400);

  const cappedRow = (
    await client.query('SELECT created_at, expires_at FROM user_sessions WHERE refresh_token_hash = $1', [safariHash])
  ).rows[0];
  const expectedCap = cappedRow.created_at.getTime() + 30 * 24 * 60 * 60 * 1000;
  assert(Math.abs(cappedRow.expires_at.getTime() - expectedCap) < 5000, 'expires_at should cap at created_at + 30d');

  // 5. Absolute 30-day expiry cap: created_at = NOW() - 31 days rejects with 401 even if expires_at is future
  await client.query(
    "UPDATE user_sessions SET created_at = NOW() - interval '31 days', expires_at = NOW() + interval '5 days' WHERE refresh_token_hash = $1",
    [safariHash],
  );
  assert.equal((await fetch(`${base}/auth/me`, { headers: { cookie: safariCookie } })).status, 401);
  assert.equal((await fetch(`${base}/auth/sessions`, { headers: { cookie: safariCookie } })).status, 401);

  const activeOnlySessions = await (await fetch(`${base}/auth/sessions`, { headers: { cookie } })).json();
  assert.equal(activeOnlySessions.items.some((item) => item.id === otherSession.id), false);

  // 6. Forgot password + reset password
  assert.equal((await post('forgot-password', { email: `missing-${randomUUID()}@example.test` })).status, 200);
  assert.equal((await post('forgot-password', { email })).status, 200);
  const stored = await client.query('SELECT id, token_hash FROM password_reset_tokens WHERE user_id = $1 AND used_at IS NULL', [user.id]);
  assert.equal(stored.rows.length, 1);

  const rawResetToken = randomBytes(32).toString('base64url');
  const hashedResetToken = sha256Hex(rawResetToken);
  await client.query(
    'INSERT INTO password_reset_tokens (user_id, token_hash, expires_at) VALUES ($1, $2, NOW() + interval \'30 minutes\')',
    [user.id, hashedResetToken],
  );
  const resetPass = 'Reset-Password-789!';
  assert.equal((await post('reset-password', { token: rawResetToken, newPassword: resetPass })).status, 200);
  assert.equal((await fetch(`${base}/auth/me`, { headers: { cookie } })).status, 401);
  assert.equal((await post('reset-password', { token: rawResetToken, newPassword: resetPass })).status, 400);

  const loginReset = await post('login', { email, password: resetPass });
  assert.equal(loginReset.status, 200);
  const resetCookie = loginReset.headers.get('set-cookie')?.split(';')[0];

  // 7. Delete account blocks while owning workspace (409), then soft-deactivates keeping history intact
  const wsRes = await fetch(`${base}/workspaces`, {
    method: 'POST',
    headers: { origin, cookie: resetCookie, 'content-type': 'application/json' },
    body: JSON.stringify({ name: 'Delete Account Guard WS' }),
  });
  assert.equal(wsRes.status, 201);
  ownedWorkspaceId = (await wsRes.json()).id;

  assert.equal((await fetch(`${base}/auth/account`, { method: 'DELETE', headers: { origin, cookie: resetCookie } })).status, 409);

  assert.equal((await fetch(`${base}/workspaces/${ownedWorkspaceId}`, { method: 'DELETE', headers: { origin, cookie: resetCookie } })).status, 200);
  ownedWorkspaceId = null;

  assert.equal((await fetch(`${base}/auth/account`, { method: 'DELETE', headers: { origin, cookie: resetCookie } })).status, 200);
  assert.equal((await fetch(`${base}/auth/me`, { headers: { cookie: resetCookie } })).status, 401);
  assert.equal((await post('login', { email, password: resetPass })).status, 401);
  const dbRow = await client.query('SELECT is_active FROM users WHERE id = $1', [user.id]);
  assert.equal(dbRow.rows[0].is_active, false);

  console.log('Auth lifecycle smoke test passed against collabcanvas_test');
} finally {
  if (connected) {
    if (ownedWorkspaceId) await client.query('DELETE FROM workspaces WHERE id = $1', [ownedWorkspaceId]);
    await client.query('DELETE FROM users WHERE email = ANY($1::text[])', [[email, cleanupEmail]]);
    await client.end();
  }
  server?.kill();
}
