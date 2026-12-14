import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { Prisma } from '../../generated/prisma/client';
import { PrismaService } from '../../infra/prisma/prisma.service';
import { recordActivity } from '../activity/activity.service';
import { WorkspaceGateway } from '../realtime/workspace.gateway';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const MAX_VERSION = 9223372036854775807n;
const FRAME_COLORS = ['yellow', 'green', 'pink', 'blue', 'purple', 'slate'] as const;
type FrameColor = (typeof FRAME_COLORS)[number];
type NodeInput = {
  id: string;
  type: 'task' | 'note' | 'frame';
  taskId: string | null;
  text: string | null;
  color: FrameColor | null;
  x: number;
  y: number;
  width?: number | null;
  height?: number | null;
  hidden: boolean;
};
type EdgeInput = { source: string; target: string; kind: 'association' | 'dependency' };
type Snapshot = { version: bigint; nodes: NodeInput[]; edges: EdgeInput[] };
const MAX_SNAPSHOT_HISTORY = 30;

function parseSnapshot(body: unknown): Snapshot {
  if (!body || typeof body !== 'object' || Array.isArray(body)) throw new BadRequestException('Invalid canvas');
  const input = body as Record<string, unknown>;
  if (Object.keys(input).some((key) => !['version', 'nodes', 'edges'].includes(key)) ||
    typeof input.version !== 'string' || !/^[1-9]\d*$/.test(input.version) || BigInt(input.version) > MAX_VERSION ||
    !Array.isArray(input.nodes) || input.nodes.length > 100 || !Array.isArray(input.edges) || input.edges.length > 200) {
    throw new BadRequestException('Invalid canvas snapshot');
  }
  const nodes: NodeInput[] = input.nodes.map((item: unknown) => {
    if (!item || typeof item !== 'object' || Array.isArray(item)) throw new BadRequestException('Invalid node');
    const node = item as Record<string, unknown>;
    if (Object.keys(node).some((key) => !['id', 'type', 'taskId', 'text', 'color', 'x', 'y', 'width', 'height', 'hidden'].includes(key)) ||
      typeof node.id !== 'string' || !UUID.test(node.id) || !Number.isFinite(node.x) || !Number.isFinite(node.y) ||
      Math.abs(node.x as number) > 9999999999 || Math.abs(node.y as number) > 9999999999 || typeof node.hidden !== 'boolean') {
      throw new BadRequestException('Invalid node');
    }
    const noBox = (node.width === undefined || node.width === null) && (node.height === undefined || node.height === null);
    if (node.type === 'task' && typeof node.taskId === 'string' && UUID.test(node.taskId) && node.text === null && node.color === null && noBox) {
      return node as NodeInput;
    }
    if (node.type === 'note' && (node.taskId === null || typeof node.taskId === 'string' && UUID.test(node.taskId)) && typeof node.text === 'string' && node.text.length <= 10000 &&
      ['yellow', 'green', 'pink'].includes(node.color as string) && node.hidden === false && noBox) {
      return node as NodeInput;
    }
    if (
      node.type === 'frame' &&
      node.taskId === null &&
      typeof node.text === 'string' &&
      node.text.length <= 120 &&
      FRAME_COLORS.includes(node.color as FrameColor) &&
      node.hidden === false &&
      typeof node.width === 'number' &&
      Number.isFinite(node.width) &&
      node.width >= 160 &&
      node.width <= 4000 &&
      typeof node.height === 'number' &&
      Number.isFinite(node.height) &&
      node.height >= 120 &&
      node.height <= 4000
    ) {
      return node as NodeInput;
    }
    throw new BadRequestException('Invalid node shape');
  });
  const ids = new Set(nodes.map((node) => node.id));
  if (ids.size !== nodes.length || new Set(nodes.filter((node) => node.type === 'task').map((node) => node.taskId)).size !== nodes.filter((node) => node.type === 'task').length) {
    throw new BadRequestException('Duplicate node or task');
  }
  const nodeById = new Map(nodes.map((node) => [node.id, node]));
  const edgeKeys = new Set<string>();
  const edges: EdgeInput[] = input.edges.map((item: unknown) => {
    if (!item || typeof item !== 'object' || Array.isArray(item)) throw new BadRequestException('Invalid edge');
    const edge = item as Record<string, unknown>;
    if (Object.keys(edge).some((key) => !['source', 'target', 'kind'].includes(key)) || typeof edge.source !== 'string' ||
      typeof edge.target !== 'string' || edge.source === edge.target || !ids.has(edge.source) || !ids.has(edge.target)) throw new BadRequestException('Invalid edge');
    if (nodeById.get(edge.source)?.type === 'frame' || nodeById.get(edge.target)?.type === 'frame') {
      throw new BadRequestException('Frames cannot have edges');
    }
    const kind = nodeById.get(edge.source)?.type === 'task' && nodeById.get(edge.target)?.type === 'task' ? 'dependency' : 'association';
    if (edge.kind !== kind) throw new BadRequestException('Invalid edge kind');
    const key = kind === 'dependency' ? `${edge.source}:${edge.target}` : [edge.source, edge.target].sort().join(':');
    if (edgeKeys.has(key)) throw new BadRequestException('Duplicate edge');
    edgeKeys.add(key);
    return edge as EdgeInput;
  });
  const dependencies = edges.filter((edge) => edge.kind === 'dependency');
  const visiting = new Set<string>();
  const visited = new Set<string>();
  const visit = (id: string): void => {
    if (visiting.has(id)) throw new BadRequestException('Dependency cycle');
    if (visited.has(id)) return;
    visiting.add(id);
    for (const edge of dependencies) if (edge.source === id) visit(edge.target);
    visiting.delete(id);
    visited.add(id);
  };
  for (const node of nodes) if (node.type === 'task') visit(node.id);
  return { version: BigInt(input.version), nodes, edges };
}

