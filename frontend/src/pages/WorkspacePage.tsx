import {
  addEdge,
  Background,
  BackgroundVariant,
  Connection,
  MarkerType,
  type NodeChange,
  MiniMap,
  ReactFlow,
  useEdgesState,
  useNodesState,
  useReactFlow,
} from '@xyflow/react';
import {
  AlertTriangle,
  AlignHorizontalSpaceAround,
  AlignVerticalSpaceAround,
  ArrowLeft,
  BarChart3,
  BoxSelect,
  Building2,
  Calendar,
  Check,
  ChevronDown,
  ChevronUp,
  Clock,
  Columns3,
  Command,
  Crown,
  Download,
  Edit3,
  Flag,
  Focus,
  Frame,
  History,
  ImageDown,
  LayoutGrid,
  Link2,
  List,
  ListPlus,
  LogOut,
  Mail,
  Menu,
  Minus,
  Moon,
  MousePointerClick,
  Network,
  PanelLeftClose,
  PanelLeftOpen,
  PanelRightOpen,
  Plus,
  Redo2,
  Search,
  Settings,
  Share2,
  ShieldCheck,
  StickyNote,
  Sun,
  Tag,
  Trash2,
  Undo2,
  User as UserIcon,
  Users,
  X,
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { api, ApiError } from '../app/api';
import type { User, Workspace, WorkspaceInvitation } from '../app/api';
import { createPortal } from 'react-dom';
import { usePreferences } from '../app/Preferences';
import ActivityView from '../features/activity/ActivityView';
import AnalyticsView from '../features/analytics/AnalyticsView';
import { exportTasksToCsv } from '../features/analytics/exportTasksCsv';
import { CommandPalette } from '../features/command/CommandPalette';
import { exportCanvasToPng } from '../features/canvas/exportPng';
import { listCanvasHistory, promoteNoteToTask, restoreCanvasHistory, type CanvasHistoryEntry } from '../features/canvas/api';
import { nodeTypes } from '../features/canvas/nodes';
import { isBottleneckEdge, relationKind, taskBlockers, wouldCreateDependencyCycle } from '../features/canvas/relationships';
import type { CanvasEdge, CanvasNode, FrameBoxNode, FrameColor, NoteColor, StickyNode, TaskCardNode } from '../features/canvas/model';
import { useCanvasSync } from '../features/canvas/useCanvasSync';
import { useCanvasHistory, type CanvasFrame } from '../features/canvas/useCanvasHistory';
import KanbanBoard from '../features/kanban/KanbanBoard';
import { TaskContext } from '../features/tasks/TaskContext';
import type { Task, TaskStatus, WorkspaceLabel } from '../features/tasks/model';
import { fromApiTask, listAllMembers, listAllTasks, listLabels } from '../features/tasks/api';
import type { ServerTask, TaskFilters, WorkspaceMember } from '../features/tasks/api';
import { TaskLabelsManager } from '../features/tasks/TaskLabelsManager';
import { useWorkspaceTasks } from '../features/tasks/useWorkspaceTasks';
import { localDateKey } from '../features/tasks/dates';
import TrashView from '../features/trash/TrashView';
import { changeNoteTrash, changeTaskTrash } from '../features/trash/api';
import {
  useWorkspaceSocket,
  type AssignmentNotifyEvent,
  type AttachmentChangedEvent,
  type CanvasBumpedEvent,
  type CommentCreatedEvent,
  type CommentMutatedEvent,
  type MentionNotifyEvent,
  type TaskMutatedEvent,
} from '../features/realtime/useWorkspaceSocket';
import { PresenceBar } from '../features/realtime/PresenceBar';
import { AttachmentsSection } from '../features/attachments/AttachmentsSection';
import { TaskCommentsSection } from '../features/comments/TaskCommentsSection';
import { NotificationsPopover } from '../features/notifications/NotificationsPopover';
import { StarterTemplatePicker, type WorkspaceStarterTemplate } from '../features/workspaces/StarterTemplatePicker';
import { WorkspaceShareDialog } from '../features/workspaces/WorkspaceShareDialog';

type Props = {
  workspace: Workspace;
  user: User;
  workspaces: Workspace[];
  onWorkspaceChange: (id: string, taskId?: string) => void;
  onWorkspacesRefresh?: () => Promise<void>;
  onAccessRevoked: () => void;
  onSessionRevoked: () => void;
  onRoleChanged: (role: 'owner' | 'editor' | 'viewer') => void;
  onLogout: () => void;
  onDashboard: () => void;
  onAccount: () => void;
  onInvitations: () => void;
  initialTaskId?: string | null;
};

const taskDraftKey = (userId: string, workspaceId: string, taskId: string) =>
  `collabcanvas.task-draft.${userId}.${workspaceId}.${taskId}`;

function showHeaderMenu(menu: HTMLDivElement | null) {
  const trigger = menu?.previousElementSibling;
  if (!menu || !trigger) return;
  const bounds = trigger.getBoundingClientRect();
  const width = Math.min(320, window.innerWidth - 24);
  const left = menu.dataset.align === 'left' ? bounds.left : bounds.right - width;
  menu.style.left = `${Math.max(12, Math.min(left, window.innerWidth - width - 12))}px`;
  menu.style.top = `${bounds.bottom + 8}px`;
  if (!menu.matches(':popover-open')) menu.showPopover();
}

export default function WorkspacePage({
  workspace,
  user,
  workspaces,
  onWorkspaceChange,
  onWorkspacesRefresh,
  onAccessRevoked,
  onSessionRevoked,
  onRoleChanged,
  onLogout,
  onDashboard,
  onAccount,
  onInvitations,
  initialTaskId,
}: Props) {
  const { locale, setLocale, theme, setTheme, showCursors, canvasGrid, t } = usePreferences();
  const server = useWorkspaceTasks(workspace.id);

  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 30_000);
    return () => window.clearInterval(timer);
  }, []);

  const [descriptionDraft, setDescriptionDraft] = useState<{ taskId: string; value: string } | null>(null);
  const [blockedReasonDraft, setBlockedReasonDraft] = useState<{ taskId: string; value: string } | null>(null);
  const [checklistDraft, setChecklistDraft] = useState<{ taskId: string; value: string } | null>(null);
  const [taskDraft, setTaskDraft] = useState('');
  const [taskDraftId, setTaskDraftId] = useState<string | null>(null);
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const [isSidebarCollapsed, setIsSidebarCollapsed] = useState(() => {
    try {
      return localStorage.getItem('collabcanvas_sidebar_collapsed') === 'true';
    } catch {
      return false;
    }
  });

  const toggleSidebar = useCallback(() => {
    setIsSidebarCollapsed((prev) => {
      const next = !prev;
      try {
        localStorage.setItem('collabcanvas_sidebar_collapsed', String(next));
      } catch {
        // ignore
      }
      return next;
    });
  }, []);

  // Keyboard shortcut Ctrl+B / Cmd+B to toggle sidebar
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'b') {
        const target = e.target as HTMLElement | null;
        if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable)) {
          return;
        }
        e.preventDefault();
        toggleSidebar();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [toggleSidebar]);

  useEffect(() => {
    const timer = setTimeout(() => {
      window.dispatchEvent(new Event('resize'));
    }, 320);
    return () => clearTimeout(timer);
  }, [isSidebarCollapsed]);

  const boardTasks = useMemo(
    () =>
      server.tasks.map((task) => ({
        ...fromApiTask(task),
        title: taskDraftId === task.id && taskDraft ? taskDraft : task.title,
        description: descriptionDraft?.taskId === task.id ? descriptionDraft.value : task.description,
        blockedReason: blockedReasonDraft?.taskId === task.id ? blockedReasonDraft.value : task.blockedReason,
      })),
    [server.tasks, taskDraftId, taskDraft, descriptionDraft, blockedReasonDraft]
  );

  const canEdit = workspace.role !== 'viewer';
  const [searchQuery, setSearchQuery] = useState('');
  const [priorityFilter, setPriorityFilter] = useState<TaskFilters['priority'] | ''>('');
  const [dueFilter, setDueFilter] = useState<TaskFilters['due'] | ''>('');
  const [assigneeFilter, setAssigneeFilter] = useState('');
  const [labelFilter, setLabelFilter] = useState('');
  const [labels, setLabels] = useState<WorkspaceLabel[]>([]);
  const [myTasksOnly, setMyTasksOnly] = useState(false);
  const [members, setMembers] = useState<WorkspaceMember[]>([]);
  const [membersDialogWorkspace, setMembersDialogWorkspace] = useState<Workspace | null>(null);
  const [filteredTasks, setFilteredTasks] = useState<ServerTask[] | null>(null);
  const [searchKind, setSearchKind] = useState<'all' | 'tasks' | 'notes'>('all');
  const [filterError, setFilterError] = useState(false);

  // View state: 'kanban' | 'canvas' | 'analytics' | 'trash' | 'activity'
  const [activeView, setActiveView] = useState<'kanban' | 'canvas' | 'analytics' | 'trash' | 'activity'>('kanban');
  // Kanban sub-view mode: 'kanban' | 'list' | 'calendar'
  const [kanbanViewMode, setKanbanViewMode] = useState<'kanban' | 'list' | 'calendar'>('kanban');
  const [isCommandPaletteOpen, setIsCommandPaletteOpen] = useState(false);
  const [isSelectBoxMode, setIsSelectBoxMode] = useState(false);

  // Workspace Switcher & Hub Modals
  const [isWorkspaceSwitcherOpen, setIsWorkspaceSwitcherOpen] = useState(false);
  const [wsFilterQuery, setWsFilterQuery] = useState('');
  const [isWorkspaceHubOpen, setIsWorkspaceHubOpen] = useState(false);
  const [workspaceHubTab, setWorkspaceHubTab] = useState<'all' | 'owned' | 'joined' | 'invitations'>('all');
  const [isCreateWorkspaceModalOpen, setIsCreateWorkspaceModalOpen] = useState(false);
  const [createWsName, setCreateWsName] = useState('');
  const [createWsDesc, setCreateWsDesc] = useState('');
  const [createWsTemplate, setCreateWsTemplate] = useState<WorkspaceStarterTemplate>('blank');
  const [isCreatingWs, setIsCreatingWs] = useState(false);
  const [createWsError, setCreateWsError] = useState('');

  // Workspace Edit & Delete in Hub
  const [editingWorkspace, setEditingWorkspace] = useState<{ id: string; name: string; description: string } | null>(null);
  const [workspaceToDelete, setWorkspaceToDelete] = useState<Workspace | null>(null);
  const [workspaceToLeave, setWorkspaceToLeave] = useState<Workspace | null>(null);
  const [hubActionBusy, setHubActionBusy] = useState(false);
  const [hubMessage, setHubMessage] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  // Invitations
  const [invitations, setInvitations] = useState<WorkspaceInvitation[]>([]);

  // User Profile & Account Settings
  const [isProfileMenuOpen, setIsProfileMenuOpen] = useState(false);

  // Password Change

  // Modals for Members, Files, Settings, Notifications, New Task
  const [isNewTaskModalOpen, setIsNewTaskModalOpen] = useState(false);
  const [newTaskTitle, setNewTaskTitle] = useState('');
  const [newTaskStatus, setNewTaskStatus] = useState<TaskStatus>('TODO');
  const [isHistoryOpen, setIsHistoryOpen] = useState(false);
  const [historyLoading, setHistoryLoading] = useState(false);
  const [historyRestoringId, setHistoryRestoringId] = useState<string | null>(null);
  const [historyError, setHistoryError] = useState<string | null>(null);
  const [historyItems, setHistoryItems] = useState<CanvasHistoryEntry[]>([]);
  const [convertingNote, setConvertingNote] = useState(false);

  const searchInputRef = useRef<HTMLInputElement>(null);
  const requestedCanvasFocus = useRef<CanvasNode | null>(null);
  const requestedSearchFocus = useRef(false);

  // Load invitations
  const loadInvitations = useCallback(async () => {
    try {
      const res = await api<{ items: WorkspaceInvitation[] }>('/invitations');
      setInvitations(res.items || []);
    } catch {
      setInvitations([]);
    }
  }, []);

  useEffect(() => {
    let active = true;
    void api<{ items: WorkspaceInvitation[] }>('/invitations')
      .then((res) => {
        if (active) setInvitations(res.items || []);
      })
      .catch(() => {
        if (active) setInvitations([]);
      });
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    if (searchKind === 'notes' && searchQuery.trim()) return;
    if (!searchQuery.trim() && !priorityFilter && !dueFilter && !assigneeFilter && !labelFilter) return;
    let active = true;
    const timer = window.setTimeout(() => {
      void listAllTasks(workspace.id, {
        query: searchQuery.trim(),
        priority: priorityFilter || undefined,
        due: dueFilter || undefined,
        assigneeId: assigneeFilter || undefined,
        labelId: labelFilter || undefined,
      })
        .then((items) => {
          if (active) {
            setFilteredTasks(items);
            setFilterError(false);
          }
        })
        .catch(() => {
          if (active) setFilterError(true);
        });
    }, 250);
    return () => {
      active = false;
      window.clearTimeout(timer);
    };
  }, [workspace.id, searchKind, searchQuery, priorityFilter, dueFilter, assigneeFilter, labelFilter, server.tasks]);

  const loadLabels = useCallback(() => {
    void listLabels(workspace.id)
      .then((items) => setLabels(items))
      .catch(() => setLabels([]));
  }, [workspace.id]);

  useEffect(() => {
    let active = true;
    void listLabels(workspace.id)
      .then((items) => {
        if (active) setLabels(items);
      })
      .catch(() => {
        if (active) setLabels([]);
      });
    return () => {
      active = false;
    };
  }, [workspace.id]);

  useEffect(() => {
    let active = true;
    void listAllMembers(workspace.id)
      .then((items) => {
        if (active) setMembers(items);
      })
      .catch(() => {
        if (active) setMembers([]);
      });
    return () => {
      active = false;
    };
  }, [workspace.id]);

  const hasFilters = Boolean(searchQuery.trim() || priorityFilter || dueFilter || assigneeFilter || labelFilter);
  const filteredIds = useMemo(() => new Set(filteredTasks?.map((task) => task.id) ?? []), [filteredTasks]);

  const visibleTasks = useMemo(() => {
    let list = hasFilters && filteredTasks ? boardTasks.filter((task) => filteredIds.has(task.id)) : boardTasks;
    if (myTasksOnly) {
      list = list.filter((t) => t.assigneeIds && t.assigneeIds.includes(user.id));
    }
    return list;
  }, [hasFilters, filteredTasks, boardTasks, filteredIds, myTasksOnly, user.id]);

  const completedCount = boardTasks.filter((task) => task.status === 'DONE').length;
  const completionPercent = boardTasks.length ? Math.round((completedCount / boardTasks.length) * 100) : 0;
  const draftKey = useCallback((taskId: string) => taskDraftKey(user.id, workspace.id, taskId), [user.id, workspace.id]);

  const [nodes, setNodes, onNodesChange] = useNodesState<CanvasNode>([]);
  const [edges, setEdges, onEdgesChange] = useEdgesState<CanvasEdge>([]);
  const [selectedEdgeId, setSelectedEdgeId] = useState<string | null>(null);
  const { available: historyAvailable, remember, endGroup, clear: clearHistory, step: stepHistory } = useCanvasHistory();
  const dragStart = useRef<CanvasFrame | null>(null);
  const resetHistory = useCallback(() => {
    dragStart.current = null;
    clearHistory();
  }, [clearHistory]);
  const canvas = useCanvasSync(workspace.id, user.id, nodes, edges, setNodes, setEdges, canEdit, resetHistory);
  const canUseCanvasHistory = canEdit && !canvas.loading && canvas.error !== 'conflict' && canvas.error !== 'load';
  const changeCanvasHistory = useCallback((action: 'undo' | 'redo') => {
    if (!canUseCanvasHistory || dragStart.current) return;
    const frame = stepHistory(action, { nodes, edges });
    if (!frame) return;
    setNodes(frame.nodes);
    setEdges(frame.edges);
    setSelectedEdgeId(null);
  }, [canUseCanvasHistory, stepHistory, nodes, edges, setNodes, setEdges]);

  const handleCanvasNodesChange = useCallback((changes: NodeChange<CanvasNode>[]) => {
    if (canUseCanvasHistory && !dragStart.current && changes.some((change) => {
      if (change.type !== 'position' || !change.position || change.dragging) return false;
      const previous = nodes.find((node) => node.id === change.id)?.position;
      return previous && (previous.x !== change.position.x || previous.y !== change.position.y);
    })) remember({ nodes, edges });
    onNodesChange(changes);
  }, [canUseCanvasHistory, edges, nodes, onNodesChange, remember]);

  useEffect(() => {
    if (activeView !== 'canvas' || !canUseCanvasHistory) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || !(event.ctrlKey || event.metaKey) || event.altKey) return;
      if (event.target instanceof HTMLElement && event.target.closest('input, textarea, select, [contenteditable="true"]')) return;
      if (document.querySelector('dialog[open]')) return;
      const key = event.key.toLowerCase();
      if (key !== 'z' && key !== 'y') return;
      event.preventDefault();
      changeCanvasHistory(key === 'y' || event.shiftKey ? 'redo' : 'undo');
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [activeView, canUseCanvasHistory, changeCanvasHistory]);

  const [trashError, setTrashError] = useState<string | null>(null);
  const [trashBusy, setTrashBusy] = useState(false);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [selectedTaskId, setSelectedTaskId] = useState<string | null>(null);
  const [mobilePanelOpen, setMobilePanelOpen] = useState(false);
  const [sidebarNotice, setSidebarNotice] = useState<string | null>(null);
  const [relationNotice, setRelationNotice] = useState<string | null>(null);
  const openedInitialTask = useRef<string | null>(null);
  useEffect(() => {
    if (!initialTaskId || openedInitialTask.current === initialTaskId) return;
    if (server.loading) return;
    const exists = server.tasks.some((task) => task.id === initialTaskId);
    const timer = window.setTimeout(() => {
      openedInitialTask.current = initialTaskId;
      if (exists) {
        setSelectedTaskId(initialTaskId);
        setActiveView('kanban');
        setMobilePanelOpen(true);
      } else {
        setSelectedTaskId(null);
        setSelectedId(null);
        setMobilePanelOpen(false);
        setSidebarNotice(t('taskNotFoundLink'));
      }
    }, 0);
    return () => window.clearTimeout(timer);
  }, [initialTaskId, server.loading, server.tasks, t]);

  // Milestone 4: Zero-reload state synchronization
  const { loading: canvasLoading, state: canvasState, refresh: refreshCanvas } = canvas;
  const reloadServer = server.reload;
  const pendingCanvasReloadRef = useRef(false);
  const taskReloadTimerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (taskReloadTimerRef.current) {
        window.clearTimeout(taskReloadTimerRef.current);
      }
    };
  }, []);

  useEffect(() => {
    if (!canvasLoading && canvasState === 'saved' && pendingCanvasReloadRef.current) {
      pendingCanvasReloadRef.current = false;
      void refreshCanvas();
    } else if (canvasState === 'error') {
      pendingCanvasReloadRef.current = false;
    }
  }, [canvasLoading, canvasState, refreshCanvas]);

  const handleTaskMutated = useCallback(
    (event: TaskMutatedEvent) => {
      if (event.workspaceId && event.workspaceId !== workspace.id) return;

      if (event.action === 'trashed' && event.taskId === selectedTaskId) {
        setSelectedTaskId(null);
        setMobilePanelOpen(false);
        setSidebarNotice('Công việc bạn đang xem đã được chuyển vào thùng rác bởi thành viên khác.');
        setDescriptionDraft(null);
        setBlockedReasonDraft(null);
        setChecklistDraft(null);
        setTaskDraftId(null);
        setTaskDraft('');
        window.sessionStorage.removeItem(draftKey(event.taskId));
      }

      if (taskReloadTimerRef.current) {
        window.clearTimeout(taskReloadTimerRef.current);
      }
      taskReloadTimerRef.current = window.setTimeout(() => {
        void reloadServer();
      }, 100);
    },
    [workspace.id, selectedTaskId, draftKey, reloadServer]
  );

  const refreshCanvasWhenReady = useCallback(() => {
    if (canvasLoading || canvasState === 'saving') {
      pendingCanvasReloadRef.current = true;
    } else {
      pendingCanvasReloadRef.current = false;
      void refreshCanvas();
    }
  }, [canvasLoading, canvasState, refreshCanvas]);

  const handleCanvasBumped = useCallback((event: CanvasBumpedEvent) => {
    if (event.workspaceId && event.workspaceId !== workspace.id) return;
    if (event.canvasVersion === canvas.version) return;
    refreshCanvasWhenReady();
  }, [workspace.id, canvas.version, refreshCanvasWhenReady]);

  const catchUpAfterReconnect = useCallback(() => {
    void reloadServer();
    loadLabels();
    refreshCanvasWhenReady();
  }, [reloadServer, loadLabels, refreshCanvasWhenReady]);

  useEffect(() => {
    window.addEventListener('online', catchUpAfterReconnect);
    return () => window.removeEventListener('online', catchUpAfterReconnect);
  }, [catchUpAfterReconnect]);

  const [lastCommentCreated, setLastCommentCreated] = useState<CommentCreatedEvent | null>(null);
  const [lastCommentUpdated, setLastCommentUpdated] = useState<CommentMutatedEvent | null>(null);
  const [lastCommentDeleted, setLastCommentDeleted] = useState<CommentMutatedEvent | null>(null);
  const [lastMentionNotify, setLastMentionNotify] = useState<MentionNotifyEvent | null>(null);
  const [lastAssignmentNotify, setLastAssignmentNotify] = useState<AssignmentNotifyEvent | null>(null);
  const [lastAttachmentChanged, setLastAttachmentChanged] = useState<AttachmentChangedEvent | null>(null);

  const { onlineMembers, sendSelectionChange } = useWorkspaceSocket({
    workspaceId: workspace.id,
    onTaskMutated: handleTaskMutated,
    onCanvasBumped: handleCanvasBumped,
    onWorkspaceRejoined: catchUpAfterReconnect,
    onCommentCreated: (event) => setLastCommentCreated(event),
    onCommentUpdated: (event) => setLastCommentUpdated(event),
    onCommentDeleted: (event) => setLastCommentDeleted(event),
    onMentionNotify: (event) => setLastMentionNotify(event),
    onAssignmentNotify: (event) => setLastAssignmentNotify(event),
    onAttachmentChanged: (event) => setLastAttachmentChanged(event),
    onLabelsChanged: () => {
      loadLabels();
      void reloadServer();
    },
    onInvitationUpdated: () => {
      void loadInvitations();
    },
    onAccessRevoked,
    onSessionRevoked,
    onRoleChanged,
  });
  const canvasRef = useRef<HTMLDivElement>(null);
  const isCompact = window.matchMedia('(max-width: 700px)').matches;
  const { fitView, screenToFlowPosition, setCenter, zoomIn, zoomOut } = useReactFlow<CanvasNode, CanvasEdge>();

  const remoteSelections = useMemo(() => {
    if (!showCursors) return [];
    return onlineMembers
      .filter(
        (member) =>
          member.userId !== user.id &&
          member.isOnline !== false &&
          Boolean(member.selection?.nodeId || member.selection?.taskId),
      )
      .map((member) => ({
        userId: member.userId,
        displayName: member.displayName || member.email,
        email: member.email,
        nodeId: member.selection?.nodeId ?? null,
        taskId: member.selection?.taskId ?? null,
      }));
  }, [onlineMembers, showCursors, user.id]);

  const nodesRef = useRef(nodes);

  useEffect(() => {
    nodesRef.current = nodes;
  }, [nodes]);

  const focusWorkspaceSearch = useCallback(() => {
    if (searchInputRef.current) searchInputRef.current.focus();
    else {
      requestedSearchFocus.current = true;
      setActiveView('kanban');
    }
  }, []);

  useEffect(() => {
    if (activeView === 'kanban' && requestedSearchFocus.current) {
      requestedSearchFocus.current = false;
      searchInputRef.current?.focus();
    }
  }, [activeView]);

  // Global hotkeys (N: new task, F / Cmd+K: search, Esc: close)
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      const activeEl = document.activeElement;
      const isInput = activeEl instanceof HTMLInputElement || activeEl instanceof HTMLTextAreaElement;

      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setIsCommandPaletteOpen((prev) => !prev);
        return;
      }
      if (e.key === 'Escape') {
        setIsCommandPaletteOpen(false);
        setIsWorkspaceSwitcherOpen(false);
        setIsWorkspaceHubOpen(false);
        setIsCreateWorkspaceModalOpen(false);
        setIsProfileMenuOpen(false);
        setIsNewTaskModalOpen(false);
        setMobilePanelOpen(false);
        setWorkspaceToDelete(null);
        setWorkspaceToLeave(null);
        return;
      }
      if (!isInput) {
        if (e.key.toLowerCase() === 'n' && canEdit) {
          e.preventDefault();
          setIsNewTaskModalOpen(true);
        } else if (e.key.toLowerCase() === 'f') {
          e.preventDefault();
          focusWorkspaceSearch();
        }
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [canEdit, focusWorkspaceSearch]);

  const selectedNode = nodes.find((node) => node.id === selectedId);
  const selectedEdge = edges.find((edge) => edge.id === selectedEdgeId);
  const detailTaskId = activeView === 'canvas' ? (selectedNode?.type === 'task' ? selectedNode.data.taskId : null) : selectedTaskId;
  const activeSelectionNodeId = activeView === 'canvas' ? selectedId : null;
  const activeSelectionTaskId = activeView === 'canvas' || activeView === 'kanban' ? detailTaskId : null;

  useEffect(() => {
    sendSelectionChange(
      activeSelectionNodeId || activeSelectionTaskId
        ? { nodeId: activeSelectionNodeId, taskId: activeSelectionTaskId }
        : null,
    );
  }, [activeSelectionNodeId, activeSelectionTaskId, sendSelectionChange]);
  const selectedTask = boardTasks.find((task) => task.id === detailTaskId);
  const selectedServerTask = server.tasks.find((task) => task.id === detailTaskId);
  const boardDraft = taskDraftId === selectedServerTask?.id ? taskDraft : selectedServerTask?.title ?? '';
  const selectedVersion = selectedServerTask?.version;

  const [copiedTaskId, setCopiedTaskId] = useState<string | null>(null);
  const isLinkCopied = Boolean(copiedTaskId && selectedTask && copiedTaskId === selectedTask.id);
  const copyTimerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (copyTimerRef.current) {
        window.clearTimeout(copyTimerRef.current);
      }
    };
  }, []);

  const handleCopyTaskLink = useCallback(() => {
    if (!selectedTask) return;
    const url = `${window.location.origin}${window.location.pathname}#/workspaces/${workspace.id}?task=${selectedTask.id}`;
    if (navigator.clipboard?.writeText) {
      void navigator.clipboard.writeText(url);
    } else {
      const el = document.createElement('textarea');
      el.value = url;
      document.body.appendChild(el);
      el.select();
      document.execCommand('copy');
      document.body.removeChild(el);
    }
    setCopiedTaskId(selectedTask.id);
    if (copyTimerRef.current) window.clearTimeout(copyTimerRef.current);
    copyTimerRef.current = window.setTimeout(() => setCopiedTaskId(null), 2000);
  }, [selectedTask, workspace.id]);

  const fetchTaskForLink = server.fetchForLink;
  const handleOpenTaskFromNotification = useCallback(
    async (targetWorkspaceId: string, targetTaskId: string) => {
      if (targetWorkspaceId === workspace.id) {
        setSidebarNotice(null);
        try { await fetchTaskForLink(targetTaskId); }
        catch (cause) {
          setSidebarNotice(t(cause instanceof ApiError && [403, 404].includes(cause.status) ? 'taskNotFoundLink' : 'loadFailed'));
          return;
        }
        setSelectedTaskId(targetTaskId);
        setMobilePanelOpen(true);
        const targetNode = nodes.find((n) => n.type === 'task' && n.data.taskId === targetTaskId);
        if (activeView === 'canvas' && targetNode && !targetNode.hidden) {
          setSelectedId(targetNode.id);
          setCenter(targetNode.position.x + 100, targetNode.position.y + 50, { zoom: 1, duration: 400 });
        } else {
          setActiveView('kanban');
        }
      } else {
        onWorkspaceChange(targetWorkspaceId, targetTaskId);
      }
    },
    [workspace.id, activeView, fetchTaskForLink, nodes, setCenter, onWorkspaceChange, t],
  );

  const refreshAfterTrash = async () => {
    await Promise.all([server.reload(), canvas.reload(true)]);
    setSelectedTaskId(null);
    setSelectedId(null);
    setMobilePanelOpen(false);
  };

  const trashSelected = async (type: 'task' | 'note') => {
    if (!canEdit || trashBusy) return;
    if (
      canvas.loading ||
      canvas.state !== 'saved' ||
      canvas.error ||
      server.savingId ||
      taskDraftId ||
      descriptionDraft ||
      blockedReasonDraft
    ) {
      setTrashError(t('trashBusy'));
      return;
    }
    setTrashBusy(true);
    setTrashError(null);
    try {
      if (type === 'task' && selectedServerTask) {
        await changeTaskTrash(workspace.id, selectedServerTask.id, selectedServerTask.version, true);
      } else if (type === 'note' && selectedNode?.type === 'sticky' && canvas.version) {
        await changeNoteTrash(workspace.id, selectedNode.id, canvas.version, true);
      } else {
        throw new Error('Selection unavailable');
      }
      await refreshAfterTrash();
    } catch {
      setTrashError(t('trashFailed'));
    } finally {
      setTrashBusy(false);
    }
  };

  const changeServerTask = server.change;
  useEffect(() => {
    if (
      !canEdit ||
      !selectedServerTask ||
      taskDraftId !== selectedServerTask.id ||
      !taskDraft.trim() ||
      taskDraft.trim() === selectedServerTask.title ||
      server.error ||
      server.savingId
    )
      return;
    const timer = window.setTimeout(() => {
      void changeServerTask(selectedServerTask.id, { title: taskDraft.trim() }).then((saved) => {
        if (saved) {
          window.sessionStorage.removeItem(draftKey(selectedServerTask.id));
          setTaskDraftId(null);
        }
      });
    }, 700);
    return () => window.clearTimeout(timer);
  }, [canEdit, selectedServerTask, selectedVersion, taskDraftId, taskDraft, server.error, server.savingId, changeServerTask, draftKey]);

  const blockedBy = useMemo(() => taskBlockers(boardTasks, nodes, edges), [boardTasks, nodes, edges]);
  const displayEdges = useMemo(
    () =>
      edges
        .filter(
          (edge) =>
            nodes.some((node) => node.id === edge.source && !node.hidden) &&
            nodes.some((node) => node.id === edge.target && !node.hidden)
        )
        .map((edge) => {
          const dependency = relationKind(edge, nodes) === 'dependency';
          const bottleneck = dependency && isBottleneckEdge(edge, nodes, boardTasks, now);
          return {
            ...edge,
            type: 'smoothstep',
            className: dependency ? (bottleneck ? 'relation-dependency relation-bottleneck' : 'relation-dependency') : 'relation-association',
            style: {
              stroke: bottleneck ? '#f43f5e' : dependency ? 'var(--accent)' : 'var(--subtle)',
              strokeWidth: bottleneck ? 2.8 : dependency ? 2.2 : 1.6,
              strokeDasharray: dependency ? (bottleneck ? '6 3' : undefined) : '5 5',
            },
            markerEnd: dependency
              ? {
                  type: MarkerType.ArrowClosed,
                  color: bottleneck ? '#f43f5e' : 'var(--accent)',
                  width: 24,
                  height: 24,
                }
              : undefined,
          };
        }),
    [edges, nodes, boardTasks, now]
  );

  const placedTaskIds = useMemo(
    () => new Set(nodes.filter((node): node is TaskCardNode => node.type === 'task' && !node.hidden).map((node) => node.data.taskId)),
    [nodes]
  );
  const unplacedTasks = boardTasks.filter((task) => !placedTaskIds.has(task.id));
  const normalizedSearch = searchQuery.trim().toLocaleLowerCase(locale);
  const noteSearchResults = normalizedSearch && searchKind !== 'tasks' && !canvas.loading && canvas.error !== 'load'
    ? nodes.filter((node): node is StickyNode => node.type === 'sticky' && node.data.text.toLocaleLowerCase(locale).includes(normalizedSearch))
    : [];

  useEffect(() => {
    if (isCompact && activeView === 'kanban') return;
    const timer = window.setTimeout(() => {
      const requested = requestedCanvasFocus.current;
      if (activeView === 'canvas' && requested) {
        requestedCanvasFocus.current = null;
        void setCenter(requested.position.x + 122, requested.position.y + 80, { zoom: isCompact ? 0.85 : 1, duration: 220 });
        return;
      }
      if (isCompact) {
        const first = nodesRef.current[0];
        if (first) void setCenter(first.position.x + 122, first.position.y + 80, { zoom: 0.85, duration: 200 });
      } else {
        void fitView({ padding: 0.18, maxZoom: 1, duration: 200 });
      }
    }, 260);
    return () => window.clearTimeout(timer);
  }, [activeView, fitView, isCompact, setCenter]);

  const nextPosition = useCallback(() => {
    const rect = canvasRef.current?.getBoundingClientRect();
    const x = rect ? rect.left + rect.width / 2 : window.innerWidth / 2;
    const y = rect ? rect.top + rect.height / 2 : window.innerHeight / 2;
    const center = screenToFlowPosition({ x, y });
    const offsets = [
      [0, 0],
      [300, 0],
      [0, 210],
      [-300, 0],
      [300, 210],
      [-300, 210],
      [0, -210],
      [300, -210],
      [-300, -210],
    ];
    for (const [dx, dy] of offsets) {
      const candidate = { x: center.x + dx, y: center.y + dy };
      if (
        nodes.every(
          (node) =>
            node.hidden ||
            Math.abs(node.position.x - candidate.x) >= 265 ||
            Math.abs(node.position.y - candidate.y) >= 185
        )
      ) {
        return candidate;
      }
    }
    return { x: center.x + nodes.length * 35, y: center.y + nodes.length * 35 };
  }, [nodes, screenToFlowPosition]);

  const addNote = useCallback(() => {
    if (!canEdit || canvas.loading || canvas.error) return;
    resetHistory();
    const id = crypto.randomUUID();
    const position = nextPosition();
    setNodes((current) => [...current, { id, type: 'sticky', position, data: { text: t('newNote'), color: 'yellow' } }]);
    void setCenter(position.x + 122, position.y + 80, { zoom: isCompact ? 0.85 : 1, duration: 300 });
    setSelectedId(id);
    setActiveView('canvas');
    setMobilePanelOpen(true);
  }, [canEdit, canvas.loading, canvas.error, isCompact, nextPosition, resetHistory, setCenter, setNodes, t]);

  const addFrame = useCallback(() => {
    if (!canEdit || canvas.loading || canvas.error) return;
    remember({ nodes, edges });
    const id = crypto.randomUUID();
    const center = nextPosition();
    const position = { x: center.x - 120, y: center.y - 80 };
    const frameNode: FrameBoxNode = {
      id,
      type: 'frame',
      position,
      zIndex: -1,
      style: { width: 620, height: 390 },
      data: { text: t('newFrameTitle'), color: 'blue', width: 620, height: 390 },
    };
    setNodes((current) => [frameNode, ...current]);
    if (activeView === 'canvas') {
      void setCenter(position.x + 310, position.y + 195, { zoom: isCompact ? 0.8 : 0.95, duration: 280 });
    } else {
      requestedCanvasFocus.current = frameNode;
      setActiveView('canvas');
    }
    setSelectedId(id);
    setSelectedEdgeId(null);
    setMobilePanelOpen(true);
  }, [activeView, canEdit, canvas.error, canvas.loading, edges, isCompact, nextPosition, nodes, remember, setCenter, setNodes, t]);

  const frameDragChildrenRef = useRef<{
    frameId: string;
    startPos: { x: number; y: number };
    childStarts: Map<string, { x: number; y: number }>;
  } | null>(null);

  const selectedCanvasNodes = useMemo(
    () => nodes.filter((node) => node.selected && !node.hidden),
    [nodes],
  );

  const alignSelectedCanvasNodes = useCallback(
    (axis: 'horizontal' | 'vertical') => {
      if (!canEdit || selectedCanvasNodes.length < 2) return;
      remember({ nodes, edges });
      const sorted = [...selectedCanvasNodes].sort((a, b) =>
        axis === 'horizontal' ? a.position.x - b.position.x : a.position.y - b.position.y,
      );
      const anchorX = Math.min(...sorted.map((n) => n.position.x));
      const anchorY = Math.min(...sorted.map((n) => n.position.y));
      const nextPositions = new Map<string, { x: number; y: number }>();
      let cursor = axis === 'horizontal' ? anchorX : anchorY;
      for (const item of sorted) {
        const w = item.type === 'frame' ? item.data.width : 246;
        const h = item.type === 'frame' ? item.data.height : item.type === 'task' ? 174 : 164;
        if (axis === 'horizontal') {
          nextPositions.set(item.id, { x: cursor, y: anchorY });
          cursor += w + 28;
        } else {
          nextPositions.set(item.id, { x: anchorX, y: cursor });
          cursor += h + 24;
        }
      }
      setNodes((current) =>
        current.map((node) => {
          const next = nextPositions.get(node.id);
          return next ? { ...node, position: next } : node;
        }),
      );
    },
    [canEdit, edges, nodes, remember, selectedCanvasNodes, setNodes],
  );

  const recolorSelectedNotes = useCallback(
    (color: NoteColor) => {
      if (!canEdit) return;
      const targetIds = new Set(
        selectedCanvasNodes.filter((n) => n.type === 'sticky').map((n) => n.id),
      );
      if (targetIds.size === 0) return;
      remember({ nodes, edges });
      setNodes((current) =>
        current.map((node) =>
          targetIds.has(node.id) && node.type === 'sticky'
            ? { ...node, data: { ...node.data, color } }
            : node,
        ),
      );
    },
    [canEdit, edges, nodes, remember, selectedCanvasNodes, setNodes],
  );

  const removeSelectedBatch = useCallback(async () => {
    if (!canEdit || selectedCanvasNodes.length === 0 || trashBusy) return;
    const stickyIds = selectedCanvasNodes.filter((n) => n.type === 'sticky').map((n) => n.id);
    const frameIds = new Set(selectedCanvasNodes.filter((n) => n.type === 'frame').map((n) => n.id));
    const taskNodeIds = new Set(selectedCanvasNodes.filter((n) => n.type === 'task').map((n) => n.id));

    if (stickyIds.length > 0) {
      if (canvas.loading || canvas.state !== 'saved' || canvas.error || !canvas.version) {
        setTrashError(t('trashBusy'));
        return;
      }
      setTrashBusy(true);
      setTrashError(null);
      try {
        let ver = canvas.version;
        for (const noteId of stickyIds) {
          await changeNoteTrash(workspace.id, noteId, ver, true);
          ver = (BigInt(ver) + 1n).toString();
        }
        await canvas.reload(true);
      } catch {
        setTrashError(t('trashFailed'));
        await canvas.reload(true);
      } finally {
        setTrashBusy(false);
      }
    }

    if (frameIds.size > 0 || taskNodeIds.size > 0) {
      remember({ nodes, edges });
      setNodes((current) =>
        current
          .filter((node) => !frameIds.has(node.id))
          .map((node) => (taskNodeIds.has(node.id) ? { ...node, hidden: true, selected: false } : node)),
      );
    }
    setSelectedId(null);
  }, [canEdit, canvas, edges, nodes, remember, selectedCanvasNodes, setNodes, t, trashBusy, workspace.id]);

  const handleExportPng = useCallback(() => {
    exportCanvasToPng({
      nodes,
      edges,
      tasks: boardTasks,
      labels,
      workspaceName: workspace.name,
      theme,
      now,
    });
    setSidebarNotice(t('exportPngSuccess'));
  }, [boardTasks, edges, labels, nodes, now, t, theme, workspace.name]);

  const handleExportCsv = useCallback(() => {
    exportTasksToCsv({
      tasks: boardTasks,
      members,
      labels,
      workspaceName: workspace.name,
      locale,
    });
  }, [boardTasks, labels, locale, members, workspace.name]);

  const addTaskNode = useCallback(
    (taskId: string) => {
      if (!canEdit || canvas.loading || canvas.error) return;
      resetHistory();
      const hiddenNode = nodes.find((node) => node.type === 'task' && node.data.taskId === taskId && node.hidden);
      const id = hiddenNode?.id ?? crypto.randomUUID();
      const position = nextPosition();
      const placedNode: TaskCardNode = { id, type: 'task', position, data: { taskId } };
      setNodes((current) =>
        hiddenNode
          ? current.map((node) => (node.id === hiddenNode.id ? { ...node, hidden: false, position } : node))
          : [...current, placedNode]
      );
      if (activeView === 'canvas') {
        void setCenter(position.x + 123, position.y + 72, { zoom: isCompact ? 0.85 : 1, duration: 300 });
      } else {
        requestedCanvasFocus.current = placedNode;
        setActiveView('canvas');
      }
      setSelectedId(id);
      setSelectedEdgeId(null);
      setMobilePanelOpen(true);
    },
    [activeView, canEdit, canvas.loading, canvas.error, isCompact, nextPosition, nodes, resetHistory, setCenter, setNodes]
  );

  const openTaskOnCanvas = useCallback(
    (taskId: string) => {
      const existing = nodes.find(
        (node): node is TaskCardNode => node.type === 'task' && !node.hidden && node.data.taskId === taskId,
      );
      if (existing) {
        setSelectedId(existing.id);
        setSelectedEdgeId(null);
        setMobilePanelOpen(true);
        if (activeView === 'canvas') {
          void setCenter(existing.position.x + 123, existing.position.y + 72, {
            zoom: isCompact ? 0.85 : 1,
            duration: 240,
          });
        } else {
          requestedCanvasFocus.current = existing;
          setActiveView('canvas');
        }
        return;
      }
      addTaskNode(taskId);
    },
    [activeView, addTaskNode, isCompact, nodes, setCenter],
  );

  const addTask = useCallback(async () => {
    if (!canEdit) return;
    const created = await server.create('TODO', t('newTask'));
    if (created) addTaskNode(created.id);
  }, [canEdit, server, addTaskNode, t]);

  const openCanvasHistory = useCallback(async () => {
    if (workspace.role !== 'owner') return;
    setIsHistoryOpen(true);
    setHistoryLoading(true);
    setHistoryError(null);
    try {
      const res = await listCanvasHistory(workspace.id);
      setHistoryItems(res.items);
    } catch {
      setHistoryError(t('canvasHistoryError'));
    } finally {
      setHistoryLoading(false);
    }
  }, [workspace.id, workspace.role, t]);

  const handleRestoreSnapshot = useCallback(async (snapshotId: string) => {
    if (workspace.role !== 'owner' || historyRestoringId) return;
    setHistoryRestoringId(snapshotId);
    setHistoryError(null);
    try {
      const restored = await restoreCanvasHistory(workspace.id, snapshotId, canvas.version);
      resetHistory();
      canvas.applyServerSnapshot(restored);
      setIsHistoryOpen(false);
    } catch {
      setHistoryError(t('canvasHistoryError'));
      void canvas.refresh();
    } finally {
      setHistoryRestoringId(null);
    }
  }, [workspace.id, workspace.role, historyRestoringId, canvas, resetHistory, t]);

  const convertNote = async () => {
    if (!canEdit || selectedNode?.type !== 'sticky' || selectedNode.data.taskId || canvas.loading || canvas.error || canvas.state !== 'saved' || !canvas.version || server.savingId || convertingNote) return;
    const nodeId = crypto.randomUUID();
    const title =
      selectedNode.data.text
        .split(/\r?\n/)
        .map((line) => line.trim())
        .find(Boolean)
        ?.slice(0, 100) || t('newTask');
    const offsets = [
      [300, 0],
      [300, 210],
      [0, 210],
      [-300, 0],
      [0, -210],
    ];
    const position =
      offsets
        .map(([dx, dy]) => ({ x: selectedNode.position.x + dx, y: selectedNode.position.y + dy }))
        .find((candidate) =>
          nodes.every(
            (node) =>
              node.hidden ||
              Math.abs(node.position.x - candidate.x) >= 265 ||
              Math.abs(node.position.y - candidate.y) >= 185
          )
        ) ?? nextPosition();
    setConvertingNote(true);
    try {
      const result = await promoteNoteToTask(workspace.id, selectedNode.id, {
        version: canvas.version,
        title,
        taskNodeId: nodeId,
        x: Number(position.x.toFixed(2)),
        y: Number(position.y.toFixed(2)),
      });
      resetHistory();
      server.upsertTask(result.task);
      canvas.applyServerSnapshot(result.snapshot);
      setSelectedId(result.taskNodeId);
      void setCenter(position.x + 123, position.y + 72, { zoom: isCompact ? 0.85 : 1, duration: 300 });
    } catch (cause) {
      if (cause instanceof ApiError && cause.status === 409) {
        void canvas.refresh();
      }
      setSidebarNotice(t('saveFailed'));
    } finally {
      setConvertingNote(false);
    }
  };

  const [pendingDoneTask, setPendingDoneTask] = useState<{ id: string; blockers: Task[] } | null>(null);

  const moveTask = useCallback(
    (id: string, status: TaskStatus, orderedColumnIds?: string[]) => {
      if (!canEdit) return;
      if (status === 'DONE') {
        const current = server.tasks.find((task) => task.id === id);
        if (current?.status !== 'done') {
          const blockers = blockedBy.get(id);
          if (blockers && blockers.length > 0) {
            setPendingDoneTask({ id, blockers });
            return;
          }
          setBlockedReasonDraft(null);
        }
      }
      void server.move(id, status, orderedColumnIds);
    },
    [canEdit, blockedBy, server, setPendingDoneTask]
  );

  const removeSelected = useCallback(() => {
    if (!canEdit || !selectedId) return;
    const node = nodes.find((item) => item.id === selectedId);
    if (node?.type === 'task') {
      remember({ nodes, edges });
      setNodes((current) => current.map((item) => (item.id === selectedId ? { ...item, hidden: true } : item)));
      setSelectedId(null);
      setMobilePanelOpen(false);
    }
  }, [canEdit, edges, nodes, remember, selectedId, setNodes]);

  const updateNote = (patch: Partial<StickyNode['data']>) => {
    if (!canEdit || selectedNode?.type !== 'sticky') return;
    if (patch.text === selectedNode.data.text || patch.color === selectedNode.data.color) return;
    remember({ nodes, edges }, patch.text !== undefined ? selectedNode.id : undefined);
    setNodes((current) =>
      current.map((node) => (node.id === selectedId && node.type === 'sticky' ? { ...node, data: { ...node.data, ...patch } } : node))
    );
  };

  const handleResizeFrame = useCallback(
    (
      frameId: string,
      bounds: { x: number; y: number; width: number; height: number },
      phase: 'start' | 'move' | 'end',
    ) => {
      if (!canEdit) return;
      if (phase === 'start') {
        if (canUseCanvasHistory) remember({ nodes, edges });
        return;
      }
      const nextWidth = Math.min(4000, Math.max(160, Math.round(bounds.width)));
      const nextHeight = Math.min(4000, Math.max(120, Math.round(bounds.height)));
      const nextX = Number(bounds.x.toFixed(2));
      const nextY = Number(bounds.y.toFixed(2));
      setNodes((current) =>
        current.map((node) =>
          node.id === frameId && node.type === 'frame'
            ? {
                ...node,
                position: { x: nextX, y: nextY },
                style: { ...node.style, width: nextWidth, height: nextHeight },
                data: { ...node.data, width: nextWidth, height: nextHeight },
              }
            : node,
        ),
      );
    },
    [canEdit, canUseCanvasHistory, edges, nodes, remember, setNodes],
  );

  const updateFrame = (patch: Partial<FrameBoxNode['data']>) => {
    if (!canEdit || selectedNode?.type !== 'frame') return;
    remember({ nodes, edges }, patch.text !== undefined ? selectedNode.id : undefined);
    setNodes((current) =>
      current.map((node) => {
        if (node.id !== selectedId || node.type !== 'frame') return node;
        const nextWidth = patch.width !== undefined ? Math.min(4000, Math.max(160, Math.round(patch.width))) : node.data.width;
        const nextHeight = patch.height !== undefined ? Math.min(4000, Math.max(120, Math.round(patch.height))) : node.data.height;
        return {
          ...node,
          style: { ...node.style, width: nextWidth, height: nextHeight },
          data: {
            ...node.data,
            ...patch,
            width: nextWidth,
            height: nextHeight,
          },
        };
      }),
    );
  };

  const deleteSelectedFrame = () => {
    if (!canEdit || selectedNode?.type !== 'frame') return;
    remember({ nodes, edges });
    setNodes((current) => current.filter((node) => node.id !== selectedNode.id));
    setSelectedId(null);
    setMobilePanelOpen(false);
  };

  const updateTask = (patch: Partial<Omit<Task, 'id'>>) => {
    if (!selectedTask) return;
    if (canEdit && patch.status) {
      if (patch.status === 'DONE') {
        const blockers = blockedBy.get(selectedTask.id);
        if (blockers && blockers.length > 0) {
          setPendingDoneTask({ id: selectedTask.id, blockers });
          return;
        }
        setBlockedReasonDraft(null);
      }
      void server.move(selectedTask.id, patch.status);
    }
  };

  const retrySelectedTaskSave = async () => {
    if (!selectedTask || !canEdit || server.savingId) return;
    const taskId = selectedTask.id;
    server.clearError();
    if (taskDraftId === taskId && taskDraft.trim() && taskDraft.trim() !== selectedServerTask?.title) {
      if (!(await server.change(taskId, { title: taskDraft.trim() }))) return;
      window.sessionStorage.removeItem(draftKey(taskId));
      setTaskDraftId(null);
    }
    if (descriptionDraft?.taskId === taskId) {
      if (!(await server.change(taskId, { description: descriptionDraft.value.trim() || null }))) return;
      setDescriptionDraft((current) => current?.taskId === taskId && current.value === descriptionDraft.value ? null : current);
    }
    if (blockedReasonDraft?.taskId === taskId) {
      if (!(await server.change(taskId, { blockedReason: blockedReasonDraft.value.trim() || null }))) return;
      setBlockedReasonDraft((current) => current?.taskId === taskId && current.value === blockedReasonDraft.value ? null : current);
    }
  };

  const onConnect = useCallback(
    (connection: Connection) => {
      if (!canEdit || canvas.error || canvas.loading) return;
      const { source, target } = connection;
      if (!source || !target || source === target) {
        setRelationNotice(t('invalidRelation'));
        return;
      }
      const kind = relationKind({ source, target }, nodes);
      if (
        edges.some(
          (edge) =>
            (edge.source === source && edge.target === target) ||
            (kind === 'association' && edge.source === target && edge.target === source)
        )
      ) {
        setRelationNotice(t('duplicateRelation'));
        return;
      }
      if (kind === 'dependency' && wouldCreateDependencyCycle(source, target, nodes, edges)) {
        setRelationNotice(t('cycleRelation'));
        return;
      }
      remember({ nodes, edges });
      setEdges((current) => addEdge({ ...connection, id: crypto.randomUUID(), type: 'smoothstep', data: { kind } }, current));
      setRelationNotice(null);
    },
    [canEdit, canvas.error, canvas.loading, edges, nodes, remember, setEdges, t]
  );

  const nodeLabel = (nodeId: string) => {
    const node = nodes.find((item) => item.id === nodeId);
    if (node?.type === 'task') return boardTasks.find((task) => task.id === node.data.taskId)?.title ?? t('missingTask');
    return node?.type === 'sticky' ? node.data.text.split(/\r?\n/)[0] : '';
  };

  // ================= WORKSPACE MANAGEMENT ACTIONS =================
  const ownedWorkspaces = useMemo(() => workspaces.filter((w) => w.role === 'owner'), [workspaces]);
  const joinedWorkspaces = useMemo(() => workspaces.filter((w) => w.role !== 'owner'), [workspaces]);

  const filteredHubWorkspaces = useMemo(() => {
    let list = workspaces;
    if (workspaceHubTab === 'owned') list = ownedWorkspaces;
    else if (workspaceHubTab === 'joined') list = joinedWorkspaces;

    if (wsFilterQuery.trim()) {
      const q = wsFilterQuery.toLowerCase();
      list = list.filter((w) => w.name.toLowerCase().includes(q) || (w.description && w.description.toLowerCase().includes(q)));
    }
    return list;
  }, [workspaces, workspaceHubTab, ownedWorkspaces, joinedWorkspaces, wsFilterQuery]);

  const handleCreateWorkspace = async (e: React.FormEvent) => {
    e.preventDefault();
    const name = createWsName.trim();
    if (!name) return;
    setIsCreatingWs(true);
    setCreateWsError('');
    try {
      const created = await api<Workspace>('/workspaces', {
        method: 'POST',
        body: JSON.stringify({
          name,
          description: createWsDesc.trim() || undefined,
          template: createWsTemplate,
          locale,
        }),
      });
      setCreateWsName('');
      setCreateWsDesc('');
      setCreateWsTemplate('blank');
      setIsCreateWorkspaceModalOpen(false);
      if (onWorkspacesRefresh) await onWorkspacesRefresh();
      onWorkspaceChange(created.id);
      setHubMessage({ type: 'success', text: `Đã tạo không gian "${created.name}" thành công!` });
    } catch {
      setCreateWsError('Không thể tạo không gian làm việc. Vui lòng thử lại.');
    } finally {
      setIsCreatingWs(false);
    }
  };

  const handleSaveWorkspaceEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingWorkspace || !editingWorkspace.name.trim()) return;
    setHubActionBusy(true);
    try {
      await api(`/workspaces/${editingWorkspace.id}`, {
        method: 'PATCH',
        body: JSON.stringify({
          name: editingWorkspace.name.trim(),
          description: editingWorkspace.description.trim() || undefined,
        }),
      });
      setEditingWorkspace(null);
      if (onWorkspacesRefresh) await onWorkspacesRefresh();
      setHubMessage({ type: 'success', text: 'Cập nhật thông tin không gian thành công!' });
    } catch {
      setHubMessage({ type: 'error', text: 'Lỗi khi cập nhật không gian làm việc.' });
    } finally {
      setHubActionBusy(false);
    }
  };

  const handleDeleteWorkspace = async () => {
    if (!workspaceToDelete) return;
    setHubActionBusy(true);
    try {
      await api(`/workspaces/${workspaceToDelete.id}`, { method: 'DELETE' });
      setWorkspaceToDelete(null);
      if (onWorkspacesRefresh) await onWorkspacesRefresh();
      setHubMessage({ type: 'success', text: 'Đã xóa không gian làm việc thành công.' });
    } catch {
      setHubMessage({ type: 'error', text: 'Lỗi khi xóa không gian làm việc.' });
    } finally {
      setHubActionBusy(false);
    }
  };

  const handleLeaveWorkspace = async () => {
    if (!workspaceToLeave) return;
    setHubActionBusy(true);
    try {
      await api(`/workspaces/${workspaceToLeave.id}/leave`, { method: 'DELETE' });
      setWorkspaceToLeave(null);
      if (onWorkspacesRefresh) await onWorkspacesRefresh();
      setHubMessage({ type: 'success', text: 'Đã rời khỏi không gian làm việc.' });
    } catch {
      setHubMessage({ type: 'error', text: 'Không thể rời không gian làm việc.' });
    } finally {
      setHubActionBusy(false);
    }
  };

  const handleAcceptInvitation = async (invitationId: string) => {
    try {
      await api(`/invitations/${invitationId}/accept`, { method: 'POST' });
      await loadInvitations();
      if (onWorkspacesRefresh) await onWorkspacesRefresh();
      setHubMessage({ type: 'success', text: 'Đã chấp nhận lời mời tham gia!' });
    } catch {
      setHubMessage({ type: 'error', text: 'Không thể chấp nhận lời mời.' });
    }
  };

  const handleDeclineInvitation = async (invitationId: string) => {
    try {
      await api(`/invitations/${invitationId}/decline`, { method: 'POST' });
      await loadInvitations();
      setHubMessage({ type: 'success', text: 'Đã từ chối lời mời.' });
    } catch {
      setHubMessage({ type: 'error', text: 'Lỗi xử lý lời mời.' });
    }
  };



  return (
    <TaskContext.Provider value={{ tasks: boardTasks, labels, blockedBy, now, canEdit, remoteSelections, onResizeFrame: handleResizeFrame }}>
      <div className={`workspace-shell ${activeView === 'kanban' ? 'is-kanban' : ''} ${isSidebarCollapsed ? 'sidebar-collapsed' : ''} bg-surface font-sans text-on-surface antialiased min-h-screen flex overflow-x-hidden selection:bg-primary/30 selection:text-primary`}>
        {mobileNavOpen && <button type="button" aria-label="Đóng điều hướng" className="fixed inset-0 z-40 bg-black/60 md:hidden" onClick={() => setMobileNavOpen(false)} />}
        <aside className={`workspace-sidebar fixed left-0 top-0 z-50 flex h-[100dvh] ${isSidebarCollapsed ? 'w-[68px] px-2.5 py-5' : 'w-[240px] px-4 py-6'} flex-col border-r border-outline-variant/40 bg-surface-container-low transition-all duration-300 md:translate-x-0 ${mobileNavOpen ? 'translate-x-0 !w-[240px] !px-4 !py-6' : '-translate-x-full'}`}>
          {!isSidebarCollapsed ? (
            <>
              {/* Header with Brand & Collapse Button */}
              <div className="mb-6 flex items-center justify-between gap-2">
                <button type="button" onClick={onDashboard} className="flex items-center gap-2.5 text-left min-w-0 group" aria-label={t('navBackOverview')}>
                  <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-primary text-on-primary group-hover:scale-105 transition-transform shadow-sm">
                    <LayoutGrid size={20} />
                  </span>
                  <strong className="text-base font-bold whitespace-nowrap text-on-surface">CollabCanvas</strong>
                </button>
                <button
                  type="button"
                  onClick={toggleSidebar}
                  className="hidden md:flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-on-surface-variant hover:bg-surface-container hover:text-primary transition-colors"
                  title="Thu gọn thanh điều hướng (Ctrl+B)"
                  aria-label="Thu gọn thanh điều hướng"
                >
                  <PanelLeftClose size={18} />
                </button>
              </div>

              {/* Back to Overview */}
              <button type="button" onClick={onDashboard} className="mb-5 flex items-center gap-2 rounded-lg px-3 py-2 text-xs font-semibold text-on-surface-variant hover:bg-surface-container hover:text-primary transition-colors" aria-label={t('dashboardTitle')}>
                <ArrowLeft size={16} />{t('navBackOverview')}
              </button>

              {/* Current Workspace Info */}
              <div className="mb-5 border-t border-outline-variant/40 px-3 pt-5">
                <p className="mb-2 text-[10px] font-bold uppercase tracking-widest text-on-surface-variant">{t('navCurrentWorkspace')}</p>
                <h2 className="truncate text-sm font-bold text-on-surface" title={workspace.name}>{workspace.name}</h2>
                <span className="mt-2 inline-flex rounded-md bg-primary/10 px-2 py-1 text-[10px] font-semibold text-primary">{t(workspace.role)}</span>
              </div>

              {/* Navigation Items */}
              <nav className="primary-nav flex flex-col gap-1" aria-label={t('navWorkspaceNavigation')} onClick={() => setMobileNavOpen(false)}>
                {([
                  { id: 'kanban', label: t('tasksTitle'), icon: LayoutGrid },
                  { id: 'canvas', label: t('canvas'), icon: StickyNote },
                  { id: 'analytics', label: t('analytics'), icon: BarChart3 },
                  { id: 'activity', label: t('activity'), icon: History },
                  { id: 'trash', label: t('trash'), icon: Trash2 },
                ] as const).map(({ id, label, icon: Icon }) => (
                  <button key={id} type="button" aria-label={label} aria-current={activeView === id ? 'page' : undefined}
                    onClick={() => { setActiveView(id); setMobilePanelOpen(false); }}
                    className={`workspace-nav-item flex items-center gap-3 rounded-xl px-4 py-3 text-left text-sm font-semibold transition-colors ${activeView === id ? 'bg-primary/10 text-primary font-bold' : 'text-on-surface-variant hover:bg-surface-container hover:text-on-surface'}`}>
                    <Icon size={18} className="shrink-0" /><span>{label}</span>
                  </button>
                ))}
              </nav>

              {/* Account / User footer */}
              <button type="button" onClick={onAccount} className="mt-auto flex items-center gap-3 rounded-xl border-t border-outline-variant/40 pt-5 text-left hover:bg-surface-container/60 p-2 transition-colors" aria-label={t('navAccount')}>
                <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-primary/15 text-xs font-bold text-primary">{(user.displayName || user.email).slice(0,2).toUpperCase()}</span>
                <span className="min-w-0"><strong className="block truncate text-xs">{user.displayName || user.email}</strong><span className="mt-1 block truncate text-[11px] text-on-surface-variant">{t('navAccount')}</span></span>
              </button>
            </>
          ) : (
            <>
              {/* Collapsed Header: Mini Logo + Expand button */}
              <div className="mb-4 flex flex-col items-center gap-2">
                <button
                  type="button"
                  onClick={onDashboard}
                  className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-primary text-on-primary hover:scale-105 transition-transform shadow-sm"
                  title="CollabCanvas - Về tổng quan (Dashboard)"
                  aria-label="Về tổng quan"
                >
                  <LayoutGrid size={22} />
                </button>
                <button
                  type="button"
                  onClick={toggleSidebar}
                  className="hidden md:flex h-8 w-8 items-center justify-center rounded-lg text-on-surface-variant hover:bg-surface-container hover:text-primary transition-colors"
                  title="Mở rộng thanh điều hướng (Ctrl+B)"
                  aria-label="Mở rộng thanh điều hướng"
                >
                  <PanelLeftOpen size={18} />
                </button>
              </div>

              {/* Divider / Mini workspace indicator */}
              <div
                className="mb-4 w-7 border-t border-outline-variant/40 mx-auto"
                title={`${workspace.name} (${t(workspace.role)})`}
              />

              {/* Collapsed Nav Items (Centered Icons with Tooltips) */}
              <nav className="primary-nav flex flex-col items-center gap-2" aria-label={t('navWorkspaceNavigation')} onClick={() => setMobileNavOpen(false)}>
                {([
                  { id: 'kanban', label: t('tasksTitle'), icon: LayoutGrid },
                  { id: 'canvas', label: t('canvas'), icon: StickyNote },
                  { id: 'analytics', label: t('analytics'), icon: BarChart3 },
                  { id: 'activity', label: t('activity'), icon: History },
                  { id: 'trash', label: t('trash'), icon: Trash2 },
                ] as const).map(({ id, label, icon: Icon }) => (
                  <button
                    key={id}
                    type="button"
                    aria-label={label}
                    title={label}
                    aria-current={activeView === id ? 'page' : undefined}
                    onClick={() => { setActiveView(id); setMobilePanelOpen(false); }}
                    className={`flex h-10 w-10 items-center justify-center rounded-xl transition-all relative group ${
                      activeView === id
                        ? 'bg-primary/15 text-primary border border-primary/30 shadow-sm'
                        : 'text-on-surface-variant hover:bg-surface-container hover:text-on-surface'
                    }`}
                  >
                    <Icon size={20} />
                  </button>
                ))}
              </nav>

              {/* Collapsed Account footer */}
              <button
                type="button"
                onClick={onAccount}
                className="mt-auto flex items-center justify-center rounded-xl border-t border-outline-variant/40 pt-4 hover:scale-105 transition-transform"
                title={`${user.displayName || user.email} - ${t('navAccount')}`}
                aria-label={t('navAccount')}
              >
                <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-primary/15 text-xs font-bold text-primary">
                  {(user.displayName || user.email).slice(0, 2).toUpperCase()}
                </span>
              </button>
            </>
          )}
        </aside>

        {/* ================= MAIN CONTENT WRAPPER ================= */}
        <div className="workspace-content pl-0 flex-1 flex flex-col min-w-0">
          {/* Top Global App Bar */}
          <header className="sticky top-0 z-40 h-14 bg-surface/85 backdrop-blur-xl border-b border-outline-variant/40 px-3 md:px-6 flex items-center gap-2.5 justify-between min-w-0 overflow-x-auto md:overflow-x-clip">
            {/* Mobile Nav Toggle */}
            <button type="button" aria-label="Mở điều hướng" className="md:hidden shrink-0 rounded-lg p-2 text-on-surface border border-outline-variant/40 hover:bg-surface-container" onClick={() => setMobileNavOpen(true)}>
              <Menu size={18} />
            </button>

            {/* Desktop Sidebar Expand Button (when collapsed) */}
            {isSidebarCollapsed && (
              <button
                type="button"
                onClick={toggleSidebar}
                className="hidden md:flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-outline-variant/40 bg-surface-container text-on-surface-variant hover:border-primary/50 hover:bg-surface-container-high hover:text-primary transition-all"
                title="Mở rộng thanh điều hướng (Ctrl+B)"
                aria-label="Mở rộng thanh điều hướng"
              >
                <PanelLeftOpen size={17} />
              </button>
            )}
            {/* Left: Interactive Workspace Switcher Popover & Breadcrumb */}
            <div className="workspace-header-context flex items-center gap-3 min-w-0">
              <div className="relative min-w-0">
                <button
                  type="button"
                  onClick={() => {
                    setIsWorkspaceSwitcherOpen((prev) => !prev);
                    setIsProfileMenuOpen(false);
                  }}
                  className="workspace-picker flex items-center gap-2 bg-surface-container px-3 py-1.5 rounded-xl border border-outline-variant/50 hover:border-primary/50 text-on-surface text-xs font-semibold hover:bg-surface-container-high transition-all"
                  title="Bấm để đổi hoặc quản lý không gian làm việc"
                >
                  <ShieldCheck size={15} className="text-primary shrink-0" />
                  <span className="workspace-picker-name max-w-[160px] truncate" title={workspace.name}>{workspace.name}</span>
                  {isWorkspaceSwitcherOpen ? (
                    <ChevronUp size={14} className="text-on-surface-variant shrink-0" />
                  ) : (
                    <ChevronDown size={14} className="text-on-surface-variant shrink-0" />
                  )}
                </button>

                {/* Workspace Switcher Popover */}
                {isWorkspaceSwitcherOpen && (
                  <div
                    popover="auto"
                    ref={showHeaderMenu}
                    data-align="left"
                    className="workspace-header-menu p-2.5 rounded-2xl bg-surface-container-high/95 backdrop-blur-xl border border-outline-variant/60 shadow-2xl flex-col gap-2 animate-in fade-in zoom-in-95 text-xs"
                    onToggle={(event) => {
                      if (event.newState === 'closed') setIsWorkspaceSwitcherOpen(false);
                    }}
                  >
                    <div className="flex items-center justify-between pb-1.5 border-b border-outline-variant/30 text-[11px] font-bold text-on-surface-variant">
                      <span>CHỌN KHÔNG GIAN LÀM VIỆC</span>
                      <span className="font-mono text-primary">{workspaces.length} tổng cộng</span>
                    </div>

                    {/* Quick filter inside switcher */}
                    <input
                      placeholder="Lọc tên không gian..."
                      value={wsFilterQuery}
                      onChange={(e) => setWsFilterQuery(e.target.value)}
                      className="w-full bg-surface-container border border-outline-variant/50 rounded-lg px-2.5 py-1.5 text-xs text-on-surface placeholder:text-on-surface-variant/60 focus:outline-none focus:border-primary"
                    />

                    <div className="flex flex-col gap-2 max-h-60 overflow-y-auto pr-1">
                      {/* Owned Section */}
                      {ownedWorkspaces.length > 0 && (
                        <div className="flex flex-col gap-1">
                          <span className="inline-flex items-center gap-1 text-[10px] font-bold text-primary tracking-wider uppercase px-1">
                            <Crown size={11} />
                            <span>Không gian bạn làm chủ ({ownedWorkspaces.length})</span>
                          </span>
                          {ownedWorkspaces
                            .filter((w) => !wsFilterQuery || w.name.toLowerCase().includes(wsFilterQuery.toLowerCase()))
                            .map((w) => (
                              <button
                                key={w.id}
                                type="button"
                                onClick={() => {
                                  onWorkspaceChange(w.id);
                                  setIsWorkspaceSwitcherOpen(false);
                                }}
                                className={`flex items-center justify-between p-2 rounded-xl text-left transition-all ${
                                  w.id === workspace.id
                                    ? 'bg-primary/12 text-primary font-bold border border-primary/35'
                                    : 'hover:bg-surface-container text-on-surface'
                                }`}
                              >
                                <div className="flex items-center gap-2 min-w-0">
                                  <div className="w-6 h-6 rounded-md bg-primary/15 flex items-center justify-center font-bold text-[10px] text-primary shrink-0">
                                    {w.name.slice(0, 1).toUpperCase()}
                                  </div>
                                  <span className="truncate">{w.name}</span>
                                </div>
                                {w.id === workspace.id && <Check size={14} className="text-primary shrink-0" />}
                              </button>
                            ))}
                        </div>
                      )}

                      {/* Joined Section */}
                      {joinedWorkspaces.length > 0 && (
                        <div className="flex flex-col gap-1 pt-1 border-t border-outline-variant/25">
                          <span className="inline-flex items-center gap-1 text-[10px] font-bold text-secondary tracking-wider uppercase px-1">
                            <Users size={11} />
                            <span>Không gian tham gia ({joinedWorkspaces.length})</span>
                          </span>
                          {joinedWorkspaces
                            .filter((w) => !wsFilterQuery || w.name.toLowerCase().includes(wsFilterQuery.toLowerCase()))
                            .map((w) => (
                              <button
                                key={w.id}
                                type="button"
                                onClick={() => {
                                  onWorkspaceChange(w.id);
                                  setIsWorkspaceSwitcherOpen(false);
                                }}
                                className={`flex items-center justify-between p-2 rounded-xl text-left transition-all ${
                                  w.id === workspace.id
                                    ? 'bg-secondary/12 text-secondary font-bold border border-secondary/35'
                                    : 'hover:bg-surface-container text-on-surface'
                                }`}
                              >
                                <div className="flex items-center gap-2 min-w-0">
                                  <div className="w-6 h-6 rounded-md bg-secondary/15 flex items-center justify-center font-bold text-[10px] text-secondary shrink-0">
                                    {w.name.slice(0, 1).toUpperCase()}
                                  </div>
                                  <span className="truncate">{w.name}</span>
                                </div>
                                <span className="text-[10px] px-1.5 py-0.5 rounded bg-surface-container border border-outline-variant/40 text-on-surface-variant font-mono">
                                  {w.role}
                                </span>
                              </button>
                            ))}
                        </div>
                      )}
                    </div>

                    <div className="pt-2 border-t border-outline-variant/30 flex flex-col gap-1">
                      <button
                        type="button"
                        onClick={() => {
                          setIsWorkspaceSwitcherOpen(false);
                          setIsCreateWorkspaceModalOpen(true);
                        }}
                        className="w-full py-1.5 px-2.5 rounded-lg bg-surface-container hover:bg-surface-container-highest text-primary font-bold text-left flex items-center gap-2 transition-colors"
                      >
                        <Plus size={15} />
                        <span>Tạo không gian làm việc mới</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setIsWorkspaceSwitcherOpen(false);
                          void loadInvitations();
                          setIsWorkspaceHubOpen(true);
                        }}
                        className="w-full py-1.5 px-2.5 rounded-lg text-on-surface-variant hover:text-on-surface hover:bg-surface-container text-left flex items-center gap-2 transition-colors"
                      >
                        <Settings size={14} />
                        <span>Quản lý tất cả không gian làm việc</span>
                      </button>
                    </div>
                  </div>
                )}
              </div>

              <span className="hidden items-center gap-2 text-xs text-on-surface-variant lg:flex whitespace-nowrap" aria-hidden="true">
                <span className="opacity-40">/</span>
                <span className="font-medium">
                  {t(
                    activeView === 'kanban'
                      ? 'tasksTitle'
                      : activeView === 'canvas'
                      ? 'canvas'
                      : activeView === 'analytics'
                      ? 'analytics'
                      : activeView === 'activity'
                      ? 'activity'
                      : 'trash',
                  )}
                </span>
              </span>
            </div>

            {/* Right: Sync Status, Theme, Language & User Profile Avatar Menu */}
            <div className="workspace-header-actions flex items-center gap-2 shrink-0">
              <button
                type="button"
                aria-label={t('commandPaletteOpen')}
                title={t('commandPaletteOpen')}
                onClick={() => setIsCommandPaletteOpen(true)}
                className="hidden sm:inline-flex h-8 shrink-0 items-center gap-1.5 rounded-xl border border-outline-variant/50 bg-surface-container px-2.5 text-xs font-semibold text-on-surface-variant hover:text-primary hover:border-primary/40 transition-colors cursor-pointer"
              >
                <Command size={13} aria-hidden="true" />
                <span className="font-mono text-[10px]">Ctrl+K</span>
              </button>
              {activeView !== 'kanban' && (
                <button type="button" aria-label={t('workspaceSearchLabel')} title={t('workspaceSearchLabel')} onClick={focusWorkspaceSearch} className="grid size-8 shrink-0 place-items-center rounded-xl border border-outline-variant/50 bg-surface-container text-on-surface-variant hover:text-primary hover:border-primary/40 transition-colors">
                  <Search size={15} aria-hidden="true" />
                </button>
              )}
              {(activeView === 'kanban' || activeView === 'canvas') && (() => {
                const isSyncSaving = activeView === 'kanban' ? Boolean(server.savingId) : canvas.state === 'saving';
                const isSyncError = activeView === 'kanban' ? Boolean(server.error) : Boolean(canvas.error);
                const syncLabel = activeView === 'kanban'
                  ? server.loading ? t('loading') : server.savingId ? t('saving') : server.error ? t(server.error === 'load' ? 'loadFailed' : 'saveFailed') : t('serverSaved')
                  : canvas.loading ? t('loading') : canvas.state === 'saving' ? t('saving') : canvas.error ? t(canvas.error === 'load' ? 'loadFailed' : 'saveFailed') : t('serverSaved');
                return (
                  <div
                    className="workspace-sync flex items-center gap-2 bg-surface-container px-2.5 py-1.5 rounded-xl border border-outline-variant/40 text-xs text-on-surface-variant shrink-0 whitespace-nowrap"
                    title={syncLabel}
                  >
                    <span className="relative flex h-2 w-2 shrink-0">
                      {isSyncSaving && <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-amber-400 opacity-75" />}
                      <span className={`relative inline-flex rounded-full h-2 w-2 ${isSyncError ? 'bg-rose-500' : isSyncSaving ? 'bg-amber-400' : 'bg-emerald-500'}`} />
                    </span>
                    <span className="hidden xl:inline font-medium text-on-surface-variant whitespace-nowrap" role="status">
                      {syncLabel}
                    </span>
                  </div>
                );
              })()}

              {/* Language Switch */}
              <div className="flex items-center bg-surface-container p-0.5 rounded-xl border border-outline-variant/50 text-[11px] font-bold shrink-0">
                <button
                  type="button"
                  className={`px-2 py-1 rounded-lg transition-all ${locale === 'vi' ? 'bg-primary text-on-primary shadow-xs' : 'text-on-surface-variant hover:text-on-surface'}`}
                  onClick={() => setLocale('vi')}
                >
                  VI
                </button>
                <button
                  type="button"
                  className={`px-2 py-1 rounded-lg transition-all ${locale === 'en' ? 'bg-primary text-on-primary shadow-xs' : 'text-on-surface-variant hover:text-on-surface'}`}
                  onClick={() => setLocale('en')}
                >
                  EN
                </button>
              </div>

              {/* Theme Toggle */}
              <button
                type="button"
                className="w-8 h-8 shrink-0 rounded-xl bg-surface-container border border-outline-variant/50 flex items-center justify-center text-on-surface-variant hover:text-primary hover:border-primary/40 transition-all"
                title={theme === 'light' ? 'Bật Dark Mode' : 'Bật Light Mode'}
                onClick={() => setTheme(theme === 'light' ? 'dark' : 'light')}
              >
                {theme === 'light' ? <Moon size={15} /> : <Sun size={15} />}
              </button>

              <button type="button" onClick={onInvitations} aria-label={t('dashboardInvitations')} title={t('dashboardInvitations')} className="workspace-invitations relative flex h-8 w-8 shrink-0 items-center justify-center rounded-xl border border-outline-variant/50 bg-surface-container text-on-surface-variant hover:text-primary hover:border-primary/40 transition-all">
                <Mail size={15} />
                {invitations.length > 0 && <span className="absolute right-1 top-1 h-2 w-2 rounded-full bg-primary ring-2 ring-surface-container" />}
              </button>

              <NotificationsPopover
                onOpenTask={(workspaceId, taskId) => void handleOpenTaskFromNotification(workspaceId, taskId)}
                lastMentionNotifyEvent={lastMentionNotify}
                lastAssignmentNotifyEvent={lastAssignmentNotify}
                lastCommentMutatedEvent={lastCommentDeleted ?? lastCommentUpdated}
              />

              {/* Realtime Online Members PresenceBar */}
              <PresenceBar members={onlineMembers} currentUserId={user?.id} />

              <button type="button" aria-haspopup="dialog" onClick={() => setMembersDialogWorkspace(workspace)} className="workspace-share-button inline-flex h-8 shrink-0 items-center gap-1.5 rounded-xl bg-primary px-3 text-xs font-bold text-on-primary transition hover:brightness-105 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary active:scale-[0.98] shadow-xs">
                <Share2 size={14} aria-hidden="true" />
                <span>{t('shareWorkspace')}</span>
              </button>

              {/* USER PROFILE AVATAR WITH INTERACTIVE DROPDOWN */}
              <div className="relative pl-2 border-l border-outline-variant/40">
                <button
                  type="button"
                  onClick={() => {
                    setIsProfileMenuOpen((prev) => !prev);
                    setIsWorkspaceSwitcherOpen(false);
                  }}
                  className="relative cursor-pointer group flex items-center justify-center rounded-full"
                  title={`${user.displayName || user.email} (Bấm để xem hồ sơ & cài đặt)`}
                  aria-label="Tài khoản"
                >
                  <div className="w-8 h-8 rounded-full bg-primary/15 border border-primary/35 flex items-center justify-center text-primary font-bold text-xs shadow-xs group-hover:bg-primary group-hover:text-on-primary transition-colors">
                    {(user.displayName || user.email).slice(0, 2).toUpperCase()}
                  </div>
                </button>

                {/* Profile Popover Menu */}
                {isProfileMenuOpen && (
                  <div
                    popover="auto"
                    ref={showHeaderMenu}
                    data-align="right"
                    className="workspace-header-menu p-2.5 rounded-2xl bg-surface-container-high/95 backdrop-blur-xl border border-outline-variant/60 shadow-2xl flex-col gap-1.5 animate-in fade-in zoom-in-95 text-xs"
                    onToggle={(event) => {
                      if (event.newState === 'closed') setIsProfileMenuOpen(false);
                    }}
                  >
                    {/* Header info */}
                    <div className="flex items-center gap-3 p-2.5 bg-surface-container rounded-xl border border-outline-variant/30">
                      <div className="w-10 h-10 rounded-full bg-primary text-on-primary flex items-center justify-center font-extrabold text-sm shrink-0">
                        {(user.displayName || user.email).slice(0, 2).toUpperCase()}
                      </div>
                      <div className="flex flex-col min-w-0">
                        <span className="font-bold text-on-surface truncate text-xs">{user.displayName || 'Thành viên'}</span>
                        <span className="text-[11px] text-on-surface-variant truncate">{user.email}</span>
                        <span className="text-[10px] text-primary flex items-center gap-1 font-semibold mt-0.5">
                          <UserIcon size={12} /> {t('navPersonalAccount')}
                        </span>
                      </div>
                    </div>

                    <div className="flex flex-col gap-1 pt-1">
                      <button type="button" onClick={() => { setIsProfileMenuOpen(false); onAccount(); }} className="flex items-center gap-2.5 rounded-xl p-2 text-on-surface hover:bg-surface-container transition-colors">
                        <UserIcon size={15} className="text-primary" /><span>{t('navAccount')}</span>
                      </button>
                      <div className="h-[1px] bg-outline-variant/30 my-0.5" />

                      <button
                        type="button"
                        onClick={() => {
                          setIsProfileMenuOpen(false);
                          onLogout();
                        }}
                        className="flex items-center gap-2.5 p-2 rounded-xl text-error hover:bg-error/10 font-semibold transition-colors"
                      >
                        <LogOut size={15} />
                        <span>Đăng xuất tài khoản</span>
                      </button>
                    </div>
                  </div>
                )}
              </div>
            </div>
          </header>

          {/* Notices */}
          {trashError && (
            <div className="cc-alert-danger mx-6 mt-3 p-3 rounded-xl flex items-center justify-between text-xs">
              <span>{trashError}</span>
              <button type="button" onClick={() => setTrashError(null)}>
                <X size={15} />
              </button>
            </div>
          )}
          {filterError && (
            <div className="cc-alert-danger mx-6 mt-3 p-3 rounded-xl flex items-center justify-between text-xs">
              <span>Lỗi áp dụng bộ lọc công việc</span>
              <button type="button" onClick={() => setFilterError(false)}>
                <X size={15} />
              </button>
            </div>
          )}
          {hubMessage && (
            <div
              className={`mx-6 mt-3 p-3 rounded-xl flex items-center justify-between text-xs ${
                hubMessage.type === 'success' ? 'cc-alert-success' : 'cc-alert-danger'
              }`}
            >
              <span>{hubMessage.text}</span>
              <button type="button" onClick={() => setHubMessage(null)}>
                <X size={15} />
              </button>
            </div>
          )}
          {sidebarNotice && (
            <div className="mx-6 mt-3 p-3 rounded-xl bg-surface-container-low border border-outline-variant/50 flex items-center justify-between text-xs text-on-surface shadow-xs">
              <span>{sidebarNotice}</span>
              <button type="button" onClick={() => setSidebarNotice(null)}>
                <X size={15} />
              </button>
            </div>
          )}
          {relationNotice && (
            <div className="cc-alert-warn mx-6 mt-3 p-3 rounded-xl flex items-center justify-between text-xs">
              <span>{relationNotice}</span>
              <button type="button" onClick={() => setRelationNotice(null)}>
                <X size={15} />
              </button>
            </div>
          )}

          {/* Main Body */}
          <main className="main-view-container p-4 md:p-8 flex flex-col gap-6 max-w-[1600px] w-full min-w-0 mx-auto flex-1">
            {activeView === 'trash' && (
              <TrashView
                workspaceId={workspace.id}
                canEdit={canEdit}
                members={members}
                currentUserId={user.id}
                onRestored={refreshAfterTrash}
              />
            )}

            {activeView === 'activity' && (
              <ActivityView
                key={workspace.id}
                workspaceId={workspace.id}
                tasks={boardTasks}
                members={members}
                onOpenTask={(id) => void handleOpenTaskFromNotification(workspace.id, id)}
              />
            )}

            {activeView === 'analytics' && (
              <AnalyticsView
                workspaceName={workspace.name}
                tasks={boardTasks}
                members={members}
                labels={labels}
                now={now}
                onSelectTask={(id) => {
                  setActiveView('kanban');
                  setSelectedTaskId(id);
                  setMobilePanelOpen(true);
                }}
              />
            )}

            {activeView === 'canvas' && (
              <div className="canvas-work-area w-full rounded-2xl overflow-hidden border border-outline-variant/40 relative shadow-xl bg-surface-container-low" ref={canvasRef}>
                {!canEdit && <p role="status" className="absolute bottom-4 left-4 right-4 z-20 mx-auto w-fit max-w-[calc(100%-2rem)] rounded-xl border border-outline-variant bg-surface-container-low px-3 py-2 text-xs text-on-surface shadow-sm">{t(canvas.hasReadOnlyDraft ? 'canvasDraftReadOnly' : 'canvasReadOnly')}</p>}
                {canvas.error && createPortal(
                  <div role="alert" className={`cc-alert-danger fixed left-4 right-4 z-[60] flex items-center justify-between gap-3 rounded-xl p-3 text-xs shadow-lg backdrop-blur-md md:left-auto md:w-[350px] ${mobilePanelOpen ? 'bottom-4 md:bottom-auto md:top-20 md:right-[376px]' : 'top-20'}`}>
                    <span>{t(canvas.error === 'conflict' ? 'canvasConflict' : canvas.error === 'network' ? 'canvasOffline' : canvas.error === 'load' ? 'loadFailed' : 'saveFailed')}</span>
                    <button type="button" className="shrink-0 font-semibold underline" onClick={() => canvas.error === 'conflict' ? void canvas.reload(true) : canvas.error === 'load' ? void canvas.reload() : canvas.retry()}>
                      {canvas.error === 'conflict' ? t('reloadCanvas') : t('retry')}
                    </button>
                  </div>,
                  document.body
                )}
                <div className="canvas-relation-key" aria-label={t('relation')}>
                  <span><i className="relation-line association-line" />{t('related')}</span>
                  <span><i className="relation-line dependency-line" />{t('dependency')}</span>
                  <span><i className="relation-line bottleneck-line" />{t('bottleneckPath')}</span>
                </div>
                {canEdit && selectedCanvasNodes.length >= 2 && (
                  <div
                    role="toolbar"
                    aria-label={t('canvasTools')}
                    className="canvas-multi-toolbar flex flex-wrap items-center gap-1.5 rounded-2xl border border-primary/40 bg-surface-container-high/95 px-3 py-1.5 text-xs text-on-surface shadow-2xl backdrop-blur-md"
                  >
                    <span className="px-2 py-0.5 rounded-full bg-primary/15 text-primary font-bold tabular-nums">
                      {selectedCanvasNodes.length} {t('multiSelectedCount')}
                    </span>
                    <button
                      type="button"
                      title={t('alignHorizontal')}
                      aria-label={t('alignHorizontal')}
                      onClick={() => alignSelectedCanvasNodes('horizontal')}
                      className="p-1.5 rounded-lg hover:bg-surface-container text-on-surface-variant hover:text-primary transition-colors"
                    >
                      <AlignHorizontalSpaceAround size={15} />
                    </button>
                    <button
                      type="button"
                      title={t('alignVertical')}
                      aria-label={t('alignVertical')}
                      onClick={() => alignSelectedCanvasNodes('vertical')}
                      className="p-1.5 rounded-lg hover:bg-surface-container text-on-surface-variant hover:text-primary transition-colors"
                    >
                      <AlignVerticalSpaceAround size={15} />
                    </button>
                    {selectedCanvasNodes.some((n) => n.type === 'sticky') && (
                      <div className="flex items-center gap-1 pl-1.5 border-l border-outline-variant/40">
                        {(['yellow', 'green', 'pink'] as const).map((color) => (
                          <button
                            key={color}
                            type="button"
                            aria-label={`${t('noteColor')}: ${t(color)}`}
                            onClick={() => recolorSelectedNotes(color)}
                            className="w-4 h-4 rounded-full border border-black/20 hover:scale-110 transition-transform"
                            style={{
                              backgroundColor:
                                color === 'yellow' ? '#fde047' : color === 'green' ? '#6ee7b7' : '#f9a8d4',
                            }}
                          />
                        ))}
                      </div>
                    )}
                    <button
                      type="button"
                      title={t('batchDeleteSelected')}
                      aria-label={t('batchDeleteSelected')}
                      onClick={() => void removeSelectedBatch()}
                      className="p-1.5 rounded-lg hover:bg-error/15 text-error transition-colors ml-1"
                    >
                      <Trash2 size={14} />
                    </button>
                  </div>
                )}
                <ReactFlow<CanvasNode, CanvasEdge>
                  nodes={nodes}
                  edges={displayEdges}
                  nodeTypes={nodeTypes}
                  onNodesChange={handleCanvasNodesChange}
                  selectionOnDrag={isSelectBoxMode}
                  panOnDrag={!isSelectBoxMode}
                  selectionKeyCode="Shift"
                  multiSelectionKeyCode={['Shift', 'Meta', 'Control']}
                  onNodeDragStart={(_, draggedNode) => {
                    dragStart.current = { nodes, edges };
                    if (draggedNode.type === 'frame') {
                      const fx1 = draggedNode.position.x;
                      const fy1 = draggedNode.position.y;
                      const fx2 = fx1 + draggedNode.data.width;
                      const fy2 = fy1 + draggedNode.data.height;
                      const childStarts = new Map<string, { x: number; y: number }>();
                      for (const candidate of nodes) {
                        if (candidate.id === draggedNode.id || candidate.type === 'frame' || candidate.hidden || candidate.selected) {
                          continue;
                        }
                        const cx = candidate.position.x + 122;
                        const cy = candidate.position.y + 82;
                        if (cx >= fx1 && cx <= fx2 && cy >= fy1 && cy <= fy2) {
                          childStarts.set(candidate.id, { ...candidate.position });
                        }
                      }
                      frameDragChildrenRef.current = {
                        frameId: draggedNode.id,
                        startPos: { ...draggedNode.position },
                        childStarts,
                      };
                    } else {
                      frameDragChildrenRef.current = null;
                    }
                  }}
                  onNodeDrag={(_, draggedNode) => {
                    const group = frameDragChildrenRef.current;
                    if (!group || group.frameId !== draggedNode.id || group.childStarts.size === 0) return;
                    const dx = draggedNode.position.x - group.startPos.x;
                    const dy = draggedNode.position.y - group.startPos.y;
                    setNodes((current) =>
                      current.map((item) => {
                        const origin = group.childStarts.get(item.id);
                        return origin
                          ? { ...item, position: { x: origin.x + dx, y: origin.y + dy } }
                          : item;
                      }),
                    );
                  }}
                  onNodeDragStop={(_, node, moved) => {
                    frameDragChildrenRef.current = null;
                    const before = dragStart.current;
                    dragStart.current = null;
                    if (!before || !canUseCanvasHistory) return;
                    if ([node, ...moved].some((item) => {
                      const previous = before.nodes.find((candidate) => candidate.id === item.id)?.position;
                      return previous && (previous.x !== item.position.x || previous.y !== item.position.y);
                    })) remember(before);
                  }}
                  onEdgesChange={onEdgesChange}
                  onConnect={onConnect}
                  nodesDraggable={canEdit && !canvas.loading && !canvas.error}
                  nodesConnectable={canEdit && !canvas.loading && !canvas.error}
                  onNodeClick={(_, node) => {
                    setSelectedId(node.id);
                    setSelectedEdgeId(null);
                    if (node.type === 'task') {
                      const draft = window.sessionStorage.getItem(draftKey(node.data.taskId));
                      setTaskDraftId(draft === null ? null : node.data.taskId);
                      setTaskDraft(draft ?? '');
                    }
                    setMobilePanelOpen(true);
                  }}
                  onEdgeClick={(_, edge) => {
                    setSelectedEdgeId(edge.id);
                    setSelectedId(null);
                    setMobilePanelOpen(true);
                  }}
                  onPaneClick={() => {
                    setSelectedId(null);
                    setSelectedEdgeId(null);
                    setMobilePanelOpen(false);
                  }}
                  fitView
                  fitViewOptions={{ padding: 0.18, maxZoom: 1 }}
                  minZoom={0.2}
                  maxZoom={2.0}
                  connectionLineStyle={{ stroke: 'var(--accent)', strokeWidth: 2 }}
                  deleteKeyCode={null}
                >
                  {canvasGrid !== 'blank' && <Background variant={canvasGrid === 'square' ? BackgroundVariant.Lines : BackgroundVariant.Dots} gap={22} size={1.3} color="var(--canvas-dot)" />}
                  <MiniMap
                    pannable
                    zoomable
                    nodeColor={(node) => {
                      if (node.type === 'sticky') {
                        const c = (node as StickyNode).data?.color;
                        return c === 'green' ? '#34d399' : c === 'pink' ? '#f472b6' : '#facc15';
                      }
                      return theme === 'light' ? '#0d9488' : '#2dd4bf';
                    }}
                  />
                </ReactFlow>

                {!canvas.loading && !canvas.error && nodes.length === 0 && (
                  <div className="pointer-events-none absolute inset-0 z-10 grid place-items-center p-5">
                    <section className="pointer-events-auto max-w-sm rounded-2xl border border-outline-variant/50 bg-surface-container-low p-6 text-center shadow-lg">
                      <h2 className="font-semibold text-on-surface">{t('emptyCanvasTitle')}</h2>
                      <p className="mt-2 text-sm text-on-surface-variant">{t(canEdit ? 'emptyCanvasHint' : 'emptyWorkspaceReadOnly')}</p>
                      {canEdit && <button type="button" className="mt-4 rounded-xl bg-primary px-4 py-2 text-sm font-semibold text-on-primary shadow-xs hover:brightness-105" onClick={addNote}>{t('firstNoteAction')}</button>}
                    </section>
                  </div>
                )}

                <div className="canvas-zoom-controls">
                  <button type="button" className="icon-button" aria-label={t('navZoomOut')} title={t('navZoomOut')} onClick={() => zoomOut({ duration: 200 })}>
                    <Minus size={16} />
                  </button>
                  <button type="button" className="icon-button" aria-label={t('navZoomIn')} title={t('navZoomIn')} onClick={() => zoomIn({ duration: 200 })}>
                    <Plus size={16} />
                  </button>
                  <button type="button" className="icon-button" aria-label={t('fitView')} title={t('fitView')} onClick={() => fitView({ padding: 0.18, maxZoom: 1, duration: 300 })}>
                    <Focus size={16} />
                  </button>
                  <button type="button" className="icon-button" aria-label={t('exportCanvasPng')} title={t('exportCanvasPng')} onClick={handleExportPng}>
                    <ImageDown size={16} />
                  </button>
                  {workspace.role === 'owner' && (
                    <button type="button" className="icon-button" aria-label={t('canvasHistoryTitle')} title={t('canvasHistoryButton')} onClick={() => void openCanvasHistory()}>
                      <History size={16} />
                    </button>
                  )}
                </div>

                {canEdit && (
                  <div className="canvas-tool-dock">
                    <button
                      type="button"
                      title={t('multiSelectMode')}
                      aria-label={t('multiSelectMode')}
                      aria-pressed={isSelectBoxMode}
                      onClick={() => setIsSelectBoxMode((v) => !v)}
                      className={isSelectBoxMode ? 'text-primary bg-primary/15 rounded-lg' : ''}
                    >
                      <BoxSelect size={17} />
                    </button>
                    <button type="button" title={t('addNote')} aria-label={t('addNote')} onClick={addNote}>
                      <StickyNote size={18} />
                    </button>
                    <button type="button" title={t('addFrame')} aria-label={t('addFrame')} onClick={addFrame}>
                      <Frame size={17} />
                    </button>
                    <button type="button" title={t('canvasUndo')} aria-label={t('canvasUndo')} aria-keyshortcuts="Control+Z Meta+Z" disabled={!canUseCanvasHistory || !historyAvailable.undo} onClick={() => changeCanvasHistory('undo')}>
                      <Undo2 size={17} aria-hidden="true" />
                    </button>
                    <button type="button" title={t('canvasRedo')} aria-label={t('canvasRedo')} aria-keyshortcuts="Control+Shift+Z Meta+Shift+Z Control+Y" disabled={!canUseCanvasHistory || !historyAvailable.redo} onClick={() => changeCanvasHistory('redo')}>
                      <Redo2 size={17} aria-hidden="true" />
                    </button>
                    <button type="button" title={t('addTask')} aria-label={t('addTask')} onClick={() => void addTask()}>
                      <Plus size={18} />
                    </button>
                    <button type="button" title={t('addFromKanban')} aria-label={t('addFromKanban')} className="canvas-add-existing" popoverTarget="canvas-kanban-tasks">
                      <ListPlus size={16} aria-hidden="true" />
                      <span>{t('addFromKanban')}</span>
                    </button>
                    <div id="canvas-kanban-tasks" popover="auto" className="canvas-kanban-tasks p-4 rounded-2xl bg-surface-container-high border border-outline-variant/60 shadow-2xl" aria-label={t('addFromKanban')} role="region">
                      <h2 className="mb-3 text-sm font-bold text-on-surface">{t('addFromKanban')}</h2>
                      {unplacedTasks.length === 0 ? (
                        <p className="text-xs text-on-surface-variant">{t('noUnplacedTasks')}</p>
                      ) : (
                        <div className="flex flex-col gap-2 max-h-60 overflow-y-auto">
                          {unplacedTasks.map((task) => (
                            <button
                              key={task.id}
                              type="button"
                              className="unplaced-task"
                              disabled={canvas.loading || Boolean(canvas.error)}
                              onClick={(event) => {
                                event.currentTarget.closest<HTMLElement>('[popover]')?.hidePopover();
                                addTaskNode(task.id);
                              }}
                            >
                              <span className="truncate">{task.title}</span>
                              <Plus size={14} />
                            </button>
                          ))}
                        </div>
                      )}
                    </div>
                    <button type="button" title="Mở chi tiết" aria-label="Mở bảng chi tiết" onClick={() => setMobilePanelOpen(true)}>
                      <PanelRightOpen size={17} />
                    </button>
                  </div>
                )}
              </div>
            )}

            {activeView === 'kanban' && (
              <>
                {/* CONDENSED LINEAR-STYLE 2-ROW BOARD HEADER */}
                <div className="flex flex-col gap-3.5">
                  {/* Row 1: Title, Count, Inline Progress, View Switcher & Primary CTA */}
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div className="flex flex-wrap items-center gap-3 min-w-0">
                      <h1 className="text-xl md:text-2xl font-extrabold text-on-surface tracking-tight">{t('tasksTitle')}</h1>
                      <span className="cc-badge-teal px-2.5 py-0.5 rounded-full border text-xs font-bold tabular-nums">
                        {visibleTasks.length}/{boardTasks.length} {t('tasksCount')}
                      </span>
                      {boardTasks.length > 0 && (
                        <div className="hidden lg:flex items-center gap-2.5 pl-3 border-l border-outline-variant/40 text-xs">
                          <div className="w-20 h-1.5 bg-surface-container-highest rounded-full overflow-hidden">
                            <div
                              className="bg-primary h-full rounded-full transition-all duration-500"
                              style={{ width: `${completionPercent}%` }}
                            />
                          </div>
                          <span className="font-semibold text-on-surface-variant font-mono tabular-nums">
                            {completedCount}/{boardTasks.length} ({completionPercent}%)
                          </span>
                        </div>
                      )}
                    </div>

                    <div className="flex items-center gap-2.5">
                      {/* View Switcher (Kanban / List / Calendar) */}
                      <div className="flex items-center bg-surface-container p-1 rounded-xl border border-outline-variant/50 gap-0.5">
                        <button
                          type="button"
                          aria-pressed={kanbanViewMode === 'kanban'}
                          onClick={() => setKanbanViewMode('kanban')}
                          className={`p-1.5 rounded-lg transition-all ${
                            kanbanViewMode === 'kanban'
                              ? 'bg-surface-container-low text-primary shadow-xs ring-1 ring-outline-variant/40'
                              : 'text-on-surface-variant hover:text-on-surface'
                          }`}
                          title="Dạng bảng Kanban"
                        >
                          <Columns3 size={16} />
                        </button>
                        <button
                          type="button"
                          aria-pressed={kanbanViewMode === 'list'}
                          onClick={() => setKanbanViewMode('list')}
                          className={`p-1.5 rounded-lg transition-all ${
                            kanbanViewMode === 'list'
                              ? 'bg-surface-container-low text-primary shadow-xs ring-1 ring-outline-variant/40'
                              : 'text-on-surface-variant hover:text-on-surface'
                          }`}
                          title="Dạng danh sách"
                        >
                          <List size={16} />
                        </button>
                        <button
                          type="button"
                          aria-pressed={kanbanViewMode === 'calendar'}
                          onClick={() => setKanbanViewMode('calendar')}
                          className={`p-1.5 rounded-lg transition-all ${
                            kanbanViewMode === 'calendar'
                              ? 'bg-surface-container-low text-primary shadow-xs ring-1 ring-outline-variant/40'
                              : 'text-on-surface-variant hover:text-on-surface'
                          }`}
                          aria-label={t('calendarView')}
                          title={t('calendarView')}
                        >
                          <Calendar size={16} />
                        </button>
                      </div>

                      <button
                        type="button"
                        onClick={handleExportCsv}
                        title={t('exportTasksCsv')}
                        aria-label={t('exportTasksCsv')}
                        className="hidden sm:inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-outline-variant/50 bg-surface-container hover:border-primary/45 hover:text-primary text-xs font-semibold text-on-surface-variant transition-all cursor-pointer"
                      >
                        <Download size={14} />
                        <span>CSV</span>
                      </button>

                      {/* Primary Global Add Button */}
                      {canEdit && (
                        <button
                          type="button"
                          onClick={() => setIsNewTaskModalOpen(true)}
                          className="flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-primary hover:brightness-105 text-on-primary font-bold text-xs shadow-sm active:scale-95 transition-all"
                        >
                          <Plus size={16} strokeWidth={2.5} />
                          <span>Thêm công việc</span>
                        </button>
                      )}
                    </div>
                  </div>

                  {/* Row 2: Unified Scope + Search + Filters Bar (no heavy outer box) */}
                  <div className="flex flex-wrap items-center justify-between gap-2.5 pb-1 border-b border-outline-variant/30">
                    <div className="flex flex-wrap items-center gap-2.5 flex-1 min-w-[260px]">
                      {/* Scope Segmented Toggle */}
                      <div className="inline-flex rounded-xl border border-outline-variant/50 bg-surface-container p-0.5 shrink-0" role="group" aria-label={t('navTaskScope')}>
                        <button
                          type="button"
                          aria-pressed={!myTasksOnly}
                          onClick={() => setMyTasksOnly(false)}
                          className={`rounded-lg px-3 py-1.5 text-xs font-semibold transition-all ${
                            !myTasksOnly
                              ? 'bg-surface-container-low text-primary font-bold shadow-xs ring-1 ring-outline-variant/35'
                              : 'text-on-surface-variant hover:text-on-surface'
                          }`}
                        >
                          {t('navAllTasks')}
                        </button>
                        <button
                          type="button"
                          aria-pressed={myTasksOnly}
                          onClick={() => setMyTasksOnly(true)}
                          className={`rounded-lg px-3 py-1.5 text-xs font-semibold transition-all ${
                            myTasksOnly
                              ? 'bg-surface-container-low text-primary font-bold shadow-xs ring-1 ring-outline-variant/35'
                              : 'text-on-surface-variant hover:text-on-surface'
                          }`}
                        >
                          {t('navMyTasksFilter')}
                        </button>
                      </div>

                      {/* Search input with Cmd+K shortcut */}
                      <div className="relative flex-1 min-w-[220px] max-w-sm">
                        <Search size={15} className="absolute left-3 top-1/2 -translate-y-1/2 text-on-surface-variant pointer-events-none" />
                        <input
                          aria-label={t('workspaceSearchLabel')}
                          ref={searchInputRef}
                          value={searchQuery}
                          onChange={(e) => {
                            setSearchQuery(e.target.value);
                            setFilteredTasks(null);
                            setFilterError(false);
                          }}
                          className="w-full bg-surface-container-low border border-outline-variant/50 pl-9 pr-12 py-1.5 rounded-xl text-on-surface text-xs placeholder:text-on-surface-variant/65 focus:outline-none focus:border-primary focus:ring-1 focus:ring-primary/30 transition-all"
                          placeholder={t('workspaceSearchPlaceholder')}
                          type="text"
                        />
                        <kbd className="absolute right-2.5 top-1/2 -translate-y-1/2 px-1.5 py-0.5 rounded bg-surface-container-highest/80 border border-outline-variant/50 text-[10px] text-on-surface-variant font-mono">
                          ⌘K
                        </kbd>
                      </div>
                    </div>

                    {/* Filter Pills + Clear */}
                    <div className="flex items-center gap-2 flex-wrap">
                      <label className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl bg-surface-container-low border border-outline-variant/50 text-on-surface-variant hover:border-primary/45 text-xs font-medium transition-all cursor-pointer">
                        <Flag size={13} className="text-amber-500 shrink-0" />
                        <select
                          aria-label="Mọi ưu tiên"
                          className="bg-transparent text-on-surface border-0 outline-none cursor-pointer text-xs font-medium"
                          value={priorityFilter}
                          onChange={(e) => {
                            setPriorityFilter(e.target.value as TaskFilters['priority'] | '');
                            setFilteredTasks(null);
                          }}
                        >
                          <option value="" className="bg-surface-container-low text-on-surface">
                            Mọi ưu tiên
                          </option>
                          <option value="high" className="bg-surface-container-low text-on-surface">
                            Ưu tiên: Cao
                          </option>
                          <option value="normal" className="bg-surface-container-low text-on-surface">
                            Ưu tiên: Trung bình
                          </option>
                          <option value="low" className="bg-surface-container-low text-on-surface">
                            Ưu tiên: Thấp
                          </option>
                        </select>
                      </label>

                      <label className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl bg-surface-container-low border border-outline-variant/50 text-on-surface-variant hover:border-primary/45 text-xs font-medium transition-all cursor-pointer">
                        <UserIcon size={13} className="text-secondary shrink-0" />
                        <select
                          aria-label="Mọi người thực hiện"
                          className="bg-transparent text-on-surface border-0 outline-none cursor-pointer text-xs font-medium"
                          value={assigneeFilter}
                          onChange={(e) => {
                            setAssigneeFilter(e.target.value);
                            setFilteredTasks(null);
                          }}
                        >
                          <option value="" className="bg-surface-container-low text-on-surface">
                            Người thực hiện
                          </option>
                          {members.map((m) => (
                            <option key={m.id} value={m.id} className="bg-surface-container-low text-on-surface">
                              {m.displayName}
                            </option>
                          ))}
                        </select>
                      </label>

                      <label className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl bg-surface-container-low border border-outline-variant/50 text-on-surface-variant hover:border-primary/45 text-xs font-medium transition-all cursor-pointer">
                        <Calendar size={13} className="text-primary shrink-0" />
                        <select
                          aria-label="Mọi hạn chót"
                          className="bg-transparent text-on-surface border-0 outline-none cursor-pointer text-xs font-medium"
                          value={dueFilter}
                          onChange={(e) => {
                            setDueFilter(e.target.value as TaskFilters['due'] | '');
                            setFilteredTasks(null);
                          }}
                        >
                          <option value="" className="bg-surface-container-low text-on-surface">
                            Hạn chót: Tất cả
                          </option>
                          <option value="overdue" className="bg-surface-container-low text-on-surface">
                            Quá hạn
                          </option>
                          <option value="today" className="bg-surface-container-low text-on-surface">
                            Hôm nay
                          </option>
                          <option value="upcoming" className="bg-surface-container-low text-on-surface">
                            Sắp tới
                          </option>
                        </select>
                      </label>

                      <label className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl bg-surface-container-low border border-outline-variant/50 text-on-surface-variant hover:border-primary/45 text-xs font-medium transition-all cursor-pointer">
                        <Tag size={13} className="text-primary shrink-0" />
                        <select
                          aria-label={t('allLabels')}
                          className="bg-transparent text-on-surface border-0 outline-none cursor-pointer text-xs font-medium"
                          value={labelFilter}
                          onChange={(e) => {
                            setLabelFilter(e.target.value);
                            setFilteredTasks(null);
                          }}
                        >
                          <option value="" className="bg-surface-container-low text-on-surface">
                            {t('allLabels')}
                          </option>
                          {labels.map((lbl) => (
                            <option key={lbl.id} value={lbl.id} className="bg-surface-container-low text-on-surface">
                              {lbl.name}
                            </option>
                          ))}
                        </select>
                      </label>

                      {(myTasksOnly || hasFilters) && (
                        <button
                          type="button"
                          onClick={() => {
                            setMyTasksOnly(false);
                            setSearchQuery('');
                            setPriorityFilter('');
                            setDueFilter('');
                            setAssigneeFilter('');
                            setLabelFilter('');
                          }}
                          className="px-2.5 py-1.5 rounded-xl text-xs font-semibold text-primary hover:bg-primary/10 transition-colors"
                        >
                          {t('navClearFilters')}
                        </button>
                      )}
                    </div>
                  </div>
                  {myTasksOnly && <p className="text-xs text-on-surface-variant" role="status">{t('myTasksDescription')}</p>}
                </div>

                {!server.loading && server.error !== 'load' && server.tasks.length === 0 && (
                  <section className="rounded-2xl border border-outline-variant/50 bg-surface-container p-5" aria-labelledby="workspace-start-title">
                    <h2 id="workspace-start-title" className="font-semibold text-on-surface">{t('emptyWorkspaceTitle')}</h2>
                    <p className="mt-1 text-sm text-on-surface-variant">{t(canEdit ? 'emptyTaskHint' : 'emptyWorkspaceReadOnly')}</p>
                    {canEdit && <div className="mt-4 flex flex-wrap items-center gap-3 text-sm font-semibold">
                      <button type="button" className="rounded-lg bg-primary px-4 py-2 text-on-primary" onClick={() => setIsNewTaskModalOpen(true)}>{t('firstTaskAction')}</button>
                      <button type="button" className="rounded-lg border border-outline-variant px-4 py-2 text-on-surface" onClick={() => setActiveView('canvas')}>{t('openEmptyCanvas')}</button>
                      {workspace.role === 'owner' && <button type="button" className="rounded-lg border border-outline-variant px-4 py-2 text-on-surface" onClick={() => setMembersDialogWorkspace(workspace)}>{t('inviteTeammateAction')}</button>}
                    </div>}
                  </section>
                )}

                {normalizedSearch && <section aria-labelledby="workspace-search-results" className="rounded-xl border border-outline-variant/40 bg-surface-container-low p-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h2 id="workspace-search-results" className="text-sm font-semibold">{t('workspaceSearchResults')}</h2>
                    <div role="group" aria-labelledby="workspace-search-results" className="flex flex-wrap gap-1 rounded-lg bg-surface-container p-1">
                      {(['all', 'tasks', 'notes'] as const).map((kind) => <button key={kind} type="button" aria-pressed={searchKind === kind} onClick={() => setSearchKind(kind)} className="rounded-md px-2.5 py-1 text-xs aria-pressed:bg-primary/15 aria-pressed:font-semibold aria-pressed:text-primary">{t(kind === 'all' ? 'workspaceSearchAll' : kind === 'tasks' ? 'workspaceSearchTasks' : 'workspaceSearchNotes')}</button>)}
                    </div>
                  </div>
                  <div className="mt-2 max-h-72 overflow-y-auto divide-y divide-outline-variant/30">
                    {searchKind !== 'notes' && filteredTasks && visibleTasks.map((task) => <button key={task.id} type="button" className="flex w-full items-center gap-3 rounded-md px-2 py-2.5 text-left text-sm hover:bg-surface-container" onClick={() => void handleOpenTaskFromNotification(workspace.id, task.id)}><LayoutGrid size={16} className="shrink-0 text-primary" /><span className="min-w-0 flex-1 truncate">{task.title}</span><span className="text-xs text-on-surface-variant">{t('workspaceSearchTasks')}</span></button>)}
                    {noteSearchResults.map((note) => {
                      const index = note.data.text.toLocaleLowerCase(locale).indexOf(normalizedSearch);
                      const start = Math.max(0, index - 48);
                      const excerpt = note.data.text.slice(start, index + normalizedSearch.length + 100);
                      return <button key={note.id} type="button" className="flex w-full items-center gap-3 rounded-md px-2 py-2.5 text-left text-sm hover:bg-surface-container" onClick={() => {
                        requestedCanvasFocus.current = note;
                        setSelectedId(note.id);
                        setSelectedEdgeId(null);
                        setMobilePanelOpen(true);
                        setActiveView('canvas');
                      }}><StickyNote size={16} className="shrink-0 text-primary" /><span className="line-clamp-2 min-w-0 flex-1">{start > 0 ? '…' : ''}{excerpt || t('workspaceSearchUntitledNote')}</span><span className="text-xs text-on-surface-variant">{t('workspaceSearchNotes')}</span></button>;
                    })}
                  </div>
                  {((searchKind !== 'notes' && !filteredTasks && !filterError) || (searchKind !== 'tasks' && canvas.loading)) && <p role="status" className="mt-2 text-xs text-on-surface-variant">{t('loading')}</p>}
                  {searchKind !== 'tasks' && canvas.error === 'load' && <p role="alert" className="mt-2 text-xs text-error">{t('loadFailed')} <button type="button" className="underline" onClick={() => void canvas.reload()}>{t('retry')}</button></p>}
                  {(searchKind === 'notes' || (!filterError && filteredTasks && !visibleTasks.length)) && (searchKind === 'tasks' || (!canvas.loading && canvas.error !== 'load' && !noteSearchResults.length)) && <p className="mt-2 text-sm text-on-surface-variant">{t('workspaceSearchEmpty')}</p>}
                </section>}

                {/* KANBAN BOARD OR LIST/CALENDAR VIEW */}
                <div className={normalizedSearch && searchKind === 'notes' ? 'hidden' : 'w-full'}>
                  <KanbanBoard
                    key={workspace.id}
                    now={now}
                    tasks={visibleTasks}
                    members={members}
                    labels={labels}
                    blockedBy={blockedBy}
                    selectedTaskId={selectedTaskId}
                    remoteSelections={remoteSelections}
                    canEdit={canEdit && !server.savingId}
                    viewMode={kanbanViewMode}
                    onCreateTask={async (status, title) => {
                      const created = await server.create(status, title);
                      if (!created) return false;
                      setSelectedTaskId(created.id);
                      setMobilePanelOpen(true);
                      return true;
                    }}
                    onQuickCreateAtDate={async (title, dueAt) => {
                      const created = await server.create('TODO', title, dueAt);
                      if (!created) return false;
                      setSelectedTaskId(created.id);
                      setMobilePanelOpen(true);
                      return true;
                    }}
                    onRescheduleTask={(taskId, dueAt) => server.change(taskId, { dueAt })}
                    onSelectTask={(id) => {
                      setActiveView('kanban');
                      setSelectedTaskId(id);
                      const draft = window.sessionStorage.getItem(draftKey(id));
                      setTaskDraftId(draft === null ? null : id);
                      setTaskDraft(draft ?? '');
                      setMobilePanelOpen(true);
                    }}
                    onMoveTask={moveTask}
                    canvasTaskIds={placedTaskIds}
                    onOpenOnCanvas={openTaskOnCanvas}
                  />
                </div>

                {/* SUBTLE BOARD FOOTER HINT LINE */}
                <footer className="flex flex-wrap items-center justify-between border-t border-outline-variant/25 pt-3 text-on-surface-variant text-[11px] gap-3 mt-auto">
                  <div className="flex items-center gap-2">
                    <span className="w-1.5 h-1.5 rounded-full bg-emerald-500" />
                    <span className="font-medium text-on-surface-variant">{t('authPrivateWorkspace')}</span>
                  </div>

                  <div className="flex items-center gap-1.5">
                    <span className="text-on-surface-variant/80">Phím tắt:</span>
                    <kbd className="px-1.5 py-0.5 rounded bg-surface-container border border-outline-variant/50 text-on-surface font-mono text-[10px]">N</kbd>
                    <span>Thẻ mới</span>
                    <kbd className="px-1.5 py-0.5 rounded bg-surface-container border border-outline-variant/50 text-on-surface font-mono text-[10px] ml-1">F</kbd>
                    <span>Tìm</span>
                    <kbd className="px-1.5 py-0.5 rounded bg-surface-container border border-outline-variant/50 text-on-surface font-mono text-[10px] ml-1">Ctrl+B</kbd>
                    <span>Thanh bên</span>
                    <kbd className="px-1.5 py-0.5 rounded bg-surface-container border border-outline-variant/50 text-on-surface font-mono text-[10px] ml-1">Esc</kbd>
                    <span>Đóng</span>
                  </div>
                </footer>
              </>
            )}
          </main>
        </div>

        {/* ================= DETAIL INSPECTOR PANEL ================= */}
        <aside
          className={`detail-inspector-drawer fixed right-0 top-0 h-full w-[min(100vw,380px)] bg-surface-container-low/95 backdrop-blur-2xl border-l border-outline-variant/50 z-50 flex flex-col transition-transform duration-300 shadow-2xl ${
            mobilePanelOpen ? 'translate-x-0' : 'translate-x-full'
          }`}
          aria-label={t('inspector')}
        >
          <div className="task-inspector-header flex items-center justify-between p-5 border-b border-outline-variant/30">
            <div className="flex flex-col min-w-0">
              <span className="text-[10px] uppercase font-bold tracking-wider text-primary">
                {activeView === 'canvas' && selectedEdge
                  ? t('relation')
                  : activeView === 'canvas' && selectedNode?.type === 'sticky'
                  ? t('note')
                  : activeView === 'canvas' && selectedNode?.type === 'frame'
                  ? t('frame')
                  : selectedTask
                  ? 'Chi tiết công việc'
                  : t('inspector')}
              </span>
              <h2 className="text-base font-bold text-on-surface truncate">
                {activeView === 'canvas' && selectedEdge
                  ? `${nodeLabel(selectedEdge.source)} → ${nodeLabel(selectedEdge.target)}`
                  : activeView === 'canvas' && selectedNode?.type === 'sticky'
                  ? selectedNode.data.text.split(/\r?\n/).find((line) => line.trim())?.trim() || t('newNote')
                  : activeView === 'canvas' && selectedNode?.type === 'frame'
                  ? selectedNode.data.text.trim() || t('newFrameTitle')
                  : selectedTask?.title || t('noSelection')}
              </h2>
            </div>
            <div className="task-inspector-header-actions flex items-center gap-1.5 shrink-0">
              {selectedTask && (
                <button
                  type="button"
                  onClick={handleCopyTaskLink}
                  className={`flex items-center gap-1.5 px-2.5 py-1 rounded-lg border text-xs font-medium transition-all ${
                    isLinkCopied
                      ? 'cc-badge-done'
                      : 'bg-surface-container border-outline-variant/40 text-on-surface-variant hover:text-on-surface hover:border-primary/50'
                  }`}
                  title={isLinkCopied ? t('linkCopied') : t('copyTaskLink')}
                  aria-label={t('copyTaskLink')}
                >
                  {isLinkCopied ? <Check size={13} /> : <Link2 size={13} />}
                  <span>{isLinkCopied ? t('linkCopied') : t('copyTaskLink')}</span>
                </button>
              )}
              <button
                type="button"
                className="w-8 h-8 rounded-lg text-on-surface-variant hover:text-on-surface hover:bg-surface-container-high transition-all flex items-center justify-center"
                onClick={() => setMobilePanelOpen(false)}
                aria-label="Đóng bảng chi tiết"
              >
                <X size={18} />
              </button>
            </div>
          </div>

          <div className="task-inspector-body flex-1 overflow-y-auto p-5 flex flex-col gap-4 text-xs">
            {activeView === 'canvas' && selectedEdge ? (
              <div className="flex flex-col gap-3">
                <span className="text-on-surface-variant font-semibold">Loại liên kết</span>
                <p className="p-3 rounded-xl bg-surface-container border border-outline-variant/40 text-on-surface font-medium">
                  {nodeLabel(selectedEdge.source)} → {nodeLabel(selectedEdge.target)}
                </p>
                {canEdit && (
                  <button
                    type="button"
                    className="cc-badge-danger p-2.5 rounded-xl border hover:brightness-95 font-bold transition-all flex items-center justify-center gap-2 mt-4"
                    onClick={() => {
                      remember({ nodes, edges });
                      setEdges((curr) => curr.filter((e) => e.id !== selectedEdge.id));
                      setSelectedEdgeId(null);
                      setMobilePanelOpen(false);
                    }}
                  >
                    <Trash2 size={16} />
                    <span>{t('deleteRelation')}</span>
                  </button>
                )}
              </div>
            ) : activeView === 'canvas' && selectedNode?.type === 'frame' ? (
              <div className="flex flex-col gap-3.5">
                <label htmlFor="frame-title-input" className="text-on-surface-variant font-semibold">
                  {t('frameTitle')}
                </label>
                <input
                  id="frame-title-input"
                  type="text"
                  maxLength={120}
                  value={selectedNode.data.text}
                  disabled={!canEdit}
                  onChange={(e) => updateFrame({ text: e.target.value })}
                  onBlur={endGroup}
                  className="w-full bg-surface-container border border-outline-variant/50 rounded-xl px-3 py-2 text-on-surface focus:outline-none focus:border-primary"
                />

                <div className="flex flex-col gap-1.5">
                  <span className="text-on-surface-variant font-semibold">{t('frameColor')}</span>
                  <div className="flex flex-wrap gap-2">
                    {(['blue', 'purple', 'green', 'yellow', 'pink', 'slate'] as FrameColor[]).map((color) => {
                      const active = selectedNode.data.color === color;
                      const bgMap: Record<FrameColor, string> = {
                        blue: '#38bdf8',
                        purple: '#a78bfa',
                        green: '#34d399',
                        yellow: '#fbbf24',
                        pink: '#f472b6',
                        slate: '#94a3b8',
                      };
                      return (
                        <button
                          key={color}
                          type="button"
                          disabled={!canEdit}
                          aria-label={t(color)}
                          aria-pressed={active}
                          onClick={() => updateFrame({ color })}
                          className={`w-7 h-7 rounded-lg border-2 flex items-center justify-center transition-transform ${
                            active ? 'border-primary scale-105 ring-2 ring-primary/25' : 'border-black/10 hover:scale-105'
                          }`}
                          style={{ backgroundColor: bgMap[color], color: '#0f172a' }}
                        >
                          {active && <Check size={13} strokeWidth={2.5} />}
                        </button>
                      );
                    })}
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-2.5">
                  <label className="flex flex-col gap-1">
                    <span className="text-on-surface-variant font-semibold">{t('frameWidth')} (px)</span>
                    <input
                      type="number"
                      min={160}
                      max={4000}
                      step={20}
                      disabled={!canEdit}
                      value={selectedNode.data.width}
                      onChange={(e) => updateFrame({ width: Number(e.target.value) || 400 })}
                      className="bg-surface-container border border-outline-variant/50 rounded-xl px-3 py-2 text-on-surface focus:outline-none focus:border-primary"
                    />
                  </label>
                  <label className="flex flex-col gap-1">
                    <span className="text-on-surface-variant font-semibold">{t('frameHeight')} (px)</span>
                    <input
                      type="number"
                      min={120}
                      max={4000}
                      step={20}
                      disabled={!canEdit}
                      value={selectedNode.data.height}
                      onChange={(e) => updateFrame({ height: Number(e.target.value) || 300 })}
                      className="bg-surface-container border border-outline-variant/50 rounded-xl px-3 py-2 text-on-surface focus:outline-none focus:border-primary"
                    />
                  </label>
                </div>

                {canEdit && (
                  <button
                    type="button"
                    onClick={deleteSelectedFrame}
                    className="cc-badge-danger p-2.5 rounded-xl border hover:brightness-95 font-bold transition-all flex items-center justify-center gap-2 mt-2"
                  >
                    <Trash2 size={15} />
                    <span>{t('deleteFrame')}</span>
                  </button>
                )}
              </div>
            ) : activeView === 'canvas' && selectedNode?.type === 'sticky' ? (
              <div className="flex flex-col gap-3.5">
                <label htmlFor="note-content" className="text-on-surface-variant font-semibold">Nội dung ghi chú</label>
                <textarea
                  id="note-content"
                  className="w-full bg-surface-container border border-outline-variant/50 rounded-xl p-3 text-on-surface focus:outline-none focus:border-primary"
                  rows={6}
                  value={selectedNode.data.text}
                  disabled={!canEdit}
                  onChange={(e) => updateNote({ text: e.target.value })}
                  onBlur={endGroup}
                />
                <div className="flex flex-col gap-1.5">
                  <span className="text-on-surface-variant font-semibold">{t('noteColor')}</span>
                  <div className="flex gap-2.5">
                    {(['yellow', 'green', 'pink'] as const).map((color) => {
                      const isActive = selectedNode.data.color === color;
                      return (
                        <button
                          key={color}
                          type="button"
                          disabled={!canEdit}
                          aria-label={t(color)}
                          title={t(color)}
                          className={`w-8 h-8 rounded-lg border-2 flex items-center justify-center transition-transform ${
                            isActive ? 'border-primary scale-105 ring-2 ring-primary/25' : 'border-black/10 hover:scale-105'
                          }`}
                          style={{
                            backgroundColor: color === 'yellow' ? '#fde047' : color === 'green' ? '#6ee7b7' : '#f9a8d4',
                            color: '#0f172a',
                          }}
                          onClick={() => updateNote({ color })}
                        >
                          {isActive && <Check size={14} strokeWidth={2.5} />}
                        </button>
                      );
                    })}
                  </div>
                </div>
                {/* Note Attachments */}
                <AttachmentsSection
                  key={`note-${selectedNode.id}`}
                  workspaceId={workspace.id}
                  targetType="note"
                  targetId={selectedNode.id}
                  canEdit={canEdit}
                  isTargetUnsaved={canvas.loading || canvas.state !== 'saved'}
                  lastAttachmentEvent={lastAttachmentChanged}
                />

                {canEdit && !selectedNode.data.taskId && (
                  <button
                    type="button"
                    className="p-2.5 rounded-xl bg-primary text-on-primary font-bold transition-all hover:brightness-105 flex items-center justify-center gap-2 mt-1 disabled:opacity-50"
                    disabled={canvas.loading || canvas.state !== 'saved' || Boolean(canvas.error) || Boolean(server.savingId)}
                    onClick={() => void convertNote()}
                  >
                    <Plus size={16} />
                    <span>Chuyển thành công việc</span>
                  </button>
                )}
                {canEdit && (
                  <button
                    type="button"
                    aria-label={t('moveToTrash')}
                    disabled={trashBusy || canvas.loading || canvas.state !== 'saved' || Boolean(canvas.error)}
                    onClick={() => void trashSelected('note')}
                    className="cc-badge-danger p-2.5 rounded-xl border hover:brightness-95 font-bold transition-all flex items-center justify-center gap-2 mt-1 disabled:opacity-50"
                  >
                    <Trash2 size={15} />
                    <span>{t('moveToTrash')}</span>
                  </button>
                )}
              </div>
            ) : selectedTask ? (
              <div className="task-inspector-form flex flex-col gap-3.5">
                {server.error && (
                  <div role="alert" className="cc-alert-danger flex items-center justify-between gap-2 rounded-xl p-2.5">
                    <span>{server.error === 'conflict' ? t('taskConflict') : t('saveFailed')}</span>
                    <button type="button" className="shrink-0 font-semibold underline" disabled={Boolean(server.savingId)} onClick={() => void retrySelectedTaskSave()}>{t('retry')}</button>
                  </div>
                )}
                <div className="flex flex-col gap-1">
                  <label htmlFor="task-title" className="text-on-surface-variant font-semibold">Tiêu đề</label>
                  <input
                    id="task-title"
                    className="w-full bg-surface-container border border-outline-variant/50 rounded-xl px-3 py-2 text-on-surface focus:outline-none focus:border-primary"
                    value={boardDraft}
                    disabled={!canEdit || Boolean(server.savingId)}
                    onChange={(e) => {
                      setTaskDraftId(selectedTask.id);
                      setTaskDraft(e.target.value);
                      window.sessionStorage.setItem(draftKey(selectedTask.id), e.target.value);
                    }}
                    onBlur={(e) => {
                      const title = e.target.value.trim();
                      const taskId = selectedTask.id;
                      if (!title || title === selectedServerTask?.title || server.error || server.savingId) return;
                      void changeServerTask(taskId, { title }).then((saved) => {
                        if (saved) {
                          window.sessionStorage.removeItem(draftKey(taskId));
                          setTaskDraftId((current) => current === taskId ? null : current);
                        }
                      });
                    }}
                  />
                </div>

                <div className="flex flex-col gap-1">
                  <label htmlFor="task-description" className="text-on-surface-variant font-semibold">Mô tả chi tiết</label>
                  <textarea
                    id="task-description"
                    className="w-full bg-surface-container border border-outline-variant/50 rounded-xl p-3 text-on-surface focus:outline-none focus:border-primary"
                    rows={3}
                    value={descriptionDraft?.taskId === selectedTask.id ? descriptionDraft.value : selectedServerTask?.description ?? ''}
                    disabled={!canEdit || Boolean(server.savingId)}
                    onChange={(e) => setDescriptionDraft({ taskId: selectedTask.id, value: e.target.value })}
                    onBlur={(e) => {
                      const desc = e.target.value.trim();
                      const taskId = selectedTask.id;
                      void server.change(taskId, { description: desc || null }).then((saved) => {
                        if (saved) setDescriptionDraft((current) => current?.taskId === taskId && current.value.trim() === desc ? null : current);
                      });
                    }}
                  />
                </div>

                <div className="task-inspector-section-heading">{t('taskPlanSection')}</div>
                <div className="grid grid-cols-2 gap-2.5">
                  <div className="flex flex-col gap-1">
                    <label htmlFor="task-status" className="text-on-surface-variant font-semibold">Trạng thái</label>
                    <select
                      id="task-status"
                      className="bg-surface-container border border-outline-variant/50 rounded-xl px-3 py-2 text-on-surface focus:outline-none focus:border-primary"
                      value={selectedTask.status}
                      disabled={!canEdit || Boolean(server.savingId)}
                      onChange={(e) => updateTask({ status: e.target.value as TaskStatus })}
                    >
                      <option value="TODO">Cần làm</option>
                      <option value="IN_PROGRESS">Đang làm</option>
                      <option value="DONE">Hoàn thành</option>
                    </select>
                  </div>
                  <div className="flex flex-col gap-1">
                    <label htmlFor="task-priority" className="text-on-surface-variant font-semibold">Mức ưu tiên</label>
                    <select
                      id="task-priority"
                      className="bg-surface-container border border-outline-variant/50 rounded-xl px-3 py-2 text-on-surface focus:outline-none focus:border-primary"
                      value={selectedServerTask?.priority ?? 'normal'}
                      disabled={!canEdit || Boolean(server.savingId)}
                      onChange={(e) => void server.change(selectedTask.id, { priority: e.target.value as ServerTask['priority'] })}
                    >
                      <option value="high">Cao</option>
                      <option value="normal">Trung bình</option>
                      <option value="low">Thấp</option>
                    </select>
                  </div>
                </div>

                <div className="flex flex-col gap-1">
                  <label htmlFor="task-due" className="text-on-surface-variant font-semibold">Hạn chót</label>
                  <input
                    id="task-due"
                    type="date"
                    className={`bg-surface-container border rounded-xl px-3 py-2 text-on-surface focus:outline-none focus:border-primary ${
                      selectedTask.dueAt && new Date(selectedTask.dueAt).getTime() < now && selectedTask.status !== 'DONE'
                        ? 'border-error/60 text-error font-semibold'
                        : 'border-outline-variant/50'
                    }`}
                    value={selectedServerTask?.dueAt ? localDateKey(new Date(selectedServerTask.dueAt)) : ''}
                    disabled={!canEdit || Boolean(server.savingId)}
                    onChange={(e) =>
                      void server.change(selectedTask.id, {
                        dueAt: e.target.value ? new Date(`${e.target.value}T23:59:59`).toISOString() : null,
                      })
                    }
                  />
                  {selectedTask.dueAt && new Date(selectedTask.dueAt).getTime() < now && selectedTask.status !== 'DONE' && (
                    <span className="cc-alert-danger text-[11px] font-medium flex items-center gap-1.5 mt-1 px-2.5 py-1.5 rounded-lg">
                      <Clock size={13} className="shrink-0" />
                      <span>Đã quá hạn ({Math.max(1, Math.round((now - new Date(selectedTask.dueAt).getTime()) / (1000 * 60 * 60 * 24)))} ngày) — Tự động cắm cờ Điểm nghẽn</span>
                    </span>
                  )}
                </div>

                {/* Vướng mắc thủ công */}
                <div className="flex flex-col gap-1">
                  <label htmlFor="task-blocked-reason" className="font-semibold flex items-center gap-1.5 text-error">
                    <AlertTriangle size={14} />
                    <span>Lý do vướng mắc (Nghẽn tiến độ)</span>
                  </label>
                  <textarea
                    id="task-blocked-reason"
                    rows={2}
                    className="w-full bg-surface-container border border-error/45 rounded-xl p-2.5 text-on-surface placeholder:text-on-surface-variant/55 focus:outline-none focus:border-error"
                    placeholder="Nhập nguyên nhân khiến công việc bị kẹt..."
                    value={blockedReasonDraft?.taskId === selectedTask.id ? blockedReasonDraft.value : selectedServerTask?.blockedReason ?? ''}
                    disabled={!canEdit || Boolean(server.savingId) || selectedTask.status === 'DONE'}
                    onChange={(e) => setBlockedReasonDraft({ taskId: selectedTask.id, value: e.target.value })}
                    onBlur={(e) => {
                      const reason = e.target.value.trim();
                      const taskId = selectedTask.id;
                      void server.change(taskId, { blockedReason: reason || null }).then((saved) => {
                        if (saved) setBlockedReasonDraft((current) => current?.taskId === taskId && current.value.trim() === reason ? null : current);
                      });
                    }}
                  />
                </div>

                {/* Nhãn phân loại */}
                <TaskLabelsManager
                  workspaceId={workspace.id}
                  labels={labels}
                  selectedLabelIds={selectedServerTask?.labelIds ?? []}
                  canEdit={canEdit}
                  busy={Boolean(server.savingId)}
                  onToggleLabel={(labelId, nextChecked) => {
                    const current = selectedServerTask?.labelIds ?? [];
                    const next = nextChecked
                      ? [...current, labelId]
                      : current.filter((id) => id !== labelId);
                    void server.setLabels(selectedTask.id, next);
                  }}
                  onLabelsChanged={() => {
                    loadLabels();
                    void server.reload();
                  }}
                />

                {/* Phụ trách */}
                <div className="flex flex-col gap-2">
                  <label className="text-on-surface-variant font-semibold">{locale === 'vi' ? 'Phân công thành viên' : 'Assignees'}</label>
                  <div className="flex flex-col gap-1.5 p-2 bg-surface-container rounded-xl border border-outline-variant/40 max-h-36 overflow-y-auto">
                    {members
                      .filter((member) => member.role === 'owner' || member.role === 'editor')
                      .map((member) => {
                        const checked = selectedServerTask?.assigneeIds?.includes(member.id) ?? false;
                        return (
                          <label key={member.id} className="flex items-center gap-2 p-1 rounded-lg hover:bg-surface-container-high cursor-pointer">
                            <input
                              type="checkbox"
                              checked={checked}
                              disabled={!canEdit}
                              onChange={(e) => {
                                const curr = selectedServerTask?.assigneeIds ?? [];
                                void server.assign(
                                  selectedTask.id,
                                  e.target.checked ? [...curr, member.id] : curr.filter((id) => id !== member.id)
                                );
                              }}
                              className="rounded accent-primary"
                            />
                            <span className="text-xs text-on-surface">{member.displayName}</span>
                          </label>
                        );
                      })}
                    {members.some((member) => member.role === 'viewer') && (
                      <p className="px-1 pt-1 text-[10px] text-on-surface-variant">
                        {locale === 'vi'
                          ? 'Thành viên chỉ xem (Viewer) không thể được phân công công việc.'
                          : 'Viewers cannot be assigned to tasks.'}
                      </p>
                    )}
                  </div>
                </div>

                {/* Subtasks Checklist */}
                <div className="flex flex-col gap-2 pt-2 border-t border-outline-variant/30">
                  <div className="flex items-center justify-between">
                    <span className="font-semibold text-on-surface">Nhiệm vụ con (Checklist)</span>
                    <span className="font-mono text-primary text-[11px]">
                      {selectedTask.checklist?.filter((i) => i.isDone).length ?? 0}/{selectedTask.checklist?.length ?? 0}
                    </span>
                  </div>
                  <div className="task-inspector-checklist-list flex flex-col gap-1.5 max-h-40 overflow-y-auto">
                    {selectedTask.checklist?.map((item) => (
                      <div key={item.id} className="task-checklist-item flex items-center justify-between gap-2 p-1.5 rounded-lg bg-surface-container">
                        <label className="flex items-center gap-2 min-w-0 cursor-pointer">
                          <input
                            type="checkbox"
                            checked={item.isDone}
                            disabled={!canEdit}
                            onChange={(e) =>
                              void server.checklist(selectedTask.id, {
                                type: 'update',
                                itemId: item.id,
                                changes: { isDone: e.target.checked },
                              })
                            }
                            className="accent-primary rounded"
                          />
                          <span className={`text-xs truncate ${item.isDone ? 'line-through text-on-surface-variant' : 'text-on-surface'}`}>
                            {item.title}
                          </span>
                        </label>
                        {canEdit && (
                          <button
                            type="button"
                            onClick={() => void server.checklist(selectedTask.id, { type: 'remove', itemId: item.id })}
                            className="text-on-surface-variant hover:text-error"
                          >
                            <X size={14} />
                          </button>
                        )}
                      </div>
                    ))}
                  </div>
                  {canEdit && (
                    <form
                      onSubmit={(e) => {
                        e.preventDefault();
                        const title = (checklistDraft?.taskId === selectedTask.id ? checklistDraft.value : '').trim();
                        if (!title) return;
                        void server.checklist(selectedTask.id, { type: 'add', title }).then((saved) => {
                          if (saved) setChecklistDraft(null);
                        });
                      }}
                      className="flex items-center gap-1.5 mt-1"
                    >
                      <input
                        aria-label="Thêm một bước"
                        placeholder="Thêm việc cần làm..."
                        className="flex-1 bg-surface-container border border-outline-variant/50 rounded-lg px-2.5 py-1.5 text-xs text-on-surface"
                        value={checklistDraft?.taskId === selectedTask.id ? checklistDraft.value : ''}
                        onChange={(e) => setChecklistDraft({ taskId: selectedTask.id, value: e.target.value })}
                      />
                      <button type="submit" aria-label="Thêm bước" className="px-2.5 py-1.5 bg-primary hover:brightness-105 text-on-primary rounded-lg font-extrabold text-xs transition-all">
                        +
                      </button>
                    </form>
                  )}
                </div>

                {/* Task Attachments */}
                <AttachmentsSection
                  key={`task-${selectedTask.id}`}
                  workspaceId={workspace.id}
                  targetType="task"
                  targetId={selectedTask.id}
                  canEdit={canEdit}
                  lastAttachmentEvent={lastAttachmentChanged}
                />

                {/* Task Discussions & Comments */}
                <TaskCommentsSection
                  key={selectedTask.id}
                  workspaceId={workspace.id}
                  taskId={selectedTask.id}
                  canEdit={canEdit}
                  currentUserId={user?.id}
                  currentUserRole={workspace.role}
                  members={members}
                  lastCommentCreatedEvent={lastCommentCreated}
                  lastCommentUpdatedEvent={lastCommentUpdated}
                  lastCommentDeletedEvent={lastCommentDeleted}
                />

                {activeView === 'kanban' && (placedTaskIds.has(selectedTask.id) || canEdit) && (
                  <button
                    type="button"
                    disabled={!placedTaskIds.has(selectedTask.id) && (canvas.loading || Boolean(canvas.error))}
                    className="p-2.5 rounded-xl bg-primary/10 border border-primary/35 hover:bg-primary/15 text-primary font-bold transition-all flex items-center justify-center gap-2 mt-2 disabled:opacity-50"
                    onClick={() => openTaskOnCanvas(selectedTask.id)}
                  >
                    <Network size={16} />
                    <span>
                      {placedTaskIds.has(selectedTask.id) ? t('locateOnCanvas') : t('placeOnCanvas')}
                    </span>
                  </button>
                )}

                {activeView === 'canvas' && selectedNode?.type === 'task' && canEdit && (
                  <button
                    type="button"
                    className="p-2.5 rounded-xl bg-surface-container border border-outline-variant/50 hover:border-error/60 text-error font-bold transition-all flex items-center justify-center gap-2 mt-2"
                    onClick={removeSelected}
                  >
                    <Trash2 size={16} />
                    <span>Gỡ khỏi Canvas (vẫn giữ thẻ)</span>
                  </button>
                )}

                {canEdit && (
                  <button
                    type="button"
                    aria-label="Chuyển vào thùng rác"
                    className="cc-badge-danger p-2.5 rounded-xl border hover:brightness-95 font-bold transition-all flex items-center justify-center gap-2 mt-4"
                    onClick={() => void trashSelected('task')}
                  >
                    <Trash2 size={16} />
                    <span>Xóa vào thùng rác</span>
                  </button>
                )}
              </div>
            ) : (
              <div className="py-16 text-center text-on-surface-variant flex flex-col items-center gap-3">
                <MousePointerClick size={28} className="opacity-45 text-primary" />
                <span>Chọn một thẻ để xem và chỉnh sửa thông tin</span>
              </div>
            )}

            {activeView === 'canvas' && unplacedTasks.length > 0 && (
              <div className="pt-3 border-t border-outline-variant/30 flex flex-col gap-2">
                <span className="text-on-surface-variant font-semibold">Công việc chưa đưa lên Canvas ({unplacedTasks.length})</span>
                <div className="flex flex-col gap-1.5 max-h-36 overflow-y-auto">
                  {unplacedTasks.map((t) => (
                    <button
                      key={t.id}
                      type="button"
                      onClick={() => addTaskNode(t.id)}
                      className="flex items-center justify-between p-2 rounded-lg bg-surface-container hover:bg-surface-container-high border border-outline-variant/30 text-left text-xs text-on-surface"
                    >
                      <span className="truncate">{t.title}</span>
                      <Plus size={14} className="text-primary shrink-0" />
                    </button>
                  ))}
                </div>
              </div>
            )}
          </div>
        </aside>

        {/* ================= MODAL: QUẢN LÝ TẤT CẢ KHÔNG GIAN LÀM VIỆC (WORKSPACE HUB) ================= */}
        {isWorkspaceHubOpen && (
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 modal-backdrop-smooth p-4">
            <div className="bg-surface-container-low border border-outline-variant/60 rounded-3xl max-w-2xl w-full shadow-2xl flex flex-col max-h-[85vh] overflow-hidden modal-dialog-smooth">
              {/* Header */}
              <div className="p-6 border-b border-outline-variant/30 flex items-center justify-between">
                <div className="flex items-center gap-3">
                  <div className="w-10 h-10 rounded-xl bg-gradient-to-tr from-primary to-primary-container flex items-center justify-center text-on-primary">
                    <Building2 size={20} />
                  </div>
                  <div>
                    <h2 className="text-lg font-bold text-white">Quản lý Không gian làm việc</h2>
                    <p className="text-xs text-on-surface-variant">
                      Chuyển đổi, tạo mới, chỉnh sửa và quản lý các không gian bạn sở hữu hoặc tham gia.
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setIsWorkspaceHubOpen(false)}
                  className="w-8 h-8 rounded-lg text-on-surface-variant hover:text-white hover:bg-surface-container flex items-center justify-center"
                >
                  <X size={18} />
                </button>
              </div>

              {/* Tabs & Search */}
              <div className="px-6 pt-4 pb-2 flex flex-wrap items-center justify-between gap-3 border-b border-outline-variant/20">
                <div className="flex items-center gap-1 bg-surface-container p-1 rounded-xl text-xs font-semibold">
                  <button
                    type="button"
                    onClick={() => setWorkspaceHubTab('all')}
                    className={`px-3 py-1.5 rounded-lg transition-all ${
                      workspaceHubTab === 'all' ? 'bg-primary text-on-primary' : 'text-on-surface-variant hover:text-white'
                    }`}
                  >
                    Tất cả ({workspaces.length})
                  </button>
                  <button
                    type="button"
                    onClick={() => setWorkspaceHubTab('owned')}
                    className={`px-3 py-1.5 rounded-lg transition-all ${
                      workspaceHubTab === 'owned' ? 'bg-primary text-on-primary' : 'text-on-surface-variant hover:text-white'
                    }`}
                  >
                    👑 Làm chủ ({ownedWorkspaces.length})
                  </button>
                  <button
                    type="button"
                    onClick={() => setWorkspaceHubTab('joined')}
                    className={`px-3 py-1.5 rounded-lg transition-all ${
                      workspaceHubTab === 'joined' ? 'bg-primary text-on-primary' : 'text-on-surface-variant hover:text-white'
                    }`}
                  >
                    🤝 Tham gia ({joinedWorkspaces.length})
                  </button>
                  <button
                    type="button"
                    onClick={() => setWorkspaceHubTab('invitations')}
                    className={`px-3 py-1.5 rounded-lg transition-all flex items-center gap-1.5 ${
                      workspaceHubTab === 'invitations'
                        ? 'bg-primary text-on-primary'
                        : 'text-on-surface-variant hover:text-white'
                    }`}
                  >
                    <span>Lời mời</span>
                    {invitations.length > 0 && (
                      <span className="w-4 h-4 rounded-full bg-rose-500 text-white text-[10px] flex items-center justify-center font-bold">
                        {invitations.length}
                      </span>
                    )}
                  </button>
                </div>

                <button
                  type="button"
                  onClick={() => setIsCreateWorkspaceModalOpen(true)}
                  className="px-3.5 py-1.5 rounded-xl bg-gradient-to-r from-primary to-[#51c6b8] text-on-primary text-xs font-bold flex items-center gap-1.5 shadow-sm hover:brightness-110"
                >
                  <Plus size={16} />
                  <span>Tạo không gian mới</span>
                </button>
              </div>

              {/* Body Content */}
              <div className="flex-1 overflow-y-auto p-6 flex flex-col gap-3">
                {workspaceHubTab === 'invitations' ? (
                  invitations.length === 0 ? (
                    <div className="py-12 text-center text-on-surface-variant flex flex-col items-center gap-2">
                      <Mail size={32} className="opacity-40" />
                      <span>Không có lời mời tham gia workspace nào đang chờ.</span>
                    </div>
                  ) : (
                    invitations.map((inv) => (
                      <div
                        key={inv.id}
                        className="p-4 rounded-2xl bg-surface-container border border-outline-variant/40 flex items-center justify-between gap-4"
                      >
                        <div className="flex items-center gap-3 min-w-0">
                          <div className="w-10 h-10 rounded-xl bg-primary/20 text-primary flex items-center justify-center font-bold">
                            <Mail size={20} />
                          </div>
                          <div className="flex flex-col min-w-0">
                            <span className="font-bold text-white text-sm truncate">
                              {inv.workspace.name}
                            </span>
                            <span className="text-xs text-on-surface-variant">
                              Vai trò được chỉ định: <strong className="text-primary">{inv.role}</strong>
                            </span>
                          </div>
                        </div>

                        <div className="flex items-center gap-2">
                          <button
                            type="button"
                            onClick={() => void handleDeclineInvitation(inv.id)}
                            className="px-3 py-1.5 rounded-xl border border-outline-variant/50 text-xs font-semibold text-on-surface-variant hover:text-white hover:bg-surface-container-high transition-colors"
                          >
                            Từ chối
                          </button>
                          <button
                            type="button"
                            onClick={() => void handleAcceptInvitation(inv.id)}
                            className="px-4 py-1.5 rounded-xl bg-primary text-on-primary text-xs font-bold shadow-sm hover:brightness-110"
                          >
                            Chấp nhận tham gia
                          </button>
                        </div>
                      </div>
                    ))
                  )
                ) : filteredHubWorkspaces.length === 0 ? (
                  <div className="py-12 text-center text-on-surface-variant flex flex-col items-center gap-2">
                    <Building2 size={32} className="opacity-40" />
                    <span>Không tìm thấy không gian làm việc nào phù hợp.</span>
                  </div>
                ) : (
                  filteredHubWorkspaces.map((ws) => {
                    const isCurrent = ws.id === workspace.id;
                    const isOwner = ws.role === 'owner';

                    return (
                      <div
                        key={ws.id}
                        className={`p-4 rounded-2xl border transition-all flex flex-col gap-3 ${
                          isCurrent
                            ? 'bg-primary/10 border-primary/50 shadow-[0_0_15px_rgba(107,216,203,0.15)]'
                            : 'bg-surface-container border-outline-variant/40 hover:border-outline-variant'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-3">
                          <div className="flex items-center gap-3 min-w-0">
                            <div className="w-10 h-10 rounded-xl bg-surface-container-highest border border-outline-variant/40 flex items-center justify-center text-primary font-bold text-base shrink-0">
                              {ws.name.slice(0, 1).toUpperCase()}
                            </div>
                            <div className="flex flex-col min-w-0">
                              <div className="flex items-center gap-2">
                                <span className="font-bold text-white text-sm truncate">{ws.name}</span>
                                {isCurrent && (
                                  <span className="px-2 py-0.2 rounded-full bg-emerald-500/20 text-emerald-300 text-[10px] font-bold border border-emerald-500/30 flex items-center gap-1">
                                    <Check size={12} /> Đang mở
                                  </span>
                                )}
                              </div>
                              <span className="text-xs text-on-surface-variant line-clamp-1 mt-0.5">
                                {ws.description || 'Chưa có mô tả mục tiêu dự án.'}
                              </span>
                            </div>
                          </div>

                          <span
                            className={`px-2.5 py-1 rounded-lg text-xs font-bold border shrink-0 ${
                              isOwner
                                ? 'bg-primary/15 border-primary/40 text-primary'
                                : ws.role === 'editor'
                                ? 'bg-secondary/15 border-secondary/40 text-secondary'
                                : 'bg-surface-container-highest border-outline-variant/50 text-slate-300'
                            }`}
                          >
                            {isOwner ? '👑 Chủ sở hữu' : ws.role === 'editor' ? 'Biên tập viên' : 'Người xem'}
                          </span>
                        </div>

                        {/* Card Actions */}
                        <div className="pt-2 border-t border-outline-variant/30 flex items-center justify-between text-xs">
                          <span className="text-[11px] text-on-surface-variant font-mono">
                            Mã: #{ws.id.slice(0, 8)}
                          </span>

                          <div className="flex items-center gap-2">
                            {isOwner ? (
                              <>
                                <button
                                  type="button"
                                  onClick={() => setMembersDialogWorkspace(ws)}
                                  className="px-2.5 py-1 rounded-lg text-primary hover:bg-primary/10 font-semibold"
                                >
                                  {t('manageMembers')}
                                </button>
                                <button
                                  type="button"
                                  onClick={() =>
                                    setEditingWorkspace({
                                      id: ws.id,
                                      name: ws.name,
                                      description: ws.description || '',
                                    })
                                  }
                                  className="px-2.5 py-1 rounded-lg text-slate-300 hover:text-white hover:bg-surface-container-high transition-colors flex items-center gap-1"
                                >
                                  <Edit3 size={13} />
                                  <span>Sửa</span>
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setWorkspaceToDelete(ws)}
                                  className="px-2.5 py-1 rounded-lg text-rose-300 hover:text-rose-200 hover:bg-rose-500/15 transition-colors flex items-center gap-1"
                                >
                                  <Trash2 size={13} />
                                  <span>{locale === 'vi' ? 'Xóa' : 'Delete'}</span>
                                </button>
                              </>
                            ) : (
                              <button
                                type="button"
                                onClick={() => setWorkspaceToLeave(ws)}
                                className="px-2.5 py-1 rounded-lg text-rose-300 hover:text-rose-200 hover:bg-rose-500/15 transition-colors flex items-center gap-1"
                              >
                                <LogOut size={13} />
                                <span>Rời khỏi</span>
                              </button>
                            )}

                            {!isCurrent && (
                              <button
                                type="button"
                                onClick={() => {
                                  onWorkspaceChange(ws.id);
                                  setIsWorkspaceHubOpen(false);
                                }}
                                className="px-3.5 py-1 rounded-lg bg-surface-container-high hover:bg-primary hover:text-on-primary text-primary font-bold transition-all border border-primary/30"
                              >
                                Chuyển tới →
                              </button>
                            )}
                          </div>
                        </div>
                      </div>
                    );
                  })
                )}
              </div>
            </div>
          </div>
        )}

        {membersDialogWorkspace && (
          <WorkspaceShareDialog
            key={membersDialogWorkspace.id}
            workspace={membersDialogWorkspace.id === workspace.id ? workspace : membersDialogWorkspace}
            currentUserId={user.id}
            onClose={() => setMembersDialogWorkspace(null)}
            onMembersChanged={() => {
              if (membersDialogWorkspace.id === workspace.id) void listAllMembers(workspace.id).then(setMembers);
            }}
            onOwnershipTransferred={() => {
              if (membersDialogWorkspace.id === workspace.id) {
                onRoleChanged('editor');
                setMembersDialogWorkspace((prev) => (prev ? { ...prev, role: 'editor' } : null));
              }
              void onWorkspacesRefresh?.();
            }}
          />
        )}

        {/* ================= MODAL: TẠO KHÔNG GIAN LÀM VIỆC MỚI ================= */}
        {isCreateWorkspaceModalOpen && (
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 modal-backdrop-smooth p-4">
            <div className="bg-surface-container-low border border-outline-variant/60 rounded-3xl p-6 max-w-lg w-full shadow-2xl flex flex-col gap-4 modal-dialog-smooth text-on-surface">
              <div className="flex items-center justify-between pb-2 border-b border-outline-variant/30">
                <div className="flex items-center gap-2.5">
                  <div className="w-8 h-8 rounded-lg bg-primary/20 text-primary flex items-center justify-center">
                    <Plus size={18} />
                  </div>
                  <h3 className="text-base font-bold text-on-surface">{t('createWorkspace')}</h3>
                </div>
                <button
                  type="button"
                  onClick={() => setIsCreateWorkspaceModalOpen(false)}
                  className="text-on-surface-variant hover:text-on-surface"
                >
                  <X size={18} />
                </button>
              </div>

              <form onSubmit={handleCreateWorkspace} className="flex flex-col gap-3.5 text-xs">
                <div className="flex flex-col gap-1">
                  <label htmlFor="create-ws-name" className="text-on-surface font-bold">
                    {t('workspaceName')} <span className="text-primary">*</span>
                  </label>
                  <input
                    id="create-ws-name"
                    required
                    maxLength={120}
                    placeholder="Ví dụ: Dự án Thiết kế Sản phẩm 2026..."
                    value={createWsName}
                    onChange={(e) => setCreateWsName(e.target.value)}
                    className="bg-surface-container border border-outline-variant/60 rounded-xl px-3.5 py-2.5 text-on-surface placeholder:text-on-surface-variant/50 focus:outline-none focus:border-primary"
                  />
                </div>

                <div className="flex flex-col gap-1">
                  <label htmlFor="create-ws-desc" className="text-on-surface font-bold">
                    {t('dashboardDescription')}
                  </label>
                  <textarea
                    id="create-ws-desc"
                    rows={2}
                    maxLength={2000}
                    placeholder="Mục đích và phạm vi công việc..."
                    value={createWsDesc}
                    onChange={(e) => setCreateWsDesc(e.target.value)}
                    className="bg-surface-container border border-outline-variant/60 rounded-xl px-3.5 py-2.5 text-on-surface placeholder:text-on-surface-variant/50 focus:outline-none focus:border-primary"
                  />
                </div>

                <StarterTemplatePicker
                  value={createWsTemplate}
                  onChange={setCreateWsTemplate}
                  disabled={isCreatingWs}
                />

                {createWsError && (
                  <div className="p-3 rounded-xl cc-alert-danger text-xs">
                    {createWsError}
                  </div>
                )}

                <div className="flex items-center justify-end gap-2 pt-2">
                  <button
                    type="button"
                    onClick={() => setIsCreateWorkspaceModalOpen(false)}
                    className="px-4 py-2 rounded-xl text-on-surface-variant hover:text-on-surface hover:bg-surface-container text-xs font-semibold"
                  >
                    {t('cancel')}
                  </button>
                  <button
                    type="submit"
                    disabled={isCreatingWs || !createWsName.trim()}
                    className="px-5 py-2 rounded-xl bg-primary text-on-primary font-bold text-xs shadow-md hover:brightness-105 active:scale-95 transition-all"
                  >
                    {isCreatingWs ? t('saving') : t('createWorkspace')}
                  </button>
                </div>
              </form>
            </div>
          </div>
        )}

        {/* ================= MODAL: SỬA TÊN & MÔ TẢ KHÔNG GIAN ================= */}
        {editingWorkspace && (
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 modal-backdrop-smooth p-4">
            <div className="bg-surface-container-high border border-outline-variant/60 rounded-3xl p-6 max-w-md w-full shadow-2xl flex flex-col gap-4 modal-dialog-smooth">
              <div className="flex items-center justify-between pb-2 border-b border-outline-variant/30">
                <h3 className="text-base font-bold text-white">Chỉnh sửa thông tin không gian</h3>
                <button type="button" onClick={() => setEditingWorkspace(null)} className="text-on-surface-variant hover:text-white">
                  <X size={18} />
                </button>
              </div>

              <form onSubmit={handleSaveWorkspaceEdit} className="flex flex-col gap-3.5 text-xs">
                <div className="flex flex-col gap-1">
                  <label htmlFor="edit-ws-name" className="text-slate-200 font-bold">
                    Tên không gian làm việc
                  </label>
                  <input
                    id="edit-ws-name"
                    required
                    maxLength={120}
                    value={editingWorkspace.name}
                    onChange={(e) => setEditingWorkspace({ ...editingWorkspace, name: e.target.value })}
                    className="bg-surface-container border border-outline-variant/60 rounded-xl px-3.5 py-2.5 text-white focus:outline-none focus:border-primary"
                  />
                </div>

                <div className="flex flex-col gap-1">
                  <label htmlFor="edit-ws-desc" className="text-slate-200 font-bold">
                    Mô tả
                  </label>
                  <textarea
                    id="edit-ws-desc"
                    rows={2}
                    maxLength={2000}
                    value={editingWorkspace.description}
                    onChange={(e) => setEditingWorkspace({ ...editingWorkspace, description: e.target.value })}
                    className="bg-surface-container border border-outline-variant/60 rounded-xl px-3.5 py-2.5 text-white focus:outline-none focus:border-primary"
                  />
                </div>

                <div className="flex items-center justify-end gap-2 pt-2">
                  <button
                    type="button"
                    onClick={() => setEditingWorkspace(null)}
                    className="px-4 py-2 rounded-xl text-on-surface-variant hover:text-white"
                  >
                    Hủy
                  </button>
                  <button
                    type="submit"
                    disabled={hubActionBusy || !editingWorkspace.name.trim()}
                    className="px-5 py-2 rounded-xl bg-primary text-on-primary font-bold text-xs shadow-md hover:brightness-110"
                  >
                    {hubActionBusy ? 'Đang lưu...' : 'Lưu thay đổi'}
                  </button>
                </div>
              </form>
            </div>
          </div>
        )}

        {/* ================= MODAL: XÁC NHẬN XÓA KHÔNG GIAN ================= */}
        {workspaceToDelete && (
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 modal-backdrop-smooth p-4">
            <div className="bg-surface-container-high border border-rose-500/40 rounded-3xl p-6 max-w-md w-full shadow-2xl flex flex-col gap-4 text-xs modal-dialog-smooth">
              <div className="flex items-center gap-3 text-rose-300">
                <AlertTriangle size={24} />
                <h3 className="text-base font-bold text-white">Xác nhận xóa Không gian làm việc</h3>
              </div>
              <p className="text-slate-300">
                Bạn có chắc chắn muốn xóa không gian <strong className="text-white font-bold">{workspaceToDelete.name}</strong> không? Toàn bộ thẻ Kanban, bản vẽ Canvas và tài liệu bên trong sẽ bị xóa vĩnh viễn và không thể khôi phục.
              </p>
              <div className="flex items-center justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setWorkspaceToDelete(null)}
                  className="px-4 py-2 rounded-xl text-on-surface-variant hover:text-white"
                >
                  Hủy
                </button>
                <button
                  type="button"
                  disabled={hubActionBusy}
                  onClick={handleDeleteWorkspace}
                  className="px-5 py-2 rounded-xl bg-rose-600 hover:bg-rose-500 text-white font-bold shadow-md"
                >
                  {hubActionBusy ? 'Đang xóa...' : 'Xóa vĩnh viễn'}
                </button>
              </div>
            </div>
          </div>
        )}

        {/* ================= MODAL: XÁC NHẬN RỜI KHÔNG GIAN ================= */}
        {workspaceToLeave && (
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 modal-backdrop-smooth p-4">
            <div className="bg-surface-container-high border border-outline-variant/60 rounded-3xl p-6 max-w-md w-full shadow-2xl flex flex-col gap-4 text-xs modal-dialog-smooth">
              <div className="flex items-center gap-3 text-amber-300">
                <LogOut size={22} />
                <h3 className="text-base font-bold text-white">Rời khỏi không gian làm việc</h3>
              </div>
              <p className="text-slate-300">
                Bạn sẽ không thể xem hoặc chỉnh sửa các công việc trong <strong className="text-white font-bold">{workspaceToLeave.name}</strong> nữa trừ khi được chủ sở hữu mời lại.
              </p>
              <div className="flex items-center justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setWorkspaceToLeave(null)}
                  className="px-4 py-2 rounded-xl text-on-surface-variant hover:text-white"
                >
                  Hủy
                </button>
                <button
                  type="button"
                  disabled={hubActionBusy}
                  onClick={handleLeaveWorkspace}
                  className="px-5 py-2 rounded-xl bg-rose-600 hover:bg-rose-500 text-white font-bold shadow-md"
                >
                  {hubActionBusy ? 'Đang xử lý...' : 'Xác nhận rời khỏi'}
                </button>
              </div>
            </div>
          </div>
        )}

        {/* ================= MODAL: TẠO CÔNG VIỆC MỚI NHANH (N) ================= */}
        {isNewTaskModalOpen && (
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 modal-backdrop-smooth p-4">
            <form role="dialog" aria-modal="true" aria-labelledby="new-task-title" className="cc-floating-panel bg-surface-container-low border border-outline-variant/60 rounded-2xl p-6 max-w-md w-full shadow-2xl flex flex-col gap-4 modal-dialog-smooth" onSubmit={async (event) => {
              event.preventDefault();
              const title = newTaskTitle.trim();
              if (!canEdit || !title) return;
              const created = await server.create(newTaskStatus, title);
              if (created) {
                setNewTaskTitle('');
                setIsNewTaskModalOpen(false);
                setSelectedTaskId(created.id);
                setMobilePanelOpen(true);
              }
            }}>
              <div className="flex items-center justify-between pb-2.5 border-b border-outline-variant/40">
                <div className="flex items-center gap-2.5 text-on-surface font-bold text-base">
                  <span className="w-8 h-8 rounded-lg bg-primary/15 text-primary flex items-center justify-center">
                    <Plus size={18} strokeWidth={2.5} />
                  </span>
                  <h2 id="new-task-title">{t('createTaskDialog')}</h2>
                </div>
                <button type="button" aria-label={t('dashboardClose')} onClick={() => setIsNewTaskModalOpen(false)} className="text-on-surface-variant hover:text-on-surface p-1 rounded-lg">
                  <X size={18} />
                </button>
              </div>
              <div className="flex flex-col gap-3">
                <label htmlFor="new-task-name" className="text-xs text-on-surface-variant font-semibold">{t('newTaskName')}</label>
                <input
                  id="new-task-name"
                  autoFocus
                  required
                  maxLength={200}
                  placeholder={t('newTaskPlaceholder')}
                  value={newTaskTitle}
                  onChange={(e) => setNewTaskTitle(e.target.value)}
                  className="bg-surface-container border border-outline-variant/60 rounded-xl px-3.5 py-2.5 text-xs text-on-surface focus:outline-none focus:border-primary"
                />
                <label htmlFor="new-task-status" className="text-xs text-on-surface-variant font-semibold">{t('initialTaskStatus')}</label>
                <select
                  id="new-task-status"
                  value={newTaskStatus}
                  onChange={(e) => setNewTaskStatus(e.target.value as TaskStatus)}
                  className="bg-surface-container border border-outline-variant/60 rounded-xl px-3.5 py-2.5 text-xs text-on-surface focus:outline-none focus:border-primary"
                >
                  <option value="TODO">{t('TODO')}</option>
                  <option value="IN_PROGRESS">{t('IN_PROGRESS')}</option>
                  <option value="DONE">{t('DONE')}</option>
                </select>
                {server.error === 'save' && <p role="alert" className="text-xs text-error">{t('saveFailed')}</p>}
              </div>
              <div className="flex items-center justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setIsNewTaskModalOpen(false)}
                  className="px-4 py-2 rounded-xl text-xs font-semibold text-on-surface-variant hover:text-on-surface hover:bg-surface-container"
                >
                  {t('cancel')}
                </button>
                <button
                  type="submit"
                  disabled={!canEdit || !newTaskTitle.trim() || Boolean(server.savingId)}
                  className="px-4 py-2 rounded-xl bg-primary hover:brightness-105 text-on-primary font-bold text-xs shadow-sm active:scale-95 transition-all disabled:opacity-50"
                >
                  {t('submitNewTask')}
                </button>
              </div>
            </form>
          </div>
        )}

        {/* ================= MODAL: THÀNH VIÊN VÀ CỘNG TÁC ================= */}
        {/* ================= CONFIRMATION MODAL CHO SOFT BLOCKER ================= */}
        {pendingDoneTask && (
          <div className="confirm-backdrop" role="dialog" aria-modal="true" aria-labelledby="confirm-blocked-title">
            <div className="confirm-dialog confirm-blocked-dialog">
              <div className="confirm-blocked-header">
                <AlertTriangle size={24} className="warning-icon" />
                <h2 id="confirm-blocked-title">{t('confirmBlockedTitle')}</h2>
              </div>
              <p>{t('confirmBlockedDesc')}</p>
              <ul className="confirm-blocked-list">
                {pendingDoneTask.blockers.map((blocker) => (
                  <li key={blocker.id}>
                    <strong>{blocker.title}</strong> <span>({t(blocker.status)})</span>
                  </li>
                ))}
              </ul>
              <p className="confirm-blocked-question">{t('confirmBlockedQuestion')}</p>
              <div className="confirm-actions">
                <button type="button" className="secondary-action" onClick={() => setPendingDoneTask(null)}>
                  {t('cancel')}
                </button>
                <button
                  type="button"
                  className="confirm-warning-btn"
                  onClick={() => {
                    const taskId = pendingDoneTask.id;
                    setPendingDoneTask(null);
                    setBlockedReasonDraft(null);
                    void server.move(taskId, 'DONE');
                  }}
                >
                  {t('proceedDone')}
                </button>
              </div>
            </div>
          </div>
        )}
        {isHistoryOpen && (
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 backdrop-blur-md p-4 animate-in fade-in" role="dialog" aria-modal="true" aria-labelledby="canvas-history-title">
            <div className="cc-floating-panel w-full max-w-lg rounded-2xl border border-outline-variant/55 bg-surface-container-low p-6 shadow-2xl flex flex-col gap-4 max-h-[82vh]">
              <div className="flex items-center justify-between gap-3">
                <div>
                  <h2 id="canvas-history-title" className="text-base font-bold text-on-surface flex items-center gap-2">
                    <History size={18} className="text-primary" />
                    <span>{t('canvasHistoryTitle')}</span>
                  </h2>
                  <p className="text-xs text-on-surface-variant mt-0.5">{t('canvasHistoryRestoreHint')}</p>
                </div>
                <button
                  type="button"
                  aria-label={t('dashboardClose')}
                  onClick={() => setIsHistoryOpen(false)}
                  className="p-1.5 rounded-lg text-on-surface-variant hover:text-on-surface hover:bg-surface-container"
                >
                  <X size={18} />
                </button>
              </div>
              {historyError && (
                <div role="alert" className="cc-alert-danger rounded-xl p-3 text-xs font-medium">
                  {historyError}
                </div>
              )}
              <div className="flex-1 overflow-y-auto space-y-2.5 pr-1">
                {historyLoading ? (
                  <p className="text-xs text-on-surface-variant py-6 text-center">{t('loading')}</p>
                ) : historyItems.length === 0 ? (
                  <p className="text-xs text-on-surface-variant py-6 text-center">{t('canvasHistoryEmpty')}</p>
                ) : (
                  historyItems.map((item) => (
                    <div key={item.id} className="flex items-center justify-between gap-3 rounded-xl border border-outline-variant/45 bg-surface-container p-3">
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-2 text-xs font-bold text-on-surface">
                          <span className="cc-badge-teal px-2 py-0.5 rounded-md border text-[11px]">
                            {t('canvasHistoryVersion')} #{item.version}
                          </span>
                          <span className="truncate">{item.summary}</span>
                        </div>
                        <p className="text-[11px] text-on-surface-variant mt-1">
                          {item.createdBy.displayName} · {new Date(item.createdAt).toLocaleString()} · {item.nodeCount} {t('canvasHistoryNodes')}, {item.edgeCount} {t('canvasHistoryEdges')}
                        </p>
                      </div>
                      <button
                        type="button"
                        disabled={Boolean(historyRestoringId) || item.version === canvas.version}
                        onClick={() => void handleRestoreSnapshot(item.id)}
                        className="px-3 py-1.5 rounded-lg bg-primary text-on-primary text-xs font-bold hover:brightness-105 disabled:opacity-45 shrink-0"
                      >
                        {historyRestoringId === item.id ? t('canvasHistoryRestoring') : t('canvasHistoryRestore')}
                      </button>
                    </div>
                  ))
                )}
              </div>
            </div>
          </div>
        )}
        {isCommandPaletteOpen && (
          <CommandPalette
            currentWorkspace={workspace}
            workspaces={workspaces}
            tasks={boardTasks}
            canvasNodes={nodes}
            canEdit={canEdit}
            onClose={() => setIsCommandPaletteOpen(false)}
            onNewTask={() => setIsNewTaskModalOpen(true)}
            onNewNote={addNote}
            onNewFrame={addFrame}
            onSwitchView={(view, subMode) => {
              setActiveView(view);
              if (view === 'kanban' && subMode) setKanbanViewMode(subMode);
              setMobilePanelOpen(false);
            }}
            onSelectTask={(taskId) => {
              setActiveView('kanban');
              setSelectedTaskId(taskId);
              const draft = window.sessionStorage.getItem(draftKey(taskId));
              setTaskDraftId(draft === null ? null : taskId);
              setTaskDraft(draft ?? '');
              setMobilePanelOpen(true);
            }}
            onSelectCanvasNode={(targetNode) => {
              requestedCanvasFocus.current = targetNode;
              setSelectedId(targetNode.id);
              setSelectedEdgeId(null);
              setActiveView('canvas');
              setMobilePanelOpen(true);
            }}
            onSwitchWorkspace={(id) => onWorkspaceChange(id)}
            onExportCsv={handleExportCsv}
            onExportPng={handleExportPng}
          />
        )}
      </div>
    </TaskContext.Provider>
  );
}
