import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { existsSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { URL } from 'node:url';

const chromePath = 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const browser = await chromium.launch({ headless: true, ...(existsSync(chromePath) ? { executablePath: chromePath } : {}) });
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
const workspace = { id: randomUUID(), name: 'Trash demo', role: 'owner' };
const task = { id: randomUUID(), workspaceId: workspace.id, title: 'Recoverable task', description: 'Needs follow up', blockedReason: null, status: 'todo', priority: 'high', dueAt: null, assigneeIds: [], sortOrder: '0', version: '1' };
const extraTask = { id: randomUUID(), workspaceId: workspace.id, title: 'Blocked parent task', description: null, blockedReason: null, status: 'in_progress', priority: 'normal', dueAt: null, assigneeIds: [], sortOrder: '1000', version: '1' };
const user = { id: randomUUID(), email: 'demo@example.com', displayName: 'Demo Owner' };
let taskDeleted = false;
let extraTaskDeleted = true;
let notes = [
  { id: 'note-1', text: 'Pink sticky idea', color: 'pink', deleted: true, deletedAt: new Date().toISOString(), parentTaskId: null, parentTaskTitle: null, parentTaskDeleted: false },
  { id: 'note-2', text: 'Attached child note', color: 'yellow', deleted: true, deletedAt: new Date().toISOString(), parentTaskId: extraTask.id, parentTaskTitle: extraTask.title, parentTaskDeleted: true },
];
let canvasVersion = 1;
const errors = [];
page.on('pageerror', (error) => errors.push(error.message));
const reply = (route, status, body) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });
await page.route('**/api/**', async (route) => {
  const request = route.request();
  const parsedUrl = new URL(request.url());
  const path = parsedUrl.pathname;
  const method = request.method();
  if (path === '/api/auth/me') return reply(route, 200, user);
  if (path === '/api/workspaces') return reply(route, 200, { items: [workspace], nextPage: null });
  if (path.endsWith('/members')) return reply(route, 200, { items: [{ id: user.id, displayName: user.displayName, email: user.email, role: 'owner' }], nextPage: null });
  if (path.endsWith('/canvas')) return reply(route, 200, { version: String(canvasVersion), nodes: [], edges: [] });
  if (path.endsWith('/trash') && method === 'GET') {
    const sp = parsedUrl.searchParams;
    const type = sp.get('type') ?? 'all';
    const q = (sp.get('query') ?? '').trim().toLowerCase();
    const priority = sp.get('priority') ?? '';
    const noteColor = sp.get('noteColor') ?? '';
    const noteLink = sp.get('noteLink') ?? 'all';

    const taskItems = [];
    if (taskDeleted) taskItems.push({ type: 'task', id: task.id, title: task.title, descriptionPreview: task.description, status: task.status, priority: task.priority, deletedAt: new Date().toISOString(), deletedBy: { id: user.id, displayName: user.displayName }, version: task.version });
    if (extraTaskDeleted) taskItems.push({ type: 'task', id: extraTask.id, title: extraTask.title, descriptionPreview: null, status: extraTask.status, priority: extraTask.priority, deletedAt: new Date().toISOString(), deletedBy: { id: user.id, displayName: user.displayName }, version: extraTask.version });
    const noteItems = notes.filter((n) => n.deleted).map((n) => ({
      type: 'note',
      id: n.id,
      text: n.text,
      color: n.color,
      deletedAt: n.deletedAt,
      deletedBy: { id: user.id, displayName: user.displayName },
      parentTaskId: n.parentTaskId,
      parentTaskTitle: n.parentTaskTitle,
      parentTaskDeleted: n.parentTaskId === extraTask.id ? extraTaskDeleted : false,
    }));

    const counts = { all: taskItems.length + noteItems.length, tasks: taskItems.length, notes: noteItems.length };
    const includeTasks = type !== 'notes' && !noteColor && noteLink === 'all';
    const includeNotes = type !== 'tasks' && !priority;
    let items = [
      ...(includeTasks ? taskItems.filter((t) => (!priority || t.priority === priority) && (!q || t.title.toLowerCase().includes(q))) : []),
      ...(includeNotes ? noteItems.filter((n) => (!noteColor || n.color === noteColor) && (noteLink !== 'blocked' || n.parentTaskDeleted) && (!q || (n.text || '').toLowerCase().includes(q) || (n.parentTaskTitle || '').toLowerCase().includes(q))) : []),
    ];
    return reply(route, 200, { items, counts, nextPage: null, canvasVersion: String(canvasVersion) });
  }
  if (path.endsWith('/trash/restore-batch') && method === 'POST') {
    const body = request.postDataJSON();
    const restoredTaskIds = [];
    const restoredNoteIds = [];
    for (const item of body.items) {
      if (item.type === 'task') {
        if (item.id === task.id && taskDeleted) { taskDeleted = false; task.version = String(Number(task.version) + 1); restoredTaskIds.push(task.id); }
        if (item.id === extraTask.id && extraTaskDeleted) { extraTaskDeleted = false; extraTask.version = String(Number(extraTask.version) + 1); restoredTaskIds.push(extraTask.id); }
      }
      if (item.type === 'note') {
        const target = notes.find((n) => n.id === item.id);
        if (target) {
          if (item.includeParentTask && target.parentTaskId === extraTask.id && extraTaskDeleted) {
            extraTaskDeleted = false;
            restoredTaskIds.push(extraTask.id);
          }
          target.deleted = false;
          restoredNoteIds.push(target.id);
        }
      }
    }
    canvasVersion += 1;
    return reply(route, 200, { restoredTaskIds, restoredNoteIds, skipped: [], canvasVersion: String(canvasVersion) });
  }
  if (path.endsWith(`/trash/tasks/${task.id}`) && method === 'PATCH') {
    const body = request.postDataJSON();
    if (body.version !== task.version) return reply(route, 409, {});
    taskDeleted = body.deleted; task.version = String(Number(task.version) + 1); canvasVersion += 1;
    return reply(route, 200, { id: task.id, version: task.version, canvasVersion: String(canvasVersion) });
  }
  if (path.endsWith('/tasks') && method === 'GET') {
    const status = parsedUrl.searchParams.get('status');
    const available = [taskDeleted ? null : task, extraTaskDeleted ? null : extraTask].filter(Boolean);
    return reply(route, 200, { items: available.filter((t) => t.status === status), nextPage: null });
  }
  return reply(route, 404, {});
});
try {
  const baseUrl = process.env.FRONTEND_URL ?? 'http://localhost:5173/';
  await page.goto(`${baseUrl.replace(/\/+$/, '')}/#/workspaces/${workspace.id}`, { waitUntil: 'networkidle' });
  const wsCard = page.locator('div', { hasText: workspace.name }).last();
  if (await wsCard.isVisible()) await wsCard.click();
  await page.locator('.kanban-card', { hasText: task.title }).click();
  await page.getByRole('button', { name: 'Chuyển vào thùng rác' }).click();
  await page.locator('.kanban-card', { hasText: task.title }).waitFor({ state: 'detached' });
  await page.locator('.primary-nav').getByRole('button', { name: 'Thùng rác' }).click({ force: true });

  // Unified list shows both tasks and notes under 'Tất cả' tab
  await page.locator('.trash-list', { hasText: task.title }).waitFor();
  await page.locator('.trash-list', { hasText: 'Pink sticky idea' }).waitFor();

  // Detailed filter check: search + advanced filter
  await page.getByRole('button', { name: 'Bộ lọc nâng cao' }).click();
  await page.getByRole('button', { name: 'Hồng' }).click();
  await page.locator('.trash-list', { hasText: 'Pink sticky idea' }).waitFor();
  assert.equal(await page.locator('.trash-list', { hasText: task.title }).count(), 0);
  await page.getByRole('button', { name: 'Đặt lại' }).click();
  await page.locator('.trash-list', { hasText: task.title }).waitFor();

  // 1-click parent + child note restore
  const blockedNoteRow = page.locator('.trash-list li', { hasText: 'Attached child note' });
  await blockedNoteRow.getByRole('button', { name: 'Khôi phục cả việc cha & ghi chú' }).click();
  await blockedNoteRow.waitFor({ state: 'detached' });

  // Bulk checkbox selection + restore remaining task & note together
  await page.locator('.trash-select-all input[type="checkbox"]').check();
  await page.locator('.trash-bulk-restore-btn').click();
  await page.getByText('Chưa có mục nào trong thùng rác.').waitFor();

  await page.locator('.primary-nav').getByRole('button', { name: /Bảng công việc|Không gian làm việc/ }).click({ force: true });
  await page.locator('.kanban-card', { hasText: task.title }).waitFor();
  await page.locator('.primary-nav').getByRole('button', { name: 'Thùng rác' }).click({ force: true });
  await page.getByLabel('Loại').selectOption('notes');
  await page.getByText('Chưa có mục nào trong thùng rác.').waitFor();
  await page.screenshot({ path: join(tmpdir(), 'collabcanvas-trash-desktop-check.png') });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.screenshot({ path: join(tmpdir(), 'collabcanvas-trash-mobile-check.png') });
  assert.deepEqual(errors, []);
  console.log('Trash UI smoke passed: unified list, filters, bulk & parent restore, desktop/mobile');
} finally { await browser.close(); }
