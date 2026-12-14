import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { createHash, randomBytes } from 'node:crypto';
import { Prisma } from '../../generated/prisma/client';
import { PrismaService } from '../../infra/prisma/prisma.service';
import { WorkspaceGateway } from '../realtime/workspace.gateway';

const PAGE_SIZE = 20;
const INVITATION_LIFETIME_MS = 7 * 24 * 60 * 60 * 1000;
const JOIN_LINK_LIFETIME_MS = 30 * 24 * 60 * 60 * 1000;
const TOKEN_PATTERN = /^[A-Za-z0-9_-]{43}$/;
const hashToken = (token: string) => createHash('sha256').update(token).digest('hex');

function extractRawToken(input: unknown): string {
  if (typeof input !== 'string') throw new BadRequestException('Invalid join link or token');
  const trimmed = input.trim();
  if (TOKEN_PATTERN.test(trimmed)) return trimmed;
  const fromUrl = trimmed.match(/(?:^|[/#])(?:join|invite)\/([A-Za-z0-9_-]{43})(?:[/?#].*)?$/);
  if (fromUrl?.[1]) return fromUrl[1];
  throw new BadRequestException('Invalid join link or token');
}

function parseInvitation(body: unknown): { email: string; role: 'editor' | 'viewer' } {
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    throw new BadRequestException('Invalid request body');
  }
  const value = body as Record<string, unknown>;
  if (typeof value.email !== 'string') throw new BadRequestException('Invalid email');
  const email = value.email.trim().toLowerCase();
  if (email.length > 320 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    throw new BadRequestException('Invalid email');
  }
  if (value.role !== 'editor' && value.role !== 'viewer') {
    throw new BadRequestException('Role must be editor or viewer');
  }
  return { email, role: value.role };
}

function parsePage(pageInput?: string): number {
  if (pageInput !== undefined && !/^[1-9]\d*$/.test(pageInput)) {
    throw new BadRequestException('Page must be an integer from 1 to 1000');
  }
  const page = pageInput === undefined ? 1 : Number(pageInput);
  if (!Number.isSafeInteger(page) || page < 1 || page > 1000) {
    throw new BadRequestException('Page must be an integer from 1 to 1000');
  }
  return page;
}

@Injectable()
export class InvitationsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly gateway: WorkspaceGateway,
  ) {}

  private async requireOwner(inviterId: string, workspaceId: string) {
    const member = await this.prisma.workspace_members.findUnique({
      where: { workspace_id_user_id: { workspace_id: workspaceId, user_id: inviterId } },
      select: { role: true },
    });
    if (!member) throw new NotFoundException('Workspace not found');
    if (member.role !== 'owner') throw new ForbiddenException('Only the owner can manage invitations');
  }

  async create(inviterId: string, workspaceId: string, body: unknown) {
    const { email, role } = parseInvitation(body);
    await this.requireOwner(inviterId, workspaceId);

    const invitee = await this.prisma.users.findUnique({
      where: { email },
      select: { id: true, is_active: true },
    });
    const processed = { status: 'processed' };
    if (!invitee?.is_active) return processed;

    const now = new Date();
    let createdInvitation = false;
    try {
      await this.prisma.$transaction(async (transaction) => {
        const existingMember = await transaction.workspace_members.findUnique({
          where: { workspace_id_user_id: { workspace_id: workspaceId, user_id: invitee.id } },
          select: { user_id: true },
        });
        if (existingMember) return;

        await transaction.workspace_invitations.updateMany({
          where: {
            workspace_id: workspaceId,
            status: 'pending',
            expires_at: { lte: now },
            OR: [{ invitee_email: email }, { invitee_user_id: invitee.id }],
          },
          data: { status: 'expired', responded_at: now },
        });
        await transaction.workspace_invitations.create({
          data: {
            workspace_id: workspaceId,
            invitee_user_id: invitee.id,
            invitee_email: email,
            inviter_user_id: inviterId,
            role,
            expires_at: new Date(now.getTime() + INVITATION_LIFETIME_MS),
          },
        });
        createdInvitation = true;
      });
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        return processed;
      }
      throw error;
    }
    if (createdInvitation) {
      this.gateway.sendInvitationUpdate(invitee.id);
    }
    return processed;
  }

  async createLink(inviterId: string, workspaceId: string, body: unknown) {
    const { email, role } = parseInvitation(body);
    await this.requireOwner(inviterId, workspaceId);
    const token = randomBytes(32).toString('base64url');
    const now = new Date();
    let resolvedUserId: string | null = null;
    try {
      await this.prisma.$transaction(async (tx) => {
        const invitee = await tx.users.findUnique({
          where: { email },
          select: { id: true, is_active: true },
        });
        resolvedUserId = invitee?.is_active ? invitee.id : null;
        const member = await tx.workspace_members.findFirst({
          where: {
            workspace_id: workspaceId,
            OR: [
              { users: { email } },
              ...(resolvedUserId ? [{ user_id: resolvedUserId }] : []),
            ],
          },
          select: { user_id: true },
        });
        if (member) throw new ConflictException('Recipient is already a member');
        await tx.workspace_invitations.updateMany({
          where: {
            workspace_id: workspaceId,
            status: 'pending',
            expires_at: { lte: now },
            OR: [
              { invitee_email: email },
              ...(resolvedUserId ? [{ invitee_user_id: resolvedUserId }] : []),
            ],
          },
          data: { status: 'expired', responded_at: now },
        });
        await tx.workspace_invitations.create({
          data: {
            workspace_id: workspaceId,
            invitee_user_id: resolvedUserId,
            invitee_email: email,
            inviter_user_id: inviterId,
            role,
            token_hash: hashToken(token),
            expires_at: new Date(now.getTime() + INVITATION_LIFETIME_MS),
          },
        });
      });
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        throw new ConflictException('A pending invitation already exists');
      }
      throw error;
    }
    if (resolvedUserId) {
      this.gateway.sendInvitationUpdate(resolvedUserId);
    }
    return { token };
  }

  async sent(inviterId: string, workspaceId: string, pageInput?: string) {
    await this.requireOwner(inviterId, workspaceId);
    const page = parsePage(pageInput);
    const rows = await this.prisma.workspace_invitations.findMany({
      where: { workspace_id: workspaceId }, orderBy: [{ created_at: 'desc' }, { id: 'desc' }],
      skip: (page - 1) * PAGE_SIZE, take: PAGE_SIZE + 1,
      select: { id: true, invitee_email: true, role: true, status: true, expires_at: true, created_at: true },
    });
    const now = new Date();
    return {
      items: rows.slice(0, PAGE_SIZE).map((row) => ({
        id: row.id, email: row.invitee_email, role: row.role, createdAt: row.created_at, expiresAt: row.expires_at,
        status: row.status === 'pending' && row.expires_at <= now ? 'expired' : row.status,
      })),
      nextPage: rows.length > PAGE_SIZE ? page + 1 : null,
    };
  }

  async revoke(inviterId: string, workspaceId: string, id: string) {
    await this.requireOwner(inviterId, workspaceId);
    const now = new Date();
    const row = await this.prisma.workspace_invitations.findFirst({
      where: { id, workspace_id: workspaceId },
      select: { invitee_user_id: true, invitee_email: true },
    });
    const result = await this.prisma.workspace_invitations.updateMany({
      where: { id, workspace_id: workspaceId, status: 'pending', expires_at: { gt: now } },
      data: { status: 'revoked', responded_at: now },
    });
    if (!result.count) throw new ConflictException('Invitation is no longer pending');
    const targetUserId =
      row?.invitee_user_id ??
      (row?.invitee_email
        ? (await this.prisma.users.findUnique({ where: { email: row.invitee_email }, select: { id: true } }))?.id
        : undefined);
    if (targetUserId) {
      this.gateway.sendInvitationUpdate(targetUserId);
    }
  }

  async renewLink(inviterId: string, workspaceId: string, id: string) {
    await this.requireOwner(inviterId, workspaceId);
    const token = randomBytes(32).toString('base64url');
    const now = new Date();
    let resolvedUserId: string | null = null;
    try {
      await this.prisma.$transaction(async (tx) => {
        const row = await tx.workspace_invitations.findFirst({
          where: { id, workspace_id: workspaceId },
          select: { id: true, invitee_email: true, invitee_user_id: true, status: true },
        });
        if (!row) throw new NotFoundException('Invitation not found');
        if (row.status !== 'pending' && row.status !== 'expired') {
          throw new ConflictException('Invitation is no longer pending');
        }
        const invitee = await tx.users.findUnique({
          where: { email: row.invitee_email },
          select: { id: true, is_active: true },
        });
        resolvedUserId = row.invitee_user_id ?? (invitee?.is_active ? invitee.id : null);
        const member = await tx.workspace_members.findFirst({
          where: {
            workspace_id: workspaceId,
            OR: [
              { users: { email: row.invitee_email } },
              ...(resolvedUserId ? [{ user_id: resolvedUserId }] : []),
            ],
          },
          select: { user_id: true },
        });
        if (member) throw new ConflictException('Recipient is already a member');
        await tx.workspace_invitations.updateMany({
          where: {
            workspace_id: workspaceId,
            id: { not: id },
            status: 'pending',
            expires_at: { lte: now },
            OR: [
              { invitee_email: row.invitee_email },
              ...(resolvedUserId ? [{ invitee_user_id: resolvedUserId }] : []),
            ],
          },
          data: { status: 'expired', responded_at: now },
        });
        const result = await tx.workspace_invitations.updateMany({
          where: { id, workspace_id: workspaceId, status: { in: ['pending', 'expired'] } },
          data: {
            status: 'pending',
            responded_at: null,
            invitee_user_id: resolvedUserId,
            token_hash: hashToken(token),
            expires_at: new Date(now.getTime() + INVITATION_LIFETIME_MS),
          },
        });
        if (!result.count) throw new ConflictException('Invitation is no longer pending');
      });
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        throw new ConflictException('A pending invitation already exists');
      }
      throw error;
    }
    if (resolvedUserId) {
      this.gateway.sendInvitationUpdate(resolvedUserId);
    }
    return { token };
  }

  async useLink(user: { id: string; email: string }, body: unknown, action: 'preview' | 'accept' | 'decline') {
    const token = (body as { token?: unknown } | null)?.token;
    if (typeof token !== 'string' || !/^[A-Za-z0-9_-]{43}$/.test(token)) throw new BadRequestException('Invalid invitation link');
    const tokenHash = hashToken(token);
    const normalizedEmail = user.email.trim().toLowerCase();
    const response = await this.prisma.$transaction(async (tx) => {
      const row = await tx.workspace_invitations.findUnique({ where: { token_hash: tokenHash }, select: {
        id: true, invitee_email: true, invitee_user_id: true, role: true, status: true, expires_at: true,
        workspaces: { select: { id: true, name: true } },
      } });
      const now = new Date();
      if (!row || row.expires_at <= now || (row.status !== 'pending' && row.status !== 'accepted')) {
        throw new NotFoundException('Invitation link is unavailable');
      }
      if (row.invitee_email !== normalizedEmail) throw new ForbiddenException('Invitation is for another email');
      const membershipKey = { workspace_id: row.workspaces.id, user_id: user.id };
      if (row.status === 'accepted' && row.invitee_user_id === user.id && action !== 'decline') {
        const membership = await tx.workspace_members.findUnique({ where: { workspace_id_user_id: membershipKey }, select: { role: true } });
        if (membership) return { workspace: row.workspaces, role: membership.role, expiresAt: row.expires_at, accepted: true, mutated: false };
      }
      if (row.status !== 'pending') throw new NotFoundException('Invitation link is unavailable');
      if (action !== 'preview') {
        const result = await tx.workspace_invitations.updateMany({
          where: { id: row.id, token_hash: tokenHash, status: 'pending', expires_at: { gt: now } },
          data: { status: action === 'accept' ? 'accepted' : 'declined', responded_at: now, invitee_user_id: user.id },
        });
        if (!result.count) throw new ConflictException('Invitation is no longer pending');
        if (action === 'accept') {
          const membership = await tx.workspace_members.upsert({
            where: { workspace_id_user_id: membershipKey },
            create: { ...membershipKey, role: row.role }, update: {}, select: { role: true },
          });
          return { workspace: row.workspaces, role: membership.role, expiresAt: row.expires_at, accepted: true, mutated: true };
        }
        return { workspace: row.workspaces, role: row.role, expiresAt: row.expires_at, accepted: false, mutated: true };
      }
      return { workspace: row.workspaces, role: row.role, expiresAt: row.expires_at, accepted: false, mutated: false };
    });
    if (response.mutated) {
      this.gateway.sendInvitationUpdate(user.id);
    }
    return {
      workspace: response.workspace,
      role: response.role,
      expiresAt: response.expiresAt,
      accepted: response.accepted,
    };
  }

  async inbox(user: { id: string; email: string }, pageInput?: string) {
    const page = parsePage(pageInput);
    const normalizedEmail = user.email.trim().toLowerCase();
    const invitations = await this.prisma.workspace_invitations.findMany({
      where: {
        status: 'pending',
        expires_at: { gt: new Date() },
        OR: [
          { invitee_user_id: user.id },
          { invitee_user_id: null, invitee_email: normalizedEmail },
        ],
        workspaces: {
          workspace_members: { none: { user_id: user.id } },
        },
      },
      orderBy: [{ created_at: 'desc' }, { id: 'desc' }],
      skip: (page - 1) * PAGE_SIZE,
      take: PAGE_SIZE + 1,
      select: {
        id: true,
        role: true,
        created_at: true,
        expires_at: true,
        workspaces: { select: { id: true, name: true } },
        users_workspace_invitations_inviter_user_idTousers: { select: { display_name: true } },
      },
    });
    return {
      items: invitations.slice(0, PAGE_SIZE).map((invitation) => ({
        id: invitation.id,
        workspace: { id: invitation.workspaces.id, name: invitation.workspaces.name },
        inviterName: invitation.users_workspace_invitations_inviter_user_idTousers.display_name,
        role: invitation.role,
        createdAt: invitation.created_at,
        expiresAt: invitation.expires_at,
      })),
      nextPage: invitations.length > PAGE_SIZE ? page + 1 : null,
    };
  }

  async respond(user: { id: string; email: string }, invitationId: string, accept: boolean) {
    const now = new Date();
    const normalizedEmail = user.email.trim().toLowerCase();
    let result: { id: string; workspaceId: string; status: string };
    try {
      result = await this.prisma.$transaction(async (transaction) => {
        const invitation = await transaction.workspace_invitations.findFirst({
          where: {
            id: invitationId,
            OR: [
              { invitee_user_id: user.id },
              { invitee_user_id: null, invitee_email: normalizedEmail },
            ],
          },
          select: { workspace_id: true, role: true },
        });
        if (!invitation) throw new NotFoundException('Invitation not found');

        const status = accept ? 'accepted' : 'declined';
        const updated = await transaction.workspace_invitations.updateMany({
          where: {
            id: invitationId,
            status: 'pending',
            expires_at: { gt: now },
            OR: [
              { invitee_user_id: user.id },
              { invitee_user_id: null, invitee_email: normalizedEmail },
            ],
          },
          data: { status, responded_at: now, invitee_user_id: user.id },
        });
        if (updated.count !== 1) throw new ConflictException('Invitation is no longer pending');

        if (accept) {
          await transaction.workspace_members.upsert({
            where: { workspace_id_user_id: { workspace_id: invitation.workspace_id, user_id: user.id } },
            create: { workspace_id: invitation.workspace_id, user_id: user.id, role: invitation.role },
            update: {},
          });
        }
        return { id: invitationId, workspaceId: invitation.workspace_id, status };
      });
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        throw new ConflictException('Invitation is no longer pending');
      }
      throw error;
    }
    this.gateway.sendInvitationUpdate(user.id);
    return result;
  }

  async getJoinLink(userId: string, workspaceId: string) {
    await this.requireOwner(userId, workspaceId);
    const now = new Date();
    const active = await this.prisma.workspace_join_links.findFirst({
      where: { workspace_id: workspaceId, revoked_at: null, expires_at: { gt: now } },
      select: { id: true, token: true, role: true, expires_at: true, created_at: true },
    });
    return {
      link: active
        ? {
            id: active.id,
            token: active.token,
            role: active.role as 'editor' | 'viewer',
            expiresAt: active.expires_at,
            createdAt: active.created_at,
          }
        : null,
    };
  }

  async createOrRotateJoinLink(userId: string, workspaceId: string, body: unknown) {
    await this.requireOwner(userId, workspaceId);
    const role = body && typeof body === 'object' && !Array.isArray(body) ? (body as Record<string, unknown>).role : undefined;
    if (role !== 'editor' && role !== 'viewer') {
      throw new BadRequestException('Role must be editor or viewer');
    }
    const now = new Date();
    const expiresAt = new Date(now.getTime() + JOIN_LINK_LIFETIME_MS);
    const token = randomBytes(32).toString('base64url');

    const created = await this.prisma.$transaction(async (tx) => {
      await tx.workspace_join_links.updateMany({
        where: { workspace_id: workspaceId, revoked_at: null },
        data: { revoked_at: now },
      });
      return tx.workspace_join_links.create({
        data: {
          workspace_id: workspaceId,
          token,
          role,
          created_by_user_id: userId,
          expires_at: expiresAt,
        },
        select: { id: true, token: true, role: true, expires_at: true, created_at: true },
      });
    });

    return {
      id: created.id,
      token: created.token,
      role: created.role as 'editor' | 'viewer',
      expiresAt: created.expires_at,
      createdAt: created.created_at,
    };
  }

  async revokeJoinLink(userId: string, workspaceId: string) {
    await this.requireOwner(userId, workspaceId);
    await this.prisma.workspace_join_links.updateMany({
      where: { workspace_id: workspaceId, revoked_at: null },
      data: { revoked_at: new Date() },
    });
  }

  async useJoinLink(user: { id: string; email: string }, body: unknown, action: 'preview' | 'join') {
    if (!body || typeof body !== 'object' || Array.isArray(body)) {
      throw new BadRequestException('Invalid request body');
    }
    const token = extractRawToken((body as Record<string, unknown>).token);
    const now = new Date();
    const link = await this.prisma.workspace_join_links.findUnique({
      where: { token },
      include: { workspaces: { select: { id: true, name: true } } },
    });
    if (!link || link.revoked_at || link.expires_at <= now) {
      throw new NotFoundException('Join link is invalid or has expired');
    }

    const existing = await this.prisma.workspace_members.findUnique({
      where: { workspace_id_user_id: { workspace_id: link.workspace_id, user_id: user.id } },
      select: { role: true },
    });

    if (action === 'preview' || existing) {
      return {
        workspace: { id: link.workspaces.id, name: link.workspaces.name },
        role: (existing?.role ?? link.role) as 'owner' | 'editor' | 'viewer',
        alreadyMember: Boolean(existing),
      };
    }

    const joinedRole = await this.prisma.$transaction(async (tx) => {
      const current = await tx.workspace_members.findUnique({
        where: { workspace_id_user_id: { workspace_id: link.workspace_id, user_id: user.id } },
        select: { role: true },
      });
      if (current) return current.role;
      await tx.workspace_members.create({
        data: { workspace_id: link.workspace_id, user_id: user.id, role: link.role },
      });
      return link.role;
    });

    this.gateway.sendInvitationUpdate(user.id);
    return {
      workspace: { id: link.workspaces.id, name: link.workspaces.name },
      role: joinedRole as 'owner' | 'editor' | 'viewer',
      alreadyMember: false,
    };
  }
}
