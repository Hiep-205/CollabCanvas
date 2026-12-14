import { Injectable } from '@nestjs/common';
import { PrismaService } from '../../infra/prisma/prisma.service';

const MAX_REMINDERS = 30;
const DUE_SOON_WINDOW_MS = 24 * 60 * 60 * 1000;

@Injectable()
export class DueRemindersService {
  constructor(private readonly prisma: PrismaService) {}

  async list(userId: string) {
    const now = new Date();
    const horizon = new Date(now.getTime() + DUE_SOON_WINDOW_MS);
    const baseScope = {
      deleted_at: null,
      status: { not: 'done' },
      task_assignees: { some: { user_id: userId } },
      workspaces: { workspace_members: { some: { user_id: userId } } },
    };

    const [overdueCount, dueSoonCount, rows] = await this.prisma.$transaction([
      this.prisma.tasks.count({
        where: { ...baseScope, due_at: { not: null, lt: now } },
      }),
      this.prisma.tasks.count({
        where: { ...baseScope, due_at: { gte: now, lte: horizon } },
      }),
      this.prisma.tasks.findMany({
        where: { ...baseScope, due_at: { not: null, lte: horizon } },
        orderBy: [{ due_at: 'asc' }, { id: 'asc' }],
        take: MAX_REMINDERS,
        select: {
          id: true,
          title: true,
          workspace_id: true,
          status: true,
          priority: true,
          due_at: true,
          workspaces: { select: { name: true } },
        },
      }),
    ]);

    return {
      overdueCount,
      dueSoonCount,
      totalCount: overdueCount + dueSoonCount,
      asOf: now.toISOString(),
      items: rows.map((row) => ({
        taskId: row.id,
        taskTitle: row.title,
        workspaceId: row.workspace_id,
        workspaceName: row.workspaces.name,
        status: row.status,
        priority: row.priority,
        dueAt: row.due_at!,
        urgency: row.due_at!.getTime() < now.getTime() ? ('overdue' as const) : ('due_soon' as const),
      })),
    };
  }
}
