import { describe, expect, test, beforeEach } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { manifest } from "../manifest.ts";
import * as main from "../src/main.ts";
import {
  installStart,
  installComplete,
  uninstall,
  handleWebhook,
  verifyIntercomSignature,
  normaliseIntercomWebhook,
  RETIRED_MESSAGE,
} from "../src/main.ts";
import { ExtensionError, IntercomErrorCode } from "../src/error.ts";
import { refusingSender, INTERCOM_API_ROLE } from "../src/outbound.ts";

beforeEach(() => {
  uninstall();
});

async function rejection(p: Promise<unknown>): Promise<unknown> {
  try {
    await p;
  } catch (e) {
    return e;
  }
  throw new Error("expected rejection");
}

// ---------------------------------------------------------------------------
// Manifest
// ---------------------------------------------------------------------------

describe("intercom manifest", () => {
  test("slug is 'intercom'", () => {
    expect(manifest.slug).toBe("intercom");
  });

  test("attribution.trailblazer is omitted (platform-assigned)", () => {
    expect(manifest.attribution?.trailblazer).toBeUndefined();
  });

  test("declares webhook subscribe for conversation + contact lifecycle", () => {
    const wh = manifest.permissions.find((p) => p.domain === "webhooks");
    expect(wh?.qualifier).toContain("intercom.conversation.user.created");
    expect(wh?.qualifier).toContain("intercom.contact.created");
  });

  test("declares 3-table schema", () => {
    expect(manifest.schema?.tables).toHaveLength(3);
    expect(manifest.schema?.tables).toContain("intercom_events");
  });

  test("declares no hooks; webhookIngress is declared and covered by test/receive.test.ts", () => {
    const m = manifest as unknown as Record<string, unknown>;
    expect(m["hooks"]).toBeUndefined();
    expect(m["webhook_ingress"]).toHaveLength(1);
  });

  test("declares no requires: PENDING platform OAuth provider support for intercom", () => {
    const m = manifest as unknown as Record<string, unknown>;
    expect(m["requires"]).toBeUndefined();
    const src = readFileSync(join(import.meta.dir, "..", "manifest.ts"), "utf8");
    expect(src).toContain("PENDING platform support");
    expect(src).toContain("oauth2_authorization_code");
    expect(src).toContain("intercom-api");
  });
});

// ---------------------------------------------------------------------------
// Retired entry points
// ---------------------------------------------------------------------------

describe("intercom retired entry points", () => {
  const ARGS: unknown[][] = [
    [],
    [
      {
        config: {
          INTERCOM_CLIENT_ID: "cid",
          INTERCOM_CLIENT_SECRET: "intercom-client-secret-xyz",
          INTERCOM_REDIRECT_URI: "https://k9o/cb",
        },
        state: "s-001",
      },
    ],
    [{ code: "auth-code", state: "s-001" }],
    [{ headers: { "x-hub-signature": "sha1=deadbeef" }, rawBody: '{"topic":"contact.created"}' }],
    ["intercom-client-secret-xyz", "{}", "sha1=00"],
  ];

  test("every secret-touching entry point rejects with INTERCOM_CREDENTIAL_BROKER_UNAVAILABLE", async () => {
    for (const fn of [installStart, installComplete, handleWebhook, verifyIntercomSignature]) {
      for (const args of ARGS) {
        const e = await rejection((fn as (...a: unknown[]) => Promise<never>)(...args));
        expect(e).toBeInstanceOf(ExtensionError);
        expect((e as ExtensionError).code).toBe("INTERCOM_CREDENTIAL_BROKER_UNAVAILABLE");
        expect((e as ExtensionError).message).toBe(RETIRED_MESSAGE);
        expect(JSON.stringify(e)).not.toContain("intercom-client-secret-xyz");
      }
    }
  });

  test("a validly-signed webhook is still refused (no verification in the extension)", async () => {
    const e = await rejection(
      handleWebhook({ headers: { "x-hub-signature": "sha1=anything" }, rawBody: "{}" }),
    );
    expect((e as ExtensionError).code).toBe(IntercomErrorCode.CREDENTIAL_BROKER_UNAVAILABLE);
  });

  test("uninstall is a harmless no-op", () => {
    expect(uninstall()).toBeUndefined();
  });

  test("main.ts exposes no authorize-URL builder", () => {
    expect((main as Record<string, unknown>)["authorizationUrl"]).toBeUndefined();
    for (const k of ["refusingSender", "INTERCOM_API_ROLE", "normaliseIntercomWebhook"]) {
      expect((main as Record<string, unknown>)[k]).toBeDefined();
    }
  });
});

// ---------------------------------------------------------------------------
// Credential seam
// ---------------------------------------------------------------------------

