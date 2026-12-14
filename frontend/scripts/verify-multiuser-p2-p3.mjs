import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, resolve } from 'node:path';
import { setTimeout } from 'node:timers';
import { URL, fileURLToPath } from 'node:url';
import { chromium } from 'playwright';

const fetch = globalThis.fetch;
const frontendDir = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const backendDir = resolve(frontendDir, '..', 'backend');
const backendRequire = createRequire(resolve(backendDir, 'package.json'));
const dotenv = backendRequire('dotenv');
const pg = backendRequire('pg');
const env = dotenv.config({ path: resolve(backendDir, '.env'), quiet: true }).parsed;

if (!env?.DATABASE_URL) throw new Error('Backend DATABASE_URL is missing');
const databaseUrl = new URL(env.DATABASE_URL);
if (databaseUrl.pathname !== '/collabcanvas') {
  throw new Error('Refusing to test an unexpected database');
}
databaseUrl.pathname = '/collabcanvas_test';
const testUrl = databaseUrl.toString();

const frontendUrl = 'http://localhost:5179';
const apiUrl = 'http://127.0.0.1:3107';
const ownerEmail = `multi-owner-${randomUUID()}@example.test`;
const memberEmail = `multi-editor-${randomUUID()}@example.test`;
const password = 'Long-test-password-123!';
const chromePath = 'C:/Program Files/Google/Chrome/Application/chrome.exe';

const api = spawn(process.execPath, ['dist/main.js'], {
  cwd: backendDir,
  env: { ...process.env, ...env, DATABASE_URL: testUrl, PORT: '3107', FRONTEND_ORIGIN: frontendUrl },
  stdio: ['ignore', 'pipe', 'pipe'],
});
let apiOutput = '';
api.stdout.on('data', (chunk) => { apiOutput += chunk; });
api.stderr.on('data', (chunk) => { apiOutput += chunk; });

const viteCli = resolve(frontendDir, 'node_modules/vite/bin/vite.js');
const viteProc = spawn(process.execPath, [viteCli, '--port', '5179', '--strictPort', '--host', '127.0.0.1'], {
  cwd: frontendDir,
  env: { ...process.env, API_PROXY_TARGET: apiUrl },
  stdio: ['ignore', 'pipe', 'pipe'],
});
let viteOutput = '';
viteProc.stdout.on('data', (chunk) => { viteOutput += chunk; });
viteProc.stderr.on('data', (chunk) => { viteOutput += chunk; });

const db = new pg.Client({ connectionString: testUrl });
let dbConnected = false;
let browser;
const httpFailures = [];
const pageErrors = [];
let allowNextDowngradeRejection = false;
let workspaceId = null;

async function ready() {
  for (let attempt = 0; attempt < 60; attempt += 1) {
    if (api.exitCode !== null) throw new Error(`Test API exited: ${apiOutput.slice(-800)}`);
    if (viteProc.exitCode !== null) throw new Error(`Test Vite exited: ${viteOutput.slice(-800)}`);
    try {
      const [h, v] = await Promise.all([fetch(`${apiUrl}/api/health`), fetch(frontendUrl)]);
      if (h.ok && v.ok) return;
    } catch { /* Waiting for startup */ }
    await new Promise((resolvePromise) => setTimeout(resolvePromise, 150));
  }
  throw new Error(`Test servers did not start: ${apiOutput.slice(-600)} | ${viteOutput.slice(-600)}`);
}

async function attachApiMonitor(page) {
  page.on('pageerror', (error) => pageErrors.push(error.message));
  page.on('response', (response) => {
    const target = new URL(response.url());
    if (!target.pathname.startsWith('/api/')) return;
    if (allowNextDowngradeRejection && response.status() === 403 && target.pathname.includes('/tasks/')) {
      return;
    }
    if (response.status() >= 400 && !(target.pathname === '/api/auth/me' && response.status() === 401)) {
      httpFailures.push(`${response.request().method()} ${target.pathname}: ${response.status()}`);
    }
  });
}

