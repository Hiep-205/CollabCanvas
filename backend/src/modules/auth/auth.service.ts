import {
  BadRequestException,
  ConflictException,
  Injectable,
  Logger,
  NotFoundException,
  OnModuleDestroy,
  OnModuleInit,
  UnauthorizedException,
} from '@nestjs/common';
import * as argon2 from 'argon2';
import type { Response } from 'express';
import { createHash, randomBytes } from 'node:crypto';
import { EventEmitter } from 'node:events';
import { isIP } from 'node:net';
import { Prisma } from '../../generated/prisma/client';
import { PrismaService } from '../../infra/prisma/prisma.service';

export const SESSION_COOKIE = 'cc_session';
export const SESSION_LIFETIME_MS = 7 * 24 * 60 * 60 * 1000;
export const SESSION_MAX_LIFETIME_MS = 30 * 24 * 60 * 60 * 1000;
export const SESSION_ACTIVITY_THROTTLE_MS = 5 * 60 * 1000;
export const SESSION_RENEW_THRESHOLD_MS = SESSION_LIFETIME_MS / 2;
const SESSION_CLEANUP_INTERVAL_MS = 6 * 60 * 60 * 1000;
const PASSWORD_RESET_LIFETIME_MS = 30 * 60 * 1000;

export type PublicUser = { id: string; email: string; displayName: string };
export type SessionClientMeta = { userAgent?: string; ip?: string };
export type SessionMetadata = {
  userAgent: string | null;
  deviceLabel: string;
  ipAddress: string | null;
};
export type AuthenticatedSession = {
  user: PublicUser;
  sessionId: string;
  renewedExpiresAt?: Date;
};
type Credentials = { email: string; password: string };

function stripAsciiControlChars(value: string): string {
  let out = '';
  for (let i = 0; i < value.length; i += 1) {
    const code = value.charCodeAt(i);
    if (code >= 0x20 && code !== 0x7f) {
      out += value[i];
    }
  }
  return out;
}

export function parseDeviceLabel(userAgent: string): string {
  const clean = stripAsciiControlChars(userAgent).trim();
  if (!clean) return 'Unknown device';

  if (/playwright/i.test(clean)) {
    return 'Playwright';
  }
  if (/^(node|undici)(\/|\s|$)|node-fetch|axios\/|got\/|superagent/i.test(clean)) {
    return 'Node.js / API Client';
  }
  if (/^(curl|httpie|postmanruntime|insomnia)(\/|\s|$)/i.test(clean)) {
    return 'API Client';
  }

  let browser = '';
  if (/(Edg|EdgA|EdgiOS|Edge)\//i.test(clean)) {
    browser = 'Edge';
  } else if (/(OPR|Opera)\//i.test(clean)) {
    browser = 'Opera';
  } else if (/SamsungBrowser\//i.test(clean)) {
    browser = 'Samsung Internet';
  } else if (/(Firefox|FxiOS)\//i.test(clean)) {
    browser = 'Firefox';
  } else if (/CriOS\//i.test(clean)) {
    browser = 'Chrome';
  } else if (/(Chrome|Chromium|HeadlessChrome)\//i.test(clean)) {
    browser = 'Chrome';
  } else if (/Safari\//i.test(clean)) {
    browser = 'Safari';
  }

  let os = '';
  if (/iPhone/i.test(clean)) {
    os = 'iPhone';
  } else if (/iPad/i.test(clean)) {
    os = 'iPad';
  } else if (/Android/i.test(clean)) {
    os = 'Android';
  } else if (/Windows/i.test(clean)) {
    os = 'Windows';
  } else if (/Mac OS X|Macintosh/i.test(clean)) {
    os = 'macOS';
  } else if (/CrOS/i.test(clean)) {
    os = 'ChromeOS';
  } else if (/Linux/i.test(clean)) {
    os = 'Linux';
  }

  if (browser && os) return `${browser} · ${os}`.slice(0, 120);
  if (browser) return browser.slice(0, 120);
  if (os) return os.slice(0, 120);
  return 'Unknown device';
}

