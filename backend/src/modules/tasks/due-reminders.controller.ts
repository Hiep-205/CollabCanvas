import { Controller, Get, Req, UseGuards } from '@nestjs/common';
import { AuthenticatedRequest, SessionGuard } from '../auth/session.guard';
import { DueRemindersService } from './due-reminders.service';

@Controller('me/due-reminders')
@UseGuards(SessionGuard)
export class DueRemindersController {
  constructor(private readonly reminders: DueRemindersService) {}

  @Get()
  list(@Req() request: AuthenticatedRequest) {
    return this.reminders.list(request.currentUser.id);
  }
}
