ALTER TABLE workspace_invitations
    ALTER COLUMN invitee_user_id DROP NOT NULL,
    ADD COLUMN invitee_email varchar(320),
    ADD COLUMN token_hash varchar(64);

UPDATE workspace_invitations AS invitation
SET invitee_email = users.email
FROM users
WHERE users.id = invitation.invitee_user_id;

ALTER TABLE workspace_invitations
    ALTER COLUMN invitee_email SET NOT NULL,
    ADD CONSTRAINT ck_workspace_invitations_recipient
        CHECK (invitee_user_id IS NOT NULL OR token_hash IS NOT NULL);

CREATE UNIQUE INDEX uq_workspace_invitations_token_hash ON workspace_invitations (token_hash);
CREATE UNIQUE INDEX uq_workspace_invitations_pending_email
    ON workspace_invitations (workspace_id, invitee_email) WHERE status = 'pending';
CREATE INDEX ix_workspace_invitations_workspace_created ON workspace_invitations (workspace_id, created_at DESC, id DESC);
