import {
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
  Req,
  Res,
  UploadedFile,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import type { Response } from 'express';
import { createReadStream } from 'node:fs';
import { AuthenticatedRequest, SessionGuard } from '../auth/session.guard';
import {
  AttachmentsService,
  MAX_ATTACHMENT_SIZE_BYTES,
  type UploadedAttachmentFile,
} from './attachments.service';

@Controller('workspaces/:workspaceId')
@UseGuards(SessionGuard)
export class AttachmentsController {
  constructor(private readonly attachments: AttachmentsService) {}

  @Get('tasks/:taskId/attachments')
  listForTask(
    @Req() request: AuthenticatedRequest,
    @Param('workspaceId', new ParseUUIDPipe({ version: '4' })) workspaceId: string,
    @Param('taskId', new ParseUUIDPipe({ version: '4' })) taskId: string,
  ) {
    return this.attachments.listForTask(request.currentUser.id, workspaceId, taskId);
  }

  @Post('tasks/:taskId/attachments')
  @UseInterceptors(
    FileInterceptor('file', {
      limits: { fileSize: MAX_ATTACHMENT_SIZE_BYTES },
      defParamCharset: 'utf8',
    }),
  )
  uploadForTask(
    @Req() request: AuthenticatedRequest,
    @Param('workspaceId', new ParseUUIDPipe({ version: '4' })) workspaceId: string,
    @Param('taskId', new ParseUUIDPipe({ version: '4' })) taskId: string,
    @UploadedFile() file: UploadedAttachmentFile | undefined,
  ) {
    return this.attachments.uploadForTask(request.currentUser.id, workspaceId, taskId, file);
  }

  @Get('notes/:noteId/attachments')
  listForNote(
    @Req() request: AuthenticatedRequest,
    @Param('workspaceId', new ParseUUIDPipe({ version: '4' })) workspaceId: string,
    @Param('noteId', new ParseUUIDPipe({ version: '4' })) noteId: string,
  ) {
    return this.attachments.listForNote(request.currentUser.id, workspaceId, noteId);
  }

  @Post('notes/:noteId/attachments')
  @UseInterceptors(
    FileInterceptor('file', {
      limits: { fileSize: MAX_ATTACHMENT_SIZE_BYTES },
      defParamCharset: 'utf8',
    }),
  )
  uploadForNote(
    @Req() request: AuthenticatedRequest,
    @Param('workspaceId', new ParseUUIDPipe({ version: '4' })) workspaceId: string,
    @Param('noteId', new ParseUUIDPipe({ version: '4' })) noteId: string,
    @UploadedFile() file: UploadedAttachmentFile | undefined,
  ) {
    return this.attachments.uploadForNote(request.currentUser.id, workspaceId, noteId, file);
  }

  @Get('attachments/:attachmentId/content')
  async getContent(
    @Req() request: AuthenticatedRequest,
    @Param('workspaceId', new ParseUUIDPipe({ version: '4' })) workspaceId: string,
    @Param('attachmentId', new ParseUUIDPipe({ version: '4' })) attachmentId: string,
    @Query('download') download: string | undefined,
    @Res() res: Response,
  ): Promise<void> {
    const content = await this.attachments.getContent(
      request.currentUser.id,
      workspaceId,
      attachmentId,
    );

    const dispositionType = content.isInline && download !== '1' ? 'inline' : 'attachment';
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Content-Type', content.mimeType);
    res.setHeader('Content-Length', String(content.sizeBytes));
    res.setHeader('Cache-Control', 'private, max-age=3600');
    res.setHeader(
      'Content-Disposition',
      `${dispositionType}; filename*=UTF-8''${encodeURIComponent(content.originalName)}`,
    );

    const stream = createReadStream(content.absolutePath);
    stream.on('error', () => {
      if (!res.headersSent) {
        res.status(404).json({ statusCode: 404, message: 'Attachment file not found' });
      } else {
        res.destroy();
      }
    });
    stream.pipe(res);
  }

  @Delete('attachments/:attachmentId')
  @HttpCode(200)
  delete(
    @Req() request: AuthenticatedRequest,
    @Param('workspaceId', new ParseUUIDPipe({ version: '4' })) workspaceId: string,
    @Param('attachmentId', new ParseUUIDPipe({ version: '4' })) attachmentId: string,
  ) {
    return this.attachments.delete(request.currentUser.id, workspaceId, attachmentId);
  }
}
