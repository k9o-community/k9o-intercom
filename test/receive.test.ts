import { describe, expect, test } from "bun:test";
import { makeWebhookIngress, HookRejectedError } from "@k9o/extension-runtime";
import { receiveIntercomEvent, registerReceiver, WEBHOOK_PATH, type ReceiverTables } from "../src/receive.ts";
import { manifest } from "../manifest.ts";

/** An in-memory stand-in for the tables route: rows keyed by the conflict target, filter-object queries. */
function fakeTables() {
  const store = new Map<string, Map<string, Record<string, unknown>>>();
  const writes: { table: string; values: Record<string, unknown> }[] = [];
  const tables: ReceiverTables = {
    async query(table, filter) {
      const rows = [...(store.get(table)?.values() ?? [])].filter((r) => Object.entries(filter as Record<string, unknown>).every(([k, v]) => r[k] === v));
      return { rows, rowCount: rows.length, cursor: null } as never;
    },
    async upsert(table, values, opts) {
      const row = values as Record<string, unknown>;
      const key = opts.conflictTarget.map((c) => String(row[c])).join("|");
      const t = store.get(table) ?? new Map();
      store.set(table, t);
      t.set(key, { ...(t.get(key) ?? {}), ...row });
      writes.push({ table, values: row });
      return { rows: [], rowCount: 1 } as never;
    },
  };
  return { tables, store, writes };
}

const conv = (over: Record<string, unknown> = {}, topic = "conversation.admin.assigned", createdAt = 1_790_000_000) =>
  JSON.stringify({ type: "notification_event", id: "notif_1", topic, created_at: createdAt, data: { item: { id: "c-1", state: "open", priority: "priority", subject: "Help", assignee: { id: "a-9" }, contacts: { contacts: [{ id: "ct-1" }] }, ...over } } });

