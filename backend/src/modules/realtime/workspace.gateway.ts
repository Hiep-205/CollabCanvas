import { Logger, OnModuleInit, UnauthorizedException } from '@nestjs/common';
import {
  ConnectedSocket,
  MessageBody,
  OnGatewayConnection,
  OnGatewayDisconnect,
  OnGatewayInit,
  SubscribeMessage,
  WebSocketGateway,
  WebSocketServer,
} from '@nestjs/websockets';
import { Server, Socket } from 'socket.io';
import { PrismaService } from '../../infra/prisma/prisma.service';
import { AuthService, PublicUser, SESSION_COOKIE } from '../auth/auth.service';
import { PresenceService } from './presence.service';

export interface AuthenticatedSocket extends Socket {
  data: {
    user: PublicUser;
    sessionId: string;
    activeWorkspaceId?: string;
  };
}

function parseCookie(cookieHeader?: string): Record<string, string> {
  const result: Record<string, string> = {};
  if (!cookieHeader) return result;
  for (const part of cookieHeader.split(';')) {
    const [rawKey, ...rawVal] = part.split('=');
    const key = rawKey?.trim();
    if (!key) continue;
    const rawValue = rawVal.join('=').trim();
    try {
      result[key] = decodeURIComponent(rawValue);
    } catch {
      result[key] = rawValue;
    }
  }
  return result;
}

function getAllowedSocketOrigins(): Set<string> {
  const raw = process.env.FRONTEND_ORIGIN ?? 'http://localhost:5173';
  return new Set(
    raw
      .split(',')
      .map((item) => item.trim())
      .filter(Boolean),
  );
}

@WebSocketGateway({
  namespace: '/realtime',
  cors: {
    origin: (origin: string | undefined, callback: (err: Error | null, allow?: boolean) => void) => {
      // Allow requests without Origin (e.g. non-browser clients / smoke tests) or configured FRONTEND_ORIGIN
      if (!origin || getAllowedSocketOrigins().has(origin)) {
        callback(null, true);
      } else {
        callback(null, false);
      }
    },
    credentials: true,
  },
})
export class WorkspaceGateway implements OnGatewayInit, OnGatewayConnection, OnGatewayDisconnect, OnModuleInit {
  private readonly logger = new Logger(WorkspaceGateway.name);

  @WebSocketServer()
  server!: Server;

  constructor(
    private readonly authService: AuthService,
    private readonly prisma: PrismaService,
    private readonly presenceService: PresenceService,
  ) {}

  afterInit(server: Server): void {
    // Socket.IO middleware runs BEFORE connection is established and events are processed
    server.use(async (socket, next) => {
      try {
        const cookies = parseCookie(socket.handshake.headers.cookie);
        const authToken =
          typeof socket.handshake.auth?.token === 'string' ? socket.handshake.auth.token : undefined;
        const queryToken =
          typeof socket.handshake.query?.token === 'string' ? socket.handshake.query.token : undefined;
        const token = cookies[SESSION_COOKIE] || authToken || queryToken;

        if (!token) {
          return next(new Error('AUTH_REQUIRED'));
        }

        const { user, sessionId } = await this.authService.authenticateSession(token);
        socket.data.user = user;
        socket.data.sessionId = sessionId;
        next();
      } catch (err) {
        if (!(err instanceof UnauthorizedException)) {
          this.logger.warn(
            `Socket authentication error: ${err instanceof Error ? err.message : 'unknown'}`,
          );
        }
        next(new Error('AUTH_INVALID'));
      }
    });
  }

  onModuleInit(): void {
    this.authService.sessionEvents.on('revoked', (id) => {
      if (!this.server) return;
      this.server.to(`session:${id}`).emit('session:revoked');
      this.server.in(`session:${id}`).disconnectSockets(true);
    });
    this.presenceService.setOnSweepChange((workspaceId) => {
      this.broadcastPresenceState(workspaceId);
    });
  }

  async handleConnection(client: AuthenticatedSocket): Promise<void> {
    if (!client.data?.user) {
      client.disconnect(true);
      return;
    }
    await client.join(`user:${client.data.user.id}`);
    await client.join(`session:${client.data.sessionId}`);
    this.logger.debug(`Socket connected & authenticated: user=${client.data.user.email} (${client.id})`);
  }

  handleDisconnect(client: AuthenticatedSocket): void {
    const removal = this.presenceService.removeSocket(client.id);
    if (removal && (removal.memberLeft || removal.selectionChanged)) {
      this.broadcastPresenceState(removal.workspaceId);
    }
    this.logger.debug(`Socket disconnected: ${client.id}`);
  }

