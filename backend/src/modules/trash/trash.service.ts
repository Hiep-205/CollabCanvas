import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../../infra/prisma/prisma.service';
import { recordActivity } from '../activity/activity.service';
import { WorkspaceGateway } from '../realtime/workspace.gateway';

const PAGE_SIZE = 20;
const MAX_VERSION = 9223372036854775807n;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const TRASH_TYPES = ['all', 'tasks', 'notes'] as const;
const DELETED_RANGES = ['all', 'today', '7d', '30d', 'older'] as const;
const TASK_STATUSES = ['todo', 'in_progress', 'done'] as const;
const TASK_PRIORITIES = ['low', 'normal', 'high'] as const;
const NOTE_COLORS = ['yellow', 'green', 'pink'] as const;
const NOTE_LINKS = ['all', 'standalone', 'attached', 'blocked'] as const;
const SORT_OPTIONS = ['deleted_desc', 'deleted_asc', 'name_asc'] as const;

export type TrashListQuery = {
  type?: string;
  page?: string;
  query?: string;
  deletedBy?: string;
  deletedRange?: string;
  status?: string;
  priority?: string;
  noteColor?: string;
  noteLink?: string;
  sort?: string;
};

type BatchItemInput =
  | { type: 'task'; id: string; version?: bigint }
  | { type: 'note'; id: string; includeParentTask: boolean };

function parseVersion(value: unknown): bigint {
  if (typeof value !== 'string' || !/^[1-9]\d*$/.test(value) || BigInt(value) > MAX_VERSION) {
    throw new BadRequestException('Invalid version');
  }
  return BigInt(value);
}

function parseChange(body: unknown) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) throw new BadRequestException('Invalid request body');
  const value = body as Record<string, unknown>;
  if (Object.keys(value).some((key) => !['version', 'deleted'].includes(key)) || typeof value.deleted !== 'boolean') {
    throw new BadRequestException('Invalid trash change');
  }
  return { version: parseVersion(value.version), deleted: value.deleted };
}

function parseRestoreBatchBody(body: unknown): { items: BatchItemInput[]; canvasVersion?: bigint } {
  if (!body || typeof body !== 'object' || Array.isArray(body)) throw new BadRequestException('Invalid request body');
  const raw = body as Record<string, unknown>;
  if (Object.keys(raw).some((key) => !['items', 'canvasVersion'].includes(key))) {
    throw new BadRequestException('Invalid batch restore request');
  }
  if (!Array.isArray(raw.items) || raw.items.length === 0 || raw.items.length > 50) {
    throw new BadRequestException('Items must be a non-empty array of up to 50 items');
  }
  const canvasVersion = raw.canvasVersion !== undefined ? parseVersion(raw.canvasVersion) : undefined;
  const items: BatchItemInput[] = raw.items.map((entry) => {
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) {
      throw new BadRequestException('Invalid batch item');
    }
    const item = entry as Record<string, unknown>;
    if (typeof item.id !== 'string' || !UUID_RE.test(item.id)) {
      throw new BadRequestException('Invalid batch item id');
    }
    if (item.type === 'task') {
      if (Object.keys(item).some((key) => !['type', 'id', 'version'].includes(key))) {
        throw new BadRequestException('Invalid task batch item');
      }
      return {
        type: 'task',
        id: item.id,
        ...(item.version !== undefined ? { version: parseVersion(item.version) } : {}),
      };
    }
    if (item.type === 'note') {
      if (
        Object.keys(item).some((key) => !['type', 'id', 'includeParentTask'].includes(key)) ||
        (item.includeParentTask !== undefined && typeof item.includeParentTask !== 'boolean')
      ) {
        throw new BadRequestException('Invalid note batch item');
      }
      return {
        type: 'note',
        id: item.id,
        includeParentTask: item.includeParentTask === true,
      };
    }
    throw new BadRequestException('Invalid batch item type');
  });
  return { items, canvasVersion };
}

