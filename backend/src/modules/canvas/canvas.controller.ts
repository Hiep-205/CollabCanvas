import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Post, Put, Req, UseGuards } from '@nestjs/common';
import { AuthenticatedRequest, SessionGuard } from '../auth/session.guard';
import { CanvasService } from './canvas.service';

@Controller('workspaces/:workspaceId/canvas')
@UseGuards(SessionGuard)
export class CanvasController {
  constructor(private readonly canvas: CanvasService) {}

  @Get()
  get(@Req() request: AuthenticatedRequest, @Param('workspaceId', new ParseUUIDPipe({ version: '4' })) workspaceId: string) {
    return this.canvas.get(request.currentUser.id, workspaceId);
  }

  @Put()
  save(@Req() request: AuthenticatedRequest, @Param('workspaceId', new ParseUUIDPipe({ version: '4' })) workspaceId: string, @Body() body: unknown) {
    return this.canvas.save(request.currentUser.id, workspaceId, body);
  }

  @Post('notes/:noteId/promote-to-task')
  promoteNote(
    @Req() request: AuthenticatedRequest,
    @Param('workspaceId', new ParseUUIDPipe({ version: '4' })) workspaceId: string,
    @Param('noteId', new ParseUUIDPipe({ version: '4' })) noteId: string,
    @Body() body: unknown,
  ) {
    return this.canvas.promoteNoteToTask(request.currentUser.id, workspaceId, noteId, body);
  }

  @Get('history')
  listHistory(@Req() request: AuthenticatedRequest, @Param('workspaceId', new ParseUUIDPipe({ version: '4' })) workspaceId: string) {
    return this.canvas.listHistory(request.currentUser.id, workspaceId);
  }

  @Post('history/:snapshotId/restore')
  @HttpCode(200)
  restoreHistory(
    @Req() request: AuthenticatedRequest,
    @Param('workspaceId', new ParseUUIDPipe({ version: '4' })) workspaceId: string,
    @Param('snapshotId', new ParseUUIDPipe({ version: '4' })) snapshotId: string,
    @Body() body: unknown,
  ) {
    return this.canvas.restoreHistory(request.currentUser.id, workspaceId, snapshotId, body);
  }
}