describe("intercom refusingSender (production default)", () => {
  test("rejects with INTERCOM_CREDENTIAL_BROKER_UNAVAILABLE and makes no fetch", async () => {
    expect(INTERCOM_API_ROLE).toBe("intercom-api");
    const realFetch = globalThis.fetch;
    let fetchCalls = 0;
    globalThis.fetch = (async () => {
      fetchCalls++;
      return new Response("{}");
    }) as unknown as typeof fetch;
    try {
      const e = await rejection(refusingSender.send(INTERCOM_API_ROLE, { method: "GET", url: "/me" }));
      expect((e as ExtensionError).code).toBe("INTERCOM_CREDENTIAL_BROKER_UNAVAILABLE");
      expect((e as ExtensionError).message).toContain("authenticated-send");
      expect((e as ExtensionError).message).toContain("not available yet");
      expect((e as ExtensionError).message).toContain("No request was made");
      expect(fetchCalls).toBe(0);
    } finally {
      globalThis.fetch = realFetch;
    }
  });
});

// ---------------------------------------------------------------------------
// Pure normaliser (no secret, no signature check)
// ---------------------------------------------------------------------------

describe("intercom normaliseIntercomWebhook", () => {
  test("normalises a conversation event", () => {
    const body = JSON.stringify({
      id: "evt-001",
      topic: "conversation.user.created",
      created_at: 1715000000,
      data: {
        item: {
          id: "conv-001",
          state: "open",
          priority: "priority",
          assignee: { id: "admin-001" },
          team_assignee_id: "team-9",
          subject: "Help",
          contacts: { contacts: [{ id: "contact-001" }] },
        },
      },
    });
    expect(normaliseIntercomWebhook(body)).toEqual({
      accepted: true,
      eventType: "conversation",
      event: {
        eventId: "evt-001",
        topic: "conversation.user.created",
        createdAtMs: 1715000000 * 1000,
        conversationId: "conv-001",
        state: "open",
        priority: "priority",
        assigneeId: "admin-001",
        teamAssigneeId: "team-9",
        contactId: "contact-001",
        subject: "Help",
      },
    });
  });

  test("conversation defaults: state open, priority not_priority", () => {
    const out = normaliseIntercomWebhook(
      JSON.stringify({ id: "e", topic: "conversation.admin.closed", created_at: 1, data: { item: { id: "c" } } }),
    );
    expect(out).toEqual({
      accepted: true,
      eventType: "conversation",
      event: {
        eventId: "e",
        topic: "conversation.admin.closed",
        createdAtMs: 1000,
        conversationId: "c",
        state: "open",
        priority: "not_priority",
      },
    });
  });

  test("normalises a contact event", () => {
    const body = JSON.stringify({
      id: "evt-002",
      topic: "contact.created",
      created_at: 1715000000,
      data: {
        item: { id: "contact-001", email: "alice@acme.com", name: "Alice", role: "user", external_id: "ext-1" },
      },
    });
    expect(normaliseIntercomWebhook(body)).toEqual({
      accepted: true,
      eventType: "contact",
      event: {
        eventId: "evt-002",
        topic: "contact.created",
        createdAtMs: 1715000000 * 1000,
        contactId: "contact-001",
        email: "alice@acme.com",
        name: "Alice",
        role: "user",
        externalId: "ext-1",
      },
    });
  });

  test("falls back to data when data.item is absent", () => {
    const out = normaliseIntercomWebhook(
      JSON.stringify({ id: "e", topic: "contact.updated", created_at: 2, data: { id: "k-1", email: "a@b.c" } }),
    );
    expect(out).toMatchObject({ accepted: true, eventType: "contact", event: { contactId: "k-1" } });
  });

  test("unknown topics are accepted as unknown", () => {
    expect(normaliseIntercomWebhook(JSON.stringify({ topic: "ping" }))).toEqual({
      accepted: true,
      eventType: "unknown",
      topic: "ping",
    });
  });

  test("invalid JSON and non-object bodies are rejected", () => {
    for (const raw of ["not json", "null", "[1]", "5"]) {
      expect(normaliseIntercomWebhook(raw)).toEqual({ accepted: false, reason: "invalid JSON body" });
    }
  });
});

// ---------------------------------------------------------------------------
// No credential custody in src
// ---------------------------------------------------------------------------

describe("no vendor-credential custody in src", () => {
  const srcDir = join(import.meta.dir, "..", "src");
  const files = readdirSync(srcDir).filter((f) => f.endsWith(".ts"));

  test("src has files to check", () => {
    expect(files).toContain("outbound.ts");
    expect(files).toContain("main.ts");
  });

  test("no src file mentions kibo, client_secret, refresh_token, Authorization or process.env", () => {
    const offenders: string[] = [];
    for (const f of files) {
      const text = readFileSync(join(srcDir, f), "utf8");
      for (const needle of [/kibo/i, /client_secret/i, /refresh_token/i, /authorization/i, /process\.env/]) {
        if (needle.test(text)) offenders.push(`${f}: ${needle}`);
      }
    }
    expect(offenders).toEqual([]);
  });

  test("only the webhook receiver files import the extension SDK; none imports webhook-verify or calls fetch", () => {
    for (const f of files) {
      const text = readFileSync(join(srcDir, f), "utf8");
      if (f !== "background.ts" && f !== "receive.ts") expect(text).not.toContain("@k9o/extension-runtime");
      expect(text).not.toContain("webhook-verify");
      expect(/\bfetch\s*\(/.test(text)).toBe(false);
    }
  });
});
