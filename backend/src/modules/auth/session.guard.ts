import { CanActivate, ExecutionContext, Injectable } from '@nestjs/common';
import type { Request, Response } from 'express';
import { AuthService, PublicUser, SESSION_COOKIE, setSessionCookie } from './auth.service';

export type AuthenticatedRequest = Request & { currentUser: PublicUser };

@Injectable()
export class SessionGuard implements CanActivate {
  constructor(private readonly auth: AuthService) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    if (context.getType() !== 'http') {
      return false;
    }
    const http = context.switchToHttp();
    const request = http.getRequest<AuthenticatedRequest>();
    const response = http.getResponse<Response>();
    const token = request.cookies?.[SESSION_COOKIE];
    const { user, renewedExpiresAt } = await this.auth.authenticateSession(token);
    request.currentUser = user;
    if (
      renewedExpiresAt &&
      typeof token === 'string' &&
      response &&
      !response.headersSent &&
      typeof response.cookie === 'function'
    ) {
      setSessionCookie(response, token, renewedExpiresAt);
    }
    return true;
  }
}
