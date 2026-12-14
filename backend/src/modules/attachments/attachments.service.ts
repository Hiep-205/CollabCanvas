import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import * as fs from 'node:fs/promises';
import * as path from 'node:path';
import { PrismaService } from '../../infra/prisma/prisma.service';
import { recordActivity } from '../activity/activity.service';
import { WorkspaceGateway } from '../realtime/workspace.gateway';

export const MAX_ATTACHMENT_SIZE_BYTES = 10 * 1024 * 1024;
const MAX_ATTACHMENTS_PER_TARGET = 20;
const MAX_ORIGINAL_NAME_LENGTH = 200;

const ALLOWED_MIME_TO_EXT: Record<string, string> = {
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/webp': 'webp',
  'image/gif': 'gif',
  'application/pdf': 'pdf',
  'text/plain': 'txt',
  'text/csv': 'csv',
  'text/markdown': 'md',
  'application/json': 'json',
  'application/zip': 'zip',
  'application/x-zip-compressed': 'zip',
  'application/msword': 'doc',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document': 'docx',
  'application/vnd.ms-excel': 'xls',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': 'xlsx',
  'application/vnd.ms-powerpoint': 'ppt',
  'application/vnd.openxmlformats-officedocument.presentationml.presentation': 'pptx',
};

export interface UploadedAttachmentFile {
  fieldname: string;
  originalname: string;
  encoding: string;
  mimetype: string;
  size: number;
  buffer: Buffer;
}

export interface AttachmentDto {
  id: string;
  workspaceId: string;
  taskId: string | null;
  noteId: string | null;
  originalName: string;
  mimeType: string;
  sizeBytes: number;
  isImage: boolean;
  uploadedBy: {
    id: string;
    displayName: string;
  };
  createdAt: Date;
  contentUrl: string;
}

export interface AttachmentContentResult {
  originalName: string;
  mimeType: string;
  sizeBytes: number;
  isInline: boolean;
  absolutePath: string;
}

type AttachmentRowWithUploader = {
  id: string;
  workspace_id: string;
  task_id: string | null;
  note_node_id: string | null;
  original_name: string;
  mime_type: string;
  size_bytes: bigint;
  created_at: Date;
  users: {
    id: string;
    display_name: string;
  };
};

function toAttachmentDto(row: AttachmentRowWithUploader): AttachmentDto {
  return {
    id: row.id,
    workspaceId: row.workspace_id,
    taskId: row.task_id,
    noteId: row.note_node_id,
    originalName: row.original_name,
    mimeType: row.mime_type,
    sizeBytes: Number(row.size_bytes),
    isImage: row.mime_type.startsWith('image/'),
    uploadedBy: {
      id: row.users.id,
      displayName: row.users.display_name,
    },
    createdAt: row.created_at,
    contentUrl: `/api/workspaces/${row.workspace_id}/attachments/${row.id}/content`,
  };
}

function resolveAllowedMimeType(rawMimeType: string | undefined, originalName: string | undefined): string {
  const baseMime = (rawMimeType ?? '').split(';')[0].trim().toLowerCase();
  if (baseMime === 'image/svg+xml' || baseMime === 'text/html') {
    throw new BadRequestException('File type is not allowed');
  }

  let mimeType = baseMime;
  if (!mimeType) {
    const lowerName = (originalName ?? '').trim().toLowerCase();
    if (lowerName.endsWith('.md') || lowerName.endsWith('.markdown')) {
      mimeType = 'text/markdown';
    }
  }

  if (!Object.prototype.hasOwnProperty.call(ALLOWED_MIME_TO_EXT, mimeType)) {
    throw new BadRequestException('Unsupported file type');
  }

  return mimeType;
}

function stripControlChars(value: string): string {
  let result = '';
  for (let i = 0; i < value.length; i += 1) {
    const code = value.charCodeAt(i);
    if (code >= 0x20 && code !== 0x7f) {
      result += value[i];
    }
  }
  return result;
}

