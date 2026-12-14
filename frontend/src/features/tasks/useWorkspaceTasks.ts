import { useCallback, useEffect, useRef, useState } from 'react';
import { ApiError } from '../../app/api';
import { addChecklistItem, createTask, getTask, listAllTasks, removeChecklistItem, toApiStatus, updateAssignees, updateChecklistItem, updateTask, updateTaskLabels } from './api';
import type { ServerTask } from './api';
import type { TaskStatus } from './model';

function compareSortOrder(a: ServerTask, b: ServerTask): number {
  const oa = BigInt(a.sortOrder || '0');
  const ob = BigInt(b.sortOrder || '0');
  if (oa < ob) return -1;
  if (oa > ob) return 1;
  return a.id.localeCompare(b.id);
}

export function useWorkspaceTasks(workspaceId: string) {
  const [tasks, setTasks] = useState<ServerTask[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<'load' | 'save' | 'conflict' | null>(null);
  const [savingId, setSavingId] = useState<string | null>(null);
  const tasksRef = useRef(tasks);
  const busyRef = useRef(false);
  useEffect(() => { tasksRef.current = tasks; }, [tasks]);

  const reload = useCallback(async () => {
    setLoading(true);
    try { const latest = (await listAllTasks(workspaceId)).sort(compareSortOrder); tasksRef.current = latest; setTasks(latest); setError(null); }
    catch { setError('load'); }
    finally { setLoading(false); }
  }, [workspaceId]);

  useEffect(() => {
    let active = true;
    queueMicrotask(() => {
      if (active) void reload();
    });
    return () => { active = false; };
  }, [reload]);

  const fetchForLink = useCallback(async (id: string) => {
    const task = await getTask(workspaceId, id);
    const current = tasksRef.current;
    const previous = current.find((item) => item.id === id);
    if (previous && BigInt(previous.version) >= BigInt(task.version)) return;
    tasksRef.current = previous
      ? current.map((item) => item.id === id ? task : item)
      : [...current, task];
    setTasks(tasksRef.current);
  }, [workspaceId]);

  const upsertTask = useCallback((task: ServerTask) => {
    const current = tasksRef.current;
    const exists = current.some((item) => item.id === task.id);
    const nextList = (exists
      ? current.map((item) => (item.id === task.id ? task : item))
      : [...current, task]
    ).sort(compareSortOrder);
    tasksRef.current = nextList;
    setTasks(nextList);
  }, []);

  const create = useCallback(async (status: TaskStatus, title: string, dueAt?: string | null) => {
    if (busyRef.current) return null;
    busyRef.current = true; setSavingId('new'); setError(null);
    try {
      const task = await createTask(workspaceId, title, status, dueAt);
      tasksRef.current = [...tasksRef.current, task];
      setTasks((current) => [...current, task]);
      return task;
    } catch { setError('save'); return null; }
    finally { busyRef.current = false; setSavingId(null); }
  }, [workspaceId]);

  const change = useCallback(async (id: string, patch: Partial<Pick<ServerTask, 'title' | 'status' | 'priority' | 'dueAt' | 'description' | 'blockedReason' | 'sortOrder'>>) => {
    if (busyRef.current) return false;
    const current = tasksRef.current.find((task) => task.id === id);
    if (!current) return false;
    busyRef.current = true; setSavingId(id); setError(null);
    try {
      const updated = await updateTask(workspaceId, current, patch);
      const nextList = tasksRef.current.map((task) => task.id === id ? updated : task).sort(compareSortOrder);
      tasksRef.current = nextList;
      setTasks(nextList);
      return true;
    } catch (cause) {
      if (cause instanceof ApiError && cause.status === 409) {
        try {
          const latest = await getTask(workspaceId, id);
          const nextList = tasksRef.current.map((task) => task.id === id ? latest : task).sort(compareSortOrder);
          tasksRef.current = nextList;
          setTasks(nextList);
        } catch { /* Keep the draft visible in the editor for manual retry. */ }
        setError('conflict');
      } else setError('save');
      return false;
    } finally { busyRef.current = false; setSavingId(null); }
  }, [workspaceId]);

  const move = useCallback(
    async (id: string, status: TaskStatus, orderedColumnIds?: string[]) => {
      const apiStatus = toApiStatus(status);
      const current = tasksRef.current.find((task) => task.id === id);
      if (!current) return false;

      if (!orderedColumnIds || orderedColumnIds.length === 0) {
        return change(id, { status: apiStatus });
      }

      const pos = orderedColumnIds.indexOf(id);
      if (pos < 0) return change(id, { status: apiStatus });

      const byId = new Map(tasksRef.current.map((task) => [task.id, task]));
      const prevTask = pos > 0 ? byId.get(orderedColumnIds[pos - 1]) : undefined;
      const nextTask = pos < orderedColumnIds.length - 1 ? byId.get(orderedColumnIds[pos + 1]) : undefined;
      const prevOrder = prevTask ? BigInt(prevTask.sortOrder || '0') : null;
      const nextOrder = nextTask ? BigInt(nextTask.sortOrder || '0') : null;

      let candidateOrder: bigint | null = null;
      if (prevOrder === null && nextOrder === null) {
        candidateOrder = BigInt(current.sortOrder || '1000');
      } else if (prevOrder === null && nextOrder !== null) {
        if (nextOrder >= 2n) {
          candidateOrder = nextOrder > 1000n ? nextOrder - 1000n : nextOrder / 2n;
        }
      } else if (prevOrder !== null && nextOrder === null) {
        candidateOrder = prevOrder + 1000n;
      } else if (prevOrder !== null && nextOrder !== null && nextOrder - prevOrder >= 2n) {
        candidateOrder = (prevOrder + nextOrder) / 2n;
      }

      if (candidateOrder !== null) {
        const patch: Partial<Pick<ServerTask, 'status' | 'sortOrder'>> = {
          sortOrder: candidateOrder.toString(),
          ...(current.status !== apiStatus ? { status: apiStatus } : {}),
        };
        return change(id, patch);
      }

      // Dense / legacy equal sortOrders (e.g. multiple 0s): space column evenly by steps of 1000
      if (busyRef.current) return false;
      busyRef.current = true;
      setSavingId(id);
      setError(null);
      try {
        const updatedMap = new Map<string, ServerTask>();
        for (let i = 0; i < orderedColumnIds.length; i += 1) {
          const itemId = orderedColumnIds[i];
          const item = byId.get(itemId);
          if (!item) continue;
          const desiredOrder = ((i + 1) * 1000).toString();
          const needsStatus = itemId === id && item.status !== apiStatus;
          if (item.sortOrder !== desiredOrder || needsStatus) {
            const saved = await updateTask(workspaceId, item, {
              sortOrder: desiredOrder,
              ...(needsStatus ? { status: apiStatus } : {}),
            });
            updatedMap.set(itemId, saved);
          }
        }
        const nextList = tasksRef.current
          .map((task) => updatedMap.get(task.id) ?? task)
          .sort(compareSortOrder);
        tasksRef.current = nextList;
        setTasks(nextList);
        return true;
      } catch (cause) {
        if (cause instanceof ApiError && cause.status === 409) {
          await reload();
          setError('conflict');
        } else {
          setError('save');
        }
        return false;
      } finally {
        busyRef.current = false;
        setSavingId(null);
      }
    },
    [change, reload, workspaceId],
  );
  const assign = useCallback(async (id: string, userIds: string[]) => {
    if (busyRef.current) return false;
    const current = tasksRef.current.find((task) => task.id === id);
    if (!current) return false;
    busyRef.current = true; setSavingId(id); setError(null);
    try {
      const updated = await updateAssignees(workspaceId, current, userIds);
      tasksRef.current = tasksRef.current.map((task) => task.id === id ? updated : task);
      setTasks((items) => items.map((task) => task.id === id ? updated : task));
      return true;
    } catch (cause) {
      if (cause instanceof ApiError && cause.status === 409) { await reload(); setError('conflict'); }
      else setError('save');
      return false;
    } finally { busyRef.current = false; setSavingId(null); }
  }, [workspaceId, reload]);
  const checklist = useCallback(async (id: string, action: { type: 'add'; title: string } | { type: 'update'; itemId: string; changes: { title?: string; isDone?: boolean } } | { type: 'remove'; itemId: string }) => {
    if (busyRef.current) return false;
    const current = tasksRef.current.find((task) => task.id === id);
    if (!current) return false;
    busyRef.current = true; setSavingId(id); setError(null);
    try {
      const updated = action.type === 'add' ? await addChecklistItem(workspaceId, current, action.title)
        : action.type === 'update' ? await updateChecklistItem(workspaceId, current, action.itemId, action.changes)
          : await removeChecklistItem(workspaceId, current, action.itemId);
      setTasks((items) => items.map((task) => task.id === id ? updated : task));
      tasksRef.current = tasksRef.current.map((task) => task.id === id ? updated : task);
      return true;
    } catch (cause) {
      if (cause instanceof ApiError && cause.status === 409) { await reload(); setError('conflict'); }
      else setError('save');
      return false;
    } finally { busyRef.current = false; setSavingId(null); }
  }, [workspaceId, reload]);
  const setLabels = useCallback(async (id: string, labelIds: string[]) => {
    if (busyRef.current) return false;
    const current = tasksRef.current.find((task) => task.id === id);
    if (!current) return false;
    busyRef.current = true; setSavingId(id); setError(null);
    try {
      const updated = await updateTaskLabels(workspaceId, current, labelIds);
      tasksRef.current = tasksRef.current.map((task) => task.id === id ? updated : task);
      setTasks((items) => items.map((task) => task.id === id ? updated : task));
      return true;
    } catch (cause) {
      if (cause instanceof ApiError && cause.status === 409) { await reload(); setError('conflict'); }
      else setError('save');
      return false;
    } finally { busyRef.current = false; setSavingId(null); }
  }, [workspaceId, reload]);
  return { tasks, loading, error, savingId, reload, fetchForLink, upsertTask, create, change, move, assign, setLabels, checklist, clearError: () => setError(null) };
}
