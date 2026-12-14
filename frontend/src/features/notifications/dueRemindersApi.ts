import { api } from '../../app/api';

export type DueReminderItem = {
  taskId: string;
  taskTitle: string;
  workspaceId: string;
  workspaceName: string;
  status: string;
  priority: string;
  dueAt: string;
  urgency: 'overdue' | 'due_soon';
};

export type DueRemindersResponse = {
  overdueCount: number;
  dueSoonCount: number;
  totalCount: number;
  asOf?: string;
  items: DueReminderItem[];
};

export async function listDueReminders(): Promise<DueRemindersResponse> {
  try {
    return await api<DueRemindersResponse>('/me/due-reminders');
  } catch {
    return { overdueCount: 0, dueSoonCount: 0, totalCount: 0, items: [] };
  }
}