function sanitizeOriginalName(rawName: string | undefined, fallbackExt: string): string {
  // Strip ASCII control characters and any client-supplied directory components
  const withoutControls = stripControlChars(rawName ?? '');
  const baseName = (withoutControls.split(/[\\/]/).pop() ?? '').trim();
  const safeName = !baseName || baseName === '.' || baseName === '..' ? `attachment.${fallbackExt}` : baseName;

  if (safeName.length <= MAX_ORIGINAL_NAME_LENGTH) {
    return safeName;
  }

  const dotIndex = safeName.lastIndexOf('.');
  if (dotIndex > 0 && safeName.length - dotIndex <= 20) {
    const ext = safeName.slice(dotIndex);
    const stem = safeName.slice(0, MAX_ORIGINAL_NAME_LENGTH - ext.length).trim();
    return `${stem || 'attachment'}${ext}`;
  }

  return safeName.slice(0, MAX_ORIGINAL_NAME_LENGTH).trim() || `attachment.${fallbackExt}`;
}

@Injectable()
export class AttachmentsService {
  private readonly uploadsRoot = path.resolve(process.cwd(), 'uploads');

  constructor(
    private readonly prisma: PrismaService,
    private readonly workspaceGateway: WorkspaceGateway,
  ) {}

  private async assertMembership(userId: string, workspaceId: string, needEdit: boolean) {
    const member = await this.prisma.workspace_members.findUnique({
      where: {
        workspace_id_user_id: {
          workspace_id: workspaceId,
          user_id: userId,
        },
      },
      select: { role: true },
    });

    if (!member) {
      throw new NotFoundException('Workspace not found');
    }

    if (needEdit && member.role === 'viewer') {
      throw new ForbiddenException('Workspace is read-only');
    }

    return member;
  }

  private async assertTaskExists(workspaceId: string, taskId: string): Promise<void> {
    const task = await this.prisma.tasks.findFirst({
      where: {
        id: taskId,
        workspace_id: workspaceId,
        deleted_at: null,
      },
      select: { id: true },
    });

    if (!task) {
      throw new NotFoundException('Task not found');
    }
  }

  private async assertNoteExists(workspaceId: string, noteId: string): Promise<void> {
    const note = await this.prisma.canvas_nodes.findFirst({
      where: {
        id: noteId,
        workspace_id: workspaceId,
        node_type: 'note',
        deleted_at: null,
      },
      select: {
        id: true,
        tasks: { select: { deleted_at: true } },
      },
    });

    if (!note || note.tasks?.deleted_at) {
      throw new NotFoundException('Note not found');
    }
  }

  private resolveStoragePath(storageKey: string): string {
    if (!storageKey || storageKey.includes('\0') || path.isAbsolute(storageKey)) {
      throw new NotFoundException('Attachment file not found');
    }

    const segments = storageKey.split('/').filter(Boolean);
    if (segments.length !== 2 || segments.some((segment) => segment === '.' || segment === '..' || segment.includes('\\'))) {
      throw new NotFoundException('Attachment file not found');
    }

    const resolved = path.resolve(this.uploadsRoot, segments[0], segments[1]);
    const relative = path.relative(this.uploadsRoot, resolved);
    if (!relative || relative.startsWith('..') || path.isAbsolute(relative)) {
      throw new NotFoundException('Attachment file not found');
    }

    return resolved;
  }

  private async listForTarget(
    userId: string,
    workspaceId: string,
    targetType: 'task' | 'note',
    targetId: string,
  ): Promise<{ items: AttachmentDto[] }> {
    await this.assertMembership(userId, workspaceId, false);

    if (targetType === 'task') {
      await this.assertTaskExists(workspaceId, targetId);
    } else {
      await this.assertNoteExists(workspaceId, targetId);
    }

    const rows = await this.prisma.attachments.findMany({
      where:
        targetType === 'task'
          ? { workspace_id: workspaceId, task_id: targetId }
          : { workspace_id: workspaceId, note_node_id: targetId },
      include: {
        users: { select: { id: true, display_name: true } },
      },
      orderBy: [{ created_at: 'asc' }, { id: 'asc' }],
    });

    return {
      items: rows.map(toAttachmentDto),
    };
  }

