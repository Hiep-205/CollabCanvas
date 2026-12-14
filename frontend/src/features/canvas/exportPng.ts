import { LABEL_COLOR_PALETTE } from '../tasks/model';
import type { Task, WorkspaceLabel } from '../tasks/model';
import type { CanvasEdge, CanvasNode, FrameColor } from './model';
import { isBottleneckEdge, relationKind } from './relationships';

const FRAME_HEX: Record<FrameColor, string> = {
  blue: '#0ea5e9',
  purple: '#8b5cf6',
  green: '#10b981',
  yellow: '#f59e0b',
  pink: '#ec4899',
  slate: '#64748b',
};

function roundRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

function drawWrappedText(
  ctx: CanvasRenderingContext2D,
  text: string,
  x: number,
  y: number,
  maxWidth: number,
  lineHeight: number,
  maxLines: number,
) {
  const words = text.replace(/\r?\n/g, ' ').split(/\s+/).filter(Boolean);
  let line = '';
  let lineIdx = 0;
  for (let i = 0; i < words.length; i += 1) {
    const testLine = line ? `${line} ${words[i]}` : words[i];
    if (ctx.measureText(testLine).width > maxWidth && line) {
      if (lineIdx === maxLines - 1) {
        ctx.fillText(`${line.slice(0, Math.max(1, line.length - 2))}…`, x, y + lineIdx * lineHeight);
        return;
      }
      ctx.fillText(line, x, y + lineIdx * lineHeight);
      line = words[i];
      lineIdx += 1;
    } else {
      line = testLine;
    }
  }
  if (line && lineIdx < maxLines) {
    ctx.fillText(line, x, y + lineIdx * lineHeight);
  }
}

