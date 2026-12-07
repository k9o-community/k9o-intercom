-- k9o-intercom — initial schema migration.

CREATE TABLE intercom_events (
  id            BIGSERIAL PRIMARY KEY,
  event_id      TEXT NOT NULL UNIQUE,
  topic         TEXT NOT NULL,
  payload       JSONB,
  contact_email TEXT,
  received_at   TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  processed_at  TIMESTAMPTZ
);
CREATE INDEX idx_intercom_events_topic ON intercom_events (topic);
CREATE INDEX idx_intercom_events_unprocessed
  ON intercom_events (received_at) WHERE processed_at IS NULL;

CREATE TABLE intercom_conversations (
  id                  BIGSERIAL PRIMARY KEY,
  conversation_id     TEXT NOT NULL UNIQUE,
  state               TEXT NOT NULL,
  priority            TEXT NOT NULL,
  assignee_id         TEXT,
  team_assignee_id    TEXT,
  contact_id          TEXT,
  contact_email       TEXT,
  subject             TEXT,
  last_event_topic    TEXT NOT NULL,
  last_event_at       TIMESTAMPTZ NOT NULL
);
CREATE INDEX idx_intercom_conversations_state ON intercom_conversations (state);
CREATE INDEX idx_intercom_conversations_contact ON intercom_conversations (contact_id);

CREATE TABLE intercom_contacts (
  id                BIGSERIAL PRIMARY KEY,
  contact_id        TEXT NOT NULL UNIQUE,
  email             TEXT NOT NULL,
  name              TEXT,
  role              TEXT,
  external_id       TEXT,
  last_event_topic  TEXT NOT NULL,
  last_event_at     TIMESTAMPTZ NOT NULL
);
CREATE INDEX idx_intercom_contacts_email ON intercom_contacts (email);
CREATE INDEX idx_intercom_contacts_external ON intercom_contacts (external_id) WHERE external_id IS NOT NULL;
