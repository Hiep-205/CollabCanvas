import type { WorkspaceMember } from '../tasks/api';
import type { Task, WorkspaceLabel } from '../tasks/model';

function escapeCsvCell(raw: string): string {
  // Neutralize spreadsheet formula injection while preserving readable text
  const safe = /^[=+\-@\t\r]/.test(raw) ? `'${raw}` : raw;
  if (/[",\r\n]/.test(safe)) {
    return `"${safe.replace(/"/g, '""')}"`;
  }
  return safe;
}

export function buildTasksCsv(params: {
  tasks: Task[];
  members: WorkspaceMember[];
  labels: WorkspaceLabel[];
  locale: 'vi' | 'en';
}): string {
  const { tasks, members, labels, locale } = params;
  const isVi = locale === 'vi';
  const memberMap = new Map(members.map((m) => [m.id, m.displayName]));
  const labelMap = new Map(labels.map((l) => [l.id, l.name]));

  const headers = isVi
    ? [
        'Mã công việc',
        'Tiêu đề',
        'Trạng thái',
        'Mức ưu tiên',
        'Nhãn',
        'Người thực hiện',
        'Hạn chót',
        'Tiến độ checklist',
        'Lý do vướng mắc',
        'Mô tả',
      ]
    : [
        'Task Code',
        'Title',
        'Status',
        'Priority',
        'Labels',
        'Assignees',
        'Due Date',
        'Checklist Progress',
        'Blocked Reason',
        'Description',
      ];

  const statusText = (s: Task['status']) => {
    if (isVi) return s === 'DONE' ? 'Hoàn thành' : s === 'IN_PROGRESS' ? 'Đang làm' : 'Cần làm';
    return s === 'DONE' ? 'Done' : s === 'IN_PROGRESS' ? 'In Progress' : 'To Do';
  };

  const priorityText = (p?: Task['priority']) => {
    if (isVi) return p === 'high' ? 'Cao' : p === 'low' ? 'Thấp' : 'Trung bình';
    return p === 'high' ? 'High' : p === 'low' ? 'Low' : 'Normal';
  };

  const rows = tasks.map((task) => {
    const code = `#TK-${task.id.slice(-4).toUpperCase()}`;
    const labelNames = (task.labelIds ?? [])
      .map((id) => labelMap.get(id))
      .filter(Boolean)
      .join('; ');
    const assigneeNames = (task.assigneeIds ?? [])
      .map((id) => memberMap.get(id) ?? id)
      .join('; ');
    const due = task.dueAt ? new Date(task.dueAt).toISOString().slice(0, 10) : '';
    const total = task.checklist?.length ?? 0;
    const done = task.checklist?.filter((i) => i.isDone).length ?? 0;
    const checklist = total > 0 ? `${done}/${total}` : '';

    return [
      code,
      task.title,
      statusText(task.status),
      priorityText(task.priority),
      labelNames,
      assigneeNames,
      due,
      checklist,
      task.blockedReason ?? '',
      task.description ?? '',
    ]
      .map(escapeCsvCell)
      .join(',');
  });

  return `\uFEFF${[headers.map(escapeCsvCell).join(','), ...rows].join('\r\n')}`;
}

export function exportTasksToCsv(params: {
  tasks: Task[];
  members: WorkspaceMember[];
  labels: WorkspaceLabel[];
  workspaceName: string;
  locale: 'vi' | 'en';
}): string {
  const csv = buildTasksCsv(params);
  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const slug =
    params.workspaceName
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9\u00C0-\u1EF9]+/gi, '-')
      .replace(/^-+|-+$/g, '') || 'tasks';
  const link = document.createElement('a');
  link.href = url;
  link.download = `collabcanvas-${slug}-tasks.csv`;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  return csv;
}