  @SubscribeMessage('workspace:join')
  async handleWorkspaceJoin(
    @ConnectedSocket() client: AuthenticatedSocket,
    @MessageBody() payload: { workspaceId: string },
  ): Promise<{ success: true; role: string } | { success: false; error: string; code?: 'ACCESS_REVOKED' }> {
    if (!payload?.workspaceId || !client.data?.user) {
      this.logger.warn('workspace:join failed validation');
      return { success: false, error: 'Invalid workspace join request' };
    }

    const { workspaceId } = payload;
    const userId = client.data.user.id;

    // Check membership in PostgreSQL
    const membership = await this.prisma.workspace_members.findUnique({
      where: {
        workspace_id_user_id: {
          workspace_id: workspaceId,
          user_id: userId,
        },
      },
    });

    if (!membership) {
      return { success: false, error: 'Not a member of this workspace', code: 'ACCESS_REVOKED' };
    }

    // Leave prior workspace room if client was previously joined in another one on this socket
    if (client.data.activeWorkspaceId && client.data.activeWorkspaceId !== workspaceId) {
      const prevRemoval = this.presenceService.removeSocket(client.id);
      if (prevRemoval && (prevRemoval.memberLeft || prevRemoval.selectionChanged)) {
        this.broadcastPresenceState(prevRemoval.workspaceId);
      }
      await client.leave(`workspace:${client.data.activeWorkspaceId}`);
    }

    client.data.activeWorkspaceId = workspaceId;
    await client.join(`workspace:${workspaceId}`);

    this.presenceService.addSocket(workspaceId, client.data.user, membership.role, client.id);
    this.broadcastPresenceState(workspaceId);

    return { success: true, role: membership.role };
  }

  @SubscribeMessage('workspace:leave')
  async handleWorkspaceLeave(
    @ConnectedSocket() client: AuthenticatedSocket,
    @MessageBody() payload: { workspaceId: string },
  ): Promise<{ success: boolean }> {
    if (!payload?.workspaceId) return { success: false };
    const { workspaceId } = payload;

    if (client.data.activeWorkspaceId !== workspaceId) return { success: false };
    await client.leave(`workspace:${workspaceId}`);
    client.data.activeWorkspaceId = undefined;

    const removal = this.presenceService.removeSocket(client.id);
    if (removal && (removal.memberLeft || removal.selectionChanged)) {
      this.broadcastPresenceState(workspaceId);
    }

    return { success: true };
  }

  @SubscribeMessage('cursor:move')
  handleCursorMove(
    @ConnectedSocket() client: AuthenticatedSocket,
    @MessageBody() payload: { workspaceId: string; x: number; y: number },
  ): void {
    if (!payload?.workspaceId || !client.data?.user || client.data.activeWorkspaceId !== payload.workspaceId) return;
    if (!Number.isFinite(payload.x) || !Number.isFinite(payload.y)) return;

    // RBAC: Check member role. Viewers are prohibited from broadcasting cursor position
    const role = this.presenceService.getMemberRole(payload.workspaceId, client.data.user.id);
    if (role !== 'owner' && role !== 'editor') return;

    this.presenceService.heartbeat(payload.workspaceId, client.data.user.id, client.id);

    client.to(`workspace:${payload.workspaceId}`).emit('cursor:updated', {
      userId: client.data.user.id,
      displayName: client.data.user.displayName,
      x: payload.x,
      y: payload.y,
    });
  }

  @SubscribeMessage('selection:change')
  handleSelectionChange(
    @ConnectedSocket() client: AuthenticatedSocket,
    @MessageBody() payload: { workspaceId: string; nodeId?: string | null; taskId?: string | null },
  ): void {
    if (!payload?.workspaceId || !client.data?.user || client.data.activeWorkspaceId !== payload.workspaceId) return;

    const rawNodeId = payload.nodeId;
    const rawTaskId = payload.taskId;
    const nodeId = typeof rawNodeId === 'string' && rawNodeId.trim().length > 0 && rawNodeId.length <= 128 ? rawNodeId.trim() : null;
    const taskId = typeof rawTaskId === 'string' && rawTaskId.trim().length > 0 && rawTaskId.length <= 128 ? rawTaskId.trim() : null;

    const update = this.presenceService.setSelection(client.id, nodeId || taskId ? { nodeId, taskId } : null);
    if (update?.changed) {
      this.broadcastPresenceState(update.workspaceId);
    }
  }

  @SubscribeMessage('presence:heartbeat')
  async handleHeartbeat(
    @ConnectedSocket() client: AuthenticatedSocket,
    @MessageBody() payload: { workspaceId: string },
  ): Promise<{ success: boolean; restored?: boolean; role?: string; code?: 'ACCESS_REVOKED' }> {
    if (!payload?.workspaceId || !client.data?.user || client.data.activeWorkspaceId !== payload.workspaceId) {
      return { success: false };
    }

    const { workspaceId } = payload;
    const userId = client.data.user.id;
    if (this.presenceService.heartbeat(workspaceId, userId, client.id)) {
      return { success: true };
    }

    // Socket may have been evicted by the sweeper during long background tab throttling (>90s).
    // Re-verify membership in PostgreSQL and seamlessly restore presence and cursor broadcasting.
    const membership = await this.prisma.workspace_members.findUnique({
      where: {
        workspace_id_user_id: {
          workspace_id: workspaceId,
          user_id: userId,
        },
      },
    });

    if (!client.connected || client.data.activeWorkspaceId !== workspaceId) {
      return { success: false };
    }

    if (!membership) {
      await client.leave(`workspace:${workspaceId}`);
      client.data.activeWorkspaceId = undefined;
      client.emit('workspace:access-revoked', { workspaceId });
      return { success: false, code: 'ACCESS_REVOKED' };
    }

    await client.join(`workspace:${workspaceId}`);
    this.presenceService.addSocket(workspaceId, client.data.user, membership.role, client.id);
    this.broadcastPresenceState(workspaceId);

    return { success: true, restored: true, role: membership.role };
  }