@Injectable()
export class CanvasService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly workspaceGateway: WorkspaceGateway,
  ) {}

  private async membership(userId: string, workspaceId: string, edit: boolean, ownerOnly = false) {
    const member = await this.prisma.workspace_members.findUnique({
      where: { workspace_id_user_id: { workspace_id: workspaceId, user_id: userId } }, select: { role: true },
    });
    if (!member) throw new NotFoundException('Workspace not found');
    if (ownerOnly && member.role !== 'owner') throw new ForbiddenException('Only the workspace owner can perform this action');
    if (edit && member.role === 'viewer') throw new ForbiddenException('Workspace is read-only');
    return member.role;
  }

  private async recordSnapshotHistory(
    tx: Prisma.TransactionClient,
    workspaceId: string,
    userId: string,
    canvasVersion: bigint,
    nodes: NodeInput[],
    edges: EdgeInput[],
    summary: string,
  ) {
    await tx.canvas_snapshots.create({
      data: {
        workspace_id: workspaceId,
        canvas_version: canvasVersion,
        snapshot_json: { nodes, edges } as unknown as Prisma.InputJsonValue,
        summary: summary.slice(0, 200),
        created_by_user_id: userId,
      },
    });
    const stale = await tx.canvas_snapshots.findMany({
      where: { workspace_id: workspaceId },
      orderBy: [{ created_at: 'desc' }, { canvas_version: 'desc' }, { id: 'desc' }],
      skip: MAX_SNAPSHOT_HISTORY,
      select: { id: true },
    });
    if (stale.length > 0) {
      await tx.canvas_snapshots.deleteMany({
        where: { id: { in: stale.map((item) => item.id) } },
      });
    }
  }

  private async applySnapshotInTx(
    tx: Prisma.TransactionClient,
    userId: string,
    workspaceId: string,
    snapshot: Snapshot,
    summary: string,
  ) {
    const [member] = await tx.$queryRaw<{ role: string }[]>`
      SELECT role FROM workspace_members
      WHERE workspace_id = ${workspaceId}::uuid AND user_id = ${userId}::uuid
      FOR SHARE
    `;
    if (!member) throw new NotFoundException('Workspace not found');
    if (member.role === 'viewer') throw new ForbiddenException('Workspace is read-only');
    const bumped = await tx.workspaces.updateMany({ where: { id: workspaceId, canvas_version: snapshot.version }, data: { canvas_version: { increment: 1 } } });
    if (!bumped.count) throw new ConflictException('Canvas has changed; reload before saving');
    const ids = snapshot.nodes.map((node) => node.id);
    const existing = await tx.canvas_nodes.findMany({ where: { workspace_id: workspaceId },
      select: { id: true, node_type: true, task_id: true, deleted_at: true, tasks: { select: { deleted_at: true } } } });
    const inactiveIds = new Set(existing.filter((node) => node.deleted_at || node.tasks?.deleted_at).map((node) => node.id));
    if (ids.some((id) => inactiveIds.has(id))) throw new ConflictException('Canvas contains a trashed node');
    const removed = existing.filter((node) => !inactiveIds.has(node.id) && !ids.includes(node.id));
    if (removed.some((node) => node.node_type === 'note')) throw new ConflictException('Trash notes through the trash API');
    if (removed.length && await tx.attachments.count({ where: { workspace_id: workspaceId, note_node_id: { in: removed.map((node) => node.id) } } })) {
      throw new ConflictException('Attached notes cannot be removed');
    }
    const associations = await tx.canvas_associations.findMany({ where: { workspace_id: workspaceId },
      select: { id: true, node_a_id: true, node_b_id: true } });
    const preservedAssociations = associations.filter((edge) => inactiveIds.has(edge.node_a_id) || inactiveIds.has(edge.node_b_id));
    if (removed.some((node) => preservedAssociations.some((edge) => edge.node_a_id === node.id || edge.node_b_id === node.id))) {
      throw new ConflictException('A removed node is linked to trash');
    }
    await tx.canvas_associations.deleteMany({ where: { id: { in: associations.filter((edge) => !preservedAssociations.includes(edge)).map((edge) => edge.id) } } });
    const deletedTasks = await tx.tasks.findMany({ where: { workspace_id: workspaceId, deleted_at: { not: null } }, select: { id: true } });
    const deletedTaskIds = deletedTasks.map((task) => task.id);
    const dependencies = await tx.task_dependencies.findMany({ where: { workspace_id: workspaceId },
      select: { prerequisite_task_id: true, dependent_task_id: true } });
    if (removed.some((node) => node.task_id && dependencies.some((edge) => deletedTaskIds.includes(edge.prerequisite_task_id) && edge.dependent_task_id === node.task_id ||
      deletedTaskIds.includes(edge.dependent_task_id) && edge.prerequisite_task_id === node.task_id))) {
      throw new ConflictException('A removed task is linked to trash');
    }
    await tx.task_dependencies.deleteMany({ where: { workspace_id: workspaceId,
      prerequisite_task_id: { notIn: deletedTaskIds }, dependent_task_id: { notIn: deletedTaskIds } } });
    await tx.canvas_nodes.deleteMany({ where: { workspace_id: workspaceId, id: { notIn: [...ids, ...inactiveIds] } } });
    for (const node of snapshot.nodes) {
      const data = {
        node_type: node.type,
        task_id: node.taskId,
        note_text: node.text,
        note_color: node.color,
        position_x: node.x,
        position_y: node.y,
        width: node.type === 'frame' ? node.width! : null,
        height: node.type === 'frame' ? node.height! : null,
        is_hidden: node.hidden,
      };
      await tx.canvas_nodes.upsert({ where: { workspace_id_id: { workspace_id: workspaceId, id: node.id } }, create: { id: node.id, workspace_id: workspaceId, created_by_user_id: userId, ...data },
        update: { ...data, updated_by_user_id: userId, updated_at: new Date(), version: { increment: 1 } } });
    }
    const nodeById = new Map(snapshot.nodes.map((node) => [node.id, node]));
    for (const edge of snapshot.edges) {
      if (edge.kind === 'association') {
        const [node_a_id, node_b_id] = [edge.source, edge.target].sort();
        await tx.canvas_associations.create({ data: { workspace_id: workspaceId, node_a_id, node_b_id, created_by_user_id: userId } });
      } else {
        await tx.task_dependencies.create({ data: { workspace_id: workspaceId, prerequisite_task_id: nodeById.get(edge.source)!.taskId!,
          dependent_task_id: nodeById.get(edge.target)!.taskId!, created_by_user_id: userId } });
      }
    }
    await this.recordSnapshotHistory(tx, workspaceId, userId, snapshot.version + 1n, snapshot.nodes, snapshot.edges, summary);
  }

  async get(userId: string, workspaceId: string) {
    await this.membership(userId, workspaceId, false);
    const [workspace, nodes, associations, dependencies] = await this.prisma.$transaction(async (tx) => Promise.all([
      tx.workspaces.findUnique({ where: { id: workspaceId }, select: { canvas_version: true } }),
      tx.canvas_nodes.findMany({ where: { workspace_id: workspaceId }, orderBy: { id: 'asc' }, include: { tasks: { select: { deleted_at: true } } } }),
      tx.canvas_associations.findMany({ where: { workspace_id: workspaceId } }),
      tx.task_dependencies.findMany({ where: { workspace_id: workspaceId } }),
    ]), { isolationLevel: 'RepeatableRead' });
    if (!workspace) throw new NotFoundException('Workspace not found');
    const visibleNodes = nodes.filter((node) => !node.deleted_at && !node.tasks?.deleted_at);
    const visibleIds = new Set(visibleNodes.map((node) => node.id));
    const taskNodeById = new Map(visibleNodes.filter((node) => node.node_type === 'task').map((node) => [node.task_id, node.id]));
    return {
      version: workspace.canvas_version.toString(),
      nodes: visibleNodes.map((node) => ({
        id: node.id,
        type: node.node_type,
        taskId: node.task_id,
        text: node.note_text,
        color: node.note_color,
        x: Number(node.position_x),
        y: Number(node.position_y),
        hidden: node.is_hidden,
        ...(node.node_type === 'frame'
          ? { width: Number(node.width), height: Number(node.height) }
          : {}),
      })),
      edges: [
        ...associations.filter((edge) => visibleIds.has(edge.node_a_id) && visibleIds.has(edge.node_b_id))
          .map((edge) => ({ source: edge.node_a_id, target: edge.node_b_id, kind: 'association' })),
        ...dependencies.flatMap((edge) => {
          const source = taskNodeById.get(edge.prerequisite_task_id);
          const target = taskNodeById.get(edge.dependent_task_id);
          return source && target ? [{ source, target, kind: 'dependency' }] : [];
        }),
      ],
    };
  }

  async save(userId: string, workspaceId: string, body: unknown) {
    await this.membership(userId, workspaceId, true);
    const snapshot = parseSnapshot(body);
    const currentVersion = await this.prisma.workspaces.findUnique({ where: { id: workspaceId }, select: { canvas_version: true } });
    if (!currentVersion || currentVersion.canvas_version !== snapshot.version) throw new ConflictException('Canvas has changed; reload before saving');
    const taskIds = [...new Set(snapshot.nodes.map((node) => node.taskId).filter((id): id is string => id !== null))];
    const validTasks = await this.prisma.tasks.count({ where: { workspace_id: workspaceId, deleted_at: null, id: { in: taskIds } } });
    if (validTasks !== taskIds.length) throw new BadRequestException('Task does not belong to workspace');
    const foreignNodes = await this.prisma.canvas_nodes.count({ where: { id: { in: snapshot.nodes.map((node) => node.id) }, workspace_id: { not: workspaceId } } });
    if (foreignNodes) throw new BadRequestException('Node does not belong to workspace');
    await this.prisma.$transaction(async (tx) => {
      await this.applySnapshotInTx(tx, userId, workspaceId, snapshot, 'Cập nhật bảng vẽ');
    });
    this.workspaceGateway.broadcastCanvasBumped(workspaceId, (snapshot.version + 1n).toString(), userId);
    return this.get(userId, workspaceId);
  }

  async promoteNoteToTask(userId: string, workspaceId: string, noteId: string, body: unknown) {
    await this.membership(userId, workspaceId, true);
    if (!body || typeof body !== 'object' || Array.isArray(body)) {
      throw new BadRequestException('Invalid request body');
    }
    const input = body as Record<string, unknown>;
    if (typeof input.version !== 'string' || !/^[1-9]\d*$/.test(input.version) || BigInt(input.version) > MAX_VERSION) {
      throw new BadRequestException('Invalid canvas version');
    }
    const version = BigInt(input.version);
    const taskNodeId = typeof input.taskNodeId === 'string' && UUID.test(input.taskNodeId) ? input.taskNodeId : randomUUID();

    const createdTask = await this.prisma.$transaction(async (tx) => {
      const [member] = await tx.$queryRaw<{ role: string }[]>`
        SELECT role FROM workspace_members
        WHERE workspace_id = ${workspaceId}::uuid AND user_id = ${userId}::uuid
        FOR SHARE
      `;
      if (!member) throw new NotFoundException('Workspace not found');
      if (member.role === 'viewer') throw new ForbiddenException('Workspace is read-only');

      const bumped = await tx.workspaces.updateMany({
        where: { id: workspaceId, canvas_version: version },
        data: { canvas_version: { increment: 1 } },
      });
      if (!bumped.count) throw new ConflictException('Canvas has changed; reload before converting note');

      const note = await tx.canvas_nodes.findFirst({
        where: { workspace_id: workspaceId, id: noteId, node_type: 'note', deleted_at: null },
      });
      if (!note) throw new NotFoundException('Note not found');
      if (note.task_id) throw new ConflictException('Note is already linked to a task');

      const rawTitle = typeof input.title === 'string' && input.title.trim()
        ? input.title.trim()
        : (note.note_text ?? '')
            .split(/\r?\n/)
            .map((line) => line.trim())
            .find(Boolean) ?? 'Công việc mới';
      const title = rawTitle.slice(0, 200);

      const task = await tx.tasks.create({
        data: {
          workspace_id: workspaceId,
          title,
          status: 'todo',
          priority: 'normal',
          sort_order: 0n,
          created_by_user_id: userId,
        },
        include: {
          task_assignees: { select: { user_id: true } },
          task_labels: { select: { label_id: true } },
          task_checklist_items: { select: { id: true, title: true, is_done: true, sort_order: true }, orderBy: [{ sort_order: 'asc' }, { created_at: 'asc' }] },
        },
      });
      await recordActivity(tx, { workspaceId, actorUserId: userId, taskId: task.id, taskTitle: task.title, action: 'task_created', toStatus: 'todo' });

      await tx.canvas_nodes.update({
        where: { workspace_id_id: { workspace_id: workspaceId, id: note.id } },
        data: { task_id: task.id, updated_by_user_id: userId, updated_at: new Date(), version: { increment: 1 } },
      });

      const posX = typeof input.x === 'number' && Number.isFinite(input.x) ? input.x : Number(note.position_x) + 300;
      const posY = typeof input.y === 'number' && Number.isFinite(input.y) ? input.y : Number(note.position_y);

      await tx.canvas_nodes.create({
        data: {
          id: taskNodeId,
          workspace_id: workspaceId,
          node_type: 'task',
          task_id: task.id,
          position_x: posX,
          position_y: posY,
          is_hidden: false,
          created_by_user_id: userId,
        },
      });

      const [node_a_id, node_b_id] = [note.id, taskNodeId].sort();
      await tx.canvas_associations.create({
        data: { workspace_id: workspaceId, node_a_id, node_b_id, created_by_user_id: userId },
      });

      // Record snapshot after atomic promote
      const activeNodes = await tx.canvas_nodes.findMany({
        where: { workspace_id: workspaceId, deleted_at: null, OR: [{ tasks: null }, { tasks: { deleted_at: null } }] },
        orderBy: { id: 'asc' },
      });
      const activeIds = new Set(activeNodes.map((n) => n.id));
      const activeTaskNodeById = new Map(activeNodes.filter((n) => n.node_type === 'task' && n.task_id).map((n) => [n.task_id!, n.id]));
      const [assocs, deps] = await Promise.all([
        tx.canvas_associations.findMany({ where: { workspace_id: workspaceId } }),
        tx.task_dependencies.findMany({ where: { workspace_id: workspaceId } }),
      ]);
      const snapNodes: NodeInput[] = activeNodes.map((n) => ({
        id: n.id,
        type: n.node_type as 'task' | 'note' | 'frame',
        taskId: n.task_id,
        text: n.note_text,
        color: n.note_color as FrameColor | null,
        x: Number(n.position_x),
        y: Number(n.position_y),
        ...(n.node_type === 'frame' ? { width: Number(n.width), height: Number(n.height) } : {}),
        hidden: n.is_hidden,
      }));
      const snapEdges: EdgeInput[] = [
        ...assocs.filter((e) => activeIds.has(e.node_a_id) && activeIds.has(e.node_b_id)).map((e) => ({ source: e.node_a_id, target: e.node_b_id, kind: 'association' as const })),
        ...deps.flatMap((e) => {
          const s = activeTaskNodeById.get(e.prerequisite_task_id);
          const t = activeTaskNodeById.get(e.dependent_task_id);
          return s && t ? [{ source: s, target: t, kind: 'dependency' as const }] : [];
        }),
      ];
      await this.recordSnapshotHistory(tx, workspaceId, userId, version + 1n, snapNodes, snapEdges, `Chuyển ghi chú thành công việc: ${title}`);

      return task;
    });

    this.workspaceGateway.broadcastTaskMutated(workspaceId, createdTask.id, 'created', userId);
    this.workspaceGateway.broadcastCanvasBumped(workspaceId, (version + 1n).toString(), userId);

    const snapshot = await this.get(userId, workspaceId);
    return {
      task: {
        id: createdTask.id,
        workspaceId: createdTask.workspace_id,
        title: createdTask.title,
        description: createdTask.description,
        blockedReason: createdTask.blocked_reason,
        status: createdTask.status,
        priority: createdTask.priority,
        dueAt: createdTask.due_at,
        sortOrder: createdTask.sort_order.toString(),
        version: createdTask.version.toString(),
        createdByUserId: createdTask.created_by_user_id,
        updatedByUserId: createdTask.updated_by_user_id,
        createdAt: createdTask.created_at,
        updatedAt: createdTask.updated_at,
        assigneeIds: createdTask.task_assignees.map((i) => i.user_id),
        labelIds: createdTask.task_labels.map((i) => i.label_id),
        checklist: createdTask.task_checklist_items.map((i) => ({ id: i.id, title: i.title, isDone: i.is_done, sortOrder: i.sort_order })),
      },
      snapshot,
      taskNodeId,
    };
  }

  async listHistory(userId: string, workspaceId: string) {
    await this.membership(userId, workspaceId, false, true);
    const items = await this.prisma.canvas_snapshots.findMany({
      where: { workspace_id: workspaceId },
      orderBy: [{ created_at: 'desc' }, { canvas_version: 'desc' }, { id: 'desc' }],
      take: MAX_SNAPSHOT_HISTORY,
      include: { users: { select: { id: true, display_name: true } } },
    });
    return {
      items: items.map((item) => {
        const parsed = item.snapshot_json as { nodes?: unknown[]; edges?: unknown[] } | null;
        return {
          id: item.id,
          version: item.canvas_version.toString(),
          summary: item.summary,
          createdAt: item.created_at,
          createdBy: { id: item.users.id, displayName: item.users.display_name },
          nodeCount: Array.isArray(parsed?.nodes) ? parsed.nodes.length : 0,
          edgeCount: Array.isArray(parsed?.edges) ? parsed.edges.length : 0,
        };
      }),
    };
  }

  async restoreHistory(userId: string, workspaceId: string, snapshotId: string, body: unknown) {
    await this.membership(userId, workspaceId, true, true);
    const input = body && typeof body === 'object' && !Array.isArray(body) ? (body as Record<string, unknown>) : {};
    const requestedVersion = typeof input.version === 'string' && /^[1-9]\d*$/.test(input.version) && BigInt(input.version) <= MAX_VERSION
      ? BigInt(input.version)
      : null;

    const nextVersion = await this.prisma.$transaction(async (tx) => {
      const [member] = await tx.$queryRaw<{ role: string }[]>`
        SELECT role FROM workspace_members
        WHERE workspace_id = ${workspaceId}::uuid AND user_id = ${userId}::uuid
        FOR SHARE
      `;
      if (member?.role !== 'owner') throw new ForbiddenException('Only the workspace owner can restore canvas history');

      const ws = await tx.workspaces.findUnique({ where: { id: workspaceId }, select: { canvas_version: true } });
      if (!ws) throw new NotFoundException('Workspace not found');
      if (requestedVersion !== null && ws.canvas_version !== requestedVersion) {
        throw new ConflictException('Canvas has changed; reload before restoring');
      }

      const target = await tx.canvas_snapshots.findFirst({
        where: { id: snapshotId, workspace_id: workspaceId },
      });
      if (!target) throw new NotFoundException('Snapshot not found');

      const rawSnap = target.snapshot_json as { nodes?: NodeInput[]; edges?: EdgeInput[] };
      const rawNodes = Array.isArray(rawSnap?.nodes) ? rawSnap.nodes : [];
      const rawEdges = Array.isArray(rawSnap?.edges) ? rawSnap.edges : [];

      // Filter out any tasks or notes that have since been trashed or deleted, and preserve existing trashed nodes/edges safely
      const activeTasks = await tx.tasks.findMany({
        where: { workspace_id: workspaceId, deleted_at: null },
        select: { id: true },
      });
      const activeTaskIds = new Set(activeTasks.map((t) => t.id));
      const trashedNodes = await tx.canvas_nodes.findMany({
        where: { workspace_id: workspaceId, OR: [{ deleted_at: { not: null } }, { tasks: { deleted_at: { not: null } } }] },
        select: { id: true },
      });
      const trashedNodeIds = new Set(trashedNodes.map((n) => n.id));

      // Also keep any existing non-trashed notes that currently have attachments or trashed associations if not in target snapshot?
      // Wait: notes cannot be hard-deleted via snapshot! If a note was created AFTER target snapshot and is active,
      // check if it has attachments or trashed links; for clean non-destructive rollback of existing active notes not in target snapshot,
      // wait: in Trash API rules, notes shouldn't be hard-deleted by snapshot restore—instead, any active note created after the target snapshot
      // can either be soft-deleted (`deleted_at = now()`) if it has no attachments/trashed links, OR kept if attached. Even cleaner:
      // we preserve active notes created after target snapshot? No, user expects restore to revert canvas layout/notes, so any active note
      // missing from target snapshot is soft-deleted into Trash (`deleted_at = now()`) rather than hard-deleted, unless it's linked to trash!
      // Let's check existing active nodes first:
      const validNodes = rawNodes.filter((n) => {
        if (trashedNodeIds.has(n.id)) return false;
        if (n.type === 'task') return !!n.taskId && activeTaskIds.has(n.taskId);
        if (n.type === 'note') return n.taskId === null || activeTaskIds.has(n.taskId);
        return n.type === 'frame';
      });
      const validNodeIds = new Set(validNodes.map((n) => n.id));
      const validEdges = rawEdges.filter((e) => validNodeIds.has(e.source) && validNodeIds.has(e.target));

      // Handle active notes that exist now but were not in target snapshot: move them safely to soft-delete (or keep if attached/linked to trash)
      const currentActiveNotes = await tx.canvas_nodes.findMany({
        where: { workspace_id: workspaceId, node_type: 'note', deleted_at: null, id: { notIn: [...validNodeIds] } },
        select: { id: true, task_id: true, note_text: true, note_color: true, position_x: true, position_y: true, is_hidden: true },
      });
      const existingAssocs = await tx.canvas_associations.findMany({
        where: { workspace_id: workspaceId },
        select: { id: true, node_a_id: true, node_b_id: true },
      });
      for (const extraNote of currentActiveNotes) {
        const hasAttach = await tx.attachments.count({ where: { workspace_id: workspaceId, note_node_id: extraNote.id } });
        const linkedToExistingTrash = existingAssocs.some(
          (e) =>
            (e.node_a_id === extraNote.id && trashedNodeIds.has(e.node_b_id)) ||
            (e.node_b_id === extraNote.id && trashedNodeIds.has(e.node_a_id)),
        );
        if (hasAttach > 0 || linkedToExistingTrash) {
          validNodes.push({
            id: extraNote.id,
            type: 'note',
            taskId: extraNote.task_id && activeTaskIds.has(extraNote.task_id) ? extraNote.task_id : null,
            text: extraNote.note_text,
            color: (extraNote.note_color as FrameColor) ?? 'yellow',
            x: Number(extraNote.position_x),
            y: Number(extraNote.position_y),
            hidden: false,
          });
          validNodeIds.add(extraNote.id);
        } else {
          const removableAssocIds = existingAssocs
            .filter(
              (e) =>
                (e.node_a_id === extraNote.id && !validNodeIds.has(e.node_b_id)) ||
                (e.node_b_id === extraNote.id && !validNodeIds.has(e.node_a_id)),
            )
            .map((e) => e.id);
          if (removableAssocIds.length > 0) {
            await tx.canvas_associations.deleteMany({ where: { id: { in: removableAssocIds } } });
          }
          await tx.canvas_nodes.update({
            where: { workspace_id_id: { workspace_id: workspaceId, id: extraNote.id } },
            data: { deleted_at: new Date(), updated_by_user_id: userId, updated_at: new Date(), version: { increment: 1 } },
          });
        }
      }

      // Preserve any active task nodes created after snapshot if they participate in dependencies with a trashed task
      const deletedTasks = await tx.tasks.findMany({ where: { workspace_id: workspaceId, deleted_at: { not: null } }, select: { id: true } });
      const deletedTaskIdSet = new Set(deletedTasks.map((t) => t.id));
      if (deletedTaskIdSet.size > 0) {
        const deps = await tx.task_dependencies.findMany({
          where: { workspace_id: workspaceId },
          select: { prerequisite_task_id: true, dependent_task_id: true },
        });
        const currentActiveTaskNodes = await tx.canvas_nodes.findMany({
          where: { workspace_id: workspaceId, node_type: 'task', deleted_at: null, id: { notIn: [...validNodeIds] } },
          select: { id: true, task_id: true, position_x: true, position_y: true },
        });
        for (const extraTaskNode of currentActiveTaskNodes) {
          if (!extraTaskNode.task_id) continue;
          const linkedToDeletedTask = deps.some(
            (d) =>
              (d.prerequisite_task_id === extraTaskNode.task_id && deletedTaskIdSet.has(d.dependent_task_id)) ||
              (d.dependent_task_id === extraTaskNode.task_id && deletedTaskIdSet.has(d.prerequisite_task_id)),
          );
          if (linkedToDeletedTask) {
            validNodes.push({
              id: extraTaskNode.id,
              type: 'task',
              taskId: extraTaskNode.task_id,
              text: null,
              color: null,
              x: Number(extraTaskNode.position_x),
              y: Number(extraTaskNode.position_y),
              hidden: true,
            });
            validNodeIds.add(extraTaskNode.id);
          }
        }
      }

      const parsedSnapshot = parseSnapshot({
        version: ws.canvas_version.toString(),
        nodes: validNodes,
        edges: validEdges,
      });

      await this.applySnapshotInTx(
        tx,
        userId,
        workspaceId,
        parsedSnapshot,
        `Khôi phục từ phiên bản #${target.canvas_version.toString()}`,
      );
      return ws.canvas_version + 1n;
    });

    this.workspaceGateway.broadcastCanvasBumped(workspaceId, nextVersion.toString(), userId);
    return this.get(userId, workspaceId);
  }
}
