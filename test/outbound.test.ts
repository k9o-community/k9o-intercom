import { describe, expect, test } from "bun:test";
import {
  getConversation,
  replyToConversation,
  assignConversation,
  closeConversation,
  createContact,
  updateContact,
  searchContacts,
  createCompany,
  updateCompany,
  sendMessage,
  refusingSender,
  INTERCOM_API_ROLE,
  type AuthenticatedSender,
  type SenderRequest,
  type SenderResponse,
} from "../src/outbound.ts";
import { ExtensionError } from "../src/error.ts";

type Call = { role: string; request: SenderRequest };

function fakeSender(res: Partial<SenderResponse> = {}): { sender: AuthenticatedSender; calls: Call[] } {
  const calls: Call[] = [];
  return {
    calls,
    sender: {
      async send(role, request) {
        calls.push({ role, request });
        return { status: 200, headers: {}, body: "{}", ...res };
      },
    },
  };
}

async function err(p: Promise<unknown>): Promise<ExtensionError> {
  try {
    await p;
  } catch (e) {
    expect(e).toBeInstanceOf(ExtensionError);
    return e as ExtensionError;
  }
  throw new Error("expected rejection");
}

const json = (v: unknown) => ({ status: 200, body: JSON.stringify(v) });

function assertClean(r: SenderRequest, hasBody: boolean) {
  expect(r.url.startsWith("/")).toBe(true);
  expect(r.url.includes("://")).toBe(false);
  expect(r.url.includes("?")).toBe(false);
  const h = r.headers!;
  expect(h["Intercom-Version"]).toBe("2.10");
  expect(h["Accept"]).toBe("application/json");
  expect(h["Content-Type"]).toBe(hasBody ? "application/json" : undefined as unknown as string);
  const names = Object.keys(h).map((n) => n.toLowerCase());
  expect(names).not.toContain("authorization");
  expect(names.some((n) => n.includes("api-key") || n.includes("token"))).toBe(false);
  expect(hasBody ? typeof r.body === "string" : r.body === undefined).toBe(true);
}

const CONV = { type: "conversation", id: "c1", state: "open" };

describe("getConversation", () => {
  test("GET /conversations/{id}, no body, encoded segment, parsed result", async () => {
    const { sender, calls } = fakeSender(json(CONV));
    expect(await getConversation("c 1/../x", sender)).toEqual(CONV as never);
    expect(calls).toHaveLength(1);
    expect(calls[0]!.role).toBe(INTERCOM_API_ROLE);
    expect(INTERCOM_API_ROLE).toBe("intercom-api");
    expect(calls[0]!.request.method).toBe("GET");
    expect(calls[0]!.request.url).toBe("/conversations/c%201%2F..%2Fx");
    assertClean(calls[0]!.request, false);
  });

  test("rejects empty id without a call", async () => {
    const { sender, calls } = fakeSender();
    for (const id of ["", "  ", undefined as unknown as string]) {
      expect((await err(getConversation(id, sender))).code).toBe("INTERCOM_VALIDATION_ERROR");
    }
    expect(calls).toHaveLength(0);
  });
});

describe("replyToConversation", () => {
  test("POST /conversations/{id}/reply with the params as JSON body", async () => {
    const { sender, calls } = fakeSender(json(CONV));
    const params = {
      message_type: "comment" as const,
      type: "admin" as const,
      admin_id: "a1",
      body: "hi",
      attachment_urls: ["https://x.test/a.png"],
    };
    expect(await replyToConversation("c/9", params, sender)).toEqual(CONV as never);
    const r = calls[0]!.request;
    expect(r.method).toBe("POST");
    expect(r.url).toBe("/conversations/c%2F9/reply");
    expect(JSON.parse(r.body!)).toEqual(params);
    assertClean(r, true);
  });

  test("rejects empty id and non-object params", async () => {
    const { sender, calls } = fakeSender();
    expect((await err(replyToConversation("", {} as never, sender))).code).toBe("INTERCOM_VALIDATION_ERROR");
    expect((await err(replyToConversation("c", null as never, sender))).code).toBe("INTERCOM_VALIDATION_ERROR");
    expect(calls).toHaveLength(0);
  });
});

