import type { Edge, Node } from '@xyflow/react';
import type { Task } from '../tasks/model';

export type NoteColor = 'yellow' | 'green' | 'pink';
export type FrameColor = 'yellow' | 'green' | 'pink' | 'blue' | 'purple' | 'slate';
export type StickyNode = Node<{ text: string; color: NoteColor; taskId?: string | null }, 'sticky'>;
export type TaskCardNode = Node<{ taskId: string }, 'task'>;
export type FrameBoxNode = Node<{ text: string; color: FrameColor; width: number; height: number }, 'frame'>;
export type CanvasNode = StickyNode | TaskCardNode | FrameBoxNode;
export type CanvasEdge = Edge<{ kind?: 'association' | 'dependency' }>;
export type SavedState = { version: 1; nodes: CanvasNode[]; edges: CanvasEdge[]; tasks: Task[] };
