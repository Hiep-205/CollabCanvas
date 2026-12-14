import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Patch, Post, Query, Req, UseGuards } from '@nestjs/common';
import { AuthenticatedRequest, SessionGuard } from '../auth/session.guard';
import { TrashService } from './trash.service';

@Controller('workspaces/:workspaceId/trash')
@UseGuards(SessionGuard)
export class TrashController {
  constructor(private readonly trash: TrashService) {}

  @Get()
  list(
    @Req() request: AuthenticatedRequest,
    @Param('workspaceId', new ParseUUIDPipe({ version: '4' })) workspaceId: string,
    @Query('type') type?: string,
    @Query('page') page?: string,
    @Query('query') query?: string,
    @Query('deletedBy') deletedBy?: string,
    @Query('deletedRange') deletedRange?: string,
    @Query('status') status?: string,
    @Query('priority') priority?: string,
    @Query('noteColor') noteColor?: string,
    @Query('noteLink') noteLink?: string,
    @Query('sort') sort?: string,
  ) {
    return this.trash.list(request.currentUser.id, workspaceId, {
      type,
      page,
      query,
      deletedBy,
      deletedRange,
      status,
      priority,
      noteColor,
      noteLink,
      sort,
    });
  }

  @Post('restore-batch')
  @HttpCode(200)
  restoreBatch(
    @Req() request: AuthenticatedRequest,
    @Param('workspaceId', new ParseUUIDPipe({ version: '4' })) workspaceId: string,
    @Body() body: unknown,
  ) {
    return this.trash.restoreBatch(request.currentUser.id, workspaceId, body);
  }

  @Patch('tasks/:taskId')
  changeTask(@Req() request: AuthenticatedRequest, @Param('workspaceId', new ParseUUIDPipe({ version: '4' })) workspaceId: string,
    @Param('taskId', new ParseUUIDPipe({ version: '4' })) taskId: string, @Body() body: unknown) {
    return this.trash.changeTask(request.currentUser.id, workspaceId, taskId, body);
  }

  @Patch('notes/:noteId')
  changeNote(@Req() request: AuthenticatedRequest, @Param('workspaceId', new ParseUUIDPipe({ version: '4' })) workspaceId: string,
    @Param('noteId', new ParseUUIDPipe({ version: '4' })) noteId: string, @Body() body: unknown) {
    return this.trash.changeNote(request.currentUser.id, workspaceId, noteId, body);
  }
}