export function exportCanvasToPng(params: {
  nodes: CanvasNode[];
  edges: CanvasEdge[];
  tasks: Task[];
  labels: WorkspaceLabel[];
  workspaceName: string;
  theme: 'dark' | 'light';
  now: number;
}): string {
  const { nodes, edges, tasks, labels, workspaceName, theme, now } = params;
  const visibleNodes = nodes.filter((n) => !n.hidden);
  const isDark = theme === 'dark';

  let minX = 0;
  let minY = 0;
  let maxX = 960;
  let maxY = 580;

  if (visibleNodes.length > 0) {
    minX = Infinity;
    minY = Infinity;
    maxX = -Infinity;
    maxY = -Infinity;
    for (const node of visibleNodes) {
      const w = node.type === 'frame' ? node.data.width : 246;
      const h = node.type === 'frame' ? node.data.height : node.type === 'task' ? 174 : 164;
      minX = Math.min(minX, node.position.x);
      minY = Math.min(minY, node.position.y);
      maxX = Math.max(maxX, node.position.x + w);
      maxY = Math.max(maxY, node.position.y + h);
    }
  }

  const padding = 72;
  const headerHeight = 52;
  const width = Math.min(4800, Math.max(820, Math.ceil(maxX - minX + padding * 2)));
  const height = Math.min(4800, Math.max(520, Math.ceil(maxY - minY + padding * 2 + headerHeight)));
  const offsetX = padding - minX;
  const offsetY = padding + headerHeight - minY;

  const scale = 2;
  const canvas = document.createElement('canvas');
  canvas.width = width * scale;
  canvas.height = height * scale;
  const ctx = canvas.getContext('2d');
  if (!ctx) return '';
  ctx.scale(scale, scale);

  // Background & dot grid
  ctx.fillStyle = isDark ? '#0e121b' : '#f5f7fa';
  ctx.fillRect(0, 0, width, height);
  ctx.fillStyle = isDark ? 'rgba(148,163,184,0.16)' : 'rgba(100,116,139,0.20)';
  for (let gx = 20; gx < width; gx += 24) {
    for (let gy = headerHeight + 16; gy < height; gy += 24) {
      ctx.beginPath();
      ctx.arc(gx, gy, 1.1, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  // Watermark / Title bar
  ctx.fillStyle = isDark ? '#161b28' : '#ffffff';
  ctx.fillRect(0, 0, width, headerHeight);
  ctx.strokeStyle = isDark ? 'rgba(148,163,184,0.18)' : 'rgba(100,116,139,0.2)';
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(0, headerHeight);
  ctx.lineTo(width, headerHeight);
  ctx.stroke();

  ctx.fillStyle = isDark ? '#2dd4bf' : '#0d9488';
  roundRect(ctx, 20, 14, 24, 24, 6);
  ctx.fill();
  ctx.fillStyle = isDark ? '#f1f5f9' : '#0f172a';
  ctx.font = '700 15px "Plus Jakarta Sans", system-ui, sans-serif';
  ctx.fillText(`CollabCanvas · ${workspaceName}`, 54, 31);

  // 1. Draw frames first
  for (const node of visibleNodes) {
    if (node.type !== 'frame') continue;
    const x = node.position.x + offsetX;
    const y = node.position.y + offsetY;
    const hex = FRAME_HEX[node.data.color] ?? '#0ea5e9';
    ctx.save();
    roundRect(ctx, x, y, node.data.width, node.data.height, 16);
    ctx.fillStyle = isDark ? `${hex}14` : `${hex}10`;
    ctx.fill();
    ctx.setLineDash([7, 5]);
    ctx.lineWidth = 2;
    ctx.strokeStyle = `${hex}88`;
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.font = '700 12px "Plus Jakarta Sans", system-ui, sans-serif';
    const title = node.data.text || 'Frame';
    const badgeW = Math.min(280, ctx.measureText(title).width + 24);
    roundRect(ctx, x + 12, y + 12, badgeW, 24, 7);
    ctx.fillStyle = isDark ? `${hex}30` : `${hex}22`;
    ctx.fill();
    ctx.fillStyle = isDark ? '#e2e8f0' : '#0f172a';
    ctx.fillText(title.slice(0, 38), x + 22, y + 28);
    ctx.restore();
  }

  // 2. Draw edges
  const nodeById = new Map(visibleNodes.map((n) => [n.id, n]));
  for (const edge of edges) {
    const src = nodeById.get(edge.source);
    const dst = nodeById.get(edge.target);
    if (!src || !dst || src.type === 'frame' || dst.type === 'frame') continue;
    const srcW = 246;
    const srcH = src.type === 'task' ? 174 : 164;
    const dstH = dst.type === 'task' ? 174 : 164;
    const sx = src.position.x + offsetX + srcW;
    const sy = src.position.y + offsetY + srcH / 2;
    const tx = dst.position.x + offsetX;
    const ty = dst.position.y + offsetY + dstH / 2;
    const dep = relationKind(edge, visibleNodes) === 'dependency';
    const bottleneck = dep && isBottleneckEdge(edge, visibleNodes, tasks, now);

    ctx.save();
    ctx.strokeStyle = bottleneck ? '#f43f5e' : dep ? (isDark ? '#2dd4bf' : '#0d9488') : '#64748b';
    ctx.lineWidth = bottleneck ? 2.6 : dep ? 2.2 : 1.6;
    if (!dep || bottleneck) ctx.setLineDash([6, 4]);
    const cpx = Math.max(48, Math.abs(tx - sx) * 0.45);
    ctx.beginPath();
    ctx.moveTo(sx, sy);
    ctx.bezierCurveTo(sx + cpx, sy, tx - cpx, ty, tx, ty);
    ctx.stroke();
    ctx.setLineDash([]);
    if (dep) {
      ctx.fillStyle = ctx.strokeStyle;
      ctx.beginPath();
      ctx.moveTo(tx, ty);
      ctx.lineTo(tx - 9, ty - 5);
      ctx.lineTo(tx - 9, ty + 5);
      ctx.closePath();
      ctx.fill();
    }
    ctx.restore();
  }

  // 3. Draw sticky notes & task cards
  const taskMap = new Map(tasks.map((t) => [t.id, t]));
  const labelMap = new Map(labels.map((l) => [l.id, l]));

  for (const node of visibleNodes) {
    if (node.type === 'frame') continue;
    const x = node.position.x + offsetX;
    const y = node.position.y + offsetY;

    if (node.type === 'sticky') {
      const w = 244;
      const h = 164;
      const fills: Record<string, string> = isDark
        ? { yellow: '#352c15', green: '#133327', pink: '#381a2c' }
        : { yellow: '#fef3c7', green: '#d1fae5', pink: '#fce7f3' };
      ctx.save();
      roundRect(ctx, x, y, w, h, 10);
      ctx.fillStyle = fills[node.data.color] ?? fills.yellow;
      ctx.fill();
      ctx.lineWidth = 1.2;
      ctx.strokeStyle = isDark ? 'rgba(255,255,255,0.14)' : 'rgba(15,23,42,0.14)';
      ctx.stroke();

      ctx.fillStyle = isDark ? '#94a3b8' : '#475569';
      ctx.font = '700 10px "Plus Jakarta Sans", system-ui, sans-serif';
      ctx.fillText('NOTE', x + 18, y + 26);

      ctx.fillStyle = isDark ? '#f1f5f9' : '#0f172a';
      ctx.font = '600 13px "Plus Jakarta Sans", system-ui, sans-serif';
      drawWrappedText(ctx, node.data.text || '', x + 18, y + 50, w - 36, 19, 5);
      ctx.restore();
    } else if (node.type === 'task') {
      const w = 246;
      const h = 174;
      const task = taskMap.get(node.data.taskId);
      ctx.save();
      roundRect(ctx, x, y, w, h, 10);
      ctx.fillStyle = isDark ? '#161b28' : '#ffffff';
      ctx.fill();
      ctx.lineWidth = 1.3;
      ctx.strokeStyle = isDark ? 'rgba(148,163,184,0.24)' : 'rgba(100,116,139,0.25)';
      ctx.stroke();

      ctx.fillStyle = isDark ? '#2dd4bf' : '#0d9488';
      ctx.font = '700 10px "Plus Jakarta Sans", system-ui, sans-serif';
      ctx.fillText('TASK', x + 16, y + 25);

      ctx.fillStyle = isDark ? '#f1f5f9' : '#0f172a';
      ctx.font = '700 13px "Plus Jakarta Sans", system-ui, sans-serif';
      drawWrappedText(ctx, task?.title ?? 'Task', x + 16, y + 48, w - 32, 18, 2);

      let lx = x + 16;
      for (const lid of (task?.labelIds ?? []).slice(0, 2)) {
        const lbl = labelMap.get(lid);
        if (!lbl) continue;
        const hex = LABEL_COLOR_PALETTE[lbl.color]?.swatch ?? '#14b8a6';
        ctx.font = '700 10px "Plus Jakarta Sans", system-ui, sans-serif';
        const lw = Math.min(92, ctx.measureText(lbl.name).width + 16);
        roundRect(ctx, lx, y + 92, lw, 18, 5);
        ctx.fillStyle = `${hex}28`;
        ctx.fill();
        ctx.fillStyle = isDark ? '#e2e8f0' : '#0f172a';
        ctx.fillText(lbl.name.slice(0, 12), lx + 8, y + 104);
        lx += lw + 6;
      }

      const statusText = task?.status === 'DONE' ? 'DONE' : task?.status === 'IN_PROGRESS' ? 'IN PROGRESS' : 'TO DO';
      ctx.font = '700 10px "Plus Jakarta Sans", system-ui, sans-serif';
      const sw = ctx.measureText(statusText).width + 16;
      roundRect(ctx, x + 16, y + h - 32, sw, 20, 6);
      ctx.fillStyle =
        task?.status === 'DONE'
          ? 'rgba(16,185,129,0.2)'
          : task?.status === 'IN_PROGRESS'
          ? 'rgba(45,212,191,0.2)'
          : 'rgba(148,163,184,0.2)';
      ctx.fill();
      ctx.fillStyle = isDark ? '#e2e8f0' : '#1e293b';
      ctx.fillText(statusText, x + 24, y + h - 19);
      ctx.restore();
    }
  }

  const slug =
    workspaceName
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9\u00C0-\u1EF9]+/gi, '-')
      .replace(/^-+|-+$/g, '') || 'canvas';
  const fileName = `collabcanvas-${slug}.png`;

  canvas.toBlob((blob) => {
    if (!blob) return;
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = fileName;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  }, 'image/png');

  return fileName;
}
