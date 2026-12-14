import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import { chromium } from 'playwright';

const fetch = globalThis.fetch;
const baseUrl = (process.env.BASE_URL || 'http://localhost:5173').replace(/\/+$/, '');
const chromePath = 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const email = `session-e2e-${randomUUID()}@example.test`;
const password = 'Long-test-password-123!';
const displayName = 'Session Sync Tester';

const pageErrors = [];
let browser;
let contextA;
let contextB;

function trackPageErrors(page, label) {
  page.on('pageerror', (error) => {
    pageErrors.push(`[${label}] ${error.message}`);
  });
}

try {
  const healthRes = await fetch(baseUrl);
  assert.equal(healthRes.ok, true, `Expected ${baseUrl} to respond with 2xx, got ${healthRes.status}`);

  browser = await chromium.launch({
    headless: true,
    ...(existsSync(chromePath) ? { executablePath: chromePath } : {}),
  });

  // 1. Register a fresh user in Context A
  contextA = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const pageA = await contextA.newPage();
  trackPageErrors(pageA, 'contextA');

  await pageA.goto(baseUrl, { waitUntil: 'networkidle' });
  await pageA.getByRole('tab', { name: 'Đăng ký' }).click();
  await pageA.getByRole('textbox', { name: 'Tên hiển thị' }).fill(displayName);
  await pageA.getByRole('textbox', { name: 'Email của bạn' }).fill(email);
  await pageA.getByLabel('Mật khẩu', { exact: true }).fill(password);
  await pageA.locator('form').getByRole('button', { name: 'Tạo tài khoản' }).click();
  await pageA.getByRole('heading', { name: /Chào bạn,/ }).waitFor({ timeout: 15000 });

  // 2. Navigate to Account & Settings in Context A and verify SessionSettings
  await pageA.getByRole('link', { name: 'Tài khoản & Cài đặt' }).click();
  const sessionSectionA = pageA.locator('section[aria-labelledby="active-session-title"]');
  await sessionSectionA.getByRole('heading', { name: 'Phiên đăng nhập' }).waitFor();

  const currentSessionA = sessionSectionA.locator('ul > li[data-current="true"]');
  await currentSessionA.waitFor();
  const deviceLabelA = await currentSessionA.locator('span.font-semibold').first().textContent();
  assert.ok(deviceLabelA && deviceLabelA.trim().length > 0, 'Expected non-empty device label for active session');
  await currentSessionA.getByText('Phiên hiện tại', { exact: true }).waitFor();

  const refreshBtnA = sessionSectionA.getByRole('button', { name: 'Làm mới' });
  await refreshBtnA.waitFor();
  assert.equal(await refreshBtnA.isVisible(), true);

  // Leave Context A standing on the Dashboard (outside any Workspace)
  await pageA.getByRole('link', { name: 'Tổng quan' }).click();
  await pageA.getByRole('heading', { name: /Chào bạn,/ }).waitFor();

  // 3. Log in with the same user in Context B, refresh sessions, and revoke Context A's session
  contextB = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const pageB = await contextB.newPage();
  trackPageErrors(pageB, 'contextB:tab1');

  await pageB.goto(baseUrl, { waitUntil: 'networkidle' });
  await pageB.getByRole('textbox', { name: 'Email của bạn' }).fill(email);
  await pageB.getByLabel('Mật khẩu', { exact: true }).fill(password);
  await pageB.locator('form').getByRole('button', { name: 'Đăng nhập vào Canvas' }).click();
  await pageB.getByRole('heading', { name: /Chào bạn,/ }).waitFor({ timeout: 15000 });

  await pageB.getByRole('link', { name: 'Tài khoản & Cài đặt' }).click();
  const sessionSectionB = pageB.locator('section[aria-labelledby="active-session-title"]');
  await sessionSectionB.getByRole('heading', { name: 'Phiên đăng nhập' }).waitFor();

  const sessionsRefreshPromise = pageB.waitForResponse(
    (response) => response.url().includes('/api/auth/sessions') && response.request().method() === 'GET' && response.status() === 200,
  );
  await sessionSectionB.getByRole('button', { name: 'Làm mới' }).click();
  await sessionsRefreshPromise;

  await sessionSectionB.locator('ul > li').nth(1).waitFor();
  assert.equal(await sessionSectionB.locator('ul > li').count(), 2, 'Expected 2 active sessions in Context B');

  const otherSessionB = sessionSectionB.locator('ul > li[data-current="false"]');
  await otherSessionB.waitFor();
  const revokePromise = pageB.waitForResponse(
    (response) => response.url().includes('/api/auth/sessions/') && response.request().method() === 'DELETE' && response.ok(),
  );
  await otherSessionB.getByRole('button', { name: 'Đăng xuất phiên này' }).click();
  await revokePromise;

  await sessionSectionB.getByText('Đã đăng xuất phiên đã chọn.').waitFor();
  assert.equal(await sessionSectionB.locator('ul > li').count(), 1, 'Expected 1 remaining session after revocation');

  // Verify Context A (on Dashboard, outside any Workspace) is automatically signed out via WS session:revoked
  await pageA.locator('form').getByRole('button', { name: 'Đăng nhập vào Canvas' }).waitFor({ timeout: 15000 });
  await pageA.getByRole('heading', { name: 'Chào mừng trở lại!' }).waitFor();

  // 4. Open a second tab in Context B, sign out from tab 2, and verify tab 1 syncs sign-out
  const pageB2 = await contextB.newPage();
  trackPageErrors(pageB2, 'contextB:tab2');

  await pageB2.goto(baseUrl, { waitUntil: 'networkidle' });
  await pageB2.getByRole('heading', { name: /Chào bạn,/ }).waitFor({ timeout: 15000 });

  await pageB2.getByRole('button', { name: 'Đăng xuất', exact: true }).click();
  await pageB2.locator('form').getByRole('button', { name: 'Đăng nhập vào Canvas' }).waitFor({ timeout: 15000 });

  await pageB.locator('form').getByRole('button', { name: 'Đăng nhập vào Canvas' }).waitFor({ timeout: 15000 });
  await pageB.getByText('Tài khoản đã được đăng xuất hoặc chuyển đổi ở một tab khác.').waitFor({ timeout: 10000 });

  // 5. Assert zero uncaught page errors
  assert.deepEqual(pageErrors, [], `Unexpected page errors: ${pageErrors.join(' | ')}`);
  console.log('verify-session-sync: PASS');
} finally {
  await contextA?.close().catch(() => {});
  await contextB?.close().catch(() => {});
  await browser?.close().catch(() => {});
}
