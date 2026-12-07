# Intercom

The Intercom extension receives signature-verified Intercom webhook deliveries, records every event in a table of your project, and keeps one row per conversation and one row per contact up to date from the events. It connects to Intercom in one direction: Intercom sends events to your project's gateway.

## Contents

1. [Quick start](#1-quick-start)
2. [What it does and does not do](#2-what-it-does-and-does-not-do)
3. [Requirements](#3-requirements)
4. [Install and configure](#4-install-and-configure)
5. [Troubleshooting](#5-troubleshooting)
6. [What it stores and where it sends data](#6-what-it-stores-and-where-it-sends-data)
7. [Limits](#7-limits)
8. [Placeholders](#8-placeholders)
9. [Where to go next](#9-where-to-go-next)

## 1. Quick start

1. Install the extension in a project ([Install and configure](#4-install-and-configure)).
2. Enter the webhook signing secret for the Intercom webhook subscription in the Console for the path `/intercom`.
3. Create a webhook subscription in Intercom that posts to `<webhook-url>` for the topics in [Requirements](#3-requirements).

Then trigger one of those events in Intercom, or send a signed test delivery. The extension has no function you call; it runs when a delivery arrives.

Illustrative: shows the shape of the call. Replace the placeholders for your project.

`snippets/illustrative/send-conversation-event.sh`

```sh
# Illustrative: shows the shape of the call. Replace the placeholders for your project.
# Send one signed conversation event to the extension's webhook path, as Intercom does.
# Reads the signing secret from INTERCOM_WEBHOOK_SECRET, the value you entered for the path in the Console.
: "${INTERCOM_WEBHOOK_SECRET:?Set INTERCOM_WEBHOOK_SECRET.}"

body='{"type":"notification_event","id":"<event-id>","topic":"conversation.user.created","created_at":'"$(date +%s)"',"data":{"item":{"id":"<conversation-id>","state":"open","priority":"not_priority","subject":"Test conversation","contacts":{"contacts":[{"id":"<contact-id>"}]}}}}'

# Intercom signs the raw body with HMAC-SHA1 and sends "sha1=<hex>" in X-Hub-Signature.
signature="sha1=$(printf '%s' "$body" | openssl dgst -sha1 -hmac "$INTERCOM_WEBHOOK_SECRET" | awk '{print $NF}')"

curl -i -X POST "<webhook-url>" \
  -H "Content-Type: application/json" \
  -H "X-Hub-Signature: $signature" \
  --data-binary "$body"

# A 4xx means the gateway or the extension refused the delivery; the body names the reason.
```

A row with that event's id appears in `intercom_events`, and, for a conversation or contact topic, a row appears in `intercom_conversations` or `intercom_contacts`.

## 2. What it does and does not do

It:

- Accepts one Intercom event per POST on the webhook path `/intercom`. The gateway verifies the signature (scheme `intercom-hmac-sha1`, header `x-hub-signature`) before the extension sees the delivery.
- Records every accepted event in `intercom_events`, keyed by the Intercom event id. When the body carries no event id, it uses the gateway's delivery id.
- Processes a redelivery once: a second delivery with the same key updates the existing `intercom_events` row and adds no row.
- Writes one row per conversation to `intercom_conversations` for a topic that starts with `conversation.`.
- Writes one row per contact to `intercom_contacts` for a topic that starts with `contact.`.
- Skips the conversation or contact row write when the stored row's `last_event_at` is later than the incoming event's `created_at`, so an older event does not overwrite newer state. The event itself is still recorded.
- Records an event with any other topic in `intercom_events` and writes no conversation or contact row.
- Refuses a body that is not a JSON object with a 400 and writes nothing.

It does not:

- Install through OAuth. It declares no `requires` entry, holds no Intercom access token and no client secret, and its install and OAuth entry points refuse with `INTERCOM_CREDENTIAL_BROKER_UNAVAILABLE`.
- Send anything to Intercom. It sends no reply, assignment, close, tag, message, contact or company change, and it makes no outbound call of any kind. The package contains functions that build those Intercom requests; they hand each request to an authenticated sender, and the sender in the package refuses every call with `INTERCOM_CREDENTIAL_BROKER_UNAVAILABLE` before any network use. Nothing in the extension calls them.
- Manage contacts or companies in Intercom. It stores contacts it hears about, and it has no `intercom_companies` table and no handler for company events beyond recording them as an unrecognised topic.
- Mirror conversations into a collection called `support_tickets`. It writes `intercom_conversations`.
- Bind an end user's identity to an Intercom Messenger embed. It has no Messenger code and no identity-binding code.
- Start a workflow. The manifest declares no `hooks`.
- Write audit events of its own. The code emits none.
- Show a Console page. The manifest sets `surfaces.console` to `null`.
- Check the signature itself. The gateway does it; the extension never holds the signing secret.

### The webhook path

| | |
|---|---|
| Path | `/intercom` |
| Method | `POST`, one Intercom event per request |
| Signature scheme | `intercom-hmac-sha1` |
| Signature header | `x-hub-signature`, value `sha1=<hex>` |
| Handler | `receive_webhook`, registered on the path `/intercom` |
| Body | a JSON object |

The manifest declares the path `/intercom`. The address of that path on your gateway is `<webhook-url>`; register that address in Intercom. The OpenAPI file also lists `/install`, `/uninstall`, `/oauth/complete`, `/sync/status` and three `/conversations/{conversationId}/...` operations; the extension's function registers no handler for them (see the [API reference](api-reference.md#2-routes-and-webhooks)).

## 3. Requirements

- An Intercom workspace and a webhook subscription in it that you can point at a URL. The manifest declares seven topics:
  `intercom.conversation.user.created`, `intercom.conversation.user.replied`, `intercom.conversation.admin.replied`, `intercom.conversation.admin.assigned`, `intercom.conversation.admin.closed`, `intercom.contact.created`, `intercom.contact.updated`.
- The signing secret Intercom uses for that webhook subscription, entered in the Console as the secret for the path `/intercom`. The extension does not read it and the docs never show it.
- A project in which the extension is installed, with consent to the permissions in [Install and configure](#4-install-and-configure).
- The Intercom webhook signature is HMAC-SHA1 over the raw body, sent as `sha1=<hex>` in `X-Hub-Signature`.

## 4. Install and configure

Intercom has no settings and no feature flags. The manifest declares no `settings` and no flags, the code reads no environment variable, and the only value to supply is the webhook signing secret for the path.

Permissions the manifest declares:

| Permission | Qualifier |
|---|---|
| `webhooks.subscribe` | the seven topics in [Requirements](#3-requirements) |
| `tables.write` | `_self` (the extension's own tables) |

The code writes the extension's own tables with `upsert` and reads them with `query`.

The manifest declares:

| Item | Value |
|---|---|
| Slug and version | `intercom`, `1.1.2` |
| Function | `receive_webhook`: runtime `bun`, tier `sandbox`, entry point `src/background.ts`, runtime tier `wasm` |
| Webhook ingress | path `/intercom`, scheme `intercom-hmac-sha1`, header `x-hub-signature`, `enabled: true` |
| Runtime API | spec `openapi.yaml`, function `receive_webhook` |
| Tables | `intercom_events`, `intercom_conversations`, `intercom_contacts` |

## 5. Troubleshooting

| You see | Cause | Fix |
|---|---|---|
| Intercom shows deliveries failing with a 4xx and no row appears | The gateway refused the signature, or the body is not a JSON object (`intercom webhook refused: invalid JSON body`, status 400). | Enter the Intercom signing secret for the path `/intercom` again, and send a JSON object. |
| `INTERCOM_CREDENTIAL_BROKER_UNAVAILABLE` | A call reached one of the install, OAuth or outbound entry points, which refuse. | Do not call them. The extension receives events only. |
| You expected an OAuth install and there is none | The extension holds no Intercom credential. | Set up the Intercom webhook subscription and enter its signing secret for the path. |
| A reply, assignment or close from a workflow never reaches Intercom | The extension sends nothing to Intercom. | Send those requests from your own integration. |
| No `intercom_companies` table | The extension has no company table. | Company topics are recorded in `intercom_events` only. |
| `intercom_conversations` shows an older state than Intercom | The newest event for that conversation has not been delivered, or an event with a later `created_at` was stored first. | Check `intercom_events` for the topic and `created_at` order; an event older than the stored `last_event_at` does not change the row. |
| An event is in `intercom_events` but not in `intercom_conversations` or `intercom_contacts` | The topic does not start with `conversation.` or `contact.`, the item `id` is empty, or the event is older than the stored row. | Read `topic` and `payload` in `intercom_events`. |
| A contact row has an empty `email` | The event's `data.item` has no `email`, and the extension writes an empty string. | Use `external_id` or `contact_id`. |
| An event is in `intercom_events` and the entity write fails | `created_at` is not a number, so the timestamp cannot be built. | Fix the sender; Intercom sends `created_at` as seconds. |
| A second delivery changed nothing | The event key already exists. | Expected. The row keeps its first `received_at`. |

## 6. What it stores and where it sends data

Tables, created by the migration `20260516000001_init` in the extension's schema:

| Table | Written by the extension | What it holds |
|---|---|---|
| `intercom_events` | yes | One row per event id: `event_id`, `topic`, `contact_email`, the whole request body as `payload` (JSON), `received_at`. |
| `intercom_conversations` | yes | One row per conversation: `conversation_id`, `state`, `priority`, `assignee_id`, `team_assignee_id`, `contact_id`, `contact_email`, `subject`, `last_event_topic`, `last_event_at`. |
| `intercom_contacts` | yes | One row per contact: `contact_id`, `email`, `name`, `role`, `external_id`, `last_event_topic`, `last_event_at`. |

- Emails are stored trimmed and lower-cased, and are the subject by which the platform erases a person's data.
- `payload` is stored only when the event carries a contact email; without one it is `NULL` and the row holds the topic, event id and time.
- `payload` holds the complete Intercom body, including any personal data Intercom puts in it, such as a contact's email and name or conversation text. Treat `intercom_events` as holding that data.
- The extension keeps no delivery log other than `intercom_events`, and sets no retention period. Rows stay until the tables are removed.
- The columns `processed_at` (`intercom_events`) and `raw_metadata` (`intercom_conversations`, `intercom_contacts`) exist and are never written.

Outbound: none. The extension makes no network call, calls no Intercom host and sends no data out of the project. You do not need to allow-list any Intercom host for it. The package's tests assert that `src/` contains no `fetch` call.

Inbound: Intercom posts to `<webhook-url>`. The gateway checks the signature and passes the delivery to the extension.

## 7. Limits

The extension code sets no payload cap, rate limit, page size, retention period or timeout. The numbers it does use:

| Value | Number |
|---|---|
| Events per request | 1 |
| Rows read to check staleness | 1 per event (`limit: 1`) |
| Event `created_at` | read as seconds, stored as an ISO 8601 timestamp |
| Event `created_at` when absent | the time the extension handles the event |

Any request size, rate or timeout limit comes from the gateway, not from this package.

## 8. Placeholders

| Placeholder | Stands for | Where to find it |
|---|---|---|
| `<gateway-url>` | The base URL of the project's gateway | From the operator of your deployment |
| `<project-slug>` | The project's slug | Your project settings |
| `<webhook-url>` | The address your gateway serves for the webhook path `/intercom` | From your gateway |
| `<event-id>` | An Intercom event id, such as the `id` of a notification event | Intercom, or a value you choose for a test |
| `<conversation-id>` | An Intercom conversation id | Intercom |
| `<contact-id>` | An Intercom contact id | Intercom |
| `<contact-email>` | A contact's email address | Intercom |
| `<external-id>` | A contact's `external_id` in Intercom | Intercom |

The snippets read the signing secret from the environment variable `INTERCOM_WEBHOOK_SECRET`.
| `INTERCOM_WEBHOOK_SECRET` | Environment variable holding the signing secret of the path | The value you entered for the path |

## 9. Where to go next

- [Usage guide](usage-guide.md): receive the first event, send a signed test delivery, read the tables, handle redelivery and out-of-order events, change the signing secret, remove the data.
- [API reference](api-reference.md): the webhook path, the OpenAPI routes, every table and column, the permissions and the errors.