  private async uploadForTarget(
    userId: string,
    workspaceId: string,
    targetType: 'task' | 'note',
    targetId: string,
    file: UploadedAttachmentFile | undefined,
  ): Promise<AttachmentDto> {
    await this.assertMembership(userId, workspaceId, true);

    if (targetType === 'task') {
      await this.assertTaskExists(workspaceId, targetId);
    } else {
      await this.assertNoteExists(workspaceId, targetId);
    }

    if (!file) {
      throw new BadRequestException('File is required');
    }

    const sizeBytes = file.buffer?.length ?? file.size ?? 0;
    if (sizeBytes <= 0 || !file.buffer || file.buffer.length === 0) {
      throw new BadRequestException('Empty files are not allowed');
    }

    if (file.buffer.length > MAX_ATTACHMENT_SIZE_BYTES) {
      throw new BadRequestException('File exceeds maximum size of 10 MB');
    }

    const mimeType = resolveAllowedMimeType(file.mimetype, file.originalname);
    const safeExt = ALLOWED_MIME_TO_EXT[mimeType];
    const originalName = sanitizeOriginalName(file.originalname, safeExt);

    const existingCount = await this.prisma.attachments.count({
      where:
        targetType === 'task'
          ? { workspace_id: workspaceId, task_id: targetId }
          : { workspace_id: workspaceId, note_node_id: targetId },
    });
    if (existingCount >= MAX_ATTACHMENTS_PER_TARGET) {
      throw new BadRequestException(`Maximum of ${MAX_ATTACHMENTS_PER_TARGET} attachments reached`);
    }

    const storedFileName = `${randomUUID()}-${safeExt}`;
    const storageKey = `${workspaceId}/${storedFileName}`;
    const workspaceDir = path.resolve(this.uploadsRoot, workspaceId);
    const absolutePath = path.resolve(workspaceDir, storedFileName);

    await fs.mkdir(workspaceDir, { recursive: true });
    await fs.writeFile(absolutePath, file.buffer);

    let created: AttachmentRowWithUploader;
    try {
      created = await this.prisma.$transaction(async (tx) => {
        const count = await tx.attachments.count({
          where:
            targetType === 'task'
              ? { workspace_id: workspaceId, task_id: targetId }
              : { workspace_id: workspaceId, note_node_id: targetId },
        });
        if (count >= MAX_ATTACHMENTS_PER_TARGET) {
          throw new BadRequestException(`Maximum of ${MAX_ATTACHMENTS_PER_TARGET} attachments reached`);
        }

        const row = await tx.attachments.create({
          data: {
            workspace_id: workspaceId,
            task_id: targetType === 'task' ? targetId : null,
            note_node_id: targetType === 'note' ? targetId : null,
            original_name: originalName,
            mime_type: mimeType,
            size_bytes: BigInt(file.buffer.length),
            storage_key: storageKey,
            uploaded_by_user_id: userId,
          },
          include: {
            users: { select: { id: true, display_name: true } },
          },
        });
        if (targetType === 'task') {
          const taskRow = await tx.tasks.findFirst({
            where: { id: targetId, workspace_id: workspaceId },
            select: { title: true },
          });
          if (taskRow) {
            await recordActivity(tx, {
              workspaceId,
              actorUserId: userId,
              taskId: targetId,
              taskTitle: taskRow.title,
              action: 'attachment_uploaded',
            });
          }
        }
        return row;
      });
    } catch (error) {
      await fs.unlink(absolutePath).catch(() => undefined);
      throw error;
    }

    this.workspaceGateway.broadcastAttachmentChanged(workspaceId, targetType, targetId);
    return toAttachmentDto(created);
  }

  listForTask(userId: string, workspaceId: string, taskId: string) {
    return this.listForTarget(userId, workspaceId, 'task', taskId);
  }