describe("receiveIntercomEvent", () => {
  test("records the event and materialises the conversation", async () => {
    const f = fakeTables();
    const r = await receiveIntercomEvent({ body: conv(), deliveryId: "d-1" }, f.tables);
    expect(r).toEqual({ recorded: "notif_1", eventType: "conversation" });
    expect(f.store.get("intercom_events")!.get("notif_1")).toMatchObject({ topic: "conversation.admin.assigned" });
    expect(f.store.get("intercom_conversations")!.get("c-1")).toMatchObject({ state: "open", priority: "priority", assignee_id: "a-9", contact_id: "ct-1", subject: "Help", last_event_topic: "conversation.admin.assigned" });
  });

  test("the event row stores the contact's email, and the raw payload only when an email is known (conversation, contact, other topic)", async () => {
    const f = fakeTables();
    await receiveIntercomEvent({ body: conv({ contacts: { contacts: [{ id: "ct-1", email: "a@x.test" }] } }), deliveryId: "d-1" }, f.tables);
    expect(f.store.get("intercom_events")!.get("notif_1")).toEqual({ event_id: "notif_1", topic: "conversation.admin.assigned", contact_email: "a@x.test", payload: expect.any(String), received_at: expect.any(String) });
    expect(f.store.get("intercom_conversations")!.get("c-1")).toMatchObject({ contact_email: "a@x.test", contact_id: "ct-1" });

    const g = fakeTables();
    await receiveIntercomEvent({ body: conv({ contacts: { contacts: [{ id: "ct-1" }] }, source: { author: { type: "user", email: "b@x.test" } } }), deliveryId: "d-1" }, g.tables);
    expect(g.store.get("intercom_events")!.get("notif_1")).toMatchObject({ contact_email: "b@x.test" });
    const h = fakeTables();
    await receiveIntercomEvent({ body: conv({ source: { author: { type: "admin", email: "staff@x.test" } } }), deliveryId: "d-1" }, h.tables);
    expect(h.store.get("intercom_events")!.get("notif_1")).toMatchObject({ contact_email: null, payload: null, topic: "conversation.admin.assigned" });
    expect(h.store.get("intercom_conversations")!.get("c-1")!["contact_email"]).toBeNull();

    const c = fakeTables();
    const body = JSON.stringify({ id: "n2", topic: "contact.created", created_at: 1_790_000_000, data: { item: { id: "ct-2", email: "c@x.test", name: "C" } } });
    await receiveIntercomEvent({ body, deliveryId: "d-3" }, c.tables);
    expect(c.store.get("intercom_events")!.get("n2")).toMatchObject({ contact_email: "c@x.test" });

    const u = fakeTables();
    await receiveIntercomEvent({ body: JSON.stringify({ id: "n3", topic: "ping", data: { item: { email: "d@x.test" } } }), deliveryId: "d-4" }, u.tables);
    expect(u.store.get("intercom_events")!.get("n3")).toMatchObject({ topic: "ping", contact_email: "d@x.test" });
  });

  test("a redelivery leaves one event row and one conversation row", async () => {
    const f = fakeTables();
    await receiveIntercomEvent({ body: conv(), deliveryId: "d-1" }, f.tables);
    await receiveIntercomEvent({ body: conv(), deliveryId: "d-2" }, f.tables);
    expect(f.store.get("intercom_events")!.size).toBe(1);
    expect(f.store.get("intercom_conversations")!.size).toBe(1);
  });

  test("an older event does not overwrite a newer conversation state", async () => {
    const f = fakeTables();
    await receiveIntercomEvent({ body: conv({ state: "closed" }, "conversation.admin.closed", 1_790_000_500), deliveryId: "d-1" }, f.tables);
    await receiveIntercomEvent({ body: JSON.stringify({ id: "notif_0", topic: "conversation.user.created", created_at: 1_790_000_100, data: { item: { id: "c-1", state: "open", priority: "not_priority" } } }), deliveryId: "d-2" }, f.tables);
    expect(f.store.get("intercom_conversations")!.get("c-1")).toMatchObject({ state: "closed", last_event_topic: "conversation.admin.closed" });
    expect(f.store.get("intercom_events")!.size).toBe(2);
  });

  test("a contact event materialises the contact", async () => {
    const f = fakeTables();
    const body = JSON.stringify({ id: "notif_5", topic: "contact.created", created_at: 1_790_000_000, data: { item: { id: "ct-1", email: "a@x.test", name: "A", role: "user", external_id: "ext-1" } } });
    await receiveIntercomEvent({ body, deliveryId: "d-1" }, f.tables);
    expect(f.store.get("intercom_contacts")!.get("ct-1")).toMatchObject({ email: "a@x.test", name: "A", role: "user", external_id: "ext-1" });
  });

  test("an unknown topic is recorded and ack'd without an entity row", async () => {
    const f = fakeTables();
    const r = await receiveIntercomEvent({ body: JSON.stringify({ id: "n9", topic: "ping" }), deliveryId: "d-1" }, f.tables);
    expect(r).toEqual({ recorded: "n9", eventType: "unknown" });
    expect(f.store.has("intercom_conversations")).toBe(false);
  });

  test("a body with no event id is keyed by the delivery id", async () => {
    const f = fakeTables();
    await receiveIntercomEvent({ body: JSON.stringify({ topic: "ping" }), deliveryId: "d-77" }, f.tables);
    expect([...f.store.get("intercom_events")!.keys()]).toEqual(["d-77"]);
  });

  test("a conversation event with no event id is keyed by the delivery id, not the empty string", async () => {
    const f = fakeTables();
    await receiveIntercomEvent({ body: JSON.stringify({ topic: "conversation.user.created", created_at: 1_790_000_000, data: { item: { id: "c-2", state: "open", priority: "not_priority" } } }), deliveryId: "d-55" }, f.tables);
    expect([...f.store.get("intercom_events")!.keys()]).toEqual(["d-55"]);
    expect(f.store.get("intercom_conversations")!.has("c-2")).toBe(true);
  });

  test("a body that is not a JSON object is refused with a 4xx and writes nothing", async () => {
    const f = fakeTables();
    for (const body of ["not json", "[1]", "null"]) {
      const err = await receiveIntercomEvent({ body, deliveryId: "d" }, f.tables).catch((e) => e);
      expect(err).toBeInstanceOf(HookRejectedError);
      expect((err as HookRejectedError).status).toBe(400);
    }
    expect(f.writes).toHaveLength(0);
  });
});

