import { useEffect, useRef, useState, useCallback } from 'react';
import { io, Socket } from 'socket.io-client';
import { handleSocketAuthError } from './useSessionSocket';

export type SelectionTarget = {
  nodeId: string | null;
  taskId: string | null;
};

export type PresenceMember = {
  userId: string;
  displayName: string;
  email: string;
  role: string;
  isOnline: boolean;
  selection?: SelectionTarget | null;
};

export type CursorPosition = {
  userId: string;
  displayName: string;
  x: number;
  y: number;
};

export type TaskMutatedEvent = {
  workspaceId: string;
  taskId: string;
  action: 'created' | 'updated' | 'status_changed' | 'trashed' | 'restored';
  updatedByUserId: string;
};

export type CanvasBumpedEvent = {
  workspaceId: string;
  canvasVersion: string;
  updatedByUserId: string;
};

export type CommentCreatedEvent = {
  workspaceId: string;
  taskId: string;
  commentId: string;
  authorName: string;
};

export type CommentMutatedEvent = {
  workspaceId: string;
  taskId: string;
  commentId: string;
};

export type AssignmentNotifyEvent = {
  workspaceId: string;
  taskId: string;
  taskTitle: string;
};

export type AttachmentChangedEvent = {
  workspaceId: string;
  targetType: 'task' | 'note';
  targetId: string;
};

export type MentionNotifyEvent = {
  commentId: string;
  workspaceId: string;
  taskId: string;
  taskTitle: string;
  authorName: string;
  contentPreview: string;
};

export type UseWorkspaceSocketOptions = {
  workspaceId?: string | null;
  onPresenceChange?: (members: PresenceMember[]) => void;
  onCursorUpdated?: (cursor: CursorPosition) => void;
  onTaskMutated?: (event: TaskMutatedEvent) => void;
  onCanvasBumped?: (event: CanvasBumpedEvent) => void;
  onWorkspaceRejoined?: () => void;
  onCommentCreated?: (event: CommentCreatedEvent) => void;
  onCommentUpdated?: (event: CommentMutatedEvent) => void;
  onCommentDeleted?: (event: CommentMutatedEvent) => void;
  onMentionNotify?: (event: MentionNotifyEvent) => void;
  onAssignmentNotify?: (event: AssignmentNotifyEvent) => void;
  onAttachmentChanged?: (event: AttachmentChangedEvent) => void;
  onLabelsChanged?: () => void;
  onInvitationUpdated?: () => void;
  onAccessRevoked?: () => void;
  onSessionRevoked?: () => void;
  onRoleChanged?: (role: 'owner' | 'editor' | 'viewer') => void;
};

