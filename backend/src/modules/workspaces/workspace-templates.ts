import { randomUUID } from 'node:crypto';
import { Prisma } from '../../generated/prisma/client';
import { recordActivity } from '../activity/activity.service';

export const WORKSPACE_TEMPLATES = ['blank', 'software_sprint', 'product_launch'] as const;
export type WorkspaceTemplate = (typeof WORKSPACE_TEMPLATES)[number];

export async function seedWorkspaceTemplate(
  tx: Prisma.TransactionClient,
  workspaceId: string,
  userId: string,
  template: WorkspaceTemplate,
  locale: 'vi' | 'en' = 'vi',
): Promise<void> {
  if (template === 'blank') return;

  const isEn = locale === 'en';
  const now = Date.now();
  const daysFromNow = (days: number) => new Date(now + days * 24 * 60 * 60 * 1000);

  if (template === 'software_sprint') {
    const labelDefs = [
      { id: randomUUID(), name: 'Backend', color: 'blue' },
      { id: randomUUID(), name: isEn ? 'Frontend' : 'Giao diện', color: 'teal' },
      { id: randomUUID(), name: isEn ? 'QA & Testing' : 'Kiểm thử', color: 'emerald' },
      { id: randomUUID(), name: isEn ? 'Critical' : 'Ưu tiên gấp', color: 'rose' },
    ];
    await tx.workspace_labels.createMany({
      data: labelDefs.map((l) => ({
        id: l.id,
        workspace_id: workspaceId,
        name: l.name,
        color: l.color,
      })),
    });

    const taskDefs = [
      {
        id: randomUUID(),
        title: isEn ? 'Design API & database architecture' : 'Thiết kế kiến trúc API & cơ sở dữ liệu',
        description: isEn
          ? 'Finalize PostgreSQL schema, multi-tenant constraints, and REST contracts.'
          : 'Chốt lược đồ PostgreSQL, ràng buộc cô lập đa không gian và hợp đồng REST API.',
        status: 'done',
        priority: 'high',
        due_at: null,
        sort_order: 1000n,
        labels: [labelDefs[0].id],
        assigned: false,
        checklist: isEn
          ? [
              { title: 'Review multi-tenant composite keys', is_done: true },
              { title: 'Publish API specification', is_done: true },
            ]
          : [
              { title: 'Rà soát khóa ngoại phức hợp đa không gian', is_done: true },
              { title: 'Xuất bản tài liệu đặc tả API', is_done: true },
            ],
      },
      {
        id: randomUUID(),
        title: isEn ? 'Build realtime Kanban & Canvas sync' : 'Xây dựng đồng bộ Kanban & Canvas thời gian thực',
        description: isEn
          ? 'Connect Socket.IO presence, drag-and-drop updates, and spatial frames.'
          : 'Kết nối hiện diện Socket.IO, kéo-thả cập nhật trạng thái và khung nhóm không gian.',
        status: 'in_progress',
        priority: 'high',
        due_at: daysFromNow(2),
        sort_order: 2000n,
        labels: [labelDefs[0].id, labelDefs[1].id],
        assigned: true,
        checklist: isEn
          ? [
              { title: 'Implement OCC version checks', is_done: true },
              { title: 'Add spatial Frame grouping on Canvas', is_done: false },
            ]
          : [
              { title: 'Tích hợp kiểm soát xung đột phiên bản OCC', is_done: true },
              { title: 'Bổ sung khung nhóm không gian trên Canvas', is_done: false },
            ],
      },
      {
        id: randomUUID(),
        title: isEn ? 'Write multi-browser E2E test suite' : 'Viết bộ kiểm thử tự động E2E đa trình duyệt',
        description: isEn
          ? 'Verify permissions, notifications, and live collaboration across two sessions.'
          : 'Kiểm chứng phân quyền, thông báo và cộng tác trực tiếp giữa hai phiên trình duyệt.',
        status: 'todo',
        priority: 'normal',
        due_at: daysFromNow(4),
        sort_order: 3000n,
        labels: [labelDefs[2].id],
        assigned: true,
        checklist: [],
      },
      {
        id: randomUUID(),
        title: isEn ? 'Prepare production release checklist' : 'Chuẩn bị danh mục phát hành Production',
        description: isEn
          ? 'Audit security headers, backup scripts, and performance budgets.'
          : 'Kiểm tra bảo mật phiên, sao lưu dữ liệu và hiệu năng tải trang.',
        status: 'todo',
        priority: 'normal',
        due_at: daysFromNow(7),
        sort_order: 4000n,
        labels: [labelDefs[3].id],
        assigned: false,
        checklist: [],
      },
    ];

    await insertSeededTasksAndCanvas(tx, workspaceId, userId, taskDefs, {
      frameTitle: isEn ? 'Sprint 1 — Core Architecture & Delivery' : 'Sprint 1 — Kiến trúc & Triển khai cốt lõi',
      frameColor: 'blue',
      note1Text: isEn
        ? 'Goal: Keep Kanban board and visual Canvas 100% synchronized in real time.'
        : 'Mục tiêu: Đồng bộ tức thì 100% giữa bảng Kanban và không gian Canvas trực quan.',
      note2Text: isEn
        ? 'QA Note: Test both Dark & Light themes before sign-off.'
        : 'Ghi chú QA: Kiểm thử đầy đủ cả Giao diện Tối và Sáng trước khi nghiệm thu.',
    });
    return;
  }

  if (template === 'product_launch') {
    const labelDefs = [
      { id: randomUUID(), name: isEn ? 'Content' : 'Nội dung', color: 'purple' },
      { id: randomUUID(), name: isEn ? 'Design' : 'Thiết kế', color: 'pink' },
      { id: randomUUID(), name: isEn ? 'Growth' : 'Tăng trưởng', color: 'amber' },
      { id: randomUUID(), name: isEn ? 'Launch' : 'Phát hành', color: 'teal' },
    ];
    await tx.workspace_labels.createMany({
      data: labelDefs.map((l) => ({
        id: l.id,
        workspace_id: workspaceId,
        name: l.name,
        color: l.color,
      })),
    });

    const taskDefs = [
      {
        id: randomUUID(),
        title: isEn ? 'Finalize product positioning & messaging' : 'Chốt định vị & thông điệp sản phẩm',
        description: isEn
          ? 'Define core value propositions and target customer personas.'
          : 'Xác định giá trị cốt lõi và chân dung nhóm người dùng mục tiêu.',
        status: 'done',
        priority: 'high',
        due_at: null,
        sort_order: 1000n,
        labels: [labelDefs[0].id],
        assigned: false,
        checklist: [
          {
            title: isEn ? 'Approve tagline and hero copy' : 'Duyệt thông điệp tiêu đề chính',
            is_done: true,
          },
        ],
      },
      {
        id: randomUUID(),
        title: isEn ? 'Design landing page & visual kit' : 'Thiết kế trang đích & bộ nhận diện trực quan',
        description: isEn
          ? 'Deliver high-contrast screenshots and interactive product tour.'
          : 'Hoàn thiện bộ ảnh minh họa độ tương phản cao và luồng trải nghiệm sản phẩm.',
        status: 'in_progress',
        priority: 'high',
        due_at: daysFromNow(2),
        sort_order: 2000n,
        labels: [labelDefs[1].id, labelDefs[3].id],
        assigned: true,
        checklist: [
          { title: isEn ? 'Desktop & mobile responsive layout' : 'Tối ưu bố cục máy tính & di động', is_done: true },
          { title: isEn ? 'Export press kit assets' : 'Xuất bộ tư liệu truyền thông', is_done: false },
        ],
      },
      {
        id: randomUUID(),
        title: isEn ? 'Record 90-second product walkthrough' : 'Quay video demo sản phẩm 90 giây',
        description: isEn
          ? 'Showcase Kanban-to-Canvas workflow and live team cursors.'
          : 'Trình diễn luồng kết nối Kanban sang Canvas và con trỏ cộng tác trực tiếp.',
        status: 'todo',
        priority: 'normal',
        due_at: daysFromNow(4),
        sort_order: 3000n,
        labels: [labelDefs[0].id],
        assigned: true,
        checklist: [],
      },
      {
        id: randomUUID(),
        title: isEn ? 'Publish launch announcement across channels' : 'Kích hoạt chiến dịch ra mắt đa kênh',
        description: isEn
          ? 'Coordinate email newsletter, community posts, and onboarding guides.'
          : 'Phối hợp bản tin email, bài đăng cộng đồng và tài liệu hướng dẫn người dùng mới.',
        status: 'todo',
        priority: 'high',
        due_at: daysFromNow(6),
        sort_order: 4000n,
        labels: [labelDefs[2].id, labelDefs[3].id],
        assigned: false,
        checklist: [],
      },
    ];

    await insertSeededTasksAndCanvas(tx, workspaceId, userId, taskDefs, {
      frameTitle: isEn ? 'v1.0 Go-To-Market Map' : 'Bản đồ Ra mắt Sản phẩm v1.0',
      frameColor: 'purple',
      note1Text: isEn
        ? 'Key Highlight: Emphasize unified task board + spatial thinking canvas.'
        : 'Điểm nhấn: Kết hợp quản lý tiến độ chuẩn xác và tư duy không gian trực quan.',
      note2Text: isEn
        ? 'Launch Day Metric: Track activation & first shared workspace rate.'
        : 'Chỉ số ngày ra mắt: Theo dõi tỷ lệ tạo không gian chung và mời đồng đội.',
    });
  }
}

