import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Req,
  UseGuards,
} from '@nestjs/common';
import { AuthenticatedRequest, SessionGuard } from '../auth/session.guard';
import { LabelsService } from './labels.service';

@Controller('workspaces/:workspaceId/labels')
@UseGuards(SessionGuard)
export class LabelsController {
  constructor(private readonly labels: LabelsService) {}

  @Get()
  list(
    @Req() request: AuthenticatedRequest,
    @Param('workspaceId', new ParseUUIDPipe({ version: '4' })) workspaceId: string,
  ) {
    return this.labels.list(request.currentUser.id, workspaceId);
  }

  @Post()
  create(
    @Req() request: AuthenticatedRequest,
    @Param('workspaceId', new ParseUUIDPipe({ version: '4' })) workspaceId: string,
    @Body() body: unknown,
  ) {
    return this.labels.create(request.currentUser.id, workspaceId, body);
  }

  @Patch(':labelId')
  @HttpCode(200)
  update(
    @Req() request: AuthenticatedRequest,
    @Param('workspaceId', new ParseUUIDPipe({ version: '4' })) workspaceId: string,
    @Param('labelId', new ParseUUIDPipe({ version: '4' })) labelId: string,
    @Body() body: unknown,
  ) {
    return this.labels.update(request.currentUser.id, workspaceId, labelId, body);
  }

  @Delete(':labelId')
  remove(
    @Req() request: AuthenticatedRequest,
    @Param('workspaceId', new ParseUUIDPipe({ version: '4' })) workspaceId: string,
    @Param('labelId', new ParseUUIDPipe({ version: '4' })) labelId: string,
  ) {
    return this.labels.remove(request.currentUser.id, workspaceId, labelId);
  }
}
