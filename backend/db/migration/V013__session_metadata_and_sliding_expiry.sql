-- ============================================================================
-- Migration: V013__session_metadata_and_sliding_expiry.sql
-- Description: Store device/UA/IP metadata on user_sessions and support cleanup
-- ============================================================================

ALTER TABLE user_sessions
    ADD COLUMN IF NOT EXISTS user_agent varchar(512),
    ADD COLUMN IF NOT EXISTS device_label varchar(120),
    ADD COLUMN IF NOT EXISTS ip_address varchar(64);

CREATE INDEX IF NOT EXISTS ix_user_sessions_cleanup
    ON user_sessions (expires_at, revoked_at);
