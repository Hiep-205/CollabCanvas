import { createHash, randomBytes, randomUUID } from 'node:crypto';
import * as fs from 'node:fs/promises';
import * as path from 'node:path';
import argon2 from 'argon2';
import dotenv from 'dotenv';
import pg from 'pg';

dotenv.config({ path: path.resolve(process.cwd(), '.env'), quiet: true });

const rawDatabaseUrl = process.env.DATABASE_URL;
if (!rawDatabaseUrl) {
  throw new Error('DATABASE_URL is missing in backend/.env');
}
const dbUrl = new URL(rawDatabaseUrl);
if (!['127.0.0.1', 'localhost'].includes(dbUrl.hostname) || dbUrl.pathname !== '/collabcanvas') {
  throw new Error(`Refusing to seed unexpected database: ${dbUrl.hostname}${dbUrl.pathname}`);
}

const DEMO_PASSWORD = 'CollabDemo@2026';
const DEMO_USERS = [
  { key: 'hiep', email: 'hiep.owner@collabcanvas.demo', displayName: 'Hoàng Hiệp' },
  { key: 'anh', email: 'anh.design@collabcanvas.demo', displayName: 'Minh Anh' },
  { key: 'khoa', email: 'khoa.dev@collabcanvas.demo', displayName: 'Tuấn Khoa' },
  { key: 'chi', email: 'chi.qa@collabcanvas.demo', displayName: 'Lan Chi' },
];

// Minimal valid 64x64 teal/dark PNG preview image for attachment lightbox demo
// Encoded as raw PNG bytes generated with zlib in-script so no external asset is required.
import zlib from 'node:zlib';

