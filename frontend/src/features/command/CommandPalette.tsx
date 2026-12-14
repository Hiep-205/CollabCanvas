import {
  BarChart3,
  Calendar,
  Columns3,
  Download,
  FolderOpen,
  Frame,
  Globe,
  History,
  ImageDown,
  LayoutGrid,
  List,
  Moon,
  Plus,
  Search,
  StickyNote,
  Sun,
  Trash2,
  X,
} from 'lucide-react';
import { useMemo, useState } from 'react';
import type { Workspace } from '../../app/api';
import { usePreferences } from '../../app/Preferences';
import type { CanvasNode } from '../canvas/model';
import type { Task } from '../tasks/model';

export type CommandItem = {
  id: string;
  group: 'actions' | 'navigation' | 'tasks' | 'notes' | 'workspaces';
  label: string;
  subtitle?: string;
  keywords?: string;
  icon: React.ComponentType<{ size?: number; className?: string }>;
  onSelect: () => void;
};

type Props = {
  currentWorkspace: Workspace;
  workspaces: Workspace[];
  tasks: Task[];
  canvasNodes: CanvasNode[];
  canEdit: boolean;
  onClose: () => void;
  onNewTask: () => void;
  onNewNote: () => void;
  onNewFrame: () => void;
  onSwitchView: (
    view: 'kanban' | 'canvas' | 'analytics' | 'activity' | 'trash',
    subMode?: 'kanban' | 'list' | 'calendar',
  ) => void;
  onSelectTask: (taskId: string) => void;
  onSelectCanvasNode: (node: CanvasNode) => void;
  onSwitchWorkspace: (workspaceId: string) => void;
  onExportCsv: () => void;
  onExportPng: () => void;
};