describe("assignConversation", () => {
  test("POST /conversations/{id}/parts with assignment body", async () => {
    const { sender, calls } = fakeSender(json(CONV));
    await assignConversation("c1", "t9", "team", "a1", sender);
    const r = calls[0]!.request;
    expect(r.method).toBe("POST");
    expect(r.url).toBe("/conversations/c1/parts");
    expect(JSON.parse(r.body!)).toEqual({
      message_type: "assignment",
      type: "admin",
      admin_id: "a1",
      assignee_id: "t9",
      assignee_type: "team",
    });
    assertClean(r, true);
  });

  test("rejects missing ids without a call", async () => {
    const { sender, calls } = fakeSender();
    for (const a of [["", "t", "a"], ["c", "", "a"], ["c", "t", ""]] as const) {
      expect((await err(assignConversation(a[0], a[1], "admin", a[2], sender))).code).toBe(
        "INTERCOM_VALIDATION_ERROR",
      );
    }
    expect(calls).toHaveLength(0);
  });
});

describe("closeConversation", () => {
  test("POST /conversations/{id}/parts with close body", async () => {
    const { sender, calls } = fakeSender(json(CONV));
    await closeConversation("c 2", "a1", sender);
    const r = calls[0]!.request;
    expect(r.method).toBe("POST");
    expect(r.url).toBe("/conversations/c%202/parts");
    expect(JSON.parse(r.body!)).toEqual({ message_type: "close", type: "admin", admin_id: "a1" });
    assertClean(r, true);
  });

  test("rejects missing ids without a call", async () => {
    const { sender, calls } = fakeSender();
    expect((await err(closeConversation("", "a", sender))).code).toBe("INTERCOM_VALIDATION_ERROR");
    expect((await err(closeConversation("c", "", sender))).code).toBe("INTERCOM_VALIDATION_ERROR");
    expect(calls).toHaveLength(0);
  });
});

describe("createContact", () => {
  test("POST /contacts with params body", async () => {
    const contact = { type: "contact", id: "k1" };
    const { sender, calls } = fakeSender(json(contact));
    const params = { role: "lead" as const, email: "a@b.test", custom_attributes: { plan: "x" } };
    expect(await createContact(params, sender)).toEqual(contact as never);
    const r = calls[0]!.request;
    expect(r.method).toBe("POST");
    expect(r.url).toBe("/contacts");
    expect(JSON.parse(r.body!)).toEqual(params);
    assertClean(r, true);
  });

  test("rejects non-object params", async () => {
    const { sender, calls } = fakeSender();
    expect((await err(createContact([] as never, sender))).code).toBe("INTERCOM_VALIDATION_ERROR");
    expect(calls).toHaveLength(0);
  });
});

describe("updateContact", () => {
  test("PUT /contacts/{id} with updates body", async () => {
    const { sender, calls } = fakeSender(json({ type: "contact", id: "k1" }));
    await updateContact("k/1", { name: "N" }, sender);
    const r = calls[0]!.request;
    expect(r.method).toBe("PUT");
    expect(r.url).toBe("/contacts/k%2F1");
    expect(JSON.parse(r.body!)).toEqual({ name: "N" });
    assertClean(r, true);
  });

  test("rejects empty id and non-object updates", async () => {
    const { sender, calls } = fakeSender();
    expect((await err(updateContact("", {}, sender))).code).toBe("INTERCOM_VALIDATION_ERROR");
    expect((await err(updateContact("k", "x" as never, sender))).code).toBe("INTERCOM_VALIDATION_ERROR");
    expect(calls).toHaveLength(0);
  });
});

