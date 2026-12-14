import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma } from '../../generated/prisma/client';
import { PrismaService } from '../../infra/prisma/prisma.service';
import { WorkspaceGateway } from '../realtime/workspace.gateway';

export const LABEL_COLORS = [
  'teal',
  'blue',
  'purple',
  'pink',
  'amber',
  'emerald',
  'rose',
  'slate',
] as const;

export type LabelColor = (typeof LABEL_COLORS)[number];

const MAX_WORKSPACE_LABELS = 30;

function toLabelDto(row: {
  id: string;
  workspace_id: string;
  name: string;
  color: string;
  created_at: Date;
}) {
  return {
    id: row.id,
    workspaceId: row.workspace_id,
    name: row.name,
    color: row.color as LabelColor,
    createdAt: row.created_at,
  };
}

function parseLabelBody(body: unknown, partial: boolean): { name?: string; color?: LabelColor } {
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    throw new BadRequestException('Invalid request body');
  }
  const input = body as Record<string, unknown>;
  if (Object.keys(input).some((key) => !['name', 'color'].includes(key))) {
    throw new BadRequestException('Unsupported label field');
  }
  const result: { name?: string; color?: LabelColor } = {};
  if ('name' in input) {
    if (typeof input.name !== 'string' || !input.name.trim() || input.name.trim().length > 40) {
      throw new BadRequestException('Label name must be 1-40 characters');
    }
    result.name = input.name.trim();
  } else if (!partial) {
    throw new BadRequestException('Label name is required');
  }

  if ('color' in input) {
    if (!LABEL_COLORS.includes(input.color as LabelColor)) {
      throw new BadRequestException('Invalid label color');
    }
    result.color = input.color as LabelColor;
  } else if (!partial) {
    throw new BadRequestException('Label color is required');
  }

  if (partial && Object.keys(result).length === 0) {
    throw new BadRequestException('At least one label change is required');
  }

  return result;
}

@Injectable()
export class LabelsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly workspaceGateway: WorkspaceGateway,
  ) {}

  private async assertMembership(userId: string, workspaceId: string, edit: boolean) {
    const member = await this.prisma.workspace_members.findUnique({
      where: { workspace_id_user_id: { workspace_id: workspaceId, user_id: userId } },
      select: { role: true },
    });
    if (!member) throw new NotFoundException('Workspace not found');
    if (edit && member.role === 'viewer') throw new ForbiddenException('Workspace is read-only');
  }

  async list(userId: string, workspaceId: string) {
    await this.assertMembership(userId, workspaceId, false);
    const rows = await this.prisma.workspace_labels.findMany({
      where: { workspace_id: workspaceId },
      orderBy: [{ created_at: 'asc' }, { id: 'asc' }],
    });
    return { items: rows.map(toLabelDto) };
  }

  async create(userId: string, workspaceId: string, body: unknown) {
    await this.assertMembership(userId, workspaceId, true);
    const parsed = parseLabelBody(body, false);
    try {
      const created = await this.prisma.$transaction(async (tx) => {
        const count = await tx.workspace_labels.count({ where: { workspace_id: workspaceId } });
        if (count >= MAX_WORKSPACE_LABELS) {
          throw new BadRequestException(`Workspace is limited to ${MAX_WORKSPACE_LABELS} labels`);
        }
        const duplicate = await tx.workspace_labels.findFirst({
          where: {
            workspace_id: workspaceId,
            name: { equals: parsed.name!, mode: 'insensitive' },
          },
          select: { id: true },
        });
        if (duplicate) {
          throw new ConflictException('Label name already exists');
        }
        return tx.workspace_labels.create({
          data: {
            workspace_id: workspaceId,
            name: parsed.name!,
            color: parsed.color!,
          },
        });
      });
      this.workspaceGateway.broadcastLabelsChanged(workspaceId, userId);
      return toLabelDto(created);
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        throw new ConflictException('Label name already exists');
      }
      throw error;
    }
  }

  async update(userId: string, workspaceId: string, labelId: string, body: unknown) {
    await this.assertMembership(userId, workspaceId, true);
    const parsed = parseLabelBody(body, true);
    try {
      const updated = await this.prisma.$transaction(async (tx) => {
        const existing = await tx.workspace_labels.findFirst({
          where: { id: labelId, workspace_id: workspaceId },
          select: { id: true },
        });
        if (!existing) throw new NotFoundException('Label not found');
        if (parsed.name) {
          const duplicate = await tx.workspace_labels.findFirst({
            where: {
              workspace_id: workspaceId,
              id: { not: labelId },
              name: { equals: parsed.name, mode: 'insensitive' },
            },
            select: { id: true },
          });
          if (duplicate) throw new ConflictException('Label name already exists');
        }
        return tx.workspace_labels.update({
          where: { id: labelId },
          data: {
            ...(parsed.name ? { name: parsed.name } : {}),
            ...(parsed.color ? { color: parsed.color } : {}),
          },
        });
      });
      this.workspaceGateway.broadcastLabelsChanged(workspaceId, userId);
      return toLabelDto(updated);
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        throw new ConflictException('Label name already exists');
      }
      throw error;
    }
  }

  async remove(userId: string, workspaceId: string, labelId: string) {
    await this.assertMembership(userId, workspaceId, true);
    const deleted = await this.prisma.workspace_labels.deleteMany({
      where: { id: labelId, workspace_id: workspaceId },
    });
    if (!deleted.count) throw new NotFoundException('Label not found');
    this.workspaceGateway.broadcastLabelsChanged(workspaceId, userId);
    return { success: true };
  }
}
