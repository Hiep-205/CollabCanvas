import { Handle, NodeResizer, Position } from '@xyflow/react';
import type { NodeProps } from '@xyflow/react';
import { AlertTriangle, Check, Frame, ListChecks, MoreHorizontal, StickyNote } from 'lucide-react';
import { useContext } from 'react';
import { usePreferences } from '../../app/Preferences';
import { getRemoteSelectionStyle, RemoteSelectionTag } from '../realtime/SelectionPresenceBadge';
import { LABEL_COLOR_PALETTE } from '../tasks/model';
import { TaskContext } from '../tasks/TaskContext';
import type { FrameBoxNode, FrameColor, StickyNode, TaskCardNode } from './model';
import { isBottleneckTask } from './relationships';

function NodeHandle({ side }: { side: 'left' | 'right' }) {
  return <Handle type={side === 'left' ? 'target' : 'source'} position={side === 'left' ? Position.Left : Position.Right} className="node-handle" />;
}

const FRAME_TONES: Record<FrameColor, { border: string; bg: string; badge: string }> = {
  blue: {
    border: 'border-sky-500/45',
    bg: 'bg-sky-500/[0.04]',
    badge: 'bg-sky-500/15 text-sky-700 dark:text-sky-300 border-sky-500/35',
  },
  purple: {
    border: 'border-violet-500/45',
    bg: 'bg-violet-500/[0.04]',
    badge: 'bg-violet-500/15 text-violet-700 dark:text-violet-300 border-violet-500/35',
  },
  green: {
    border: 'border-emerald-500/45',
    bg: 'bg-emerald-500/[0.04]',
    badge: 'bg-emerald-500/15 text-emerald-800 dark:text-emerald-300 border-emerald-500/35',
  },
  yellow: {
    border: 'border-amber-500/45',
    bg: 'bg-amber-500/[0.04]',
    badge: 'bg-amber-500/15 text-amber-800 dark:text-amber-300 border-amber-500/35',
  },
  pink: {
    border: 'border-pink-500/45',
    bg: 'bg-pink-500/[0.04]',
    badge: 'bg-pink-500/15 text-pink-700 dark:text-pink-300 border-pink-500/35',
  },
  slate: {
    border: 'border-slate-500/45',
    bg: 'bg-slate-500/[0.04]',
    badge: 'bg-slate-500/15 text-slate-700 dark:text-slate-300 border-slate-500/35',
  },
};