describe("searchContacts", () => {
  test("POST /contacts/search wraps the query in an AND group and returns data", async () => {
    const rows = [{ type: "contact", id: "k1" }, { type: "contact", id: "k2" }];
    const { sender, calls } = fakeSender(json({ type: "list", data: rows }));
    const q = { field: "email", operator: "IN" as const, value: ["a@b.test", "c@d.test"] };
    expect(await searchContacts(q, sender)).toEqual(rows as never);
    const r = calls[0]!.request;
    expect(r.method).toBe("POST");
    expect(r.url).toBe("/contacts/search");
    expect(JSON.parse(r.body!)).toEqual({ query: { operator: "AND", value: [q] } });
    assertClean(r, true);
  });

  test("empty data is an empty list; missing data array is INTERCOM_API_ERROR", async () => {
    expect(await searchContacts({ field: "a", operator: "=", value: "b" }, fakeSender(json({ data: [] })).sender)).toEqual([]);
    for (const body of [{}, { data: "x" }, null]) {
      const e = await err(searchContacts({ field: "a", operator: "=", value: "b" }, fakeSender(json(body)).sender));
      expect(e.code).toBe("INTERCOM_API_ERROR");
    }
  });

  test("rejects empty field without a call", async () => {
    const { sender, calls } = fakeSender();
    const e = await err(searchContacts({ field: "", operator: "=", value: "b" }, sender));
    expect(e.code).toBe("INTERCOM_VALIDATION_ERROR");
    expect(calls).toHaveLength(0);
  });
});

describe("createCompany", () => {
  test("POST /companies with params body", async () => {
    const { sender, calls } = fakeSender(json({ type: "company", id: "co1" }));
    const params = { company_id: "ext-1", name: "Acme", monthly_spend: 10 };
    await createCompany(params, sender);
    const r = calls[0]!.request;
    expect(r.method).toBe("POST");
    expect(r.url).toBe("/companies");
    expect(JSON.parse(r.body!)).toEqual(params);
    assertClean(r, true);
  });

  test("rejects missing company_id or name without a call", async () => {
    const { sender, calls } = fakeSender();
    expect((await err(createCompany({ company_id: "", name: "n" }, sender))).code).toBe("INTERCOM_VALIDATION_ERROR");
    expect((await err(createCompany({ company_id: "c", name: "" }, sender))).code).toBe("INTERCOM_VALIDATION_ERROR");
    expect(calls).toHaveLength(0);
  });
});

describe("updateCompany", () => {
  test("PUT /companies/{id} with updates body", async () => {
    const { sender, calls } = fakeSender(json({ type: "company", id: "co1" }));
    await updateCompany("co 1", { size: 5 }, sender);
    const r = calls[0]!.request;
    expect(r.method).toBe("PUT");
    expect(r.url).toBe("/companies/co%201");
    expect(JSON.parse(r.body!)).toEqual({ size: 5 });
    assertClean(r, true);
  });

  test("rejects empty id and non-object updates", async () => {
    const { sender, calls } = fakeSender();
    expect((await err(updateCompany("", {}, sender))).code).toBe("INTERCOM_VALIDATION_ERROR");
    expect((await err(updateCompany("c", null as never, sender))).code).toBe("INTERCOM_VALIDATION_ERROR");
    expect(calls).toHaveLength(0);
  });
});

describe("sendMessage", () => {
  test("POST /messages with params body", async () => {
    const { sender, calls } = fakeSender(json({ type: "admin_message", id: "m1" }));
    const params = {
      from: { type: "admin" as const, id: "a1" },
      to: { type: "user" as const, id: "u1" },
      message_type: "inapp" as const,
      body: "hello",
    };
    expect(await sendMessage(params, sender)).toEqual({ type: "admin_message", id: "m1" });
    const r = calls[0]!.request;
    expect(r.method).toBe("POST");
    expect(r.url).toBe("/messages");
    expect(JSON.parse(r.body!)).toEqual(params);
    assertClean(r, true);
  });

  test("rejects empty body and non-object params without a call", async () => {
    const { sender, calls } = fakeSender();
    const base = { from: { type: "admin" as const, id: "a" }, to: { type: "user" as const, id: "u" }, message_type: "inapp" as const };
    expect((await err(sendMessage({ ...base, body: "" }, sender))).code).toBe("INTERCOM_VALIDATION_ERROR");
    expect((await err(sendMessage(null as never, sender))).code).toBe("INTERCOM_VALIDATION_ERROR");
    expect(calls).toHaveLength(0);
  });
});