export function useWorkspaceSocket({
  workspaceId,
  onPresenceChange,
  onCursorUpdated,
  onTaskMutated,
  onCanvasBumped,
  onWorkspaceRejoined,
  onCommentCreated,
  onCommentUpdated,
  onCommentDeleted,
  onMentionNotify,
  onAssignmentNotify,
  onAttachmentChanged,
  onLabelsChanged,
  onInvitationUpdated,
  onAccessRevoked,
  onSessionRevoked,
  onRoleChanged,
}: UseWorkspaceSocketOptions) {
  const [isConnected, setIsConnected] = useState(false);
  const [onlineMembers, setOnlineMembers] = useState<PresenceMember[]>([]);
  const socketRef = useRef<Socket | null>(null);
  const lastHeartbeatAtRef = useRef<number>(0);
  const sendHeartbeatRef = useRef<(force?: boolean) => void>(() => {});
  const latestSelectionRef = useRef<SelectionTarget | null>(null);

  // Keep callback refs fresh without retriggering socket reconnection
  const callbacksRef = useRef({
    onPresenceChange,
    onCursorUpdated,
    onTaskMutated,
    onCanvasBumped,
    onWorkspaceRejoined,
    onCommentCreated,
    onCommentUpdated,
    onCommentDeleted,
    onMentionNotify,
    onAssignmentNotify,
    onAttachmentChanged,
    onLabelsChanged,
    onInvitationUpdated,
    onAccessRevoked,
    onSessionRevoked,
    onRoleChanged,
  });

  useEffect(() => {
    callbacksRef.current = {
      onPresenceChange,
      onCursorUpdated,
      onTaskMutated,
      onCanvasBumped,
      onWorkspaceRejoined,
      onCommentCreated,
      onCommentUpdated,
      onCommentDeleted,
      onMentionNotify,
      onAssignmentNotify,
      onAttachmentChanged,
      onLabelsChanged,
      onInvitationUpdated,
      onAccessRevoked,
      onSessionRevoked,
      onRoleChanged,
    };
  });

  useEffect(() => {
    if (!workspaceId) {
      if (socketRef.current) {
        socketRef.current.disconnect();
        socketRef.current = null;
      }
      return;
    }

    // Connect to the /realtime namespace via relative path proxied by Vite
    const socket = io('/realtime', {
      withCredentials: true,
      transports: ['websocket', 'polling'],
      reconnectionAttempts: Infinity,
      reconnectionDelay: 1000,
      reconnectionDelayMax: 5000,
    });

    socketRef.current = socket;
    let disposed = false;
    let hasJoined = false;
    let heartbeatInFlight = false;

    const sendHeartbeat = (force = false) => {
      if (!socket.connected) {
        if (force) {
          socket.connect();
        }
        return;
      }
      const now = Date.now();
      if (!force && now - lastHeartbeatAtRef.current < 10_000) return;
      if (force && (heartbeatInFlight || now - lastHeartbeatAtRef.current < 2_500)) return;

      lastHeartbeatAtRef.current = now;
      heartbeatInFlight = true;
      socket.emit(
        'presence:heartbeat',
        { workspaceId },
        (ack?: { success: boolean; restored?: boolean; role?: string; code?: string }) => {
          heartbeatInFlight = false;
          if (!ack) return;
          if (!ack.success && ack.code === 'ACCESS_REVOKED') {
            setOnlineMembers([]);
            callbacksRef.current.onAccessRevoked?.();
            return;
          }
          if (ack.success && ack.restored) {
            if (ack.role === 'owner' || ack.role === 'editor' || ack.role === 'viewer') {
              callbacksRef.current.onRoleChanged?.(ack.role);
            }
            callbacksRef.current.onWorkspaceRejoined?.();
          }
        },
      );
    };
    sendHeartbeatRef.current = sendHeartbeat;

    socket.on('connect', () => {
      setIsConnected(true);
      lastHeartbeatAtRef.current = Date.now();
      socket.emit('workspace:join', { workspaceId }, (ack?: { success: boolean; error?: string; code?: string; role?: string }) => {
        if (ack && !ack.success) {
          console.warn('[WorkspaceSocket] Join rejected:', ack.error);
          if (ack.code === 'ACCESS_REVOKED') callbacksRef.current.onAccessRevoked?.();
        }
        if (ack?.success) {
          if (ack.role === 'owner' || ack.role === 'editor' || ack.role === 'viewer') callbacksRef.current.onRoleChanged?.(ack.role);
          if (hasJoined) callbacksRef.current.onWorkspaceRejoined?.();
          hasJoined = true;
          if (latestSelectionRef.current) {
            socket.emit('selection:change', {
              workspaceId,
              nodeId: latestSelectionRef.current.nodeId,
              taskId: latestSelectionRef.current.taskId,
            });
          }
        }
      });
    });

    socket.on('disconnect', () => {
      setIsConnected(false);
    });

    socket.on('session:revoked', () => callbacksRef.current.onSessionRevoked?.());

    socket.on('connect_error', (err?: Error) => {
      void handleSocketAuthError(socket, err, () => disposed, () => callbacksRef.current.onSessionRevoked?.());
    });

    socket.on('presence:state', (payload: { members: PresenceMember[] }) => {
      setOnlineMembers(payload.members || []);
      callbacksRef.current.onPresenceChange?.(payload.members || []);
    });

    socket.on('cursor:updated', (payload: CursorPosition) => {
      callbacksRef.current.onCursorUpdated?.(payload);
    });

    socket.on('task:mutated', (payload: TaskMutatedEvent) => {
      callbacksRef.current.onTaskMutated?.(payload);
    });

    socket.on('canvas:bumped', (payload: CanvasBumpedEvent) => {
      callbacksRef.current.onCanvasBumped?.(payload);
    });

    socket.on('comment:created', (payload: CommentCreatedEvent) => {
      callbacksRef.current.onCommentCreated?.(payload);
    });

    socket.on('comment:updated', (payload: CommentMutatedEvent) => {
      callbacksRef.current.onCommentUpdated?.(payload);
    });

    socket.on('comment:deleted', (payload: CommentMutatedEvent) => {
      callbacksRef.current.onCommentDeleted?.(payload);
    });

    socket.on('mention:notify', (payload: MentionNotifyEvent) => {
      callbacksRef.current.onMentionNotify?.(payload);
    });

    socket.on('assignment:notify', (payload: AssignmentNotifyEvent) => {
      callbacksRef.current.onAssignmentNotify?.(payload);
    });

    socket.on('attachment:changed', (payload: AttachmentChangedEvent) => {
      callbacksRef.current.onAttachmentChanged?.(payload);
    });

    socket.on('labels:changed', () => {
      callbacksRef.current.onLabelsChanged?.();
    });

    socket.on('invitation:updated', () => {
      callbacksRef.current.onInvitationUpdated?.();
    });

    socket.on('workspace:access-revoked', (payload: { workspaceId: string }) => {
      if (payload.workspaceId !== workspaceId) return;
      setOnlineMembers([]);
      callbacksRef.current.onAccessRevoked?.();
    });

    socket.on('workspace:role-changed', (payload: { workspaceId: string; role: 'owner' | 'editor' | 'viewer' }) => {
      if (payload.workspaceId === workspaceId) callbacksRef.current.onRoleChanged?.(payload.role);
    });

    const handleVisibilityOrFocus = () => {
      if (document.visibilityState === 'visible') {
        sendHeartbeat(true);
      }
    };

    document.addEventListener('visibilitychange', handleVisibilityOrFocus);
    window.addEventListener('focus', handleVisibilityOrFocus);

    // Heartbeat every 15 seconds while active
    const heartbeatTimer = setInterval(() => {
      sendHeartbeat(false);
    }, 15_000);

    return () => {
      disposed = true;
      clearInterval(heartbeatTimer);
      document.removeEventListener('visibilitychange', handleVisibilityOrFocus);
      window.removeEventListener('focus', handleVisibilityOrFocus);
      if (socket.connected) {
        socket.emit('workspace:leave', { workspaceId });
      }
      socket.disconnect();
      socketRef.current = null;
      sendHeartbeatRef.current = () => {};
      setIsConnected(false);
      setOnlineMembers([]);
    };
  }, [workspaceId]);

  // Throttled cursor sender (~40ms / 25fps)
  const lastCursorSendRef = useRef<number>(0);
  const sendCursorMove = useCallback(
    (x: number, y: number) => {
      if (!socketRef.current || !socketRef.current.connected || !workspaceId) return;
      const now = Date.now();
      if (now - lastHeartbeatAtRef.current > 20_000) {
        sendHeartbeatRef.current(false);
      }
      if (now - lastCursorSendRef.current < 40) return;
      lastCursorSendRef.current = now;
      socketRef.current.emit('cursor:move', { workspaceId, x, y });
    },
    [workspaceId]
  );

  const sendSelectionChange = useCallback(
    (selection: SelectionTarget | null) => {
      const normalized =
        selection && (selection.nodeId || selection.taskId)
          ? { nodeId: selection.nodeId ?? null, taskId: selection.taskId ?? null }
          : null;
      latestSelectionRef.current = normalized;
      if (!socketRef.current || !socketRef.current.connected || !workspaceId) return;
      socketRef.current.emit('selection:change', {
        workspaceId,
        nodeId: normalized?.nodeId ?? null,
        taskId: normalized?.taskId ?? null,
      });
    },
    [workspaceId],
  );

  return {
    isConnected,
    onlineMembers,
    sendCursorMove,
    sendSelectionChange,
  };
}