export function extractSessionMetadata(userAgentRaw?: string, ipRaw?: string): SessionMetadata {
  const cleanedUa =
    typeof userAgentRaw === 'string'
      ? stripAsciiControlChars(userAgentRaw).trim().slice(0, 512)
      : '';
  const userAgent = cleanedUa || null;
  const deviceLabel = parseDeviceLabel(cleanedUa);

  let ipAddress: string | null = null;
  if (typeof ipRaw === 'string') {
    let candidate = stripAsciiControlChars(ipRaw).trim();
    if (/^::ffff:/i.test(candidate)) {
      candidate = candidate.slice(7);
    }
    if (candidate === '::1' || candidate === '0:0:0:0:0:0:0:1') {
      candidate = '127.0.0.1';
    }
    if (candidate && isIP(candidate) > 0) {
      ipAddress = candidate.slice(0, 64);
    }
  }

  return { userAgent, deviceLabel, ipAddress };
}

export function setSessionCookie(response: Response, token: string, expiresAt?: Date): void {
  const maxAge = expiresAt
    ? Math.max(1000, expiresAt.getTime() - Date.now())
    : SESSION_LIFETIME_MS;
  response.cookie(SESSION_COOKIE, token, {
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production',
    sameSite: 'lax',
    path: '/',
    maxAge,
  });
}

function publicUser(user: { id: string; email: string; display_name: string }): PublicUser {
  return { id: user.id, email: user.email, displayName: user.display_name };
}

function parseCredentials(body: unknown): Credentials {
  if (!body || typeof body !== 'object') throw new BadRequestException('Invalid request body');
  const value = body as Record<string, unknown>;
  if (typeof value.email !== 'string' || typeof value.password !== 'string') {
    throw new BadRequestException('Email and password are required');
  }
  const email = value.email.trim().toLowerCase();
  if (email.length > 320 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    throw new BadRequestException('Invalid email');
  }
  if (value.password.length < 12 || value.password.length > 128) {
    throw new BadRequestException('Password must be 12-128 characters');
  }
  return { email, password: value.password };
}

