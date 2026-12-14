import { BadRequestException, Body, Controller, Delete, Get, Header, HttpCode, Param, ParseUUIDPipe, Post, Query, Req, UseGuards } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { AuthenticatedRequest, SessionGuard } from '../auth/session.guard';
import { InvitationsService } from './invitations.service';

@Controller('workspaces/:workspaceId/invitations')
@UseGuards(SessionGuard)
export class WorkspaceInvitationsController {
  constructor(private readonly invitations: InvitationsService) {}

  @Get()
  sent(@Req() request: AuthenticatedRequest, @Param('workspaceId', new ParseUUIDPipe({ version: '4' })) workspaceId: string, @Query('page') page?: string) {
    return this.invitations.sent(request.currentUser.id, workspaceId, page);
  }

  @Post('links')
  @Header('Cache-Control', 'no-store')
  @Throttle({ default: { limit: 15, ttl: 60_000 } })
  createLink(@Req() request: AuthenticatedRequest, @Param('workspaceId', new ParseUUIDPipe({ version: '4' })) workspaceId: string, @Body() body: unknown) {
    return this.invitations.createLink(request.currentUser.id, workspaceId, body);
  }

  @Post(':id/renew')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  @Throttle({ default: { limit: 15, ttl: 60_000 } })
  renewLink(@Req() request: AuthenticatedRequest, @Param('workspaceId', new ParseUUIDPipe({ version: '4' })) workspaceId: string, @Param('id', new ParseUUIDPipe({ version: '4' })) id: string) {
    return this.invitations.renewLink(request.currentUser.id, workspaceId, id);
  }

  @Delete(':id')
  @HttpCode(204)
  revoke(@Req() request: AuthenticatedRequest, @Param('workspaceId', new ParseUUIDPipe({ version: '4' })) workspaceId: string, @Param('id', new ParseUUIDPipe({ version: '4' })) id: string) {
    return this.invitations.revoke(request.currentUser.id, workspaceId, id);
  }

  @Post()
  @HttpCode(202)
  @Throttle({ default: { limit: 15, ttl: 60_000 } })
  create(
    @Req() request: AuthenticatedRequest,
    @Param('workspaceId', new ParseUUIDPipe({ version: '4' })) workspaceId: string,
    @Body() body: unknown,
  ) {
    return this.invitations.create(request.currentUser.id, workspaceId, body);
  }
}

@Controller('invitations')
@UseGuards(SessionGuard)
export class InvitationsController {
  constructor(private readonly invitations: InvitationsService) {}

  @Get()
  inbox(@Req() request: AuthenticatedRequest, @Query('page') page?: string) {
    return this.invitations.inbox(request.currentUser, page);
  }

  @Post('links/:action')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  @Throttle({ default: { limit: 15, ttl: 60_000 } })
  useLink(@Req() request: AuthenticatedRequest, @Param('action') action: string, @Body() body: unknown) {
    if (action !== 'preview' && action !== 'accept' && action !== 'decline') throw new BadRequestException('Invalid invitation action');
    return this.invitations.useLink(request.currentUser, body, action);
  }

  @Post(':id/accept')
  @HttpCode(200)
  accept(@Req() request: AuthenticatedRequest, @Param('id', new ParseUUIDPipe({ version: '4' })) id: string) {
    return this.invitations.respond(request.currentUser, id, true);
  }

  @Post(':id/decline')
  @HttpCode(200)
  decline(@Req() request: AuthenticatedRequest, @Param('id', new ParseUUIDPipe({ version: '4' })) id: string) {
    return this.invitations.respond(request.currentUser, id, false);
  }
}

@Controller('workspaces/:workspaceId/join-link')
@UseGuards(SessionGuard)
export class WorkspaceJoinLinkController {
  constructor(private readonly invitations: InvitationsService) {}

  @Get()
  @Header('Cache-Control', 'no-store')
  get(@Req() request: AuthenticatedRequest, @Param('workspaceId', new ParseUUIDPipe({ version: '4' })) workspaceId: string) {
    return this.invitations.getJoinLink(request.currentUser.id, workspaceId);
  }

  @Post()
  @Header('Cache-Control', 'no-store')
  @Throttle({ default: { limit: 15, ttl: 60_000 } })
  createOrRotate(
    @Req() request: AuthenticatedRequest,
    @Param('workspaceId', new ParseUUIDPipe({ version: '4' })) workspaceId: string,
    @Body() body: unknown,
  ) {
    return this.invitations.createOrRotateJoinLink(request.currentUser.id, workspaceId, body);
  }

  @Delete()
  @HttpCode(204)
  revoke(@Req() request: AuthenticatedRequest, @Param('workspaceId', new ParseUUIDPipe({ version: '4' })) workspaceId: string) {
    return this.invitations.revokeJoinLink(request.currentUser.id, workspaceId);
  }
}

@Controller('join-links')
@UseGuards(SessionGuard)
export class JoinLinksController {
  constructor(private readonly invitations: InvitationsService) {}

  @Post(':action')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  @Throttle({ default: { limit: 15, ttl: 60_000 } })
  use(@Req() request: AuthenticatedRequest, @Param('action') action: string, @Body() body: unknown) {
    if (action !== 'preview' && action !== 'join') throw new BadRequestException('Invalid join link action');
    return this.invitations.useJoinLink(request.currentUser, body, action);
  }
}
