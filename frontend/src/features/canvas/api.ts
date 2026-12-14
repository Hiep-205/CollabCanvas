import { api } from '../../app/api';
import type { ServerTask } from '../tasks/api';
import type { CanvasEdge, CanvasNode, FrameColor, NoteColor } from './model';
import { relationKind } from './relationships';

type ApiNode = {
  id: string;
  type: 'task' | 'note' | 'frame';
  taskId: string | null;
  text: string | null;
  color: FrameColor | null;
  x: number;
  y: number;
  width?: number;
  height?: number;
  hidden: boolean;
};
type ApiEdge = { source: string; target: string; kind: 'association' | 'dependency' };
export type CanvasSnapshot = { version: string; nodes: ApiNode[]; edges: ApiEdge[] };

export function fromSnapshot(snapshot: CanvasSnapshot): { nodes: CanvasNode[]; edges: CanvasEdge[] } {
  const mapped: CanvasNode[] = snapshot.nodes.map((node) => {
    if (node.type === 'task') {
      return { id: node.id, type: 'task', position: { x: node.x, y: node.y }, hidden: node.hidden, data: { taskId: node.taskId! } };
    }
    if (node.type === 'frame') {
      const width = node.width ?? 560;
      const height = node.height ?? 360;
      return {
        id: node.id,
        type: 'frame',
        position: { x: node.x, y: node.y },
        zIndex: -1,
        style: { width, height },
        data: { text: node.text ?? '', color: node.color ?? 'blue', width, height },
      };
    }
    return {
      id: node.id,
      type: 'sticky',
      position: { x: node.x, y: node.y },
      data: { text: node.text!, color: (node.color as NoteColor) ?? 'yellow', taskId: node.taskId },
    };
  });
  mapped.sort((a, b) => (a.type === 'frame' ? -1 : 0) - (b.type === 'frame' ? -1 : 0));
  return {
    nodes: mapped,
    edges: snapshot.edges.map((edge) => ({ id: `${edge.kind}:${edge.source}:${edge.target}`, source: edge.source, target: edge.target, type: 'smoothstep', data: { kind: edge.kind } })),
  };
}

export function toSnapshot(version: string, nodes: CanvasNode[], edges: CanvasEdge[]): CanvasSnapshot {
  return {
    version,
    nodes: nodes
      .map((node): ApiNode => {
        if (node.type === 'task') {
          return {
            id: node.id,
            type: 'task',
            taskId: node.data.taskId,
            text: null,
            color: null,
            x: Number(node.position.x.toFixed(2)),
            y: Number(node.position.y.toFixed(2)),
            hidden: !!node.hidden,
          };
        }
        if (node.type === 'frame') {
          return {
            id: node.id,
            type: 'frame',
            taskId: null,
            text: node.data.text,
            color: node.data.color,
            x: Number(node.position.x.toFixed(2)),
            y: Number(node.position.y.toFixed(2)),
            width: Math.round(node.data.width),
            height: Math.round(node.data.height),
            hidden: false,
          };
        }
        return {
          id: node.id,
          type: 'note',
          taskId: node.data.taskId ?? null,
          text: node.data.text,
          color: node.data.color,
          x: Number(node.position.x.toFixed(2)),
          y: Number(node.position.y.toFixed(2)),
          hidden: false,
        };
      }),
    edges: edges.map((edge): ApiEdge => ({ source: edge.source, target: edge.target, kind: relationKind(edge, nodes) })),
  };
}

export function serializeCanvas(nodes: CanvasNode[], edges: CanvasEdge[]) {
  const snapshot = toSnapshot('0', nodes, edges);
  snapshot.nodes.sort((a, b) => a.id.localeCompare(b.id));
  snapshot.edges = snapshot.edges.map((edge) => edge.kind === 'association' && edge.source > edge.target
    ? { ...edge, source: edge.target, target: edge.source }
    : edge).sort((a, b) => a.source.localeCompare(b.source) || a.target.localeCompare(b.target) || a.kind.localeCompare(b.kind));
  return JSON.stringify(snapshot);
}

export const getCanvas = (workspaceId: string) => api<CanvasSnapshot>(`/workspaces/${workspaceId}/canvas`);
export const saveCanvas = (workspaceId: string, snapshot: CanvasSnapshot) => api<CanvasSnapshot>(`/workspaces/${workspaceId}/canvas`, { method: 'PUT', body: JSON.stringify(snapshot) });

export type CanvasHistoryEntry = {
  id: string;
  version: string;
  summary: string;
  createdAt: string;
  createdBy: { id: string; displayName: string };
  nodeCount: number;
  edgeCount: number;
};

export const promoteNoteToTask = (
  workspaceId: string,
  noteId: string,
  payload: { version: string; title?: string; taskNodeId?: string; x?: number; y?: number },
) =>
  api<{ task: ServerTask; snapshot: CanvasSnapshot; taskNodeId: string }>(
    `/workspaces/${workspaceId}/canvas/notes/${noteId}/promote-to-task`,
    { method: 'POST', body: JSON.stringify(payload) },
  );

export const listCanvasHistory = (workspaceId: string) =>
  api<{ items: CanvasHistoryEntry[] }>(`/workspaces/${workspaceId}/canvas/history`);

export const restoreCanvasHistory = (workspaceId: string, snapshotId: string, version?: string | null) =>
  api<CanvasSnapshot>(`/workspaces/${workspaceId}/canvas/history/${snapshotId}/restore`, {
    method: 'POST',
    body: JSON.stringify(version ? { version } : {}),
  });