describe("registration and manifest", () => {
  test("the handler is reachable through the webhookIngress namespace on the declared path", async () => {
    const f = fakeTables();
    const ingress = makeWebhookIngress();
    registerReceiver(ingress, () => f.tables);
    expect(ingress.registeredPaths()).toEqual([WEBHOOK_PATH]);
    await ingress.dispatch(WEBHOOK_PATH, { path: WEBHOOK_PATH, deliveryId: "d-1", scheme: "intercom-hmac-sha1", body: conv() }, { kind: "webhook", client: {} } as never, "d-1");
    expect(f.store.get("intercom_events")!.size).toBe(1);
  });

  test("the manifest declares this path with the Intercom scheme, names the host function, and grants tables write", () => {
    const m = manifest as unknown as Record<string, any>;
    expect(m.webhook_ingress).toEqual([{ path: WEBHOOK_PATH, signature_scheme: "intercom-hmac-sha1", signature_header: "x-hub-signature", enabled: true }]);
    expect(m.surfaces.runtime_api.function).toBe("receive_webhook");
    expect(m.surfaces.background_logic.functions.map((x: { name: string; tier: string }) => [x.name, x.tier])).toEqual([["receive_webhook", "sandbox"]]);
    expect(m.permissions).toContainEqual({ domain: "tables", action: "write", qualifier: "_self" });
  });

  test("every email column is stored trimmed and lower-cased (events, conversations, contacts)", async () => {
    const f = fakeTables();
    await receiveIntercomEvent({ body: conv({ contacts: { contacts: [{ id: "ct-1", email: "  Mixed.Case@X.Test \t" }] } }), deliveryId: "d-1" }, f.tables);
    expect(f.store.get("intercom_events")!.get("notif_1")!["contact_email"]).toBe("mixed.case@x.test");
    expect(f.store.get("intercom_conversations")!.get("c-1")!["contact_email"]).toBe("mixed.case@x.test");

    const g = fakeTables();
    await receiveIntercomEvent({ body: conv({ contacts: { contacts: [{ id: "ct-1" }] }, source: { author: { type: "user", email: " Author@X.TEST " } } }), deliveryId: "d-1" }, g.tables);
    expect(g.store.get("intercom_events")!.get("notif_1")!["contact_email"]).toBe("author@x.test");
    expect(g.store.get("intercom_conversations")!.get("c-1")!["contact_email"]).toBe("author@x.test");

    const c = fakeTables();
    const body = JSON.stringify({ id: "n2", topic: "contact.created", created_at: 1_790_000_000, data: { item: { id: "ct-2", email: "  Person@Example.COM  ", name: "C" } } });
    await receiveIntercomEvent({ body, deliveryId: "d-3" }, c.tables);
    expect(c.store.get("intercom_events")!.get("n2")!["contact_email"]).toBe("person@example.com");
    expect(c.store.get("intercom_contacts")!.get("ct-2")!["email"]).toBe("person@example.com");

    const u = fakeTables();
    await receiveIntercomEvent({ body: JSON.stringify({ id: "n3", topic: "ping", data: { item: { email: " D@X.Test " } } }), deliveryId: "d-4" }, u.tables);
    expect(u.store.get("intercom_events")!.get("n3")!["contact_email"]).toBe("d@x.test");
  });
});
