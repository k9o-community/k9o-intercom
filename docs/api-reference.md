# Intercom API reference

For operators and integrators. Everything the Intercom extension declares, checked against `manifest.ts`, `src/receive.ts`, `src/main.ts`, `src/background.ts`, `migrations/20260516000001_init.up.sql` and `openapi.yaml`.

## Contents

1. [Functions](#1-functions)
2. [Routes and webhooks](#2-routes-and-webhooks)
3. [Tables](#3-tables)
4. [Schedules](#4-schedules)
5. [Settings](#5-settings)
6. [Events the extension writes](#6-events-the-extension-writes)
7. [Errors](#7-errors)

## 1. Functions

### `receive_webhook`

Receives the gateway-verified Intercom delivery and writes it to the extension's tables.

| | |
|---|---|
| Called by | the gateway, when a delivery on the path `/intercom` passes signature verification |
| Needs | `tables.write` on `_self`, granted at install; the project the extension is installed in |
| Idempotent | yes (key: the Intercom event id, or the delivery id when the body has none; the row is kept until the table is removed) |
| Limits | none set by the extension (see [README section 7](README.md#7-limits)) |
| Runtime | `bun`, tier `sandbox`, entry point `src/background.ts` |

**Input**

The request body is one Intercom event as a JSON object. The handler reads these fields:

| Field | Type | Required | Default | Notes |
|---|---|---|---|---|
| `id` | string | no | the gateway delivery id | Event id; the key of the `intercom_events` row. |
| `topic` | string | no | empty string | `conversation.*` routes to the conversation row, `contact.*` to the contact row. Any other value is recorded only. |
| `created_at` | number | no | the time of handling | Seconds. Stored as an ISO 8601 timestamp in `last_event_at`. |
| `data.item` | object | no | `data` | The entity. If `data.item` is absent the handler reads `data` itself. |
| `data.item.id` | string | no | empty string | Conversation id or contact id. An empty value writes no entity row. |
| `data.item.state` | string | no | `open` | Conversation topics. |
| `data.item.priority` | string | no | `not_priority` | Conversation topics. |
| `data.item.assignee.id` | string | no | `null` | Conversation topics. Stored as `assignee_id`. |
| `data.item.team_assignee_id` | string | no | `null` | Conversation topics. |
| `data.item.contacts.contacts[0].id` | string | no | `null` | Conversation topics. The first contact only. Stored as `contact_id`. |
| `data.item.contacts.contacts[0].email` | string | no | `null` | Conversation topics. Stored trimmed and lower-cased as `contact_email`. |
| `data.item.source.author.email` | string | no | `null` | Conversation topics. Used as `contact_email` when the first contact has none and `source.author.type` is `user`, `lead` or `contact`. |
| `data.item.subject` | string | no | `null` | Conversation topics. |
| `data.item.email` | string | no | empty string | Contact topics. Stored trimmed and lower-cased. For other topics, a value containing `@` becomes the event row's `contact_email`. |
| `data.item.name` | string | no | `null` | Contact topics. |
| `data.item.role` | string | no | `null` | Contact topics. |
| `data.item.external_id` | string | no | `null` | Contact topics. |

A body that is not valid JSON, or is JSON but not an object (an array, `null`, a number, a string), is refused.

**Output**

| Field | Type | Notes |
|---|---|---|
| `recorded` | string | The key of the `intercom_events` row: the event id, or the delivery id. |
| `eventType` | string | `conversation`, `contact` or `unknown`. `unknown` covers every topic that starts with neither `conversation.` nor `contact.`. |

**Errors**

| Code | Status | When | What to do |
|---|---|---|---|
| none (message `intercom webhook refused: invalid JSON body`) | 400 | The body is not a JSON object. The delivery is not retried and nothing is written. | Send a JSON object. |

The handler also depends on the gateway: a delivery that fails signature verification never reaches it (section 7).

**Example**: `snippets/illustrative/send-conversation-event.sh`

Writes, in this order:

1. `intercom_events`: upsert on `event_id`. On a conflict only `topic`, `contact_email` and `payload` change. `payload` is the body only when the event carries a contact email, otherwise `NULL`.
2. For a conversation topic with a non-empty conversation id, and no stored row with a later `last_event_at`: upsert on `conversation_id` into `intercom_conversations`.
3. For a contact topic with a non-empty contact id, and no stored row with a later `last_event_at`: upsert on `contact_id` into `intercom_contacts`.

A stored row is later when its `last_event_at` is greater than the event's `created_at`. An equal timestamp is not later, so the event writes the row.

## 2. Routes and webhooks

### `POST /intercom` (webhook ingress)

One Intercom event per request, verified by the gateway.

| | |
|---|---|
| Called by | Intercom |
| Needs | the signing secret for the path, set by the operator; the extension never reads it |
| Idempotent | yes (key: event id, or delivery id when the body has none) |
| Limits | none set by the extension |

Declared in the manifest as:

| Field | Value |
|---|---|
| `path` | `/intercom` |
| `signature_scheme` | `intercom-hmac-sha1` |
| `signature_header` | `x-hub-signature` |
| `enabled` | `true` |

The header value is `sha1=<hex>`, the HMAC-SHA1 of the raw body. The extension performs no signature check.

**Input**: the JSON object described under `receive_webhook`.

**Output**: `{ "recorded": string, "eventType": "conversation" | "contact" | "unknown" }` is what the handler returns. `openapi.yaml` declares status `200` with an open JSON object for success and the error envelope below for `4XX` and `5XX`.

**Errors**: see `receive_webhook` and section 7.

**Example**: `snippets/illustrative/send-contact-event.sh`, `snippets/illustrative/redeliver-same-event.sh`

### Routes in `openapi.yaml`

The manifest sets `surfaces.runtime_api` to spec `./openapi.yaml`, function `receive_webhook`. The spec's server URL is `{baseUrl}/@{projectSlug}/extensions/intercom/v1`. It lists these operations, each with an open JSON object as request and response:

| Method and path | `operationId` | Summary in the spec |
|---|---|---|
| `POST /install` | `install` | Install or re-install extension |
| `POST /uninstall` | `uninstall` | Uninstall extension |
| `POST /oauth/complete` | `oauth_complete` | Complete OAuth installation |
| `POST /intercom` | `webhook_receive` | Webhook ingress |
| `GET /sync/status` | `sync_status` | Get per-account sync state |
| `POST /conversations/{conversation_id}/reply` | `conversations_reply` | Reply to conversation |
| `POST /conversations/{conversation_id}/close` | `conversations_close` | Close conversation |
| `POST /conversations/{conversation_id}/assign` | `conversations_assign` | Assign conversation |

The extension's function registers one handler, on the webhook path `/intercom`. The code has no handler for the other seven operations, no OAuth exchange, and no call to Intercom for reply, close or assign. Do not build on them.

## 3. Tables

The tables live in the extension's schema in the project (`k9o_<proj_id>_ext_intercom` in the manifest notes). The migration is `20260516000001_init`; its down migration drops the three tables in the order `intercom_contacts`, `intercom_conversations`, `intercom_events`. The extension declares `tables.write` on `_self` and writes `intercom_events`, `intercom_conversations` and `intercom_contacts`. It reads `intercom_conversations` and `intercom_contacts` to check staleness, one row per event.

### `intercom_events`

| Column | Type | Null | Default | Meaning |
|---|---|---|---|---|
| `id` | bigserial, primary key | no | sequence | Row id. |
| `event_id` | text, unique | no | none | Intercom event id, or the delivery id. |
| `topic` | text | no | none | The event topic as sent. Empty string when absent. |
| `payload` | jsonb | yes | none | The whole request body when the event carries a contact email, otherwise `NULL`. |
| `contact_email` | text | yes | none | The contact's email, trimmed and lower-cased. |
| `received_at` | timestamptz | no | `NOW()` | Time of first receipt. The handler sets it on insert; a redelivery does not change it. |
| `processed_at` | timestamptz | yes | none | Never written by the extension. |

Indexes: `idx_intercom_events_topic` on `topic`; `idx_intercom_events_unprocessed` on `received_at` where `processed_at IS NULL`; the unique index on `event_id`.

### `intercom_conversations`

| Column | Type | Null | Default | Meaning |
|---|---|---|---|---|
| `id` | bigserial, primary key | no | sequence | Row id. |
| `conversation_id` | text, unique | no | none | Intercom conversation id. |
| `state` | text | no | none | `open` when the event has none; Intercom values include `closed` and `snoozed`. |
| `priority` | text | no | none | `not_priority` when the event has none. |
| `assignee_id` | text | yes | none | The assignee admin id. |
| `team_assignee_id` | text | yes | none | The assigned team id. |
| `contact_id` | text | yes | none | The first contact on the conversation. |
| `contact_email` | text | yes | none | The contact's email, trimmed and lower-cased. |
| `subject` | text | yes | none | Conversation subject. |
| `last_event_topic` | text | no | none | Topic of the event that wrote the row. |
| `last_event_at` | timestamptz | no | none | The event's `created_at`. |

Indexes: `idx_intercom_conversations_state` on `state`; `idx_intercom_conversations_contact` on `contact_id`; the unique index on `conversation_id`.

### `intercom_contacts`

| Column | Type | Null | Default | Meaning |
|---|---|---|---|---|
| `id` | bigserial, primary key | no | sequence | Row id. |
| `contact_id` | text, unique | no | none | Intercom contact id. |
| `email` | text | no | none | The contact's email, trimmed and lower-cased; an empty string when the event has none. |
| `name` | text | yes | none | |
| `role` | text | yes | none | Intercom values are `user` and `lead`. |
| `external_id` | text | yes | none | |
| `last_event_topic` | text | no | none | Topic of the event that wrote the row. |
| `last_event_at` | timestamptz | no | none | The event's `created_at`. |

Indexes: `idx_intercom_contacts_email` on `email`; `idx_intercom_contacts_external` on `external_id` where `external_id IS NOT NULL`; the unique index on `contact_id`.

Retention for all three tables: no period is set. The extension deletes no row.

## 4. Schedules

The extension declares no schedule.

## 5. Settings

The extension declares no settings and no feature flags. The signing secret is set per webhook path by the operator and is not an extension setting.

## 6. Events the extension writes

The extension writes no audit event. The code has no call that emits one.

## 7. Errors

**Returned by the handler**

| Code | Status | `reason` | Retry |
|---|---|---|---|
| none | 400 | `intercom webhook refused: invalid JSON body` (message text) | A retry with the same body fails the same way. |

The 400 is raised as a refusal for which the gateway does not retry the delivery.

**In the OpenAPI error envelope**

`openapi.yaml` declares the envelope `{ ok: false, error: string, code: string }` for `4XX` and `5XX`, with these codes: `K9O_VALIDATION_ERROR`, `K9O_UNAUTHORIZED`, `K9O_FORBIDDEN`, `K9O_NOT_FOUND`, `K9O_RATE_LIMITED`, `K9O_BFF_INTERNAL_ERROR`, `K9O_WEBHOOK_SIGNATURE_INVALID`, `INTERCOM_TOKEN_EXPIRED`, `INTERCOM_RATE_LIMITED`, `INTERCOM_CONVERSATION_NOT_FOUND`. The `K9O_*` codes come from the gateway. The extension code emits none of these envelope codes.

**Codes the package defines**

| Code | Status | When | Reached by a caller |
|---|---|---|---|
| `INTERCOM_CREDENTIAL_BROKER_UNAVAILABLE` | not set by the code | The install, OAuth, signature-verification, webhook and every outbound function refuse. The outbound sender makes no network call. | No. The extension's registered handler does not call them. |
| `INTERCOM_VALIDATION_ERROR` | not set by the code | An outbound function receives an empty id or a non-object parameter. | No. |
| `INTERCOM_AUTH_FAILED` | not set by the code | An outbound call gets 401 or 403 from Intercom. | No. |
| `INTERCOM_NOT_FOUND` | not set by the code | An outbound call gets 404. | No. |
| `INTERCOM_RATE_LIMITED` | not set by the code | An outbound call gets 429. | No. |
| `INTERCOM_API_ERROR` | not set by the code | An outbound call gets another non-2xx, or a 2xx body that is not JSON. | No. |