export function CommandPalette({
  currentWorkspace,
  workspaces,
  tasks,
  canvasNodes,
  canEdit,
  onClose,
  onNewTask,
  onNewNote,
  onNewFrame,
  onSwitchView,
  onSelectTask,
  onSelectCanvasNode,
  onSwitchWorkspace,
  onExportCsv,
  onExportPng,
}: Props) {
  const { locale, setLocale, theme, setTheme, t } = usePreferences();
  const [query, setQuery] = useState('');
  const [activeIndex, setActiveIndex] = useState(0);

  const allItems = useMemo<CommandItem[]>(() => {
    const items: CommandItem[] = [];

    if (canEdit) {
      items.push(
        {
          id: 'act-new-task',
          group: 'actions',
          label: t('cmdNewTask'),
          keywords: 'create task new them cong viec',
          icon: Plus,
          onSelect: () => {
            onClose();
            onNewTask();
          },
        },
        {
          id: 'act-new-note',
          group: 'actions',
          label: t('cmdNewNote'),
          keywords: 'create sticky note ghi chu canvas',
          icon: StickyNote,
          onSelect: () => {
            onClose();
            onNewNote();
          },
        },
        {
          id: 'act-new-frame',
          group: 'actions',
          label: t('cmdNewFrame'),
          keywords: 'create frame section khung nhom canvas',
          icon: Frame,
          onSelect: () => {
            onClose();
            onNewFrame();
          },
        },
      );
    }

    items.push(
      {
        id: 'act-export-csv',
        group: 'actions',
        label: t('cmdExportCsv'),
        keywords: 'export csv excel download xuat bao cao',
        icon: Download,
        onSelect: () => {
          onClose();
          onExportCsv();
        },
      },
      {
        id: 'act-export-png',
        group: 'actions',
        label: t('cmdExportPng'),
        keywords: 'export png image canvas screenshot xuat anh',
        icon: ImageDown,
        onSelect: () => {
          onClose();
          onExportPng();
        },
      },
      {
        id: 'act-toggle-theme',
        group: 'actions',
        label: t('cmdToggleTheme'),
        keywords: 'dark light theme mode sang toi',
        icon: theme === 'dark' ? Sun : Moon,
        onSelect: () => {
          setTheme(theme === 'dark' ? 'light' : 'dark');
          onClose();
        },
      },
      {
        id: 'act-toggle-locale',
        group: 'actions',
        label: t('cmdToggleLocale'),
        keywords: 'language locale vietnamese english ngon ngu',
        icon: Globe,
        onSelect: () => {
          setLocale(locale === 'vi' ? 'en' : 'vi');
          onClose();
        },
      },
      {
        id: 'nav-kanban',
        group: 'navigation',
        label: `${t('tasksTitle')} — Kanban`,
        keywords: 'kanban board bang cong viec',
        icon: Columns3,
        onSelect: () => {
          onClose();
          onSwitchView('kanban', 'kanban');
        },
      },
      {
        id: 'nav-list',
        group: 'navigation',
        label: `${t('tasksTitle')} — List`,
        keywords: 'list table danh sach',
        icon: List,
        onSelect: () => {
          onClose();
          onSwitchView('kanban', 'list');
        },
      },
      {
        id: 'nav-calendar',
        group: 'navigation',
        label: t('calendarView'),
        keywords: 'calendar deadline lich han chot',
        icon: Calendar,
        onSelect: () => {
          onClose();
          onSwitchView('kanban', 'calendar');
        },
      },
      {
        id: 'nav-canvas',
        group: 'navigation',
        label: t('canvas'),
        keywords: 'canvas whiteboard bang trang',
        icon: StickyNote,
        onSelect: () => {
          onClose();
          onSwitchView('canvas');
        },
      },
      {
        id: 'nav-analytics',
        group: 'navigation',
        label: t('analytics'),
        keywords: 'analytics progress metrics chart phan tich thong ke',
        icon: BarChart3,
        onSelect: () => {
          onClose();
          onSwitchView('analytics');
        },
      },
      {
        id: 'nav-activity',
        group: 'navigation',
        label: t('activity'),
        keywords: 'activity audit history hoat dong lich su',
        icon: History,
        onSelect: () => {
          onClose();
          onSwitchView('activity');
        },
      },
      {
        id: 'nav-trash',
        group: 'navigation',
        label: t('trash'),
        keywords: 'trash restore thung rac khoi phuc',
        icon: Trash2,
        onSelect: () => {
          onClose();
          onSwitchView('trash');
        },
      },
    );

    for (const task of tasks) {
      items.push({
        id: `task-${task.id}`,
        group: 'tasks',
        label: task.title,
        subtitle: `#TK-${task.id.slice(-4).toUpperCase()} · ${t(task.status)}`,
        keywords: `${task.description ?? ''} ${task.id.slice(-4)}`,
        icon: LayoutGrid,
        onSelect: () => {
          onClose();
          onSelectTask(task.id);
        },
      });
    }

    for (const node of canvasNodes) {
      if (node.type === 'sticky') {
        const text = node.data.text.trim() || t('workspaceSearchUntitledNote');
        items.push({
          id: `note-${node.id}`,
          group: 'notes',
          label: text.split(/\r?\n/)[0].slice(0, 90),
          subtitle: t('note'),
          keywords: text,
          icon: StickyNote,
          onSelect: () => {
            onClose();
            onSelectCanvasNode(node);
          },
        });
      } else if (node.type === 'frame') {
        const title = node.data.text.trim() || t('newFrameTitle');
        items.push({
          id: `frame-${node.id}`,
          group: 'notes',
          label: title,
          subtitle: t('frame'),
          keywords: title,
          icon: Frame,
          onSelect: () => {
            onClose();
            onSelectCanvasNode(node);
          },
        });
      }
    }

    for (const ws of workspaces) {
      if (ws.id === currentWorkspace.id) continue;
      items.push({
        id: `ws-${ws.id}`,
        group: 'workspaces',
        label: ws.name,
        subtitle: t(ws.role),
        keywords: ws.description ?? '',
        icon: FolderOpen,
        onSelect: () => {
          onClose();
          onSwitchWorkspace(ws.id);
        },
      });
    }

    return items;
  }, [
    canEdit,
    canvasNodes,
    currentWorkspace.id,
    locale,
    onClose,
    onExportCsv,
    onExportPng,
    onNewFrame,
    onNewNote,
    onNewTask,
    onSelectCanvasNode,
    onSelectTask,
    onSwitchView,
    onSwitchWorkspace,
    setLocale,
    setTheme,
    t,
    tasks,
    theme,
    workspaces,
  ]);

  const filtered = useMemo(() => {
    const q = query.trim().toLocaleLowerCase(locale);
    if (!q) {
      // Show top quick actions, views, and up to 6 recent tasks/workspaces when query is empty
      return allItems.filter(
        (item, idx) =>
          item.group === 'actions' ||
          item.group === 'navigation' ||
          idx < 26,
      );
    }
    return allItems.filter((item) =>
      `${item.label} ${item.subtitle ?? ''} ${item.keywords ?? ''}`
        .toLocaleLowerCase(locale)
        .includes(q),
    );
  }, [allItems, locale, query]);

  const safeIndex = filtered.length > 0 ? Math.min(activeIndex, filtered.length - 1) : 0;

  const groupLabels: Record<CommandItem['group'], string> = {
    actions: t('commandGroupActions'),
    navigation: t('commandGroupNavigation'),
    tasks: t('commandGroupTasks'),
    notes: t('commandGroupNotes'),
    workspaces: t('commandGroupWorkspaces'),
  };

  return (
    <div
      className="fixed inset-0 z-[80] flex items-start justify-center bg-black/60 backdrop-blur-xs p-4 pt-[10vh]"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label={t('commandPaletteOpen')}
        className="w-full max-w-xl overflow-hidden rounded-2xl border border-outline-variant/60 bg-surface-container-low text-on-surface shadow-2xl flex flex-col"
        onKeyDown={(e) => {
          if (e.key === 'Escape') {
            e.preventDefault();
            e.stopPropagation();
            onClose();
            return;
          }
          if (e.key === 'ArrowDown') {
            e.preventDefault();
            if (filtered.length > 0) setActiveIndex((prev) => (prev + 1) % filtered.length);
          } else if (e.key === 'ArrowUp') {
            e.preventDefault();
            if (filtered.length > 0) setActiveIndex((prev) => (prev - 1 + filtered.length) % filtered.length);
          } else if (e.key === 'Enter') {
            e.preventDefault();
            filtered[safeIndex]?.onSelect();
          }
        }}
      >
        <div className="flex items-center gap-3 border-b border-outline-variant/40 px-4 py-3">
          <Search size={17} className="text-primary shrink-0" />
          <input
            autoFocus
            type="text"
            aria-label={t('commandPalettePlaceholder')}
            placeholder={t('commandPalettePlaceholder')}
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setActiveIndex(0);
            }}
            className="flex-1 min-w-0 bg-transparent text-sm text-on-surface placeholder:text-on-surface-variant/65 outline-none"
          />
          <button
            type="button"
            aria-label={t('dashboardClose')}
            onClick={onClose}
            className="p-1 rounded-lg text-on-surface-variant hover:text-on-surface hover:bg-surface-container"
          >
            <X size={16} />
          </button>
        </div>

        <div className="max-h-[380px] overflow-y-auto p-2 flex flex-col gap-1">
          {filtered.length === 0 ? (
            <p className="py-8 text-center text-xs text-on-surface-variant">{t('commandPaletteEmpty')}</p>
          ) : (
            filtered.map((item, idx) => {
              const Icon = item.icon;
              const isFirstInGroup = idx === 0 || filtered[idx - 1].group !== item.group;
              const isActive = idx === safeIndex;
              return (
                <div key={item.id}>
                  {isFirstInGroup && (
                    <div className="px-2.5 pt-2 pb-1 text-[10px] font-bold uppercase tracking-wider text-on-surface-variant">
                      {groupLabels[item.group]}
                    </div>
                  )}
                  <button
                    type="button"
                    onMouseEnter={() => setActiveIndex(idx)}
                    onClick={item.onSelect}
                    className={`w-full flex items-center justify-between gap-3 px-3 py-2 rounded-xl text-left text-xs transition-colors cursor-pointer ${
                      isActive
                        ? 'bg-primary/15 text-primary font-semibold'
                        : 'text-on-surface hover:bg-surface-container'
                    }`}
                  >
                    <span className="flex items-center gap-2.5 min-w-0">
                      <Icon size={15} className={isActive ? 'text-primary shrink-0' : 'text-on-surface-variant shrink-0'} />
                      <span className="truncate">{item.label}</span>
                    </span>
                    {item.subtitle && (
                      <span className="text-[11px] text-on-surface-variant shrink-0 font-mono">{item.subtitle}</span>
                    )}
                  </button>
                </div>
              );
            })
          )}
        </div>

        <div className="flex items-center justify-between border-t border-outline-variant/35 bg-surface-container px-4 py-2 text-[11px] text-on-surface-variant">
          <div className="flex items-center gap-2">
            <kbd className="px-1.5 py-0.5 rounded bg-surface-container-low border border-outline-variant/50 font-mono text-[10px]">↑↓</kbd>
            <span>Navigate</span>
            <kbd className="px-1.5 py-0.5 rounded bg-surface-container-low border border-outline-variant/50 font-mono text-[10px]">↵</kbd>
            <span>Select</span>
          </div>
          <div>
            <kbd className="px-1.5 py-0.5 rounded bg-surface-container-low border border-outline-variant/50 font-mono text-[10px]">Esc</kbd>
          </div>
        </div>
      </div>
    </div>
  );
}
