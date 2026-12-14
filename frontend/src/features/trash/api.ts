import { api } from '../../app/api';

export type TrashActor = { id: string; displayName: string } | null;

export type TrashItem =
  | {
      type: 'task';
      id: string;
      title: string;
      descriptionPreview?: string | null;
      status?: 'todo' | 'in_progress' | 'done';
      priority?: 'low' | 'normal' | 'high';
      deletedAt: string;
      deletedBy?: TrashActor;
      version: string;
    }
  | {
      type: 'note';
      id: string;
      text: string | null;
      color?: 'yellow' | 'green' | 'pink' | null;
      deletedAt: string;
      deletedBy?: TrashActor;
      parentTaskId?: string | null;
      parentTaskTitle?: string | null;
      parentTaskVersion?: string | null;
      parentTaskDeleted: boolean;
    };

export type TrashCounts = { all: number; tasks: number; notes: number };

export type TrashPage = {
  items: TrashItem[];
  counts?: TrashCounts;
  nextPage: number | null;
  canvasVersion: string;
};

export type TrashFilters = {
  type?: 'all' | 'tasks' | 'notes';
  page?: number;
  query?: string;
  deletedBy?: string;
  deletedRange?: 'all' | 'today' | '7d' | '30d' | 'older';
  status?: '' | 'todo' | 'in_progress' | 'done';
  priority?: '' | 'high' | 'normal' | 'low';
  noteColor?: '' | 'yellow' | 'green' | 'pink';
  noteLink?: 'all' | 'standalone' | 'attached' | 'blocked';
  sort?: 'deleted_desc' | 'deleted_asc' | 'name_asc';
};

export type BatchRestoreItem =
  | { type: 'task'; id: string; version?: string }
  | { type: 'note'; id: string; includeParentTask?: boolean };

export type BatchRestoreResponse = {
  restoredTaskIds: string[];
  restoredNoteIds: string[];
  skipped: Array<{ type: 'task' | 'note'; id: string; reason: 'PARENT_TASK_DELETED' | 'CONFLICT_OR_MISSING' }>;
  canvasVersion: string;
};

export const listTrash = (workspaceId: string, filters: TrashFilters = {}) => {
  const params = new URLSearchParams();
  params.set('type', filters.type ?? 'all');
  params.set('page', String(filters.page ?? 1));
  if (filters.query?.trim()) params.set('query', filters.query.trim());
  if (filters.deletedBy) params.set('deletedBy', filters.deletedBy);
  if (filters.deletedRange && filters.deletedRange !== 'all') params.set('deletedRange', filters.deletedRange);
  if (filters.status) params.set('status', filters.status);
  if (filters.priority) params.set('priority', filters.priority);
  if (filters.noteColor) params.set('noteColor', filters.noteColor);
  if (filters.noteLink && filters.noteLink !== 'all') params.set('noteLink', filters.noteLink);
  if (filters.sort && filters.sort !== 'deleted_desc') params.set('sort', filters.sort);
  return api<TrashPage>(`/workspaces/${workspaceId}/trash?${params.toString()}`);
};

export const changeTaskTrash = (workspaceId: string, taskId: string, version: string, deleted: boolean) =>
  api<{ id: string; version: string; canvasVersion: string }>(`/workspaces/${workspaceId}/trash/tasks/${taskId}`,
    { method: 'PATCH', body: JSON.stringify({ version, deleted }) });

export const changeNoteTrash = (workspaceId: string, noteId: string, version: string, deleted: boolean) =>
  api<{ id: string; canvasVersion: string }>(`/workspaces/${workspaceId}/trash/notes/${noteId}`,
    { method: 'PATCH', body: JSON.stringify({ version, deleted }) });

export const restoreTrashBatch = (
  workspaceId: string,
  payload: { items: BatchRestoreItem[]; canvasVersion?: string },
) =>
  api<BatchRestoreResponse>(`/workspaces/${workspaceId}/trash/restore-batch`, {
    method: 'POST',
    body: JSON.stringify(payload),
  });
