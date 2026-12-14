import { createContext } from 'react';
import type { Task, WorkspaceLabel } from './model';

export type RemoteSelection = {
  userId: string;
  displayName: string;
  email: string;
  nodeId: string | null;
  taskId: string | null;
};

export const TaskContext = createContext<{
  tasks: Task[];
  labels: WorkspaceLabel[];
  blockedBy: Map<string, Task[]>;
  now: number;
  canEdit?: boolean;
  remoteSelections?: RemoteSelection[];
  onResizeFrame?: (
    id: string,
    bounds: { x: number; y: number; width: number; height: number },
    phase: 'start' | 'move' | 'end',
  ) => void;
}>({ tasks: [], labels: [], blockedBy: new Map(), now: Date.now(), remoteSelections: [] });
