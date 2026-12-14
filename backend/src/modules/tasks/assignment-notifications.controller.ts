import { Controller, Get, Param, ParseUUIDPipe, Patch, Query, Req, UseGuards } from '@nestjs/common';
import { AuthenticatedRequest, SessionGuard } from '../auth/session.guard';
import { AssignmentNotificationsService } from './assignment-notifications.service';

@Controller('me/assignment-notifications')
@UseGuards(SessionGuard)
export class AssignmentNotificationsController {
  constructor(private readonly notifications: AssignmentNotificationsService) {}

  @Get()
  list(@Req() request: AuthenticatedRequest, @Query('status') status = 'all', @Query('page') page = '1') {
    return this.notifications.list(request.currentUser.id, status, page);
  }

  @Patch('read-all')
  markAllRead(@Req() request: AuthenticatedRequest) {
    return this.notifications.markAllRead(request.currentUser.id);
  }

  @Patch(':id/read')
  markRead(@Req() request: AuthenticatedRequest, @Param('id', new ParseUUIDPipe({ version: '4' })) id: string) {
    return this.notifications.markRead(request.currentUser.id, id);
  }
}
