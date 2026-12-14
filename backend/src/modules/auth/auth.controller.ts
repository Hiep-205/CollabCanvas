import { Body, Controller, Delete, Get, HttpCode, Param, ParseUUIDPipe, Patch, Post, Req, Res, UseGuards } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import type { Request, Response } from 'express';
import { AuthService, SESSION_COOKIE, setSessionCookie } from './auth.service';
import { AuthenticatedRequest, SessionGuard } from './session.guard';

@Controller('auth')
export class AuthController {
  constructor(private readonly auth: AuthService) {}

  @Post('register')
  @Throttle({ default: { limit: 5, ttl: 60_000 } })
  async register(@Req() request: Request, @Body() body: unknown, @Res({ passthrough: true }) response: Response) {
    const result = await this.auth.register(body, {
      userAgent: request.headers['user-agent'],
      ip: request.ip,
    });
    setSessionCookie(response, result.token);
    return result.user;
  }

  @Post('login')
  @HttpCode(200)
  @Throttle({ default: { limit: 5, ttl: 60_000 } })
  async login(@Req() request: Request, @Body() body: unknown, @Res({ passthrough: true }) response: Response) {
    const result = await this.auth.login(body, {
      userAgent: request.headers['user-agent'],
      ip: request.ip,
    });
    setSessionCookie(response, result.token);
    return result.user;
  }

  @Get('me')
  async me(@Req() request: Request, @Res({ passthrough: true }) response: Response) {
    const token = request.cookies?.[SESSION_COOKIE];
    const { user, renewedExpiresAt } = await this.auth.authenticateSession(token);
    if (renewedExpiresAt && typeof token === 'string') {
      setSessionCookie(response, token, renewedExpiresAt);
    }
    return user;
  }

  @Get('sessions')
  @UseGuards(SessionGuard)
  sessions(@Req() request: AuthenticatedRequest) {
    return this.auth.listSessions(request.currentUser.id, request.cookies[SESSION_COOKIE]);
  }

  @Delete('sessions')
  @UseGuards(SessionGuard)
  revokeOtherSessions(@Req() request: AuthenticatedRequest) {
    return this.auth.revokeOtherSessions(request.currentUser.id, request.cookies[SESSION_COOKIE]);
  }

  @Delete('sessions/:id')
  @UseGuards(SessionGuard)
  revokeSession(@Req() request: AuthenticatedRequest, @Param('id', new ParseUUIDPipe({ version: '4' })) id: string) {
    return this.auth.revokeOtherSessions(request.currentUser.id, request.cookies[SESSION_COOKIE], id);
  }

  @Patch('profile')
  @UseGuards(SessionGuard)
  updateProfile(@Req() request: AuthenticatedRequest, @Body() body: unknown) {
    return this.auth.updateProfile(request.currentUser.id, body);
  }

  @Post('change-password')
  @HttpCode(200)
  @Throttle({ default: { limit: 5, ttl: 60_000 } })
  @UseGuards(SessionGuard)
  changePassword(@Req() request: AuthenticatedRequest, @Body() body: unknown) {
    return this.auth.changePassword(request.currentUser.id, body, request.cookies[SESSION_COOKIE]);
  }

  @Post('forgot-password')
  @HttpCode(200)
  @Throttle({ default: { limit: 5, ttl: 60_000 } })
  forgotPassword(@Body() body: unknown) {
    return this.auth.requestPasswordReset(body);
  }

  @Post('reset-password')
  @HttpCode(200)
  @Throttle({ default: { limit: 5, ttl: 60_000 } })
  resetPassword(@Body() body: unknown) {
    return this.auth.resetPassword(body);
  }

  @Post('logout')
  @HttpCode(204)
  async logout(@Req() request: Request, @Res({ passthrough: true }) response: Response) {
    await this.auth.logout(request.cookies?.[SESSION_COOKIE]);
    response.clearCookie(SESSION_COOKIE, { path: '/' });
    response.clearCookie(SESSION_COOKIE, { path: '/api' });
  }

  @Delete('account')
  @UseGuards(SessionGuard)
  async deleteAccount(@Req() request: AuthenticatedRequest, @Res({ passthrough: true }) response: Response) {
    await this.auth.deleteAccount(request.currentUser.id);
    response.clearCookie(SESSION_COOKIE, { path: '/' });
    response.clearCookie(SESSION_COOKIE, { path: '/api' });
    return { success: true };
  }
}