function tokenHash(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

@Injectable()
export class AuthService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(AuthService.name);
  readonly sessionEvents = new EventEmitter<{ revoked: [string] }>();
  private cleanupTimer?: NodeJS.Timeout;
  private readonly dummyHash = argon2.hash(randomBytes(32), {
    type: argon2.argon2id,
    memoryCost: 19456,
    timeCost: 2,
    parallelism: 1,
  });

  constructor(private readonly prisma: PrismaService) {}

  onModuleInit(): void {
    void this.cleanupExpiredSessions().catch((err) => {
      this.logger.warn(`Initial session cleanup failed: ${err instanceof Error ? err.message : 'unknown'}`);
    });
    this.cleanupTimer = setInterval(() => {
      void this.cleanupExpiredSessions().catch((err) => {
        this.logger.warn(`Scheduled session cleanup failed: ${err instanceof Error ? err.message : 'unknown'}`);
      });
    }, SESSION_CLEANUP_INTERVAL_MS);
    this.cleanupTimer.unref();
  }

  onModuleDestroy(): void {
    if (this.cleanupTimer) {
      clearInterval(this.cleanupTimer);
      this.cleanupTimer = undefined;
    }
  }

  async cleanupExpiredSessions(): Promise<number> {
    const now = Date.now();
    const expiredBefore = new Date(now - SESSION_LIFETIME_MS);
    const revokedBefore = new Date(now - SESSION_MAX_LIFETIME_MS);
    try {
      const result = await this.prisma.user_sessions.deleteMany({
        where: {
          OR: [
            { expires_at: { lt: expiredBefore } },
            { revoked_at: { lt: revokedBefore } },
          ],
        },
      });
      return result.count;
    } catch (err) {
      this.logger.warn(
        `Session cleanup skipped: ${err instanceof Error ? err.message : 'unknown'}`,
      );
      return 0;
    }
  }

  async register(body: unknown, meta?: SessionClientMeta): Promise<{ user: PublicUser; token: string }> {
    const { email, password } = parseCredentials(body);
    const value = body as Record<string, unknown>;
    if (typeof value.displayName !== 'string' || !value.displayName.trim() || value.displayName.trim().length > 120) {
      throw new BadRequestException('Display name must be 1-120 characters');
    }
    const passwordHash = await argon2.hash(password, {
      type: argon2.argon2id,
      memoryCost: 19456,
      timeCost: 2,
      parallelism: 1,
    });
    try {
      const user = await this.prisma.users.create({
        data: { email, password_hash: passwordHash, display_name: value.displayName.trim() },
      });
      return { user: publicUser(user), token: await this.createSession(user.id, meta) };
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        throw new ConflictException('Account cannot be created');
      }
      throw error;
    }
  }

  async login(body: unknown, meta?: SessionClientMeta): Promise<{ user: PublicUser; token: string }> {
    const { email, password } = parseCredentials(body);
    const user = await this.prisma.users.findUnique({ where: { email } });
    const valid = await argon2.verify(user?.password_hash ?? await this.dummyHash, password);
    if (!valid || !user?.is_active) throw new UnauthorizedException('Invalid credentials');
    return { user: publicUser(user), token: await this.createSession(user.id, meta) };
  }

  async me(token?: string): Promise<PublicUser> {
    return (await this.authenticateSession(token)).user;
  }

  async authenticateSession(token?: string): Promise<AuthenticatedSession> {
    if (!token || !/^[A-Za-z0-9_-]{43}$/.test(token)) throw new UnauthorizedException();
    const session = await this.prisma.user_sessions.findUnique({
      where: { refresh_token_hash: tokenHash(token) },
      include: { users: true },
    });
    const now = Date.now();
    const maxExpiresAt = session ? session.created_at.getTime() + SESSION_MAX_LIFETIME_MS : 0;
    if (
      !session ||
      session.revoked_at ||
      session.expires_at.getTime() <= now ||
      now >= maxExpiresAt ||
      !session.users.is_active
    ) {
      throw new UnauthorizedException();
    }

    const needsActivityUpdate =
      !session.last_used_at || now - session.last_used_at.getTime() >= SESSION_ACTIVITY_THROTTLE_MS;
    const shouldRenew =
      session.expires_at.getTime() - now <= SESSION_RENEW_THRESHOLD_MS &&
      session.expires_at.getTime() < maxExpiresAt;
    const nextExpires = shouldRenew
      ? new Date(Math.min(now + SESSION_LIFETIME_MS, maxExpiresAt))
      : undefined;

    if (needsActivityUpdate || shouldRenew) {
      await this.prisma.user_sessions.update({
        where: { id: session.id },
        data: {
          last_used_at: new Date(now),
          ...(nextExpires ? { expires_at: nextExpires } : {}),
        },
      });
    }

    return {
      user: publicUser(session.users),
      sessionId: session.id,
      ...(nextExpires ? { renewedExpiresAt: nextExpires } : {}),
    };
  }

  async logout(token?: string): Promise<void> {
    if (!token || !/^[A-Za-z0-9_-]{43}$/.test(token)) return;
    await this.revokeSessions({ refresh_token_hash: tokenHash(token) });
  }

  async listSessions(userId: string, currentToken: string) {
    const now = new Date();
    const minCreatedAt = new Date(now.getTime() - SESSION_MAX_LIFETIME_MS);
    const sessions = await this.prisma.user_sessions.findMany({
      where: {
        user_id: userId,
        revoked_at: null,
        expires_at: { gt: now },
        created_at: { gt: minCreatedAt },
      },
      orderBy: [{ last_used_at: { sort: 'desc', nulls: 'last' } }, { created_at: 'desc' }],
      select: {
        id: true,
        refresh_token_hash: true,
        created_at: true,
        last_used_at: true,
        expires_at: true,
        device_label: true,
        ip_address: true,
      },
    });
    const currentHash = tokenHash(currentToken);
    return {
      items: sessions.map((session) => ({
        id: session.id,
        current: session.refresh_token_hash === currentHash,
        createdAt: session.created_at,
        lastUsedAt: session.last_used_at,
        expiresAt: session.expires_at,
        deviceLabel: session.device_label,
        ipAddress: session.ip_address,
      })),
    };
  }

  async revokeOtherSessions(userId: string, currentToken: string, id?: string) {
    const revoked = await this.revokeSessions({ user_id: userId, id, refresh_token_hash: { not: tokenHash(currentToken) }, expires_at: { gt: new Date() } });
    if (id && revoked === 0) throw new NotFoundException('Session not found');
    return { revoked };
  }

  private async revokeSessions(where: Prisma.user_sessionsWhereInput) {
    const rows = await this.prisma.user_sessions.updateManyAndReturn({
      where: { ...where, revoked_at: null },
      data: { revoked_at: new Date() },
      select: { id: true },
    });
    for (const row of rows) this.sessionEvents.emit('revoked', row.id);
    return rows.length;
  }

  async updateProfile(userId: string, body: unknown): Promise<PublicUser> {
    if (!body || typeof body !== 'object') throw new BadRequestException('Invalid request body');
    const value = body as Record<string, unknown>;
    if (typeof value.displayName !== 'string' || !value.displayName.trim() || value.displayName.trim().length > 120) {
      throw new BadRequestException('Display name must be 1-120 characters');
    }
    const user = await this.prisma.users.update({
      where: { id: userId },
      data: { display_name: value.displayName.trim() },
    });
    return publicUser(user);
  }

  async changePassword(userId: string, body: unknown, currentToken?: string): Promise<{ success: true }> {
    if (!body || typeof body !== 'object') throw new BadRequestException('Invalid request body');
    const value = body as Record<string, unknown>;
    if (typeof value.currentPassword !== 'string' || typeof value.newPassword !== 'string') {
      throw new BadRequestException('Current and new password are required');
    }
    if (value.newPassword.length < 12 || value.newPassword.length > 128) {
      throw new BadRequestException('New password must be 12-128 characters');
    }
    const user = await this.prisma.users.findUnique({ where: { id: userId } });
    if (!user || !(await argon2.verify(user.password_hash, value.currentPassword))) {
      throw new BadRequestException('Mật khẩu hiện tại không chính xác');
    }
    const newHash = await argon2.hash(value.newPassword, {
      type: argon2.argon2id,
      memoryCost: 19456,
      timeCost: 2,
      parallelism: 1,
    });
    await this.prisma.users.update({
      where: { id: userId },
      data: { password_hash: newHash },
    });
    await this.revokeSessions({
      user_id: userId,
      ...(currentToken ? { refresh_token_hash: { not: tokenHash(currentToken) } } : {}),
    });
    return { success: true };
  }

  async deleteAccount(userId: string): Promise<{ success: true }> {
    const revokedIds = await this.prisma.$transaction(async (tx) => {
      const owned = await tx.workspace_members.findMany({
        where: { user_id: userId, role: 'owner' },
        select: { workspace_id: true },
        take: 1,
      });
      if (owned.length > 0) {
        throw new ConflictException(
          'OWNER_WORKSPACES_EXIST: Vui lòng chuyển quyền sở hữu hoặc xóa các không gian bạn làm chủ trước khi xóa tài khoản.',
        );
      }

      const user = await tx.users.findUnique({ where: { id: userId }, select: { id: true, is_active: true } });
      if (!user) throw new NotFoundException('User not found');

      await tx.task_assignees.deleteMany({ where: { user_id: userId } });
      await tx.workspace_members.deleteMany({ where: { user_id: userId } });
      await tx.password_reset_tokens.updateMany({
        where: { user_id: userId, used_at: null },
        data: { used_at: new Date() },
      });
      await tx.users.update({
        where: { id: userId },
        data: { is_active: false, updated_at: new Date() },
      });
      const revoked = await tx.user_sessions.updateManyAndReturn({
        where: { user_id: userId, revoked_at: null },
        data: { revoked_at: new Date() },
        select: { id: true },
      });
      return revoked.map((row) => row.id);
    });

    for (const id of revokedIds) {
      this.sessionEvents.emit('revoked', id);
    }
    return { success: true };
  }

  async requestPasswordReset(body: unknown): Promise<{ status: 'processed' }> {
    if (!body || typeof body !== 'object' || Array.isArray(body)) {
      throw new BadRequestException('Invalid request body');
    }
    const rawEmail = (body as Record<string, unknown>).email;
    if (typeof rawEmail !== 'string') throw new BadRequestException('Email is required');
    const email = rawEmail.trim().toLowerCase();
    if (email.length > 320 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      throw new BadRequestException('Invalid email');
    }

    const user = await this.prisma.users.findUnique({
      where: { email },
      select: { id: true, email: true, display_name: true, is_active: true },
    });
    if (!user || !user.is_active) {
      return { status: 'processed' };
    }

    const rawToken = randomBytes(32).toString('base64url');
    const hashed = tokenHash(rawToken);
    const expiresAt = new Date(Date.now() + PASSWORD_RESET_LIFETIME_MS);

    await this.prisma.$transaction(async (tx) => {
      await tx.password_reset_tokens.updateMany({
        where: { user_id: user.id, used_at: null },
        data: { used_at: new Date() },
      });
      await tx.password_reset_tokens.create({
        data: {
          user_id: user.id,
          token_hash: hashed,
          expires_at: expiresAt,
        },
      });
    });

    const primaryOrigin = (process.env.FRONTEND_ORIGIN ?? 'http://localhost:5173')
      .split(',')[0]
      ?.trim() || 'http://localhost:5173';
    const resetUrl = `${primaryOrigin}/#/reset-password/${rawToken}`;

    const webhook = process.env.SMTP_WEBHOOK_URL?.trim();
    if (webhook) {
      try {
        await fetch(webhook, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            type: 'password_reset',
            email: user.email,
            displayName: user.display_name,
            resetUrl,
            expiresAt: expiresAt.toISOString(),
          }),
        });
      } catch (err) {
        this.logger.warn(`Failed to deliver password reset webhook for ${user.email}: ${err instanceof Error ? err.message : 'unknown'}`);
      }
    } else if (process.env.NODE_ENV !== 'production') {
      this.logger.log(`[PasswordReset] ${user.email} -> ${resetUrl}`);
    }

    return { status: 'processed' };
  }

  async resetPassword(body: unknown): Promise<{ success: true }> {
    if (!body || typeof body !== 'object' || Array.isArray(body)) {
      throw new BadRequestException('Invalid request body');
    }
    const value = body as Record<string, unknown>;
    if (typeof value.token !== 'string' || !/^[A-Za-z0-9_-]{43}$/.test(value.token)) {
      throw new BadRequestException('Invalid or expired password reset token');
    }
    if (typeof value.newPassword !== 'string' || value.newPassword.length < 12 || value.newPassword.length > 128) {
      throw new BadRequestException('Password must be 12-128 characters');
    }

    const hashedToken = tokenHash(value.token);
    const newHash = await argon2.hash(value.newPassword, {
      type: argon2.argon2id,
      memoryCost: 19456,
      timeCost: 2,
      parallelism: 1,
    });

    const revokedIds = await this.prisma.$transaction(async (tx) => {
      const record = await tx.password_reset_tokens.findUnique({
        where: { token_hash: hashedToken },
        include: { users: { select: { id: true, is_active: true } } },
      });
      if (!record || record.used_at || record.expires_at <= new Date() || !record.users.is_active) {
        throw new BadRequestException('Invalid or expired password reset token');
      }

      const marked = await tx.password_reset_tokens.updateMany({
        where: { id: record.id, used_at: null },
        data: { used_at: new Date() },
      });
      if (!marked.count) {
        throw new BadRequestException('Invalid or expired password reset token');
      }

      await tx.users.update({
        where: { id: record.user_id },
        data: { password_hash: newHash, updated_at: new Date() },
      });

      const revoked = await tx.user_sessions.updateManyAndReturn({
        where: { user_id: record.user_id, revoked_at: null },
        data: { revoked_at: new Date() },
        select: { id: true },
      });
      return revoked.map((row) => row.id);
    });

    for (const id of revokedIds) {
      this.sessionEvents.emit('revoked', id);
    }
    return { success: true };
  }

  private async createSession(userId: string, meta?: SessionClientMeta): Promise<string> {
    const token = randomBytes(32).toString('base64url');
    const { userAgent, deviceLabel, ipAddress } = extractSessionMetadata(meta?.userAgent, meta?.ip);
    const now = Date.now();
    await this.prisma.user_sessions.create({
      data: {
        user_id: userId,
        refresh_token_hash: tokenHash(token),
        user_agent: userAgent,
        device_label: deviceLabel,
        ip_address: ipAddress,
        expires_at: new Date(now + SESSION_LIFETIME_MS),
        last_used_at: new Date(now),
      },
    });
    return token;
  }
}