  uploadForTask(
    userId: string,
    workspaceId: string,
    taskId: string,
    file: UploadedAttachmentFile | undefined,
  ) {
    return this.uploadForTarget(userId, workspaceId, 'task', taskId, file);
  }

  listForNote(userId: string, workspaceId: string, noteId: string) {
    return this.listForTarget(userId, workspaceId, 'note', noteId);
  }

  uploadForNote(
    userId: string,
    workspaceId: string,
    noteId: string,
    file: UploadedAttachmentFile | undefined,
  ) {
    return this.uploadForTarget(userId, workspaceId, 'note', noteId, file);
  }

  async getContent(
    userId: string,
    workspaceId: string,
    attachmentId: string,
  ): Promise<AttachmentContentResult> {
    await this.assertMembership(userId, workspaceId, false);

    const row = await this.prisma.attachments.findFirst({
      where: {
        id: attachmentId,
        workspace_id: workspaceId,
      },
      select: {
        id: true,
        task_id: true,
        note_node_id: true,
        original_name: true,
        mime_type: true,
        storage_key: true,
        tasks: { select: { deleted_at: true } },
        canvas_nodes: {
          select: {
            deleted_at: true,
            tasks: { select: { deleted_at: true } },
          },
        },
      },
    });

    const isTaskDeleted = Boolean(row?.task_id && (!row.tasks || row.tasks.deleted_at));
    const isNoteDeleted = Boolean(
      row?.note_node_id &&
        (!row.canvas_nodes || row.canvas_nodes.deleted_at || row.canvas_nodes.tasks?.deleted_at),
    );

    if (!row || isTaskDeleted || isNoteDeleted) {
      throw new NotFoundException('Attachment not found');
    }

    const absolutePath = this.resolveStoragePath(row.storage_key);
    let stats: { size: number; isFile: () => boolean };
    try {
      stats = await fs.stat(absolutePath);
    } catch {
      throw new NotFoundException('Attachment file not found');
    }

    if (!stats.isFile()) {
      throw new NotFoundException('Attachment file not found');
    }

    const isInline =
      (row.mime_type.startsWith('image/') && row.mime_type !== 'image/svg+xml') ||
      row.mime_type === 'application/pdf';

    return {
      originalName: row.original_name,
      mimeType: row.mime_type,
      sizeBytes: stats.size,
      isInline,
      absolutePath,
    };
  }

  async delete(userId: string, workspaceId: string, attachmentId: string): Promise<{ success: true }> {
    await this.assertMembership(userId, workspaceId, true);

    const row = await this.prisma.attachments.findFirst({
      where: {
        id: attachmentId,
        workspace_id: workspaceId,
      },
      select: {
        id: true,
        task_id: true,
        note_node_id: true,
        storage_key: true,
        tasks: { select: { deleted_at: true } },
        canvas_nodes: {
          select: {
            deleted_at: true,
            tasks: { select: { deleted_at: true } },
          },
        },
      },
    });

    const isTaskDeleted = Boolean(row?.task_id && (!row.tasks || row.tasks.deleted_at));
    const isNoteDeleted = Boolean(
      row?.note_node_id &&
        (!row.canvas_nodes || row.canvas_nodes.deleted_at || row.canvas_nodes.tasks?.deleted_at),
    );

    if (!row || isTaskDeleted || isNoteDeleted) {
      throw new NotFoundException('Attachment not found');
    }

    const deleted = await this.prisma.attachments.deleteMany({
      where: {
        id: attachmentId,
        workspace_id: workspaceId,
      },
    });
    if (!deleted.count) {
      throw new NotFoundException('Attachment not found');
    }

    const absolutePath = this.resolveStoragePath(row.storage_key);
    try {
      await fs.unlink(absolutePath);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') {
        throw error;
      }
    }

    const targetType: 'task' | 'note' = row.task_id ? 'task' : 'note';
    const targetId = (row.task_id ?? row.note_node_id)!;
    this.workspaceGateway.broadcastAttachmentChanged(workspaceId, targetType, targetId);

    return { success: true };
  }
}
