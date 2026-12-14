export type TaskStatus = 'TODO' | 'IN_PROGRESS' | 'DONE';

export type LabelColor = 'teal' | 'blue' | 'purple' | 'pink' | 'amber' | 'emerald' | 'rose' | 'slate';

export type WorkspaceLabel = {
  id: string;
  workspaceId: string;
  name: string;
  color: LabelColor;
  createdAt?: string;
};

export const LABEL_COLOR_PALETTE: Record<
  LabelColor,
  { dot: string; swatch: string; badge: string }
> = {
  teal: {
    dot: 'bg-teal-500',
    swatch: '#14b8a6',
    badge: 'bg-teal-500/15 text-teal-700 dark:text-teal-300 border-teal-500/35',
  },
  blue: {
    dot: 'bg-sky-500',
    swatch: '#0ea5e9',
    badge: 'bg-sky-500/15 text-sky-700 dark:text-sky-300 border-sky-500/35',
  },
  purple: {
    dot: 'bg-violet-500',
    swatch: '#8b5cf6',
    badge: 'bg-violet-500/15 text-violet-700 dark:text-violet-300 border-violet-500/35',
  },
  pink: {
    dot: 'bg-pink-500',
    swatch: '#ec4899',
    badge: 'bg-pink-500/15 text-pink-700 dark:text-pink-300 border-pink-500/35',
  },
  amber: {
    dot: 'bg-amber-500',
    swatch: '#f59e0b',
    badge: 'bg-amber-500/15 text-amber-800 dark:text-amber-300 border-amber-500/35',
  },
  emerald: {
    dot: 'bg-emerald-500',
    swatch: '#10b981',
    badge: 'bg-emerald-500/15 text-emerald-800 dark:text-emerald-300 border-emerald-500/35',
  },
  rose: {
    dot: 'bg-rose-500',
    swatch: '#f43f5e',
    badge: 'bg-rose-500/15 text-rose-700 dark:text-rose-300 border-rose-500/35',
  },
  slate: {
    dot: 'bg-slate-500',
    swatch: '#64748b',
    badge: 'bg-slate-500/15 text-slate-700 dark:text-slate-300 border-slate-500/35',
  },
};

export type Task = {
  id: string;
  title: string;
  status: TaskStatus;
  description?: string | null;
  blockedReason?: string | null;
  priority?: 'low' | 'normal' | 'high';
  dueAt?: string | null;
  assigneeIds?: string[];
  labelIds?: string[];
  sortOrder?: string;
  checklist?: { id: string; title: string; isDone: boolean; sortOrder: number }[];
};

export const statusLabels: Record<TaskStatus, string> = {
  TODO: 'Cần làm',
  IN_PROGRESS: 'Đang làm',
  DONE: 'Hoàn thành',
};
