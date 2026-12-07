# Intercom usage guide

For integrators and operators. Each task starts from a project with the extension installed. Placeholders are listed in the [README](README.md#8-placeholders).

## Contents

1. [Receive your first event](#1-receive-your-first-event)
2. [Send a signed test delivery](#2-send-a-signed-test-delivery)
3. [Follow an event from arrival to row](#3-follow-an-event-from-arrival-to-row)
4. [Handle redelivery and out-of-order events](#4-handle-redelivery-and-out-of-order-events)
5. [Change the signing secret](#5-change-the-signing-secret)
6. [Stop and remove the data](#6-stop-and-remove-the-data)

## 1. Receive your first event

**Goal:** Intercom posts a conversation event and a row for it appears in your project.

**Before you start:** the extension is installed in the project, and you have the signing secret for your Intercom webhook subscription. No code runs in this task, because every call needs your gateway and your secret.

**Steps**

1. In the Console, enter the signing secret as the secret for the webhook path `/intercom`.
2. In Intercom, create a webhook subscription that posts to `<webhook-url>` and select the topics `conversation.user.created`, `conversation.user.replied`, `conversation.admin.replied`, `conversation.admin.assigned`, `conversation.admin.closed`, `contact.created` and `contact.updated`.
3. In Intercom, start a conversation as a test user.

**Check:** `intercom_events` holds a row whose `topic` is `conversation.user.created` and whose `event_id` is the notification id. `intercom_conversations` holds a row for the conversation, with `state`, `priority`, `last_event_topic` and `last_event_at` filled.

**When it goes wrong**

- Intercom reports a 4xx for each delivery and no row appears: the signature check failed. Enter the secret again for the path (task 5).
- A row is in `intercom_events` and not in `intercom_conversations`: the topic is not a `conversation.` topic, or the item has no `id`. Read `topic`, and `payload` when the event carries a contact email.
- Nothing is sent: confirm the subscription in Intercom points at `<webhook-url>` and lists the topics.

**Next:** task 2.

## 2. Send a signed test delivery

**Goal:** Post a sample event to the path without waiting for Intercom.

**Before you start:** task 1 steps 1 and 2 are done. Set `INTERCOM_WEBHOOK_SECRET` in your shell to the secret you entered. Replace `<webhook-url>`, `<event-id>`, `<conversation-id>` and `<contact-id>` in the snippet.

**Steps**

1. Run the conversation snippet. It builds a conversation event, signs the raw body with HMAC-SHA1, and sends `sha1=<hex>` in `X-Hub-Signature`.

   `snippets/illustrative/send-conversation-event.sh`

   Illustrative: shows the shape of the call. Replace the placeholders for your project.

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

2. To send a contact event, run the contact snippet.

   `snippets/illustrative/send-contact-event.sh`

   Illustrative: shows the shape of the call. Replace the placeholders for your project.

   ```sh
   # Illustrative: shows the shape of the call. Replace the placeholders for your project.
   # Send one signed contact event to the extension's webhook path, as Intercom does.
   # Reads the signing secret from INTERCOM_WEBHOOK_SECRET, the value you entered for the path in the Console.
   : "${INTERCOM_WEBHOOK_SECRET:?Set INTERCOM_WEBHOOK_SECRET.}"

   body='{"type":"notification_event","id":"<event-id>","topic":"contact.created","created_at":'"$(date +%s)"',"data":{"item":{"id":"<contact-id>","email":"<contact-email>","name":"Test contact","role":"user","external_id":"<external-id>"}}}'

   # Intercom signs the raw body with HMAC-SHA1 and sends "sha1=<hex>" in X-Hub-Signature.
   signature="sha1=$(printf '%s' "$body" | openssl dgst -sha1 -hmac "$INTERCOM_WEBHOOK_SECRET" | awk '{print $NF}')"

   curl -i -X POST "<webhook-url>" \
     -H "Content-Type: application/json" \
     -H "X-Hub-Signature: $signature" \
     --data-binary "$body"

   # A 4xx means the gateway or the extension refused the delivery; the body names the reason.
   ```

The snippets read the secret from the environment and never contain it. The signature covers the exact bytes sent, so the body string is signed and sent unchanged.

**Check:** the rows described in task 3 exist for the ids you used.

**When it goes wrong**

- A 4xx from the gateway: the secret in the environment differs from the one entered for the path, or the body was changed after signing.
- A 400 with `intercom webhook refused: invalid JSON body`: the body is not a JSON object.

**Next:** task 3.

## 3. Follow an event from arrival to row

**Goal:** Know what is stored for each kind of event.

**Before you start:** one event from task 1 or 2 has been delivered.

**What arrives, where it is stored, what leaves**

| Step | What happens |
|---|---|
| Arrives | Intercom posts one event to `<webhook-url>`. The gateway verifies `x-hub-signature`. |
| Event row | `intercom_events` gets a row: `event_id` (the notification `id`, or the delivery id when the body has none), `topic`, `contact_email`, `received_at`, and the whole body as `payload` only when the event carries a contact email (otherwise `NULL`). |
| Conversation row | For a `conversation.` topic with an item `id`: `intercom_conversations` gets or updates the row for that `id`. `state` defaults to `open` and `priority` to `not_priority`. `contact_id` is the first contact in `contacts.contacts`; `contact_email` is that contact's email, or the source author's when the author is a user, lead or contact. |
| Contact row | For a `contact.` topic with an item `id`: `intercom_contacts` gets or updates the row for that `id`. `email` is an empty string when the event has none. |
| Other topic | Only the event row is written. |
| Leaves | Nothing. The extension calls no host. |

**Check:** the event's `event_id` and `topic` match what was sent, and `payload` does too when the event carries a contact email; the entity row's `last_event_topic` equals the topic and `last_event_at` equals the event's `created_at`.

**When it goes wrong**

- `last_event_at` is the time of handling, not the event time: the body had no `created_at`.
- `assignee_id` or `contact_id` is empty: the body has no `assignee.id` or `contacts.contacts[0].id`.

**Next:** task 4.

## 4. Handle redelivery and out-of-order events

**Goal:** Send the same event twice and an older event after a newer one, and see the rows stay right.

**Before you start:** task 2 is done.

**Steps**

1. Run the redelivery snippet. It sends the same signed body twice.

   `snippets/illustrative/redeliver-same-event.sh`

   Illustrative: shows the shape of the call. Replace the placeholders for your project.

   ```sh
   # Illustrative: shows the shape of the call. Replace the placeholders for your project.
   # Send the same signed event twice, as an at-least-once redelivery does. The second delivery leaves one row in intercom_events.
   # Reads the signing secret from INTERCOM_WEBHOOK_SECRET, the value you entered for the path in the Console.
   : "${INTERCOM_WEBHOOK_SECRET:?Set INTERCOM_WEBHOOK_SECRET.}"

   body='{"type":"notification_event","id":"<event-id>","topic":"conversation.admin.closed","created_at":'"$(date +%s)"',"data":{"item":{"id":"<conversation-id>","state":"closed","priority":"not_priority"}}}'

   # Intercom signs the raw body with HMAC-SHA1 and sends "sha1=<hex>" in X-Hub-Signature.
   signature="sha1=$(printf '%s' "$body" | openssl dgst -sha1 -hmac "$INTERCOM_WEBHOOK_SECRET" | awk '{print $NF}')"

   for attempt in 1 2; do
     curl -i -X POST "<webhook-url>" \
       -H "Content-Type: application/json" \
       -H "X-Hub-Signature: $signature" \
       --data-binary "$body"
   done
   ```

2. Send an event for the same conversation whose `created_at` is earlier than the one you stored, with a different `id`.

**Check:** `intercom_events` holds one row for the repeated `event_id` and a second row for the earlier event. `intercom_conversations` holds one row for the conversation, still showing the later event's `state` and `last_event_topic`. The conversation row is not overwritten when its `last_event_at` is later than the incoming `created_at`; an equal `created_at` does overwrite.

**When it goes wrong**

- Two rows for one event: the two deliveries had different `id` values and the body carried them. The key is the body's `id`.
- A conversation row did not change after a newer event: the stored `last_event_at` is later than that event's `created_at`.

**Next:** task 5.

## 5. Change the signing secret

**Goal:** Replace the signing secret for the path.

**Before you start:** you can edit the webhook subscription in Intercom and enter a secret for the path in the Console.

**Steps**

1. Set the new signing secret in Intercom for the subscription.
2. Enter the same value as the secret for the path `/intercom` in the Console.
3. Send a signed test delivery with the new value in `INTERCOM_WEBHOOK_SECRET` (task 2).

**Check:** the test delivery is accepted and its row appears.

**When it goes wrong**

- Deliveries between steps 1 and 2 are signed with a value the path does not hold and are refused by the gateway. Do both steps together.

**Next:** task 6.

## 6. Stop and remove the data

**Goal:** Stop receiving events and remove what the extension stored.

**Steps**

1. Delete or disable the webhook subscription in Intercom. Nothing else sends to the path.
2. To remove the data, drop the three tables. The migration `20260516000001_init` has a down migration that drops `intercom_contacts`, `intercom_conversations` and `intercom_events`.

**Check:** no new rows appear after the subscription is removed.

**When it goes wrong**

- Rows remain after the subscription is removed: the extension deletes no row. Remove the tables or the rows yourself.