function buildDemoDiagramPng() {
  const width = 320;
  const height = 180;
  const raw = Buffer.alloc(height * (1 + width * 4));
  for (let y = 0; y < height; y += 1) {
    const rowStart = y * (1 + width * 4);
    raw[rowStart] = 0; // filter None
    for (let x = 0; x < width; x += 1) {
      const px = rowStart + 1 + x * 4;
      const inBoxA = x >= 24 && x <= 136 && y >= 48 && y <= 132;
      const inBoxB = x >= 184 && x <= 296 && y >= 48 && y <= 132;
      const onConnector = x > 136 && x < 184 && y >= 88 && y <= 92;
      if (inBoxA || inBoxB) {
        // Card fill (#162235) with bright teal border (#2dd4bf)
        const isBorder =
          (inBoxA && (x <= 26 || x >= 134 || y <= 50 || y >= 130)) ||
          (inBoxB && (x <= 186 || x >= 294 || y <= 50 || y >= 130));
        if (isBorder) {
          raw[px] = 45;
          raw[px + 1] = 212;
          raw[px + 2] = 191;
          raw[px + 3] = 255;
        } else {
          raw[px] = 22;
          raw[px + 1] = 34;
          raw[px + 2] = 53;
          raw[px + 3] = 255;
        }
      } else if (onConnector) {
        raw[px] = 45;
        raw[px + 1] = 212;
        raw[px + 2] = 191;
        raw[px + 3] = 255;
      } else {
        // Canvas background (#0e121b)
        raw[px] = 14;
        raw[px + 1] = 18;
        raw[px + 2] = 27;
        raw[px + 3] = 255;
      }
    }
  }

  function chunk(type, data) {
    const len = Buffer.alloc(4);
    len.writeUInt32BE(data.length, 0);
    const typeBuf = Buffer.from(type, 'ascii');
    const crcBuf = Buffer.alloc(4);
    const crcVal = zlib.crc32(Buffer.concat([typeBuf, data])) >>> 0;
    crcBuf.writeUInt32BE(crcVal, 0);
    return Buffer.concat([len, typeBuf, data, crcBuf]);
  }

  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  const idat = zlib.deflateSync(raw);
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk('IHDR', ihdr),
    chunk('IDAT', idat),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

const uploadsRoot = path.resolve(process.cwd(), 'uploads');
const client = new pg.Client({ connectionString: rawDatabaseUrl });

const now = Date.now();
const hoursFromNow = (h) => new Date(now + h * 60 * 60 * 1000);
const daysFromNow = (d) => new Date(now + d * 24 * 60 * 60 * 1000);

await client.connect();
const createdUploadDirs = [];
const oldUploadDirs = [];

try {
  const passwordHash = await argon2.hash(DEMO_PASSWORD, {
    type: argon2.argon2id,
    memoryCost: 19456,
    timeCost: 2,
    parallelism: 1,
  });

  await client.query('BEGIN');

  const demoEmails = DEMO_USERS.map((u) => u.email);
  const existingUsers = await client.query(
    'SELECT id FROM users WHERE email = ANY($1::text[])',
    [demoEmails],
  );
  const existingUserIds = existingUsers.rows.map((r) => r.id);

  if (existingUserIds.length > 0) {
    // Delete workspaces owned exclusively by the demo users
    const ownedWs = await client.query(
      `SELECT workspace_id FROM workspace_members
       WHERE user_id = ANY($1::uuid[]) AND role = 'owner'`,
      [existingUserIds],
    );
    const ownedWsIds = ownedWs.rows.map((r) => r.workspace_id);
    if (ownedWsIds.length > 0) {
      oldUploadDirs.push(...ownedWsIds);
      await client.query('DELETE FROM workspaces WHERE id = ANY($1::uuid[])', [ownedWsIds]);
    }
    await client.query('DELETE FROM workspace_invitations WHERE inviter_user_id = ANY($1::uuid[]) OR invitee_user_id = ANY($1::uuid[])', [existingUserIds]);
    await client.query('DELETE FROM task_comments WHERE author_user_id = ANY($1::uuid[])', [existingUserIds]);
    await client.query('DELETE FROM activity_events WHERE actor_user_id = ANY($1::uuid[])', [existingUserIds]);
    await client.query('DELETE FROM attachments WHERE uploaded_by_user_id = ANY($1::uuid[])', [existingUserIds]);
    await client.query('DELETE FROM tasks WHERE created_by_user_id = ANY($1::uuid[])', [existingUserIds]);
    await client.query('DELETE FROM users WHERE id = ANY($1::uuid[])', [existingUserIds]);
  }

  // 1. Insert 4 Demo Users
  const users = {};
  for (const def of DEMO_USERS) {
    const id = randomUUID();
    await client.query(
      'INSERT INTO users (id, email, password_hash, display_name) VALUES ($1, $2, $3, $4)',
      [id, def.email, passwordHash, def.displayName],
    );
    users[def.key] = { ...def, id };
  }

  // 2. Insert 2 Workspaces
  const ws1Id = randomUUID();
  const ws2Id = randomUUID();
  createdUploadDirs.push(ws1Id);

  await client.query(
    `INSERT INTO workspaces (id, name, description, canvas_version)
     VALUES
       ($1, 'Phát triển CollabCanvas v1.0', 'Không gian chính theo dõi phát triển tính năng cốt lõi, sơ đồ Canvas và kiểm thử.', 1),
       ($2, 'Chiến dịch Ra mắt Sản phẩm', 'Lộ trình nội dung, thiết kế truyền thông và chuẩn bị phát hành bản 1.0.', 1)`,
    [ws1Id, ws2Id],
  );

  // Memberships
  await client.query(
    `INSERT INTO workspace_members (workspace_id, user_id, role)
     VALUES
       ($1, $3, 'owner'),
       ($1, $4, 'editor'),
       ($1, $5, 'editor'),
       ($1, $6, 'viewer'),
       ($2, $4, 'owner'),
       ($2, $3, 'editor'),
       ($2, $6, 'viewer')`,
    [ws1Id, ws2Id, users.hiep.id, users.anh.id, users.khoa.id, users.chi.id],
  );

  // Pending Invitation for Khoa into Workspace 2
  const pendingTokenHash = createHash('sha256').update(randomBytes(24).toString('base64url')).digest('hex');
  await client.query(
    `INSERT INTO workspace_invitations (workspace_id, invitee_user_id, invitee_email, token_hash, inviter_user_id, role, status, expires_at)
     VALUES ($1, $2, $3, $4, $5, 'editor', 'pending', $6)`,
    [ws2Id, users.khoa.id, users.khoa.email, pendingTokenHash, users.anh.id, daysFromNow(7)],
  );

  // ============================================================================
  // WORKSPACE 1: Labels, Tasks, Checklists, Assignees, Canvas, Attachments, Comments, Trash, Activity
  // ============================================================================
  const ws1Labels = {
    backend: randomUUID(),
    ui: randomUUID(),
    urgent: randomUUID(),
    qa: randomUUID(),
    docs: randomUUID(),
  };
  await client.query(
    `INSERT INTO workspace_labels (id, workspace_id, name, color)
     VALUES
       ($1, $6, 'Backend', 'blue'),
       ($2, $6, 'Giao diện', 'teal'),
       ($3, $6, 'Ưu tiên gấp', 'rose'),
       ($4, $6, 'Kiểm thử', 'emerald'),
       ($5, $6, 'Tài liệu', 'purple')`,
    [ws1Labels.backend, ws1Labels.ui, ws1Labels.urgent, ws1Labels.qa, ws1Labels.docs, ws1Id],
  );

  const t1 = randomUUID();
  const t2 = randomUUID();
  const t3 = randomUUID();
  const t4 = randomUUID();
  const t5 = randomUUID();
  const t6 = randomUUID();
  const t7 = randomUUID();
  const t8Trash = randomUUID();

  await client.query(
    `INSERT INTO tasks (id, workspace_id, title, description, blocked_reason, status, priority, due_at, sort_order, deleted_at, version, created_by_user_id, updated_by_user_id)
     VALUES
       ($1,  $9, 'Chốt lược đồ PostgreSQL & ràng buộc đa không gian', 'Hoàn tất khóa ngoại phức hợp (workspace_id, id) và toàn bộ script migration Flyway V001-V010.', NULL, 'done', 'high', NULL, 1000, NULL, 2, $10, $10),
       ($2,  $9, 'Xây dựng API & Socket.IO đồng bộ bình luận thời gian thực', 'Hoàn thiện luồng bình luận 2 cấp, @mention và đồng bộ tức thời giữa Kanban với Canvas.', 'Chờ chốt định dạng sự kiện Socket cho reply', 'in_progress', 'high', $11, 2000, NULL, 3, $10, $12),
       ($3,  $9, 'Thiết kế hệ thống màu Dark/Light Studio', 'Chuẩn hóa biến CSS semantic để mọi nút, huy hiệu và hộp thoại hiển thị rõ cả hai giao diện.', NULL, 'in_progress', 'normal', $13, 3000, NULL, 2, $14, $14),
       ($4,  $9, 'Kiểm thử hồi quy luồng Kanban ↔ Canvas', 'Kiểm tra kéo-thả thẻ, cảnh báo điểm nghẽn phụ thuộc và mở thẻ từ Canvas sang Kanban.', NULL, 'todo', 'high', $15, 4000, NULL, 1, $10, NULL),
       ($5,  $9, 'Tối ưu xuất ảnh Canvas PNG độ phân giải cao', 'Đảm bảo khung nhóm, đường nối phụ thuộc và chữ tiếng Việt sắc nét khi xuất PNG 2x.', NULL, 'todo', 'normal', $16, 5000, NULL, 1, $14, NULL),
       ($6,  $9, 'Soạn tài liệu hướng dẫn người dùng cuối', 'Tổng hợp hướng dẫn thao tác nhanh Ctrl+K, kéo-thả lịch và khôi phục dữ liệu từ thùng rác.', NULL, 'todo', 'low', NULL, 6000, NULL, 1, $10, NULL),
       ($7,  $9, 'Kiểm tra bảo mật phiên & Rate Limit đăng nhập', 'Áp dụng HttpOnly session cookie, khóa băm SHA-256 và thu hồi phiên trực tiếp qua Socket.IO.', NULL, 'done', 'high', NULL, 7000, NULL, 1, $10, $10),
       ($8,  $9, 'Cấu hình thử nghiệm máy chủ cũ', 'Thẻ thử nghiệm trước đây đã chuyển vào thùng rác để minh họa khôi phục an toàn.', NULL, 'todo', 'normal', NULL, 8000, $17, 1, $10, $10)`,
    [
      t1, t2, t3, t4, t5, t6, t7, t8Trash,
      ws1Id, users.hiep.id, hoursFromNow(5), users.khoa.id, daysFromNow(-2), users.anh.id, daysFromNow(3), daysFromNow(5), hoursFromNow(-2),
    ],
  );

  // Task Labels WS1
  await client.query(
    `INSERT INTO task_labels (workspace_id, task_id, label_id)
     VALUES
       ($1, $2, $9),
       ($1, $3, $9), ($1, $3, $11),
       ($1, $4, $10),
       ($1, $5, $12),
       ($1, $6, $10),
       ($1, $7, $13),
       ($1, $8, $9)`,
    [ws1Id, t1, t2, t3, t4, t5, t6, t7, ws1Labels.backend, ws1Labels.ui, ws1Labels.urgent, ws1Labels.qa, ws1Labels.docs],
  );

  // Task Assignees WS1
  await client.query(
    `INSERT INTO task_assignees (workspace_id, task_id, user_id, assigned_by_user_id)
     VALUES
       ($1, $2, $8,  $8),
       ($1, $3, $8,  $8),
       ($1, $3, $10, $8),
       ($1, $4, $9,  $8),
       ($1, $5, $10, $8),
       ($1, $6, $9,  $9),
       ($1, $7, $8,  $8)`,
    [ws1Id, t1, t2, t3, t4, t5, t7, users.hiep.id, users.anh.id, users.khoa.id],
  );

  // Unread Assignment Notifications for Anh & Khoa
  await client.query(
    `INSERT INTO task_assignment_notifications (workspace_id, task_id, user_id)
     VALUES
       ($1, $2, $6),
       ($1, $3, $5),
       ($1, $4, $6)`,
    [ws1Id, t2, t3, t4, users.anh.id, users.khoa.id],
  );

  // Checklists WS1
  await client.query(
    `INSERT INTO task_checklist_items (workspace_id, task_id, title, is_done, sort_order)
     VALUES
       ($1, $2, 'Thiết kế bảng users, workspaces và tasks', true, 0),
       ($1, $2, 'Ràng buộc composite FK cô lập đa người thuê', true, 1),
       ($1, $2, 'Cấp quyền least-privilege cho collabcanvas_app', true, 2),
       ($1, $3, 'Xây dựng endpoint POST/PATCH/DELETE comments', true, 0),
       ($1, $3, 'Phát sự kiện comment:created/updated/deleted qua Socket.IO', true, 1),
       ($1, $3, 'Nghiệm thu đồng bộ hai tab Kanban ↔ Canvas', false, 2),
       ($1, $4, 'Chuẩn hóa bảng màu biến CSS Dark Mode', true, 0),
       ($1, $4, 'Kiểm tra độ tương phản chữ và nút ở Light Mode', false, 1),
       ($1, $5, 'Kiểm tra Argon2id và thời hạn cookie 7 ngày', true, 0),
       ($1, $5, 'Kiểm tra thu hồi phiên khác qua WebSocket', true, 1)`,
    [ws1Id, t1, t2, t3, t7],
  );

  // WS1 Canvas Nodes (2 Frames, 5 Active Task Cards, 3 Active Notes, 2 Trashed Notes)
  const frameCore = randomUUID();
  const frameUi = randomUUID();
  const nt1 = randomUUID();
  const nt2 = randomUUID();
  const nt3 = randomUUID();
  const nt4 = randomUUID();
  const nt5 = randomUUID();
  const noteLinkedT2 = randomUUID();
  const noteIdeaStandalone = randomUUID();
  const noteChecklistUi = randomUUID();
  const noteTrashChildT8 = randomUUID();
  const noteTrashStandalone = randomUUID();

  await client.query(
    `INSERT INTO canvas_nodes (id, workspace_id, node_type, task_id, note_text, note_color, position_x, position_y, width, height, is_hidden, deleted_at, created_by_user_id)
     VALUES
       ($1,  $13, 'frame', NULL, 'Khu vực Core & Realtime', 'blue',   40,   40,  980, 480, false, NULL, $14),
       ($2,  $13, 'frame', NULL, 'Khu vực UI & Trải nghiệm', 'purple', 1080, 40,  680, 480, false, NULL, $15),
       ($3,  $13, 'task',  $16,  NULL, NULL,  80,   120, NULL, NULL, false, NULL, $14),
       ($4,  $13, 'task',  $17,  NULL, NULL,  390,  120, NULL, NULL, false, NULL, $14),
       ($5,  $13, 'task',  $19,  NULL, NULL,  700,  120, NULL, NULL, false, NULL, $14),
       ($6,  $13, 'task',  $18,  NULL, NULL,  1120, 120, NULL, NULL, false, NULL, $15),
       ($7,  $13, 'task',  $20,  NULL, NULL,  1430, 120, NULL, NULL, false, NULL, $15),
       ($8,  $13, 'note',  $17,  'Ghi chú kỹ thuật: Bình luận hỗ trợ tối đa 2 cấp (reply phẳng) và tự làm nổi bật @mention.', 'yellow', 390, 330, NULL, NULL, false, NULL, $14),
       ($9,  $13, 'note',  NULL, 'Ý tưởng gộp bộ lọc thông minh theo nhãn & hạn chót ngay trên đầu bảng Kanban.', 'green',  1120, 330, NULL, NULL, false, NULL, $15),
       ($10, $13, 'note',  NULL, 'Checklist giao diện: Rà soát Responsive 390px và tương phản Light Mode trước khi phát hành.', 'pink',   1430, 330, NULL, NULL, false, NULL, $15),
       ($11, $13, 'note',  $21,  'Ghi chú kỹ thuật gắn với cấu hình máy chủ cũ cần giữ lại để tham khảo.', 'yellow', 120, 600, NULL, NULL, false, $22, $14),
       ($12, $13, 'note',  NULL, 'Nháp ý tưởng bố cục giao diện cũ đã bỏ.', 'pink',   420, 600, NULL, NULL, false, $23, $15)`,
    [
      frameCore, frameUi, nt1, nt2, nt4, nt3, nt5,
      noteLinkedT2, noteIdeaStandalone, noteChecklistUi, noteTrashChildT8, noteTrashStandalone,
      ws1Id, users.hiep.id, users.anh.id,
      t1, t2, t3, t4, t5, t8Trash, hoursFromNow(-1), hoursFromNow(-0.5),
    ],
  );

  // Canvas Associations (node_a_id < node_b_id required by ck_canvas_associations_node_order)
  const [a1, b1] = [noteLinkedT2, nt2].sort();
  await client.query(
    `INSERT INTO canvas_associations (workspace_id, node_a_id, node_b_id, created_by_user_id)
     VALUES ($1, $2, $3, $4)`,
    [ws1Id, a1, b1, users.hiep.id],
  );

  // Task Dependencies WS1
  await client.query(
    `INSERT INTO task_dependencies (workspace_id, prerequisite_task_id, dependent_task_id, created_by_user_id)
     VALUES
       ($1, $2, $3, $5),
       ($1, $3, $4, $5)`,
    [ws1Id, t1, t2, t4, users.hiep.id],
  );

  // Attachments + Physical files for WS1 (T2 PNG diagram & Note N1 spec)
  const ws1UploadDir = path.resolve(uploadsRoot, ws1Id);
  await fs.mkdir(ws1UploadDir, { recursive: true });
  const pngFilename = `${randomUUID()}-png`;
  const txtFilename = `${randomUUID()}-txt`;
  const pngBuffer = buildDemoDiagramPng();
  const txtBuffer = Buffer.from(
    'CollabCanvas Demo Spec\n- Comment depth: 2 tiers\n- Realtime events: comment:created, comment:updated, comment:deleted, mention:notify\n',
    'utf8',
  );
  await fs.writeFile(path.join(ws1UploadDir, pngFilename), pngBuffer);
  await fs.writeFile(path.join(ws1UploadDir, txtFilename), txtBuffer);

  await client.query(
    `INSERT INTO attachments (workspace_id, task_id, note_node_id, original_name, mime_type, size_bytes, storage_key, uploaded_by_user_id)
     VALUES
       ($1, $2, NULL, 'so-do-luong-realtime.png', 'image/png', $4, $5, $8),
       ($1, NULL, $3, 'ghi-chu-ky-thuat-socket.txt', 'text/plain', $6, $7, $9)`,
    [
      ws1Id, t2, noteLinkedT2,
      pngBuffer.length, `${ws1Id}/${pngFilename}`,
      txtBuffer.length, `${ws1Id}/${txtFilename}`,
      users.hiep.id, users.anh.id,
    ],
  );

  // Comments & Unread Mentions on T2
  const rootCommentId = randomUUID();
  const replyCommentId = randomUUID();
  await client.query(
    `INSERT INTO task_comments (id, workspace_id, task_id, author_user_id, parent_comment_id, content, created_at, updated_at)
     VALUES
       ($1, $3, $4, $5, NULL, '@Minh Anh và @Tuấn Khoa xem giúp luồng đồng bộ bình luận hai tầng trong nhiệm vụ này nhé!', $7, $7),
       ($2, $3, $4, $6, $1,   'Mình đã cập nhật UI hiển thị @mention và xem ảnh Lightbox rồi, sẵn sàng test chéo hai tab!', $8, $8)`,
    [
      rootCommentId, replyCommentId,
      ws1Id, t2, users.hiep.id, users.anh.id,
      hoursFromNow(-3), hoursFromNow(-1.5),
    ],
  );

  await client.query(
    `INSERT INTO comment_mentions (comment_id, workspace_id, mentioned_user_id, is_read)
     VALUES
       ($1, $2, $3, false),
       ($1, $2, $4, false)`,
    [rootCommentId, ws1Id, users.anh.id, users.khoa.id],
  );

  // Activity Events WS1
  await client.query(
    `INSERT INTO activity_events (workspace_id, actor_user_id, task_id, task_title, action, from_status, to_status, created_at)
     VALUES
       ($1, $2, $5, 'Chốt lược đồ PostgreSQL & ràng buộc đa không gian', 'task_created', NULL, 'todo', $9),
       ($1, $2, $5, 'Chốt lược đồ PostgreSQL & ràng buộc đa không gian', 'task_status_changed', 'todo', 'done', $10),
       ($1, $2, $6, 'Xây dựng API & Socket.IO đồng bộ bình luận thời gian thực', 'task_created', NULL, 'in_progress', $11),
       ($1, $2, $6, 'Xây dựng API & Socket.IO đồng bộ bình luận thời gian thực', 'task_labels_changed', NULL, NULL, $12),
       ($1, $2, $6, 'Xây dựng API & Socket.IO đồng bộ bình luận thời gian thực', 'attachment_uploaded', NULL, NULL, $13),
       ($1, $2, $6, 'Xây dựng API & Socket.IO đồng bộ bình luận thời gian thực', 'comment_created', NULL, NULL, $14),
       ($1, $3, $6, 'Xây dựng API & Socket.IO đồng bộ bình luận thời gian thực', 'comment_created', NULL, NULL, $15),
       ($1, $4, $7, 'Kiểm thử hồi quy luồng Kanban ↔ Canvas', 'task_assignees_changed', NULL, NULL, $16),
       ($1, $2, $8, 'Cấu hình thử nghiệm máy chủ cũ', 'task_trashed', NULL, NULL, $17)`,
    [
      ws1Id, users.hiep.id, users.anh.id, users.khoa.id,
      t1, t2, t4, t8Trash,
      daysFromNow(-4), daysFromNow(-3), daysFromNow(-2), daysFromNow(-1.5),
      hoursFromNow(-6), hoursFromNow(-3), hoursFromNow(-1.5), hoursFromNow(-4), hoursFromNow(-2),
    ],
  );

  // ============================================================================
  // WORKSPACE 2: Chiến dịch Ra mắt Sản phẩm (Owner: Minh Anh, Editor: Hoàng Hiệp, Viewer: Lan Chi, Pending Invite: Tuấn Khoa)
  // ============================================================================
  const ws2Labels = {
    content: randomUUID(),
    design: randomUUID(),
    launch: randomUUID(),
  };
  await client.query(
    `INSERT INTO workspace_labels (id, workspace_id, name, color)
     VALUES
       ($1, $4, 'Nội dung', 'purple'),
       ($2, $4, 'Thiết kế', 'pink'),
       ($3, $4, 'Phát hành', 'amber')`,
    [ws2Labels.content, ws2Labels.design, ws2Labels.launch, ws2Id],
  );

  const w2t1 = randomUUID();
  const w2t2 = randomUUID();
  const w2t3 = randomUUID();
  const w2t4 = randomUUID();
  await client.query(
    `INSERT INTO tasks (id, workspace_id, title, description, status, priority, due_at, sort_order, version, created_by_user_id)
     VALUES
       ($1, $5, 'Chốt thông điệp & giá trị cốt lõi v1.0', 'Tóm tắt lợi ích kết hợp Kanban và Canvas trực quan cho nhóm làm đồ án và sản phẩm nhỏ.', 'done', 'high', NULL, 1000, 1, $6),
       ($2, $5, 'Quay video demo 6 chặng cộng tác đa trình duyệt', 'Ghi hình luồng kéo-thả lịch, khung nhóm Canvas và đồng bộ bình luận realtime.', 'in_progress', 'high', $7, 2000, 1, $6),
       ($3, $5, 'Thiết kế bộ ảnh giới thiệu giao diện Dark & Light', 'Xuất ảnh chất lượng cao từ Canvas làm tư liệu thuyết trình.', 'todo', 'normal', $8, 3000, 1, $6),
       ($4, $5, 'Chuẩn bị bài đăng giới thiệu nội bộ', 'Viết bài chia sẻ kèm liên kết dùng thử cho các thành viên mới.', 'todo', 'low', NULL, 4000, 1, $9)`,
    [w2t1, w2t2, w2t3, w2t4, ws2Id, users.anh.id, daysFromNow(1), daysFromNow(4), users.hiep.id],
  );

  await client.query(
    `INSERT INTO task_labels (workspace_id, task_id, label_id)
     VALUES
       ($1, $2, $6),
       ($1, $3, $6), ($1, $3, $8),
       ($1, $4, $7),
       ($1, $5, $6)`,
    [ws2Id, w2t1, w2t2, w2t3, w2t4, ws2Labels.content, ws2Labels.design, ws2Labels.launch],
  );

  await client.query(
    `INSERT INTO task_assignees (workspace_id, task_id, user_id, assigned_by_user_id)
     VALUES
       ($1, $2, $6, $6),
       ($1, $3, $5, $6),
       ($1, $4, $6, $6)`,
    [ws2Id, w2t1, w2t2, w2t3, users.hiep.id, users.anh.id],
  );

  await client.query(
    `INSERT INTO task_assignment_notifications (workspace_id, task_id, user_id)
     VALUES ($1, $2, $3)`,
    [ws2Id, w2t2, users.hiep.id],
  );

  const w2Frame = randomUUID();
  const w2n1 = randomUUID();
  const w2n2 = randomUUID();
  const w2Note1 = randomUUID();
  const w2Note2 = randomUUID();
  await client.query(
    `INSERT INTO canvas_nodes (id, workspace_id, node_type, task_id, note_text, note_color, position_x, position_y, width, height, is_hidden, created_by_user_id)
     VALUES
       ($1, $6, 'frame', NULL, 'Lộ trình Go-To-Market', 'yellow', 60, 40, 740, 440, false, $7),
       ($2, $6, 'task',  $8,   NULL, NULL, 100, 120, NULL, NULL, false, $7),
       ($3, $6, 'task',  $9,   NULL, NULL, 420, 120, NULL, NULL, false, $7),
       ($4, $6, 'note',  NULL, 'Điểm nhấn: Demo kéo-thả lịch và khung Canvas trước ban đánh giá.', 'yellow', 100, 310, NULL, NULL, false, $7),
       ($5, $6, 'note',  NULL, 'Kiểm tra hiển thị tiếng Việt trong file CSV xuất ra cho báo cáo.', 'green', 420, 310, NULL, NULL, false, $10)`,
    [w2Frame, w2n1, w2n2, w2Note1, w2Note2, ws2Id, users.anh.id, w2t1, w2t2, users.hiep.id],
  );

  await client.query(
    `INSERT INTO task_dependencies (workspace_id, prerequisite_task_id, dependent_task_id, created_by_user_id)
     VALUES ($1, $2, $3, $4)`,
    [ws2Id, w2t1, w2t2, users.anh.id],
  );

  await client.query(
    `INSERT INTO activity_events (workspace_id, actor_user_id, task_id, task_title, action, to_status, created_at)
     VALUES
       ($1, $2, $4, 'Chốt thông điệp & giá trị cốt lõi v1.0', 'task_created', 'done', $7),
       ($1, $2, $5, 'Quay video demo 6 chặng cộng tác đa trình duyệt', 'task_created', 'in_progress', $8),
       ($1, $3, $6, 'Chuẩn bị bài đăng giới thiệu nội bộ', 'task_created', 'todo', $9)`,
    [ws2Id, users.anh.id, users.hiep.id, w2t1, w2t2, w2t4, daysFromNow(-2), daysFromNow(-1), hoursFromNow(-8)],
  );

  await client.query('COMMIT');

  // Remove old upload directories of previous demo runs cleanly after transaction commits
  for (const oldId of oldUploadDirs) {
    if (!createdUploadDirs.includes(oldId)) {
      await fs.rm(path.resolve(uploadsRoot, oldId), { recursive: true, force: true }).catch(() => {});
    }
  }

  console.log(JSON.stringify({
    seeded: true,
    database: 'collabcanvas',
    passwordForAllDemoUsers: DEMO_PASSWORD,
    users: DEMO_USERS.map((u) => ({ name: u.displayName, email: u.email })),
    workspaces: [
      { id: ws1Id, name: 'Phát triển CollabCanvas v1.0', owner: users.hiep.email, activeTasks: 7, trashedTasks: 1, trashedNotes: 2 },
      { id: ws2Id, name: 'Chiến dịch Ra mắt Sản phẩm', owner: users.anh.email, activeTasks: 4, pendingInvite: users.khoa.email },
    ],
  }, null, 2));
} catch (error) {
  await client.query('ROLLBACK').catch(() => {});
  for (const wsId of createdUploadDirs) {
    await fs.rm(path.resolve(uploadsRoot, wsId), { recursive: true, force: true }).catch(() => {});
  }
  throw error;
} finally {
  await client.end();
}
