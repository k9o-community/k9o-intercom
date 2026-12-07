/**
 * Registers the verified Intercom webhook handler on the `webhookIngress` namespace. Split from src/background.ts, which starts
 * a server on import, so the handler can be driven in tests with a fake client.
 *
 * The gateway verifies the signature (`intercom-hmac-sha1`) before it enqueues the delivery and never gives this code the secret.
 * Delivery is at-least-once, so every write is idempotent: the event row upserts on its Intercom event id (the delivery id when the
 * body carries none), and a conversation or contact row is written only when the event is not older than the row it would replace.
 *
 * Intercom delivers one event per POST. Every accepted event is recorded in `intercom_events`; a conversation or contact event also
 * updates its materialised row. A body that is not a JSON object is refused with a 4xx, which the gateway does not retry.
 */
import { HookRejectedError, type ExtensionClient, type WebhookIngressNamespace } from "@k9o/extension-runtime";
import { normaliseIntercomWebhook } from "./main.ts";

export const WEBHOOK_PATH = "/intercom";
export const EVENTS_TABLE = "intercom_events";
export const CONVERSATIONS_TABLE = "intercom_conversations";
export const CONTACTS_TABLE = "intercom_contacts";

export type ReceiverTables = Pick<ExtensionClient["tables"], "upsert" | "query">;

/** The one form an email is stored in: trimmed and lower-cased, so per-subject erasure matches by exact email. */
function normaliseEmail(v: string): string {
  return v.trim().toLowerCase();
}

async function isStale(tables: ReceiverTables, table: string, keyColumn: string, key: string, eventAtMs: number): Promise<boolean> {
  const { rows } = await tables.query(table, { [keyColumn]: key }, { limit: 1 });
  const last = rows[0]?.["last_event_at"];
  if (typeof last !== "string" && !(last instanceof Date)) return false;
  const lastMs = new Date(last).getTime();
  return Number.isFinite(lastMs) && lastMs > eventAtMs;
}

export async function receiveIntercomEvent(delivery: { body: string; deliveryId: string }, tables: ReceiverTables, now: () => Date = () => new Date()): Promise<{ recorded: string; eventType: string }> {
  const out = normaliseIntercomWebhook(delivery.body);
  if (!out.accepted) throw new HookRejectedError(`intercom webhook refused: ${out.reason}`, 400);

  const parsed = JSON.parse(delivery.body) as Record<string, unknown>;
  const topic = out.eventType === "unknown" ? out.topic : out.event.topic;
  const eventId = out.eventType === "unknown" ? String(parsed["id"] ?? "") || delivery.deliveryId : out.event.eventId || delivery.deliveryId;

  // The person's email is the subject the platform erases by. The raw body is kept only when the email is known; with no email it
  // would be raw third-party JSON with no subject, so only the event type, id and time are stored (payload NULL).
  const eventEmail = out.eventType === "conversation" ? out.event.contactEmail : out.eventType === "contact" ? out.event.email : out.email;
  const contactEmail = eventEmail === undefined || normaliseEmail(eventEmail) === "" ? null : normaliseEmail(eventEmail);
  await tables.upsert(
    EVENTS_TABLE,
    { event_id: eventId, topic, contact_email: contactEmail, payload: contactEmail === null ? null : JSON.stringify(parsed), received_at: now().toISOString() },
    { conflictTarget: ["event_id"], update: ["topic", "contact_email", "payload"] },
  );

  if (out.eventType === "conversation" && out.event.conversationId !== "") {
    const e = out.event;
    if (!(await isStale(tables, CONVERSATIONS_TABLE, "conversation_id", e.conversationId, e.createdAtMs))) {
      await tables.upsert(
        CONVERSATIONS_TABLE,
        {
          conversation_id: e.conversationId,
          state: e.state,
          priority: e.priority,
          assignee_id: e.assigneeId ?? null,
          team_assignee_id: e.teamAssigneeId ?? null,
          contact_id: e.contactId ?? null,
          contact_email: e.contactEmail === undefined ? null : normaliseEmail(e.contactEmail),
          subject: e.subject ?? null,
          last_event_topic: e.topic,
          last_event_at: new Date(e.createdAtMs).toISOString(),
        },
        { conflictTarget: ["conversation_id"] },
      );
    }
  }

  if (out.eventType === "contact" && out.event.contactId !== "") {
    const e = out.event;
    if (!(await isStale(tables, CONTACTS_TABLE, "contact_id", e.contactId, e.createdAtMs))) {
      await tables.upsert(
        CONTACTS_TABLE,
        {
          contact_id: e.contactId,
          email: normaliseEmail(e.email),
          name: e.name ?? null,
          role: e.role ?? null,
          external_id: e.externalId ?? null,
          last_event_topic: e.topic,
          last_event_at: new Date(e.createdAtMs).toISOString(),
        },
        { conflictTarget: ["contact_id"] },
      );
    }
  }

  return { recorded: eventId, eventType: out.eventType };
}

export function registerReceiver(webhookIngress: WebhookIngressNamespace, tablesFor: (ctx: { client: object }) => ReceiverTables): void {
  webhookIngress.handle(WEBHOOK_PATH, (delivery, ctx) => receiveIntercomEvent({ body: delivery.body, deliveryId: delivery.deliveryId }, tablesFor(ctx)));
}