async function insertSeededTasksAndCanvas(
  tx: Prisma.TransactionClient,
  workspaceId: string,
  userId: string,
  taskDefs: Array<{
    id: string;
    title: string;
    description: string;
    status: string;
    priority: string;
    due_at: Date | null;
    sort_order: bigint;
    labels: string[];
    assigned: boolean;
    checklist: Array<{ title: string; is_done: boolean }>;
  }>,
  canvasMeta: {
    frameTitle: string;
    frameColor: string;
    note1Text: string;
    note2Text: string;
  },
) {
  for (const def of taskDefs) {
    await tx.tasks.create({
      data: {
        id: def.id,
        workspace_id: workspaceId,
        title: def.title,
        description: def.description,
        status: def.status,
        priority: def.priority,
        due_at: def.due_at,
        sort_order: def.sort_order,
        created_by_user_id: userId,
      },
    });
    await recordActivity(tx, {
      workspaceId,
      actorUserId: userId,
      taskId: def.id,
      taskTitle: def.title,
      action: 'task_created',
      toStatus: def.status,
    });
    if (def.assigned) {
      await tx.task_assignees.create({
        data: {
          workspace_id: workspaceId,
          task_id: def.id,
          user_id: userId,
          assigned_by_user_id: userId,
        },
      });
    }
    if (def.labels.length > 0) {
      await tx.task_labels.createMany({
        data: def.labels.map((labelId) => ({
          workspace_id: workspaceId,
          task_id: def.id,
          label_id: labelId,
        })),
      });
    }
    if (def.checklist.length > 0) {
      await tx.task_checklist_items.createMany({
        data: def.checklist.map((item, idx) => ({
          workspace_id: workspaceId,
          task_id: def.id,
          title: item.title,
          is_done: item.is_done,
          sort_order: idx,
        })),
      });
    }
  }

  const frameId = randomUUID();
  const taskNode1 = randomUUID();
  const taskNode2 = randomUUID();
  const taskNode3 = randomUUID();
  const noteNode1 = randomUUID();
  const noteNode2 = randomUUID();

  await tx.canvas_nodes.createMany({
    data: [
      {
        id: frameId,
        workspace_id: workspaceId,
        node_type: 'frame',
        task_id: null,
        note_text: canvasMeta.frameTitle,
        note_color: canvasMeta.frameColor,
        position_x: 60,
        position_y: 40,
        width: 980,
        height: 470,
        is_hidden: false,
        created_by_user_id: userId,
      },
      {
        id: taskNode1,
        workspace_id: workspaceId,
        node_type: 'task',
        task_id: taskDefs[0].id,
        note_text: null,
        note_color: null,
        position_x: 100,
        position_y: 115,
        is_hidden: false,
        created_by_user_id: userId,
      },
      {
        id: taskNode2,
        workspace_id: workspaceId,
        node_type: 'task',
        task_id: taskDefs[1].id,
        note_text: null,
        note_color: null,
        position_x: 410,
        position_y: 115,
        is_hidden: false,
        created_by_user_id: userId,
      },
      {
        id: taskNode3,
        workspace_id: workspaceId,
        node_type: 'task',
        task_id: taskDefs[2].id,
        note_text: null,
        note_color: null,
        position_x: 720,
        position_y: 115,
        is_hidden: false,
        created_by_user_id: userId,
      },
      {
        id: noteNode1,
        workspace_id: workspaceId,
        node_type: 'note',
        task_id: taskDefs[1].id,
        note_text: canvasMeta.note1Text,
        note_color: 'yellow',
        position_x: 140,
        position_y: 310,
        is_hidden: false,
        created_by_user_id: userId,
      },
      {
        id: noteNode2,
        workspace_id: workspaceId,
        node_type: 'note',
        task_id: null,
        note_text: canvasMeta.note2Text,
        note_color: 'green',
        position_x: 520,
        position_y: 310,
        is_hidden: false,
        created_by_user_id: userId,
      },
    ],
  });

  await tx.task_dependencies.createMany({
    data: [
      {
        workspace_id: workspaceId,
        prerequisite_task_id: taskDefs[0].id,
        dependent_task_id: taskDefs[1].id,
        created_by_user_id: userId,
      },
      {
        workspace_id: workspaceId,
        prerequisite_task_id: taskDefs[1].id,
        dependent_task_id: taskDefs[2].id,
        created_by_user_id: userId,
      },
    ],
  });

  const [node_a_id, node_b_id] = [noteNode1, taskNode2].sort();
  await tx.canvas_associations.create({
    data: {
      workspace_id: workspaceId,
      node_a_id,
      node_b_id,
      created_by_user_id: userId,
    },
  });
}
