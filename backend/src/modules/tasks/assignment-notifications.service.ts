import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../../infra/prisma/prisma.service';

const PAGE_SIZE = 20;

@Injectable()
export class AssignmentNotificationsService {
  constructor(private readonly prisma: PrismaService) {}

  async list(userId: string, status: string, pageInput: string) {
    const page = Number(pageInput);
    if (!/^[1-9]\d{0,3}$/.test(pageInput) || page > 1000 || !['all', 'unread'].includes(status)) {
      throw new BadRequestException('Invalid notification filters');
    }
    const scope = { user_id: userId, task: { deleted_at: null } };
    const unread = { ...scope, read_at: null };
    const [rows, unreadCount] = await this.prisma.$transaction([
      this.prisma.task_assignment_notifications.findMany({
        where: status === 'unread' ? unread : scope,
        orderBy: [{ created_at: 'desc' }, { id: 'desc' }],
        skip: (page - 1) * PAGE_SIZE,
        take: PAGE_SIZE + 1,
        select: {
          id: true, task_id: true, workspace_id: true, created_at: true, read_at: true,
          task: { select: { title: true, workspaces: { select: { name: true } } } },
        },
      }),
      this.prisma.task_assignment_notifications.count({ where: unread }),
    ]);
    return {
      unreadCount,
      nextPage: rows.length > PAGE_SIZE ? page + 1 : null,
      items: rows.slice(0, PAGE_SIZE).map((row) => ({
        id: row.id, taskId: row.task_id, workspaceId: row.workspace_id, taskTitle: row.task.title,
        workspaceName: row.task.workspaces.name, createdAt: row.created_at, isRead: row.read_at !== null,
      })),
    };
  }

  async markAllRead(userId: string) {
    await this.prisma.task_assignment_notifications.updateMany({
      where: { user_id: userId, read_at: null, task: { deleted_at: null } },
      data: { read_at: new Date() },
    });
    return { success: true };
  }

  async markRead(userId: string, id: string) {
    const result = await this.prisma.task_assignment_notifications.updateMany({
      where: { id, user_id: userId, task: { deleted_at: null } },
      data: { read_at: new Date() },
    });
    if (!result.count) throw new NotFoundException('Notification not found');
    return { success: true };
  }
}