function localDateIsoKey(date) {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

try {
  await ready();
  await db.connect();
  dbConnected = true;
  assert.equal((await fetch(frontendUrl)).status, 200);

  browser = await chromium.launch({
    headless: true,
    ...(existsSync(chromePath) ? { executablePath: chromePath } : {}),
  });

  // 1. Register both accounts and log Owner into Context A
  const ownerCtx = await browser.newContext({ viewport: { width: 1440, height: 900 }, acceptDownloads: true });
  const ownerPage = await ownerCtx.newPage();
  await attachApiMonitor(ownerPage);

  const memberReg = await fetch(`${apiUrl}/api/auth/register`, {
    method: 'POST',
    headers: { origin: frontendUrl, 'content-type': 'application/json' },
    body: JSON.stringify({ email: memberEmail, password, displayName: 'Lan Editor' }),
  });
  assert.equal(memberReg.status, 201);
  const memberUser = await memberReg.json();

  await ownerPage.goto(frontendUrl, { waitUntil: 'networkidle' });
  await ownerPage.getByRole('tab', { name: 'Đăng ký' }).click();
  await ownerPage.getByRole('textbox', { name: 'Tên hiển thị' }).fill('Hiep Owner');
  await ownerPage.getByRole('textbox', { name: 'Email của bạn' }).fill(ownerEmail);
  await ownerPage.getByLabel('Mật khẩu', { exact: true }).fill(password);
  await ownerPage.locator('form').getByRole('button', { name: 'Tạo tài khoản' }).click();
  await ownerPage.getByRole('heading', { name: /Chào bạn,/ }).waitFor();

  // 2. Create Workspace using Software Sprint Starter Template (1.8)
  await ownerPage.getByRole('button', { name: 'Tạo không gian làm việc', exact: true }).click();
  await ownerPage.getByLabel('Tên không gian').fill('Multiuser Sprint Workspace');
  await ownerPage.getByRole('button', { name: /Sprint Phần mềm/ }).click();
  await ownerPage.locator('form').getByRole('button', { name: 'Tạo không gian & Bắt đầu' }).click();
  await ownerPage.locator('.kanban-card').nth(3).waitFor();

  workspaceId = new URL(ownerPage.url().replace('#', '')).pathname.split('/').pop();
  assert.ok(workspaceId);

  // 3. Verify Labels CRUD, Filtering & Inspector Assignment
  const sprintTaskTitle = 'Xây dựng đồng bộ Kanban & Canvas thời gian thực';
  await ownerPage.locator('.kanban-card', { hasText: sprintTaskTitle }).click();
  await ownerPage.getByRole('button', { name: 'Quản lý nhãn' }).click();
  await ownerPage.getByLabel('Tên nhãn (VD: Backend, Gấp...)').fill('E2E Tag');
  const labelCreateRes = ownerPage.waitForResponse((r) => r.url().includes('/labels') && r.request().method() === 'POST' && r.ok());
  await ownerPage.getByRole('button', { name: 'Tạo nhãn mới' }).click();
  await labelCreateRes;
  await ownerPage.locator('.kanban-card', { hasText: 'E2E Tag' }).first().waitFor();

  // Filter Kanban by label
  await ownerPage.getByRole('button', { name: 'Đóng bảng chi tiết' }).click();
  const labelFilterReq = ownerPage.waitForResponse((r) => r.url().includes('/tasks?') && r.url().includes('labelId=') && r.ok());
  await ownerPage.getByLabel('Mọi nhãn').selectOption({ label: 'E2E Tag' });
  await labelFilterReq;
  await ownerPage.waitForFunction(() => document.querySelectorAll('.kanban-card').length === 1);
  assert.equal(await ownerPage.locator('.kanban-card').count(), 1);
  await ownerPage.getByLabel('Mọi nhãn').selectOption('');
  await ownerPage.waitForFunction(() => document.querySelectorAll('.kanban-card').length === 4);
  assert.equal(await ownerPage.locator('.kanban-card').count(), 4);

  // 4. Invite Editor while offline -> assign task + @mention offline
  await ownerPage.getByRole('button', { name: 'Chia sẻ', exact: true }).click();
  const shareDialog = ownerPage.getByRole('dialog');
  await shareDialog.waitFor();
  await shareDialog.getByLabel('Mời thành viên').fill(memberEmail);
  await shareDialog.getByLabel('Vai trò').selectOption('editor');
  await shareDialog.getByRole('button', { name: 'Tạo liên kết mời' }).click();
  await shareDialog.getByText(memberEmail).first().waitFor();
  await shareDialog.getByRole('button', { name: 'Đóng' }).click();

  // Accept via Context B once, then close Member tab to simulate offline mention + assignment!
  const memberCtx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  let memberPage = await memberCtx.newPage();
  await attachApiMonitor(memberPage);
  await memberPage.goto(frontendUrl, { waitUntil: 'networkidle' });
  await memberPage.getByRole('textbox', { name: 'Email của bạn' }).fill(memberEmail);
  await memberPage.getByLabel('Mật khẩu', { exact: true }).fill(password);
  await memberPage.locator('form').getByRole('button', { name: 'Đăng nhập vào Canvas' }).click();
  await memberPage.getByRole('heading', { name: /Chào bạn,/ }).waitFor();
  await memberPage.getByRole('button', { name: 'Chấp nhận', exact: true }).first().click();
  await memberPage.getByRole('button', { name: /Multiuser Sprint Workspace/ }).waitFor();
  // Take Member offline by closing page temporarily
  await memberPage.close();

  // Reload owner members list so Lan Editor appears in assignee checkboxes & @mention autocomplete
  await ownerPage.reload({ waitUntil: 'networkidle' });
  await ownerPage.locator('.kanban-card', { hasText: sprintTaskTitle }).click();
  await Promise.all([
    ownerPage.waitForResponse((r) => r.url().includes('/assignees') && r.request().method() === 'PUT' && r.ok()),
    ownerPage.getByRole('checkbox', { name: 'Lan Editor' }).click(),
  ]);

  // Set due date to within 12 hours (today end of day) so Due Reminder triggers for Member!
  const todayKey = localDateIsoKey(new Date());
  await Promise.all([
    ownerPage.waitForResponse((r) => r.url().includes('/tasks/') && r.request().method() === 'PATCH' && r.ok()),
    ownerPage.locator('#task-due').fill(todayKey),
  ]);

  // Post @mention comment while Member is offline
  await Promise.all([
    ownerPage.waitForResponse((r) => r.url().endsWith('/comments') && r.request().method() === 'POST' && r.ok()),
    (async () => {
      await ownerPage.getByPlaceholder('Viết bình luận hoặc @nhắc tên...').fill('Chào @Lan Editor kiểm tra luồng này nhé!');
      await ownerPage.getByRole('button', { name: 'Gửi', exact: true }).click();
    })(),
  ]);

  // 5. Interactive Calendar: quick-create on date + drag-and-drop reschedule
  await ownerPage.getByRole('button', { name: 'Đóng bảng chi tiết' }).click();
  await ownerPage.getByRole('button', { name: 'Lịch hạn chót', exact: true }).click();
  const tomorrow = new Date();
  tomorrow.setDate(tomorrow.getDate() + 1);
  const tomorrowKey = localDateIsoKey(tomorrow);
  const dayAfter = new Date();
  dayAfter.setDate(dayAfter.getDate() + 2);
  const dayAfterKey = localDateIsoKey(dayAfter);

  const quickCreateBtn = ownerPage.locator(`button[aria-label="Tạo việc ngày ${tomorrowKey}"]`);
  await quickCreateBtn.click({ force: true });
  const quickTaskReq = ownerPage.waitForResponse((r) => r.url().endsWith('/tasks') && r.request().method() === 'POST' && r.ok());
  await ownerPage.getByLabel('Tên công việc...').fill('Calendar quick task');
  await ownerPage.getByLabel('Tên công việc...').press('Enter');
  const quickCreated = await (await quickTaskReq).json();
  await ownerPage.getByRole('button', { name: 'Đóng bảng chi tiết' }).click();
  await ownerPage.locator(`[data-calendar-date="${tomorrowKey}"] [data-calendar-task-id="${quickCreated.id}"]`).waitFor();

  await Promise.all([
    ownerPage.waitForResponse((r) => r.url().endsWith(`/tasks/${quickCreated.id}`) && r.request().method() === 'PATCH' && r.ok()),
    ownerPage
      .locator(`[data-calendar-date="${tomorrowKey}"] [data-calendar-task-id="${quickCreated.id}"]`)
      .dragTo(ownerPage.locator(`[data-calendar-date="${dayAfterKey}"]`)),
  ]);
  await ownerPage.locator(`[data-calendar-date="${dayAfterKey}"] [data-calendar-task-id="${quickCreated.id}"]`).waitFor();

  // 6. Canvas Spatial Frames + Multi-select Alignment + PNG Export
  await ownerPage.getByRole('button', { name: 'Canvas', exact: true }).click();
  await ownerPage.locator('.react-flow__node-frame').first().waitFor();
  await ownerPage.getByRole('button', { name: 'Thêm khung nhóm', exact: true }).click();
  await ownerPage.locator('#frame-title-input').fill('Khung mới kiểm thử');
  await ownerPage.locator('#frame-title-input').blur();
  await ownerPage.waitForTimeout(300);
  await ownerPage.getByRole('button', { name: 'Đóng bảng chi tiết' }).click();

  const [pngDownload] = await Promise.all([
    ownerPage.waitForEvent('download'),
    ownerPage.getByRole('button', { name: 'Xuất ảnh PNG', exact: true }).click(),
  ]);
  assert.ok(pngDownload.suggestedFilename().endsWith('.png'));

  // 7. Command Palette (Ctrl+K) -> Analytics -> UTF-8 BOM CSV Export
  await ownerPage.keyboard.press('Control+k');
  const paletteDialog = ownerPage.getByRole('dialog', { name: /Bảng lệnh|lệnh nhanh/i });
  await paletteDialog.waitFor();
  await paletteDialog.getByRole('textbox').fill('Phân tích');
  await paletteDialog.getByRole('textbox').press('Enter');
  await ownerPage.getByRole('heading', { name: 'Phân tích tiến độ & Khối lượng' }).waitFor();

  const [csvDownload] = await Promise.all([
    ownerPage.waitForEvent('download'),
    ownerPage.getByRole('button', { name: 'Xuất báo cáo CSV', exact: true }).click(),
  ]);
  assert.ok(csvDownload.suggestedFilename().endsWith('-tasks.csv'));
  const csvPath = await csvDownload.path();
  const csvContent = readFileSync(csvPath, 'utf8');
  assert.ok(csvContent.startsWith('\uFEFF'), 'CSV export missing UTF-8 BOM');
  assert.ok(csvContent.includes('E2E Tag'), 'CSV export missing custom label column data');

  // 8. Activity View expanded filters & Open task jump
  await ownerPage.getByRole('button', { name: 'Hoạt động', exact: true }).click();
  await ownerPage.locator('.activity-row').first().waitFor();
  await Promise.all([
    ownerPage.waitForResponse((r) => r.url().includes('/activity?') && r.url().includes('action=comment_created') && r.ok()),
    ownerPage.getByLabel('Hành động').selectOption('comment_created'),
  ]);
  await ownerPage.locator('.activity-row', { hasText: sprintTaskTitle }).first().waitFor();
  await Promise.all([
    ownerPage.waitForResponse((r) => r.url().includes('/tasks/') && r.request().method() === 'GET' && r.ok()),
    ownerPage.getByRole('button', { name: 'Mở thẻ' }).first().click(),
  ]);
  await ownerPage.waitForFunction((expected) => document.querySelector('#task-title')?.value === expected, sprintTaskTitle);
  assert.equal(await ownerPage.locator('#task-title').inputValue(), sprintTaskTitle);
  await ownerPage.getByRole('button', { name: 'Đóng bảng chi tiết' }).click();
  await ownerPage.locator('button[title="Dạng bảng Kanban"]').click();
  await ownerPage.getByRole('heading', { name: 'Bảng công việc', exact: true }).waitFor();

  // 9. Context B (Member) opens fresh session -> checks unread offline mention + assignment + Due Reminder -> navigates to task -> realtime Kanban <-> Canvas comment/reply/delete sync
  memberPage = await memberCtx.newPage();
  await attachApiMonitor(memberPage);
  await memberPage.goto(frontendUrl, { waitUntil: 'networkidle' });
  const bellBtn = memberPage.getByRole('button', { name: 'Thông báo' });
  await bellBtn.click();
  await memberPage.getByText('Nhắc hạn công việc của bạn').waitFor();
  await memberPage.getByText(/Kiểm tra luồng này nhé/i).waitFor();
  await memberPage.getByText(/Bạn được giao công việc/i).waitFor();
  // Click mention item to deep-link into the exact task
  await memberPage.getByText(/Kiểm tra luồng này nhé/i).click();
  await memberPage.locator('#task-title').waitFor();
  assert.equal(await memberPage.locator('#task-title').inputValue(), sprintTaskTitle);

  // Move Context B to Canvas while keeping the same task inspector open (cross-view Kanban <-> Canvas sync!)
  await memberPage.getByRole('button', { name: 'Canvas', exact: true }).click();
  await memberPage.locator('.react-flow__node-task', { hasText: sprintTaskTitle }).click();
  await memberPage.getByText('Chào @Lan Editor kiểm tra luồng này nhé!').waitFor();

  // Owner opens the same task in Kanban on Context A and posts a reply + edits + soft-deletes root comment preserving reply placeholder
  await ownerPage.locator('.kanban-card', { hasText: sprintTaskTitle }).click();
  await ownerPage.getByRole('button', { name: 'Trả lời' }).first().click();
  await ownerPage.getByPlaceholder('Viết bình luận hoặc @nhắc tên...').fill('Phản hồi realtime từ Kanban!');
  await ownerPage.getByRole('button', { name: 'Gửi', exact: true }).click();
  await memberPage.getByText('Phản hồi realtime từ Kanban!').waitFor();

  // Edit reply and verify realtime comment:updated in Canvas
  await ownerPage.getByRole('button', { name: 'Sửa', exact: true }).last().click();
  await ownerPage.getByRole('textbox', { name: 'Sửa', exact: true }).fill('Phản hồi realtime đã chỉnh sửa!');
  await ownerPage.getByRole('button', { name: 'Lưu', exact: true }).click();
  await memberPage.getByText('Phản hồi realtime đã chỉnh sửa!').waitFor();

  // Soft-delete root comment and verify "[Bình luận đã bị xóa]" + reply context preserved realtime
  await ownerPage.getByRole('button', { name: 'Xóa', exact: true }).first().click();
  await memberPage.getByText('[Bình luận đã bị xóa]').waitFor();
  await memberPage.getByText('Phản hồi realtime đã chỉnh sửa!').waitFor();

  // 10. Member has an unsaved local title draft, Owner downgrades Member -> Viewer then removes -> verify draft preserved & read-only / expulsion
  allowNextDowngradeRejection = true;
  await memberPage.locator('#task-title').fill('Bản nháp chưa lưu của Lan');
  await ownerPage.getByRole('button', { name: 'Đóng bảng chi tiết' }).click();
  const memberRoleReq = ownerPage.waitForResponse((r) => r.url().includes(`/members/${memberUser.id}`) && r.request().method() === 'PATCH' && r.ok());
  await ownerPage.getByRole('button', { name: 'Chia sẻ', exact: true }).click();
  await ownerPage.getByRole('dialog').getByLabel('Vai trò: Lan Editor').selectOption('viewer');
  await memberRoleReq;
  await memberPage.waitForTimeout(800);
  allowNextDowngradeRejection = false;
  assert.equal(await memberPage.locator('#task-title').isDisabled(), true);
  assert.equal(await memberPage.locator('#task-title').inputValue(), 'Bản nháp chưa lưu của Lan');

  // Revoke Member -> Context B should return to dashboard
  const removeReq = ownerPage.waitForResponse((r) => r.url().includes(`/members/${memberUser.id}`) && r.request().method() === 'DELETE' && r.ok());
  await ownerPage.getByRole('dialog').getByRole('button', { name: 'Xóa khỏi nhóm' }).click();
  await ownerPage.getByRole('dialog').getByRole('button', { name: 'Xác nhận xóa' }).click();
  await removeReq;
  await ownerPage.getByRole('dialog').getByRole('button', { name: 'Đóng' }).click();
  await memberPage.getByRole('heading', { name: /Chào bạn,/ }).waitFor();

  // 11. Light/Dark & EN/VI & Mobile 390px horizontal overflow check on Owner page
  await ownerPage.getByRole('button', { name: 'EN', exact: true }).click();
  await ownerPage.getByRole('heading', { name: 'Task board' }).waitFor();
  await ownerPage.getByRole('button', { name: 'VI', exact: true }).click();
  await ownerPage.getByRole('button', { name: 'Bật Light Mode' }).click();
  await ownerPage.waitForFunction(() => document.documentElement.dataset.theme === 'light');
  await ownerPage.setViewportSize({ width: 390, height: 844 });
  await ownerPage.waitForTimeout(250);
  const overflow = await ownerPage.evaluate(() => document.documentElement.scrollWidth > window.innerWidth);
  assert.equal(overflow, false, 'Mobile 390px horizontal overflow detected');

  assert.deepEqual(httpFailures, []);
  assert.deepEqual(pageErrors, []);
  console.log(JSON.stringify({
    passed: true,
    multiuserSuite: 'P2+P3+Handoff-1.3..1.11..3.4',
    templateSeeded: true,
    labelsFiltered: true,
    calendarQuickAddAndDragDrop: true,
    canvasFrameAndPngExport: true,
    commandPaletteAndCsvBom: true,
    activityFiltersAndTaskJump: true,
    offlineMentionDueReminderAndRealtimeKanbanCanvas: true,
    roleDowngradeDraftPreservedAndExpulsion: true,
    httpFailures,
    pageErrors,
  }));
} catch (error) {
  console.error(JSON.stringify({ passed: false, reason: error.stack, httpFailures, pageErrors }));
  process.exitCode = 1;
} finally {
  if (browser) await browser.close();
  if (dbConnected) {
    try {
      if (workspaceId) {
        await db.query('DELETE FROM workspaces WHERE id = $1', [workspaceId]);
      }
      await db.query('DELETE FROM users WHERE email = ANY($1::text[])', [[ownerEmail, memberEmail]]);
    } finally {
      await db.end();
    }
  }
  viteProc.kill();
  api.kill();
}
