-- ============================================================================
-- Migration: V012__workspace_join_links.sql
-- Description: Shareable multi-use Workspace Join Links managed by Owner
-- ============================================================================

CREATE TABLE workspace_join_links (
    id uuid NOT NULL DEFAULT gen_random_uuid(),
    workspace_id uuid NOT NULL,
    token varchar(64) NOT NULL,
    role varchar(16) NOT NULL,
    created_by_user_id uuid NOT NULL,
    expires_at timestamptz NOT NULL,
    revoked_at timestamptz,
    created_at timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT pk_workspace_join_links PRIMARY KEY (id),
    CONSTRAINT uq_workspace_join_links_token UNIQUE (token),
    CONSTRAINT fk_workspace_join_links_workspace FOREIGN KEY (workspace_id)
        REFERENCES workspaces (id) ON DELETE CASCADE,
    CONSTRAINT fk_workspace_join_links_creator FOREIGN KEY (created_by_user_id)
        REFERENCES users (id) ON DELETE NO ACTION,
    CONSTRAINT ck_workspace_join_links_role CHECK (role IN ('editor', 'viewer'))
);

CREATE UNIQUE INDEX uq_workspace_join_links_active
    ON workspace_join_links (workspace_id)
    WHERE revoked_at IS NULL;

CREATE INDEX ix_workspace_join_links_workspace_created
    ON workspace_join_links (workspace_id, created_at DESC);

DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'collabcanvas_app') THEN
        GRANT SELECT, INSERT, UPDATE, DELETE ON workspace_join_links TO collabcanvas_app;
    END IF;
END $$;