describe("status and response mapping (shared by every operation)", () => {
  const run = (res: Partial<SenderResponse>) => getConversation("c1", fakeSender(res).sender);
  const errBody = JSON.stringify({ errors: [{ code: "x", message: "bad thing" }] });

  test("401 and 403 -> INTERCOM_AUTH_FAILED", async () => {
    for (const status of [401, 403]) {
      const e = await err(run({ status, body: errBody }));
      expect(e.code).toBe("INTERCOM_AUTH_FAILED");
      expect(e.message).toContain("bad thing");
      expect(e.details).toEqual({ status });
    }
  });

  test("404 -> INTERCOM_NOT_FOUND naming the resource", async () => {
    const e = await err(run({ status: 404, body: errBody }));
    expect(e.code).toBe("INTERCOM_NOT_FOUND");
    expect(e.message).toContain("conversation");
    expect((await err(createContact({ role: "user" }, fakeSender({ status: 404, body: "{}" }).sender))).message).toContain("contact");
    expect((await err(updateCompany("c", {}, fakeSender({ status: 404, body: "{}" }).sender))).message).toContain("company");
    expect((await err(sendMessage({ body: "b" } as never, fakeSender({ status: 404, body: "{}" }).sender))).message).toContain("message");
  });

  test("429 -> INTERCOM_RATE_LIMITED", async () => {
    expect((await err(run({ status: 429, body: "" }))).code).toBe("INTERCOM_RATE_LIMITED");
  });

  test("other non-2xx (400, 409, 422, 500) -> INTERCOM_API_ERROR with status", async () => {
    for (const status of [400, 409, 422, 500]) {
      const e = await err(run({ status, body: JSON.stringify({ message: "vendor said no" }) }));
      expect(e.code).toBe("INTERCOM_API_ERROR");
      expect(e.message).toContain(`HTTP ${status}`);
      expect(e.message).toContain("vendor said no");
    }
  });

  test("non-JSON error body falls back to HTTP status text", async () => {
    const e = await err(run({ status: 502, body: "<html>" }));
    expect(e.code).toBe("INTERCOM_API_ERROR");
    expect(e.message).toContain("HTTP 502");
  });

  test("2xx with non-JSON body -> INTERCOM_API_ERROR", async () => {
    const e = await err(run({ status: 200, body: "<html>" }));
    expect(e.code).toBe("INTERCOM_API_ERROR");
    expect(e.message).toContain("non-JSON");
  });

  test("any 2xx status (201, 202) is accepted", async () => {
    expect(await run({ status: 201, body: JSON.stringify(CONV) })).toEqual(CONV as never);
    expect(await run({ status: 299, body: JSON.stringify(CONV) })).toEqual(CONV as never);
  });

  test("199 and 300 are not success", async () => {
    expect((await err(run({ status: 300, body: "{}" }))).code).toBe("INTERCOM_API_ERROR");
    expect((await err(run({ status: 199, body: "{}" }))).code).toBe("INTERCOM_API_ERROR");
  });
});

describe("refusingSender is the default for every operation", () => {
  test("each rejects with INTERCOM_CREDENTIAL_BROKER_UNAVAILABLE and makes no fetch", async () => {
    const realFetch = globalThis.fetch;
    let fetchCalls = 0;
    globalThis.fetch = (async () => {
      fetchCalls++;
      return new Response("{}");
    }) as unknown as typeof fetch;
    try {
      const body = { from: { type: "admin" as const, id: "a" }, to: { type: "user" as const, id: "u" }, message_type: "inapp" as const, body: "b" };
      const all: Promise<unknown>[] = [
        getConversation("c"),
        replyToConversation("c", { message_type: "note", type: "admin", admin_id: "a", body: "b" }),
        assignConversation("c", "t", "admin", "a"),
        closeConversation("c", "a"),
        createContact({ role: "user" }),
        updateContact("k", {}),
        searchContacts({ field: "email", operator: "=", value: "x" }),
        createCompany({ company_id: "c", name: "n" }),
        updateCompany("c", {}),
        sendMessage(body),
      ];
      for (const p of all) {
        expect((await err(p)).code).toBe("INTERCOM_CREDENTIAL_BROKER_UNAVAILABLE");
      }
      expect(fetchCalls).toBe(0);
      const direct = await err(refusingSender.send(INTERCOM_API_ROLE, { method: "GET", url: "/x" }));
      expect(direct.code).toBe("INTERCOM_CREDENTIAL_BROKER_UNAVAILABLE");
    } finally {
      globalThis.fetch = realFetch;
    }
  });
});