function FrameCard({ id, data, selected }: NodeProps<FrameBoxNode>) {
  const { t } = usePreferences();
  const { canEdit, onResizeFrame, remoteSelections = [] } = useContext(TaskContext);
  const tone = FRAME_TONES[data.color] ?? FRAME_TONES.blue;
  const selectors = remoteSelections.filter((item) => item.nodeId === id);
  const remoteStyle = getRemoteSelectionStyle(selectors);
  return (
    <div
      style={{ width: `${data.width}px`, height: `${data.height}px`, ...remoteStyle }}
      data-remote-selectors={selectors.length ? selectors.map((item) => item.displayName).join(', ') : undefined}
      className={`canvas-frame-node rounded-2xl border-2 border-dashed ${tone.border} ${tone.bg} relative transition-shadow ${
        selected ? 'ring-2 ring-primary shadow-lg' : ''
      } ${selectors.length ? 'has-remote-selection' : ''}`}
    >
      <RemoteSelectionTag selectors={selectors} variant="floating" />
      <NodeResizer
        isVisible={Boolean(canEdit)}
        minWidth={160}
        minHeight={120}
        maxWidth={4000}
        maxHeight={4000}
        lineClassName="canvas-frame-resize-line"
        handleClassName="canvas-frame-resize-handle"
        onResizeStart={(_event, params) => onResizeFrame?.(id, params, 'start')}
        onResize={(_event, params) => onResizeFrame?.(id, params, 'move')}
        onResizeEnd={(_event, params) => onResizeFrame?.(id, params, 'end')}
      />
      <div
        className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg border text-[11px] font-bold tracking-tight shadow-2xs m-3 ${tone.badge}`}
      >
        <Frame size={12} className="shrink-0" />
        <span className="truncate max-w-[260px]">{data.text || t('newFrameTitle')}</span>
      </div>
    </div>
  );
}

function StickyCard({ id, data, selected }: NodeProps<StickyNode>) {
  const { t } = usePreferences();
  const { remoteSelections = [] } = useContext(TaskContext);
  const selectors = remoteSelections.filter((item) => item.nodeId === id);
  const remoteStyle = getRemoteSelectionStyle(selectors);
  return (
    <div
      style={remoteStyle}
      data-remote-selectors={selectors.length ? selectors.map((item) => item.displayName).join(', ') : undefined}
      className={`canvas-node sticky-card sticky-${data.color} ${selected ? 'is-selected' : ''} ${selectors.length ? 'has-remote-selection' : ''}`}
    >
      <RemoteSelectionTag selectors={selectors} variant="floating" />
      <NodeHandle side="left" />
      <span className="sticky-label">
        <StickyNote size={11} strokeWidth={2.5} aria-hidden="true" />
        <span>{t('note').toUpperCase()}</span>
      </span>
      <p>{data.text || t('newNote')}</p>
      <NodeHandle side="right" />
    </div>
  );
}

function TaskCard({ id, data, selected }: NodeProps<TaskCardNode>) {
  const { t } = usePreferences();
  const { tasks, labels, blockedBy, now, remoteSelections = [] } = useContext(TaskContext);
  const task = tasks.find((item) => item.id === data.taskId);
  const blockers = blockedBy.get(data.taskId) ?? [];
  const isBottleneck = isBottleneckTask(task, now);
  const selectors = remoteSelections.filter((item) => item.nodeId === id || item.taskId === data.taskId);
  const remoteStyle = getRemoteSelectionStyle(selectors);
  const taskLabels = (task?.labelIds ?? [])
    .map((id) => labels.find((l) => l.id === id))
    .filter((item): item is NonNullable<typeof item> => Boolean(item));

  return (
    <div
      style={remoteStyle}
      data-remote-selectors={selectors.length ? selectors.map((item) => item.displayName).join(', ') : undefined}
      className={`canvas-node task-card ${selected ? 'is-selected' : ''} ${isBottleneck ? 'is-bottleneck' : ''} ${selectors.length ? 'has-remote-selection' : ''}`}
    >
      <RemoteSelectionTag selectors={selectors} variant="floating" />
      <NodeHandle side="left" />
      <div className="task-card-top">
        <span className="task-icon shrink-0"><Check size={13} strokeWidth={2.5} /></span>
        <span className="truncate">{t('task').toUpperCase()}</span>
        {isBottleneck && (
          <span className="bottleneck-indicator" title={t('bottleneckTooltip')}>
            <AlertTriangle size={11} aria-hidden="true" />
            <span>{t('bottleneck')}</span>
          </span>
        )}
        <MoreHorizontal size={15} className="shrink-0 opacity-60" />
      </div>
      <strong>{task?.title ?? t('missingTask')}</strong>
      {taskLabels.length > 0 && (
        <div className="flex flex-wrap gap-1 mb-1">
          {taskLabels.slice(0, 2).map((label) => (
            <span
              key={label.id}
              className={`inline-flex items-center gap-1 px-1.5 py-0.2 rounded border text-[9px] font-bold truncate max-w-[96px] ${LABEL_COLOR_PALETTE[label.color].badge}`}
            >
              <span className={`w-1.5 h-1.5 rounded-full shrink-0 ${LABEL_COLOR_PALETTE[label.color].dot}`} />
              <span className="truncate">{label.name}</span>
            </span>
          ))}
          {taskLabels.length > 2 && (
            <span className="text-[9px] font-bold text-on-surface-variant px-1">+{taskLabels.length - 2}</span>
          )}
        </div>
      )}
      {task?.description && <p className="task-card-description" title={task.description}>{task.description}</p>}
      <div className="task-card-bottom">
        <span className={`status-pill status-${task?.status ?? 'TODO'}`}>{t(task?.status ?? 'TODO')}</span>
        {task?.checklist && task.checklist.length > 0 && (
          <span className="checklist-badge" title={t('checklistProgress')}>
            <ListChecks size={13} />
            {task.checklist.filter((item) => item.isDone).length}/{task.checklist.length}
          </span>
        )}
        {task?.blockedReason && (
          <span className="blocked-badge manual-blocked-badge" title={task.blockedReason}>
            <AlertTriangle size={12} />
            {t('manualBlock')}
          </span>
        )}
        {blockers.length > 0 && (
          <span className="blocked-badge" title={blockers.map((item) => item.title).join(', ')}>
            <AlertTriangle size={12} />
            {t('blockedByCount')} {blockers.length}
          </span>
        )}
      </div>
      <NodeHandle side="right" />
    </div>
  );
}

export const nodeTypes = { sticky: StickyCard, task: TaskCard, frame: FrameCard };
