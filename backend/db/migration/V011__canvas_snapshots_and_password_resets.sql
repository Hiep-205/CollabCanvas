-- ============================================================================
-- Migration: V011__canvas_snapshots_and_password_resets.sql
-- Description: Canvas Snapshot History / Restore & Password Reset Tokens
-- ============================================================================

CREATE TABLE canvas_snapshots (
    id uuid NOT NULL DEFAULT gen_random_uuid(),
    workspace_id uuid NOT NULL,
    canvas_version bigint NOT NULL,
    snapshot_json jsonb NOT NULL,
    summary varchar(200) NOT NULL DEFAULT 'Snapshot',
    created_by_user_id uuid NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT pk_canvas_snapshots PRIMARY KEY (id),
    CONSTRAINT fk_canvas_snapshots_workspace FOREIGN KEY (workspace_id)
        REFERENCES workspaces (id) ON DELETE CASCADE,
    CONSTRAINT fk_canvas_snapshots_creator FOREIGN KEY (created_by_user_id)
        REFERENCES users (id) ON DELETE NO ACTION
);

CREATE INDEX ix_canvas_snapshots_workspace_created
    ON canvas_snapshots (workspace_id, created_at DESC, canvas_version DESC, id DESC);

CREATE TABLE password_reset_tokens (
    id uuid NOT NULL DEFAULT gen_random_uuid(),
    user_id uuid NOT NULL,
    token_hash varchar(64) NOT NULL,
    expires_at timestamptz NOT NULL,
    used_at timestamptz,
    created_at timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT pk_password_reset_tokens PRIMARY KEY (id),
    CONSTRAINT uq_password_reset_tokens_hash UNIQUE (token_hash),
    CONSTRAINT fk_password_reset_tokens_user FOREIGN KEY (user_id)
        REFERENCES users (id) ON DELETE CASCADE
);

CREATE INDEX ix_password_reset_tokens_user_created
    ON password_reset_tokens (user_id, created_at DESC);

DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'collabcanvas_app') THEN
        GRANT SELECT, INSERT, UPDATE, DELETE ON canvas_snapshots, password_reset_tokens TO collabcanvas_app;
    END IF;
END $$;
