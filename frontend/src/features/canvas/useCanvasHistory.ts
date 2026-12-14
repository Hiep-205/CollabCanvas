import { useCallback, useRef, useState } from 'react';
import type { CanvasEdge, CanvasNode } from './model';

export type CanvasFrame = { nodes: CanvasNode[]; edges: CanvasEdge[] };
const MAX_HISTORY = 50;

export function useCanvasHistory() {
  const past = useRef<CanvasFrame[]>([]);
  const future = useRef<CanvasFrame[]>([]);
  const group = useRef<string | null>(null);
  const [available, setAvailable] = useState({ undo: false, redo: false });

  const publish = useCallback(() => {
    setAvailable({ undo: past.current.length > 0, redo: future.current.length > 0 });
  }, []);

  const remember = useCallback((frame: CanvasFrame, key?: string) => {
    if (!key || group.current !== key) {
      past.current.push(frame);
      if (past.current.length > MAX_HISTORY) past.current.shift();
    }
    group.current = key ?? null;
    future.current = [];
    publish();
  }, [publish]);

  const endGroup = useCallback(() => { group.current = null; }, []);

  const clear = useCallback(() => {
    past.current = [];
    future.current = [];
    group.current = null;
    publish();
  }, [publish]);

  const step = useCallback((action: 'undo' | 'redo', current: CanvasFrame) => {
    const [from, to] = action === 'undo' ? [past.current, future.current] : [future.current, past.current];
    const frame = from.pop();
    if (frame) {
      group.current = null;
      to.push(current);
      publish();
    }
    return frame;
  }, [publish]);

  return { available, remember, endGroup, clear, step };
}
