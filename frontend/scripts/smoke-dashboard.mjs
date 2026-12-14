import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { URL } from 'node:url';
import { chromium } from 'playwright';

const chromePath = 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const browser = await chromium.launch({ headless: true, ...(existsSync(chromePath) ? { executablePath: chromePath } : {}) });
const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
await page.addInitScript(() => {
  localStorage.setItem('collabcanvas.active_ws.11111111-1111-4111-8111-111111111111', '33333333-3333-4333-8333-333333333333');
});
const errors = [];
page.on('pageerror', (error) => errors.push(error.message));
const user = { id: '11111111-1111-4111-8111-111111111111', displayName: 'Hoàng Hiệp', email: 'hiep@example.test' };
const workspaces = [
  { id: '22222222-2222-4222-8222-222222222222', name: 'Đồ án CollabCanvas', description: 'Từ ý tưởng đến sản phẩm. Cùng nhóm xây dựng không gian làm việc trực quan.', role: 'owner' },
  { id: '33333333-3333-4333-8333-333333333333', name: 'Thiết kế trải nghiệm', description: 'Nghiên cứu người dùng, phác thảo luồng và hoàn thiện giao diện.', role: 'editor' },
  { id: '44444444-4444-4444-8444-444444444444', name: 'Kế hoạch học kỳ', description: 'Theo dõi các mốc học tập và chuẩn bị nội dung báo cáo.', role: 'viewer' },
];
const task = { id: '55555555-5555-4555-8555-555555555555', workspaceId: workspaces[1].id, title: 'Hoàn thiện luồng điều hướng', status: 'in_progress', priority: 'high', description: null, blockedReason: null, dueAt: '2099-12-01T00:00:00Z', sortOrder: '0', version: '1', assigneeIds: [user.id], checklist: [] };
const unassignedTask = { ...task, id: '99999999-9999-4999-8999-999999999999', title: 'Chuẩn bị bản khảo sát', status: 'todo', assigneeIds: [] };
const invitedWorkspace = { id: '77777777-7777-4777-8777-777777777777', name: 'Nhóm nghiên cứu' };
let invitations = [{ id: '66666666-6666-4666-8666-666666666666', workspace: invitedWorkspace, inviterName: 'An', role: 'editor', createdAt: new Date().toISOString(), expiresAt: '2099-01-01T00:00:00Z' }];
const linkToken = 'a'.repeat(43);
const renewedToken = 'b'.repeat(43);
let currentUser = user;
let sentInvitations = [];
const assignment = { id: 'cccccccc-cccc-4ccc-8ccc-cccccccccccc', taskId: task.id, taskTitle: task.title, workspaceId: task.workspaceId, workspaceName: workspaces[1].name, isRead: false, createdAt: new Date().toISOString() };
let failSummary = true;
let failCreate = true;
let managedMembers = [user, { id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', displayName: 'An', email: 'an@example.test', role: 'editor' }];
const respond = (route, status, body) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });
await page.route('**/api/**', async (route) => {
  const request = route.request();
  const url = new URL(request.url());
  const path = url.pathname;
  if (path === '/api/auth/me') return currentUser ? respond(route, 200, currentUser) : respond(route, 401, {});
  if (path === '/api/auth/logout') {
    currentUser = null;
    return respond(route, 200, {});
  }
  if (path === '/api/auth/register') {
    const { email, displayName } = request.postDataJSON();
    currentUser = { id: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', email, displayName };
    return respond(route, 201, currentUser);
  }
  if (path === '/api/workspaces' && request.method() === 'GET') {
    const second = url.searchParams.get('page') === '2';
    return respond(route, 200, { items: second ? workspaces.slice(2) : workspaces.slice(0, 2), nextPage: second ? null : 2 });
  }
  if (path === '/api/dashboard') {
    if (failSummary) return respond(route, 503, {});
    return respond(route, 200, { summary: { workspaceCount: workspaces.length, taskCount: 8, completedCount: 3, myOpenCount: 2, myOverdueCount: 1 }, tasks: [{ ...task, workspaceName: workspaces[1].name }], page: 1, nextPage: null, asOf: new Date().toISOString() });
  }
  if (path === '/api/invitations') return respond(route, 200, { items: invitations, nextPage: null });
  if (path === '/api/me/mentions') return respond(route, 200, { items: [], nextPage: null });
  if (path === '/api/me/assignment-notifications') {
    return respond(route, 200, { items: assignment.isRead && url.searchParams.get('status') === 'unread' ? [] : [assignment], unreadCount: assignment.isRead ? 0 : 1, nextPage: null });
  }
  if (path === `/api/me/assignment-notifications/${assignment.id}/read`) {
    assignment.isRead = true;
    return respond(route, 200, { success: true });
  }
  if (path.startsWith('/api/invitations/links/')) {
    if (!currentUser || currentUser.email !== 'member@example.test') return respond(route, 403, {});
    assert.equal(request.postDataJSON().token, renewedToken);
    return respond(route, 200, { workspace: invitedWorkspace, role: 'editor', accepted: path.endsWith('/accept') });
  }
  if (path.endsWith('/accept')) {
    workspaces.push({ ...invitations[0].workspace, role: 'editor' });
    invitations = [];
    return respond(route, 200, {});
  }
  if (path === '/api/workspaces' && request.method() === 'POST') {
    if (failCreate) { failCreate = false; return respond(route, 503, {}); }
    const created = { id: '88888888-8888-4888-8888-888888888888', ...request.postDataJSON(), role: 'owner' };
    workspaces.unshift(created);
    return respond(route, 201, created);
  }
  if (path.endsWith('/tasks')) return respond(route, 200, { items: path.includes(task.workspaceId) ? [task, unassignedTask].filter((item) => item.status === url.searchParams.get('status')) : [], nextPage: null });
  if (path.endsWith(`/tasks/${task.id}`)) return respond(route, 200, task);
  if (path.endsWith('/canvas')) return respond(route, 200, { version: '1', nodes: [], edges: [] });
  if (/^\/api\/workspaces\/[^/]+\/members\/[^/]+$/.test(path)) {
    const memberId = path.split('/').at(-1);
    if (request.method() === 'PATCH') {
      managedMembers = managedMembers.map((member) => member.id === memberId ? { ...member, role: request.postDataJSON().role } : member);
      return respond(route, 200, { id: memberId, role: request.postDataJSON().role });
    }
    if (request.method() === 'DELETE') {
      managedMembers = managedMembers.filter((member) => member.id !== memberId);
      return respond(route, 200, { success: true });
    }
  }
  if (/^\/api\/workspaces\/[^/]+\/invitations$/.test(path)) return respond(route, 200, { items: sentInvitations, nextPage: null });
  if (path.endsWith('/invitations/links')) {
    sentInvitations = [{ id: invitations[0]?.id ?? invitedWorkspace.id, ...request.postDataJSON(), status: 'pending', expiresAt: '2099-01-01T00:00:00Z' }];
    return respond(route, 201, { token: linkToken });
  }
  if (path.endsWith('/renew')) return respond(route, 200, { token: renewedToken });
  if (path.endsWith('/members')) return respond(route, 200, { items: managedMembers.map((member) => ({ ...member, role: member.id === user.id ? 'owner' : member.role })), nextPage: null });
  return respond(route, 404, {});
});

try {
  await page.goto('http://localhost:5173/', { waitUntil: 'networkidle' });
  await page.getByRole('heading', { name: 'Chào bạn, Hoàng Hiệp' }).waitFor();
  await page.getByRole('alert').getByText('Không tải được tổng quan. Hãy thử lại.').waitFor();
  failSummary = false;
  await page.getByRole('alert').getByRole('button', { name: 'Thử lại' }).click();
  await page.getByRole('button', { name: /Hoàn thiện luồng điều hướng/ }).waitFor();
  assert.equal(await page.locator('.dashboard-workspace').count(), 3);
  await page.getByRole('searchbox', { name: 'Tìm không gian làm việc' }).fill('không có tên này');
  await page.getByRole('heading', { name: 'Chưa tìm thấy không gian phù hợp' }).waitFor();
  await page.getByRole('searchbox', { name: 'Tìm không gian làm việc' }).fill('');
  await page.getByRole('link', { name: /Các không gian/ }).click();
  await page.getByRole('heading', { name: 'Các không gian', level: 1, exact: true }).waitFor();
  assert.equal(await page.locator('.dashboard-workspace').count(), 3);
  assert.equal(await page.locator('#dashboard-invitations').count(), 0);
  await page.getByRole('link', { name: 'Công việc được giao', exact: true }).click();
  await page.getByRole('heading', { name: 'Công việc được giao', level: 1, exact: true }).waitFor();
  assert.equal(await page.locator('.dashboard-workspace').count(), 0);
  await page.getByRole('link', { name: 'Lời mời', exact: true }).click();
  await page.getByRole('heading', { name: 'Lời mời', level: 1, exact: true }).waitFor();
  await page.locator('#dashboard-invitations').getByText(invitedWorkspace.name, { exact: true }).waitFor();
  assert.equal(await page.locator('#dashboard-workspaces').count(), 0);
  await page.getByRole('link', { name: 'Tổng quan', exact: true }).click();
  await page.screenshot({ path: resolve(process.env.TEMP, 'collabcanvas-dashboard-desktop.png'), fullPage: true });
  await page.getByRole('button', { name: 'Chế độ sáng', exact: true }).click();
  await page.screenshot({ path: resolve(process.env.TEMP, 'collabcanvas-dashboard-light.png'), fullPage: true });
  await page.getByRole('button', { name: 'EN', exact: true }).click();
  await page.getByRole('heading', { name: 'Welcome, Hoàng Hiệp' }).waitFor();
  await page.getByRole('button', { name: 'VI', exact: true }).click();
  await page.setViewportSize({ width: 390, height: 844 });
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth), false);
  await page.screenshot({ path: resolve(process.env.TEMP, 'collabcanvas-dashboard-mobile.png'), fullPage: true });
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.getByRole('button', { name: 'Thông báo', exact: true }).click();
  await page.getByRole('button', { name: /Bạn được giao công việc Hoàn thiện luồng điều hướng/ }).click();
  assert.equal(assignment.isRead, true);
  await page.getByRole('textbox', { name: 'Tiêu đề' }).waitFor();
  assert.equal(await page.getByRole('textbox', { name: 'Tiêu đề' }).inputValue(), task.title);
  await page.getByRole('button', { name: 'Đóng bảng chi tiết' }).click();
  const workspaceNavigation = page.getByRole('navigation', { name: 'Điều hướng không gian' });
  assert.equal(await workspaceNavigation.getByRole('button').count(), 5);
  assert.equal(await workspaceNavigation.getByRole('button', { name: 'Phân tích', exact: true }).count(), 1);
  assert.equal(await page.getByRole('button', { name: 'Tệp đính kèm', exact: true }).count(), 0);
  assert.equal(await page.getByText('5 người trực tuyến', { exact: true }).count(), 0);
  assert.equal(await page.locator('.kanban-card').count(), 2);
  const mine = page.getByRole('button', { name: 'Được giao cho tôi', exact: true });
  await mine.click();
  assert.equal(await mine.getAttribute('aria-pressed'), 'true');
  assert.equal(await page.locator('.kanban-card').count(), 1);
  await page.getByRole('button', { name: 'Canvas', exact: true }).click();
  await page.getByRole('button', { name: 'Bảng công việc', exact: true }).click();
  assert.equal(await page.locator('.kanban-card').count(), 1);
  await page.getByRole('button', { name: 'Xóa bộ lọc', exact: true }).click();
  assert.equal(await page.locator('.kanban-card').count(), 2);
  await page.screenshot({ path: resolve(process.env.TEMP, 'collabcanvas-navigation-workspace-light.png'), fullPage: true });
  await page.setViewportSize({ width: 1280, height: 720 });
  const boardLink = await workspaceNavigation.getByRole('button', { name: 'Bảng công việc', exact: true }).boundingBox();
  assert.ok(boardLink && boardLink.x >= 0 && boardLink.y + boardLink.height <= 720);
  await page.screenshot({ path: resolve(process.env.TEMP, 'collabcanvas-navigation-laptop.png'), fullPage: true });
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.getByRole('button', { name: 'Bật Dark Mode', exact: true }).click();
  await page.screenshot({ path: resolve(process.env.TEMP, 'collabcanvas-navigation-workspace-dark.png'), fullPage: true });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.getByRole('button', { name: 'Mở điều hướng', exact: true }).click();
  await page.getByRole('button', { name: 'Canvas', exact: true }).click();
  await page.waitForFunction(() => document.querySelector('.workspace-sidebar').getBoundingClientRect().right <= 1);
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth), false);
  const mobileCanvas = await page.locator('.canvas-work-area').boundingBox();
  assert.ok(mobileCanvas && mobileCanvas.x + mobileCanvas.width <= 391, JSON.stringify(mobileCanvas));
  const zoomButton = await page.getByRole('button', { name: 'Phóng to', exact: true }).boundingBox();
  assert.ok(zoomButton && await page.evaluate(({ x, y }) => Boolean(document.elementFromPoint(x, y)?.closest('.canvas-zoom-controls')),
    { x: zoomButton.x + zoomButton.width / 2, y: zoomButton.y + zoomButton.height / 2 }));
  await page.screenshot({ path: resolve(process.env.TEMP, 'collabcanvas-navigation-mobile-canvas.png'), fullPage: true });
  await page.getByRole('button', { name: 'Mở điều hướng', exact: true }).click();
  await page.getByRole('button', { name: 'Bảng công việc', exact: true }).click();
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.getByRole('button', { name: 'Lời mời', exact: true }).click();
  await page.getByRole('heading', { name: 'Lời mời', level: 1, exact: true }).waitFor();
  await page.goBack();
  await page.getByRole('button', { name: 'Tổng quan', exact: true }).click();
  await page.getByRole('heading', { name: 'Chào bạn, Hoàng Hiệp' }).waitFor();
  await page.goBack();
  await page.getByRole('heading', { name: 'Bảng công việc', exact: true }).waitFor();
  await page.getByRole('button', { name: 'Tổng quan', exact: true }).click();
  await page.getByRole('button', { name: 'Chấp nhận', exact: true }).click();
  await page.getByRole('button', { name: 'Mở không gian Nhóm nghiên cứu' }).waitFor();
  await page.getByRole('button', { name: 'Tạo không gian làm việc', exact: true }).click();
  await page.getByLabel('Tên không gian').fill('Không gian mới');
  await page.getByRole('button', { name: 'Tạo không gian & Bắt đầu', exact: true }).click();
  await page.getByRole('alert').getByText('Không thể tạo. Hãy thử lại.').waitFor();
  assert.equal(await page.getByLabel('Tên không gian').inputValue(), 'Không gian mới');
  await page.getByRole('button', { name: 'Tạo không gian & Bắt đầu', exact: true }).click();
  await page.getByRole('heading', { name: 'Bảng công việc', exact: true }).waitFor();
  await page.getByRole('button', { name: 'Tổng quan', exact: true }).click();
  await page.getByRole('button', { name: 'Mở không gian Không gian mới' }).waitFor();
  await page.getByRole('link', { name: 'Tài khoản & Cài đặt', exact: true }).click();
  await page.getByRole('button', { name: 'Về tổng quan', exact: true }).waitFor();
  await page.getByRole('button', { name: 'Về tổng quan', exact: true }).click();
  await page.getByRole('heading', { name: 'Chào bạn, Hoàng Hiệp' }).waitFor();
  await page.getByRole('button', { name: 'Mở không gian Đồ án CollabCanvas' }).click();
  await page.getByRole('heading', { name: 'Bắt đầu dự án của bạn' }).waitFor();
  await page.getByRole('button', { name: 'Mở Canvas', exact: true }).click();
  await page.getByRole('heading', { name: 'Canvas chưa có nội dung' }).waitFor();
  await page.getByRole('button', { name: 'Bảng công việc', exact: true }).click();
  await page.getByRole('button', { name: 'Mời đồng đội', exact: true }).click();
  const membersDialog = page.getByRole('dialog', { name: 'Chia sẻ dự án' });
  await membersDialog.getByRole('button', { name: 'Đóng', exact: true }).click();
  const shareButton = page.getByRole('button', { name: 'Chia sẻ', exact: true });
  await shareButton.click();
  await membersDialog.getByText('An', { exact: true }).waitFor();
  await page.context().grantPermissions(['clipboard-read', 'clipboard-write']);
  await membersDialog.getByRole('button', { name: 'Sao chép liên kết dự án' }).click();
  await membersDialog.getByText('Đã sao chép liên kết dự án.').waitFor();
  assert.equal(await page.evaluate(() => window.navigator.clipboard.readText()), `http://localhost:5173/#/workspaces/${workspaces.find((item) => item.name === 'Đồ án CollabCanvas').id}`);
  await page.screenshot({ path: resolve(process.env.TEMP, 'collabcanvas-members-dialog-desktop.png'), fullPage: true });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.keyboard.press('Escape');
  await membersDialog.waitFor({ state: 'hidden' });
  assert.equal(await shareButton.evaluate((button) => document.activeElement === button), true);
  await shareButton.click();
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth), false);
  await page.screenshot({ path: resolve(process.env.TEMP, 'collabcanvas-members-dialog-mobile.png'), fullPage: true });
  await page.setViewportSize({ width: 1440, height: 1000 });
  await membersDialog.getByRole('combobox', { name: 'Vai trò: An' }).selectOption('viewer');
  await membersDialog.getByRole('status').getByText('Đã cập nhật vai trò.').waitFor();
  await membersDialog.getByRole('button', { name: 'Xóa khỏi nhóm' }).click();
  await membersDialog.getByRole('button', { name: 'Xác nhận xóa' }).click();
  await membersDialog.getByText('An', { exact: true }).waitFor({ state: 'detached' });
  await membersDialog.getByRole('textbox', { name: 'Mời thành viên' }).fill('member@example.test');
  await membersDialog.getByRole('button', { name: 'Tạo liên kết mời' }).click();
  const linkField = membersDialog.getByRole('textbox', { name: 'Sao chép liên kết mời' });
  await linkField.waitFor();
  assert.ok((await linkField.inputValue()).endsWith(linkToken));
  await membersDialog.getByRole('region', { name: 'Lời mời đã tạo' }).getByText('member@example.test', { exact: true }).waitFor();
  await membersDialog.getByRole('button', { name: 'Tạo lại liên kết' }).click();
  await page.waitForFunction((token) => [...document.querySelectorAll('input[readonly]')].some((input) => input.value.endsWith(token)), renewedToken);
  await page.goto(await linkField.inputValue());
  await page.getByRole('alert').getByText('Lời mời dành cho email khác.', { exact: false }).waitFor();
  await page.getByRole('button', { name: 'Đổi tài khoản' }).click();
  await page.getByRole('tab', { name: 'Đăng ký' }).click();
  await page.locator('#display-name').fill('Thành viên mới');
  await page.locator('input[type=email]').fill('member@example.test');
  await page.locator('input[type=password]').fill('Strong-password-123');
  await page.locator('form.auth-form button[type=submit]').click();
  await page.getByText(invitedWorkspace.name, { exact: true }).waitFor();
  await page.getByRole('button', { name: 'Chấp nhận và mở dự án' }).click();
  await page.waitForURL(`**/#/workspaces/${invitedWorkspace.id}`);
  const viewerWorkspace = workspaces.find((item) => item.role === 'viewer');
  await page.goto(`http://localhost:5173/#/workspaces/${viewerWorkspace.id}`);
  await shareButton.click();
  await membersDialog.getByText('Chủ dự án quản lý lời mời và quyền truy cập.').waitFor();
  assert.equal(await membersDialog.getByRole('textbox', { name: 'Mời thành viên' }).count(), 0);
  await membersDialog.getByRole('button', { name: 'Sao chép liên kết dự án' }).waitFor();
  assert.deepEqual(errors, []);
  console.log('Navigation UI passed: global pages, workspace sidebar, task scope and clear filters, account, drawer, canvas controls, landing, search, retry, task links, invitations, VI/EN, light/dark, desktop/laptop/mobile');
} finally {
  await browser.close();
}
