-- ============================================================================
-- Migration: V010__labels_frames_and_activity.sql
-- Description: Workspace Color Labels, Canvas Spatial Frames, and Expanded Activity Events
-- ============================================================================

CREATE TABLE workspace_labels (
    id uuid NOT NULL DEFAULT gen_random_uuid(),
    workspace_id uuid NOT NULL,
    name varchar(40) NOT NULL,
    color varchar(16) NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT pk_workspace_labels PRIMARY KEY (id),
    CONSTRAINT uq_workspace_labels_workspace_id_id UNIQUE (workspace_id, id),
    CONSTRAINT uq_workspace_labels_workspace_name UNIQUE (workspace_id, name),
    CONSTRAINT fk_workspace_labels_workspace_id FOREIGN KEY (workspace_id)
        REFERENCES workspaces (id) ON DELETE CASCADE,
    CONSTRAINT ck_workspace_labels_name CHECK (
        length(btrim(name)) > 0 AND length(name) <= 40
    ),
    CONSTRAINT ck_workspace_labels_color CHECK (
        color IN ('teal', 'blue', 'purple', 'pink', 'amber', 'emerald', 'rose', 'slate')
    )
);

CREATE INDEX ix_workspace_labels_workspace_created
    ON workspace_labels (workspace_id, created_at ASC, id ASC);

CREATE TABLE task_labels (
    workspace_id uuid NOT NULL,
    task_id uuid NOT NULL,
    label_id uuid NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT pk_task_labels PRIMARY KEY (workspace_id, task_id, label_id),
    CONSTRAINT fk_task_labels_task FOREIGN KEY (workspace_id, task_id)
        REFERENCES tasks (workspace_id, id) ON DELETE CASCADE,
    CONSTRAINT fk_task_labels_label FOREIGN KEY (workspace_id, label_id)
        REFERENCES workspace_labels (workspace_id, id) ON DELETE CASCADE
);

CREATE INDEX ix_task_labels_workspace_label
    ON task_labels (workspace_id, label_id, task_id);

ALTER TABLE canvas_nodes
    ADD COLUMN width numeric(12, 2),
    ADD COLUMN height numeric(12, 2);

ALTER TABLE canvas_nodes
    DROP CONSTRAINT ck_canvas_nodes_shape;

ALTER TABLE canvas_nodes
    ADD CONSTRAINT ck_canvas_nodes_shape CHECK (
        (node_type = 'task' AND task_id IS NOT NULL AND note_text IS NULL AND note_color IS NULL AND width IS NULL AND height IS NULL)
        OR (node_type = 'note' AND note_text IS NOT NULL AND note_color IN ('yellow', 'green', 'pink') AND NOT is_hidden AND width IS NULL AND height IS NULL)
        OR (
            node_type = 'frame'
            AND task_id IS NULL
            AND note_text IS NOT NULL
            AND length(note_text) <= 120
            AND note_color IN ('yellow', 'green', 'pink', 'blue', 'purple', 'slate')
            AND NOT is_hidden
            AND width IS NOT NULL AND width >= 160 AND width <= 4000
            AND height IS NOT NULL AND height >= 120 AND height <= 4000
        )
    );

ALTER TABLE activity_events
    DROP CONSTRAINT ck_activity_events_action;

ALTER TABLE activity_events
    ADD CONSTRAINT ck_activity_events_action CHECK (action IN (
        'task_created', 'task_updated', 'task_status_changed',
        'task_assignees_changed', 'checklist_changed',
        'task_trashed', 'task_restored',
        'task_labels_changed', 'comment_created', 'attachment_uploaded'
    ));

CREATE INDEX ix_activity_events_workspace_actor_time
    ON activity_events (workspace_id, actor_user_id, created_at DESC, id DESC);

CREATE INDEX ix_activity_events_workspace_action_time
    ON activity_events (workspace_id, action, created_at DESC, id DESC);