@Injectable()
export class TrashService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly workspaceGateway: WorkspaceGateway,
  ) {}

  private async membership(userId: string, workspaceId: string, edit: boolean) {
    const member = await this.prisma.workspace_members.findUnique({
      where: { workspace_id_user_id: { workspace_id: workspaceId, user_id: userId } }, select: { role: true },
    });
    if (!member) throw new NotFoundException('Workspace not found');
    if (edit && member.role === 'viewer') throw new ForbiddenException('Workspace is read-only');
  }

  async list(userId: string, workspaceId: string, filters: TrashListQuery = {}) {
    await this.membership(userId, workspaceId, false);
    const type = (filters.type ?? 'all') as (typeof TRASH_TYPES)[number];
    if (!TRASH_TYPES.includes(type)) throw new BadRequestException('Invalid trash type');

    if (filters.page !== undefined && !/^[1-9]\d*$/.test(filters.page)) throw new BadRequestException('Invalid page');
    const page = filters.page === undefined ? 1 : Number(filters.page);
    if (!Number.isSafeInteger(page) || page > 1000) throw new BadRequestException('Invalid page');

    if (filters.query !== undefined && (typeof filters.query !== 'string' || filters.query.trim().length > 100)) {
      throw new BadRequestException('Invalid search query');
    }
    const trimmedQuery = filters.query?.trim() || '';

    const deletedBy = filters.deletedBy?.trim() || undefined;
    if (deletedBy !== undefined && !UUID_RE.test(deletedBy)) {
      throw new BadRequestException('Invalid deletedBy user');
    }

    const deletedRange = (filters.deletedRange || 'all') as (typeof DELETED_RANGES)[number];
    if (!DELETED_RANGES.includes(deletedRange)) throw new BadRequestException('Invalid deletedRange');

    const status = filters.status?.trim() || undefined;
    if (status !== undefined && !TASK_STATUSES.includes(status as (typeof TASK_STATUSES)[number])) {
      throw new BadRequestException('Invalid task status filter');
    }

    const priority = filters.priority?.trim() || undefined;
    if (priority !== undefined && !TASK_PRIORITIES.includes(priority as (typeof TASK_PRIORITIES)[number])) {
      throw new BadRequestException('Invalid priority filter');
    }

    const noteColor = filters.noteColor?.trim() || undefined;
    if (noteColor !== undefined && !NOTE_COLORS.includes(noteColor as (typeof NOTE_COLORS)[number])) {
      throw new BadRequestException('Invalid noteColor filter');
    }

    const noteLink = (filters.noteLink?.trim() || 'all') as (typeof NOTE_LINKS)[number];
    if (!NOTE_LINKS.includes(noteLink)) throw new BadRequestException('Invalid noteLink filter');

    const sort = (filters.sort?.trim() || 'deleted_desc') as (typeof SORT_OPTIONS)[number];
    if (!SORT_OPTIONS.includes(sort)) throw new BadRequestException('Invalid sort option');

    const now = new Date();
    const todayStart = new Date(now);
    todayStart.setHours(0, 0, 0, 0);
    const deletedAtWhere =
      deletedRange === 'today'
        ? { not: null, gte: todayStart }
        : deletedRange === '7d'
          ? { not: null, gte: new Date(now.getTime() - 7 * 86_400_000) }
          : deletedRange === '30d'
            ? { not: null, gte: new Date(now.getTime() - 30 * 86_400_000) }
            : deletedRange === 'older'
              ? { not: null, lt: new Date(now.getTime() - 30 * 86_400_000) }
              : { not: null };

    const [workspace, taskTotal, noteTotal] = await Promise.all([
      this.prisma.workspaces.findUnique({ where: { id: workspaceId }, select: { canvas_version: true } }),
      this.prisma.tasks.count({ where: { workspace_id: workspaceId, deleted_at: { not: null } } }),
      this.prisma.canvas_nodes.count({ where: { workspace_id: workspaceId, node_type: 'note', deleted_at: { not: null } } }),
    ]);
    if (!workspace) throw new NotFoundException('Workspace not found');

    const counts = { all: taskTotal + noteTotal, tasks: taskTotal, notes: noteTotal };
    const hasTaskOnly = Boolean(status || priority);
    const hasNoteOnly = Boolean(noteColor || noteLink !== 'all');
    const includeTasks = type !== 'notes' && !hasNoteOnly;
    const includeNotes = type !== 'tasks' && !hasTaskOnly;
    const offset = (page - 1) * PAGE_SIZE;

    if (!includeTasks && !includeNotes) {
      return { items: [], counts, nextPage: null, canvasVersion: workspace.canvas_version.toString() };
    }

    const taskOrderBy =
      sort === 'deleted_asc'
        ? [{ deleted_at: 'asc' as const }, { id: 'asc' as const }]
        : sort === 'name_asc'
          ? [{ title: 'asc' as const }, { deleted_at: 'desc' as const }, { id: 'asc' as const }]
          : [{ deleted_at: 'desc' as const }, { id: 'asc' as const }];

    const noteOrderBy =
      sort === 'deleted_asc'
        ? [{ deleted_at: 'asc' as const }, { id: 'asc' as const }]
        : sort === 'name_asc'
          ? [{ note_text: 'asc' as const }, { deleted_at: 'desc' as const }, { id: 'asc' as const }]
          : [{ deleted_at: 'desc' as const }, { id: 'asc' as const }];

    const fetchTake = includeTasks && includeNotes ? offset + PAGE_SIZE + 1 : PAGE_SIZE + 1;
    const fetchSkip = includeTasks && includeNotes ? 0 : offset;

    const [taskRows, noteRows] = await Promise.all([
      includeTasks
        ? this.prisma.tasks.findMany({
            where: {
              workspace_id: workspaceId,
              deleted_at: deletedAtWhere,
              ...(deletedBy ? { updated_by_user_id: deletedBy } : {}),
              ...(status ? { status } : {}),
              ...(priority ? { priority } : {}),
              ...(trimmedQuery
                ? {
                    OR: [
                      { title: { contains: trimmedQuery, mode: 'insensitive' as const } },
                      { description: { contains: trimmedQuery, mode: 'insensitive' as const } },
                    ],
                  }
                : {}),
            },
            orderBy: taskOrderBy,
            skip: fetchSkip,
            take: fetchTake,
            select: {
              id: true,
              title: true,
              description: true,
              status: true,
              priority: true,
              deleted_at: true,
              version: true,
              users_tasks_updated_by_user_idTousers: { select: { id: true, display_name: true } },
            },
          })
        : Promise.resolve([]),
      includeNotes
        ? this.prisma.canvas_nodes.findMany({
            where: {
              workspace_id: workspaceId,
              node_type: 'note',
              deleted_at: deletedAtWhere,
              ...(deletedBy ? { updated_by_user_id: deletedBy } : {}),
              ...(noteColor ? { note_color: noteColor } : {}),
              ...(noteLink === 'standalone'
                ? { task_id: null }
                : noteLink === 'attached'
                  ? { task_id: { not: null } }
                  : noteLink === 'blocked'
                    ? { task_id: { not: null }, tasks: { is: { deleted_at: { not: null } } } }
                    : {}),
              ...(trimmedQuery
                ? {
                    OR: [
                      { note_text: { contains: trimmedQuery, mode: 'insensitive' as const } },
                      { tasks: { is: { title: { contains: trimmedQuery, mode: 'insensitive' as const } } } },
                    ],
                  }
                : {}),
            },
            orderBy: noteOrderBy,
            skip: fetchSkip,
            take: fetchTake,
            select: {
              id: true,
              note_text: true,
              note_color: true,
              deleted_at: true,
              tasks: { select: { id: true, title: true, deleted_at: true, version: true } },
              users_canvas_nodes_updated_by_user_idTousers: { select: { id: true, display_name: true } },
            },
          })
        : Promise.resolve([]),
    ]);

    const mappedTasks = taskRows.map((item) => ({
      type: 'task' as const,
      id: item.id,
      title: item.title,
      descriptionPreview: item.description ? item.description.trim().slice(0, 140) : null,
      status: item.status,
      priority: item.priority,
      deletedAt: item.deleted_at!,
      deletedBy: item.users_tasks_updated_by_user_idTousers
        ? {
            id: item.users_tasks_updated_by_user_idTousers.id,
            displayName: item.users_tasks_updated_by_user_idTousers.display_name,
          }
        : null,
      version: item.version.toString(),
    }));

    const mappedNotes = noteRows.map((item) => ({
      type: 'note' as const,
      id: item.id,
      text: item.note_text,
      color: item.note_color,
      deletedAt: item.deleted_at!,
      deletedBy: item.users_canvas_nodes_updated_by_user_idTousers
        ? {
            id: item.users_canvas_nodes_updated_by_user_idTousers.id,
            displayName: item.users_canvas_nodes_updated_by_user_idTousers.display_name,
          }
        : null,
      parentTaskId: item.tasks?.id ?? null,
      parentTaskTitle: item.tasks?.title ?? null,
      parentTaskVersion: item.tasks?.version?.toString() ?? null,
      parentTaskDeleted: !!item.tasks?.deleted_at,
    }));

    if (includeTasks && !includeNotes) {
      return {
        items: mappedTasks.slice(0, PAGE_SIZE),
        counts,
        nextPage: mappedTasks.length > PAGE_SIZE ? page + 1 : null,
        canvasVersion: workspace.canvas_version.toString(),
      };
    }

    if (!includeTasks && includeNotes) {
      return {
        items: mappedNotes.slice(0, PAGE_SIZE),
        counts,
        nextPage: mappedNotes.length > PAGE_SIZE ? page + 1 : null,
        canvasVersion: workspace.canvas_version.toString(),
      };
    }

    const merged = [...mappedTasks, ...mappedNotes].sort((a, b) => {
      if (sort === 'name_asc') {
        const aLabel = (a.type === 'task' ? a.title : a.text ?? '').trim();
        const bLabel = (b.type === 'task' ? b.title : b.text ?? '').trim();
        const cmp = aLabel.localeCompare(bLabel, 'vi', { sensitivity: 'base' });
        if (cmp !== 0) return cmp;
      }
      const aTime = a.deletedAt.getTime();
      const bTime = b.deletedAt.getTime();
      if (sort === 'deleted_asc') {
        if (aTime !== bTime) return aTime - bTime;
      } else if (aTime !== bTime) {
        return bTime - aTime;
      }
      if (a.type !== b.type) return a.type.localeCompare(b.type);
      return a.id.localeCompare(b.id);
    });

    return {
      items: merged.slice(offset, offset + PAGE_SIZE),
      counts,
      nextPage: merged.length > offset + PAGE_SIZE ? page + 1 : null,
      canvasVersion: workspace.canvas_version.toString(),
    };
  }

  async restoreBatch(userId: string, workspaceId: string, body: unknown) {
    await this.membership(userId, workspaceId, true);
    const { items, canvasVersion } = parseRestoreBatchBody(body);

    const taskMap = new Map<string, bigint | undefined>();
    const noteMap = new Map<string, boolean>();
    for (const item of items) {
      if (item.type === 'task') {
        taskMap.set(item.id, item.version);
      } else {
        noteMap.set(item.id, (noteMap.get(item.id) ?? false) || item.includeParentTask);
      }
    }

    const outcome = await this.prisma.$transaction(async (tx) => {
      const workspace = await tx.workspaces.findUnique({
        where: { id: workspaceId },
        select: { canvas_version: true },
      });
      if (!workspace) throw new NotFoundException('Workspace not found');

      const noteIds = Array.from(noteMap.keys());
      if (noteIds.length > 0 && canvasVersion !== undefined && workspace.canvas_version !== canvasVersion) {
        throw new ConflictException('Canvas has changed; reload before changing trash state');
      }

      const loadedNotes = noteIds.length > 0
        ? await tx.canvas_nodes.findMany({
            where: { id: { in: noteIds }, workspace_id: workspaceId, node_type: 'note' },
            select: {
              id: true,
              deleted_at: true,
              tasks: { select: { id: true, title: true, deleted_at: true } },
            },
          })
        : [];
      const loadedNotesById = new Map(loadedNotes.map((row) => [row.id, row]));

      const autoParentTaskIds = new Set<string>();
      for (const [noteId, includeParent] of noteMap.entries()) {
        if (!includeParent) continue;
        const noteRow = loadedNotesById.get(noteId);
        if (noteRow?.tasks?.deleted_at && !taskMap.has(noteRow.tasks.id)) {
          autoParentTaskIds.add(noteRow.tasks.id);
        }
      }

      const now = new Date();
      const restoredTaskIds: string[] = [];
      const restoredNoteIds: string[] = [];
      const skipped: Array<{ type: 'task' | 'note'; id: string; reason: 'PARENT_TASK_DELETED' | 'CONFLICT_OR_MISSING' }> = [];

      const explicitTaskIds = Array.from(taskMap.keys());
      const explicitTasks = explicitTaskIds.length > 0
        ? await tx.tasks.findMany({
            where: { id: { in: explicitTaskIds }, workspace_id: workspaceId },
            select: { id: true, title: true },
          })
        : [];
      const taskTitleById = new Map(explicitTasks.map((t) => [t.id, t.title]));

      for (const [taskId, version] of taskMap.entries()) {
        const updated = await tx.tasks.updateMany({
          where: {
            id: taskId,
            workspace_id: workspaceId,
            deleted_at: { not: null },
            ...(version !== undefined ? { version } : {}),
          },
          data: { deleted_at: null, version: { increment: 1 }, updated_at: now, updated_by_user_id: userId },
        });
        if (updated.count > 0) {
          restoredTaskIds.push(taskId);
          await recordActivity(tx, {
            workspaceId,
            actorUserId: userId,
            taskId,
            taskTitle: taskTitleById.get(taskId) ?? 'Task',
            action: 'task_restored',
          });
        } else {
          skipped.push({ type: 'task', id: taskId, reason: 'CONFLICT_OR_MISSING' });
        }
      }

      for (const parentTaskId of autoParentTaskIds) {
        const updated = await tx.tasks.updateMany({
          where: { id: parentTaskId, workspace_id: workspaceId, deleted_at: { not: null } },
          data: { deleted_at: null, version: { increment: 1 }, updated_at: now, updated_by_user_id: userId },
        });
        if (updated.count > 0) {
          restoredTaskIds.push(parentTaskId);
          const parentRow = await tx.tasks.findFirst({
            where: { id: parentTaskId, workspace_id: workspaceId },
            select: { title: true },
          });
          await recordActivity(tx, {
            workspaceId,
            actorUserId: userId,
            taskId: parentTaskId,
            taskTitle: parentRow?.title ?? 'Task',
            action: 'task_restored',
          });
        }
      }

      const restoredTaskSet = new Set(restoredTaskIds);
      for (const noteId of noteIds) {
        const noteRow = loadedNotesById.get(noteId);
        if (!noteRow || !noteRow.deleted_at) {
          skipped.push({ type: 'note', id: noteId, reason: 'CONFLICT_OR_MISSING' });
          continue;
        }
        if (noteRow.tasks?.deleted_at && !restoredTaskSet.has(noteRow.tasks.id)) {
          skipped.push({ type: 'note', id: noteId, reason: 'PARENT_TASK_DELETED' });
          continue;
        }
        const updated = await tx.canvas_nodes.updateMany({
          where: { id: noteId, workspace_id: workspaceId, node_type: 'note', deleted_at: { not: null } },
          data: { deleted_at: null, version: { increment: 1 }, updated_at: now, updated_by_user_id: userId },
        });
        if (updated.count > 0) {
          restoredNoteIds.push(noteId);
        } else {
          skipped.push({ type: 'note', id: noteId, reason: 'CONFLICT_OR_MISSING' });
        }
      }

      let nextCanvasVersion = workspace.canvas_version;
      if (restoredTaskIds.length > 0 || restoredNoteIds.length > 0) {
        const bumped = await tx.workspaces.update({
          where: { id: workspaceId },
          data: { canvas_version: { increment: 1 } },
          select: { canvas_version: true },
        });
        nextCanvasVersion = bumped.canvas_version;
      }

      return {
        restoredTaskIds,
        restoredNoteIds,
        skipped,
        canvasVersion: nextCanvasVersion.toString(),
      };
    });

    for (const taskId of outcome.restoredTaskIds) {
      this.workspaceGateway.broadcastTaskMutated(workspaceId, taskId, 'restored', userId);
    }
    if (outcome.restoredTaskIds.length > 0 || outcome.restoredNoteIds.length > 0) {
      this.workspaceGateway.broadcastCanvasBumped(workspaceId, outcome.canvasVersion, userId);
    }

    return outcome;
  }

  async changeTask(userId: string, workspaceId: string, taskId: string, body: unknown) {
    await this.membership(userId, workspaceId, true);
    const { version, deleted } = parseChange(body);
    const result = await this.prisma.$transaction(async (tx) => {
      const task = await tx.tasks.findFirst({ where: { id: taskId, workspace_id: workspaceId }, select: { title: true } });
      if (!task) throw new NotFoundException('Task not found');
      const workspace = await tx.workspaces.update({ where: { id: workspaceId }, data: { canvas_version: { increment: 1 } }, select: { canvas_version: true } });
      const updated = await tx.tasks.updateMany({
        where: { id: taskId, workspace_id: workspaceId, version, deleted_at: deleted ? null : { not: null } },
        data: { deleted_at: deleted ? new Date() : null, version: { increment: 1 }, updated_at: new Date(), updated_by_user_id: userId },
      });
      if (!updated.count) {
        throw new ConflictException('Task has changed; reload before changing trash state');
      }
      await recordActivity(tx, { workspaceId, actorUserId: userId, taskId, taskTitle: task.title, action: deleted ? 'task_trashed' : 'task_restored' });
      return { id: taskId, deleted, version: (version + 1n).toString(), canvasVersion: workspace.canvas_version.toString() };
    });
    this.workspaceGateway.broadcastTaskMutated(workspaceId, taskId, result.deleted ? 'trashed' : 'restored', userId);
    this.workspaceGateway.broadcastCanvasBumped(workspaceId, result.canvasVersion, userId);
    return result;
  }

  async changeNote(userId: string, workspaceId: string, noteId: string, body: unknown) {
    await this.membership(userId, workspaceId, true);
    const { version, deleted } = parseChange(body);
    const result = await this.prisma.$transaction(async (tx) => {
      const bumped = await tx.workspaces.updateMany({ where: { id: workspaceId, canvas_version: version }, data: { canvas_version: { increment: 1 } } });
      if (!bumped.count) throw new ConflictException('Canvas has changed; reload before changing trash state');
      const note = await tx.canvas_nodes.findFirst({ where: { id: noteId, workspace_id: workspaceId, node_type: 'note' },
        select: { id: true, tasks: { select: { deleted_at: true } } } });
      if (!note) throw new NotFoundException('Note not found');
      if (!deleted && note.tasks?.deleted_at) throw new ConflictException('Restore the parent task first');
      const updated = await tx.canvas_nodes.updateMany({
        where: { id: noteId, workspace_id: workspaceId, node_type: 'note', deleted_at: deleted ? null : { not: null } },
        data: { deleted_at: deleted ? new Date() : null, version: { increment: 1 }, updated_at: new Date(), updated_by_user_id: userId },
      });
      if (!updated.count) throw new ConflictException('Note trash state has changed');
      return { id: noteId, deleted, canvasVersion: (version + 1n).toString() };
    });
    this.workspaceGateway.broadcastCanvasBumped(workspaceId, result.canvasVersion, userId);
    return result;
  }
}