  async membershipChanged(workspaceId: string, userId: string, role: 'owner' | 'editor' | 'viewer' | null): Promise<void> {
    if (!this.server) return;
    const sockets = await this.server.in(`user:${userId}`).fetchSockets();
    if (role) this.presenceService.updateMemberRole(workspaceId, userId, role);
    for (const socket of sockets) {
      if (socket.data.activeWorkspaceId !== workspaceId) continue;
      if (role) {
        socket.emit('workspace:role-changed', { workspaceId, role });
      } else {
        await socket.leave(`workspace:${workspaceId}`);
        socket.data.activeWorkspaceId = undefined;
        this.presenceService.removeSocket(socket.id);
        socket.emit('workspace:access-revoked', { workspaceId });
      }
    }
    this.broadcastPresenceState(workspaceId);
  }

  async workspaceDeleted(workspaceId: string): Promise<void> {
    if (!this.server) return;
    const sockets = await this.server.in(`workspace:${workspaceId}`).fetchSockets();
    for (const socket of sockets) {
      await socket.leave(`workspace:${workspaceId}`);
      socket.data.activeWorkspaceId = undefined;
      this.presenceService.removeSocket(socket.id);
      socket.emit('workspace:access-revoked', { workspaceId });
    }
    this.broadcastPresenceState(workspaceId);
  }

  broadcastPresenceState(workspaceId: string): void {
    if (!this.server) return;
    const members = this.presenceService.getMembers(workspaceId);
    this.server.to(`workspace:${workspaceId}`).emit('presence:state', { members });
  }

  broadcastTaskMutated(
    workspaceId: string,
    taskId: string,
    action: 'created' | 'updated' | 'status_changed' | 'trashed' | 'restored',
    updatedByUserId: string,
  ): void {
    if (!this.server) return;
    this.server.to(`workspace:${workspaceId}`).emit('task:mutated', {
      workspaceId,
      taskId,
      action,
      updatedByUserId,
    });
  }

  broadcastCanvasBumped(workspaceId: string, canvasVersion: string, updatedByUserId: string): void {
    if (!this.server) return;
    this.server.to(`workspace:${workspaceId}`).emit('canvas:bumped', {
      workspaceId,
      canvasVersion,
      updatedByUserId,
    });
  }

  broadcastCommentCreated(workspaceId: string, taskId: string, commentId: string, authorName: string): void {
    if (!this.server) return;
    this.server.to(`workspace:${workspaceId}`).emit('comment:created', {
      workspaceId,
      taskId,
      commentId,
      authorName,
    });
  }

  broadcastCommentUpdated(workspaceId: string, taskId: string, commentId: string): void {
    if (!this.server) return;
    this.server.to(`workspace:${workspaceId}`).emit('comment:updated', {
      workspaceId,
      taskId,
      commentId,
    });
  }

  broadcastCommentDeleted(workspaceId: string, taskId: string, commentId: string): void {
    if (!this.server) return;
    this.server.to(`workspace:${workspaceId}`).emit('comment:deleted', {
      workspaceId,
      taskId,
      commentId,
    });
  }

  sendAssignmentNotification(
    userId: string,
    payload: {
      workspaceId: string;
      taskId: string;
      taskTitle: string;
    },
  ): void {
    if (!this.server) return;
    this.server.to(`user:${userId}`).emit('assignment:notify', payload);
  }

  sendDirectMention(
    userId: string,
    payload: {
      commentId: string;
      workspaceId: string;
      taskId: string;
      taskTitle: string;
      authorName: string;
      contentPreview: string;
    },
  ): void {
    if (!this.server) return;
    this.server.to(`user:${userId}`).emit('mention:notify', payload);
  }

  sendInvitationUpdate(userId: string): void {
    if (!this.server) return;
    this.server.to(`user:${userId}`).emit('invitation:updated');
  }

  broadcastAttachmentChanged(
    workspaceId: string,
    targetType: 'task' | 'note',
    targetId: string,
  ): void {
    if (!this.server) return;
    this.server.to(`workspace:${workspaceId}`).emit('attachment:changed', {
      workspaceId,
      targetType,
      targetId,
    });
  }

  broadcastLabelsChanged(workspaceId: string, updatedByUserId: string): void {
    if (!this.server) return;
    this.server.to(`workspace:${workspaceId}`).emit('labels:changed', {
      workspaceId,
      updatedByUserId,
    });
  }
}
