ALTER TABLE users
  ADD COLUMN email_verified_at timestamptz,
  ADD COLUMN email_verification_sent_at timestamptz,
  ADD COLUMN pending_email varchar(254),
  ADD CONSTRAINT users_pending_email_check CHECK (
    pending_email IS NULL OR (pending_email = lower(pending_email) AND pending_email <> email)
  );

CREATE TABLE email_verification_tokens (
  user_id uuid PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  email varchar(254) NOT NULL CHECK (email = lower(email)),
  token_hash text NOT NULL UNIQUE CHECK (token_hash ~ '^[a-f0-9]{64}$'),
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL,
  CHECK (expires_at > created_at)
);

CREATE INDEX email_verification_tokens_expires_at_idx ON email_verification_tokens(expires_at);
