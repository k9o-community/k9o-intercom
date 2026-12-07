/**
 * k9o-intercom — credential seam for outbound Intercom REST calls.
 *
 * No code in this file reads, stores, decrypts or forwards a vendor
 * credential. A request is handed to an injected `AuthenticatedSender`
 * which mirrors the platform oracle verb `authenticated_send(role, request)`:
 * the extension builds the canonical request (method, path-relative url,
 * non-secret headers, body); the platform attaches the credential inside its
 * own boundary, sends to the destination the install binds (never one the
 * extension names), and returns only the downstream response.
 *
 * That verb is not extension-callable yet, so the production default
 * (`refusingSender`) refuses every call with
 * INTERCOM_CREDENTIAL_BROKER_UNAVAILABLE. It performs no network I/O.
 *
 * Operations (Intercom REST API, version header `Intercom-Version: 2.10`):
 *   getConversation      GET  /conversations/{id}
 *   replyToConversation  POST /conversations/{id}/reply
 *   assignConversation   POST /conversations/{id}/parts (message_type "assignment")
 *   closeConversation    POST /conversations/{id}/parts (message_type "close")
 *   createContact        POST /contacts
 *   updateContact        PUT  /contacts/{id}
 *   searchContacts       POST /contacts/search
 *   createCompany        POST /companies
 *   updateCompany        PUT  /companies/{id}
 *   sendMessage          POST /messages
 * Each takes its non-secret parameters and, last, an optional sender that
 * defaults to `refusingSender`.
 */

import { IntercomErrorCode, ExtensionError } from "./error.ts";

/** Credential role the install descriptor will bind for Intercom API calls. */
export const INTERCOM_API_ROLE = "intercom-api";

export type SenderRequest = {
  method: string;
  /**
   * Path-relative request target. The destination host is bound by the
   * install; a sender must ignore any host.
   */
  url: string;
  headers?: Record<string, string>;
  body?: string;
};

export type SenderResponse = {
  status: number;
  headers: Record<string, string>;
  body: string;
};

/** Mirrors the oracle verb `authenticated_send(role, request)`. */
export interface AuthenticatedSender {
  send(role: string, request: SenderRequest): Promise<SenderResponse>;
}

/** Production default: refuses until the platform verb exists. */
export const refusingSender: AuthenticatedSender = {
  async send(): Promise<SenderResponse> {
    throw new ExtensionError(
      IntercomErrorCode.CREDENTIAL_BROKER_UNAVAILABLE,
      "Intercom calls require the platform's authenticated-send verb, which is not available yet. " +
        "No request was made.",
    );
  },
};

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export type IntercomConversation = {
  type: "conversation";
  id: string;
  state: "open" | "closed" | "snoozed";
  assignee: { type: "admin" | "team"; id: string } | null;
  source: { type: string; id: string; subject?: string };
  created_at: number;
  updated_at: number;
};

export type IntercomContact = {
  type: "contact";
  id: string;
  external_id: string | null;
  email: string | null;
  name: string | null;
  role: "user" | "lead";
  created_at: number;
  updated_at: number;
};

export type IntercomCompany = {
  type: "company";
  id: string;
  company_id: string;
  name: string;
  plan?: { type: "plan"; name: string };
  created_at: number;
  updated_at: number;
};

export type IntercomSendMessageResult = { type: string; id: string };

export type ReplyToConversationParams = {
  message_type: "comment" | "note";
  type: "admin";
  admin_id: string;
  body: string;
  attachment_urls?: readonly string[];
};

export type CreateContactParams = {
  role: "user" | "lead";
  external_id?: string;
  email?: string;
  name?: string;
  phone?: string;
  avatar?: string;
  custom_attributes?: Record<string, unknown>;
};

export type UpdateContactParams = Partial<{
  name: string;
  email: string;
  phone: string;
  avatar: string;
  custom_attributes: Record<string, unknown>;
}>;

export type SearchContactsQuery = {
  field: string;
  operator: "=" | "!=" | "IN" | "NIN" | ">" | "<" | "~" | "!~" | "^" | "$";
  value: string | readonly string[];
};

export type CreateCompanyParams = {
  company_id: string;
  name: string;
  plan?: string;
  monthly_spend?: number;
  size?: number;
  website?: string;
  industry?: string;
  custom_attributes?: Record<string, unknown>;
};

export type UpdateCompanyParams = Partial<{
  name: string;
  plan: string;
  monthly_spend: number;
  size: number;
  website: string;
  industry: string;
  custom_attributes: Record<string, unknown>;
}>;

export type SendMessageParams = {
  from: { type: "admin"; id: string };
  to: { type: "user" | "lead" | "contact"; id?: string; email?: string };
  message_type: "inapp" | "email";
  subject?: string;
  body: string;
  template?: "plain" | "personal";
};

// ---------------------------------------------------------------------------
// Internals
// ---------------------------------------------------------------------------

/** Vendor API version header value (non-secret). */
const INTERCOM_VERSION = "2.10";

function requireNonEmpty(value: unknown, name: string): string {
  if (typeof value !== "string" || value.trim() === "") {
    throw new ExtensionError(
      IntercomErrorCode.VALIDATION_ERROR,
      `${name} must be a non-empty string.`,
    );
  }
  return value;
}

function requireObject(value: unknown, name: string): void {
  if (value === null || typeof value !== "object" || Array.isArray(value)) {
    throw new ExtensionError(IntercomErrorCode.VALIDATION_ERROR, `${name} must be an object.`);
  }
}

function seg(value: string): string {
  return encodeURIComponent(value);
}

function errorMessage(body: string, status: number): string {
  try {
    const j = JSON.parse(body) as {
      errors?: readonly { message?: string }[];
      message?: string;
    };
    return j.errors?.[0]?.message ?? j.message ?? `HTTP ${status}`;
  } catch {
    return `HTTP ${status}`;
  }
}

/** Send one request and return the parsed JSON body of a 2xx response. */
async function call<T>(
  sender: AuthenticatedSender,
  method: string,
  path: string,
  resource: "conversation" | "contact" | "company" | "message",
  payload?: unknown,
): Promise<T> {
  const headers: Record<string, string> = {
    Accept: "application/json",
    "Intercom-Version": INTERCOM_VERSION,
  };
  const request: SenderRequest = { method, url: path, headers };
  if (payload !== undefined) {
    headers["Content-Type"] = "application/json";
    request.body = JSON.stringify(payload);
  }

  const res = await sender.send(INTERCOM_API_ROLE, request);
  const { status } = res;

  if (status < 200 || status >= 300) {
    const msg = errorMessage(res.body, status);
    if (status === 401 || status === 403) {
      throw new ExtensionError(
        IntercomErrorCode.AUTH_FAILED,
        `Intercom rejected the request (HTTP ${status}): ${msg}`,
        { status },
      );
    }
    if (status === 404) {
      throw new ExtensionError(
        IntercomErrorCode.NOT_FOUND,
        `Intercom ${resource} not found (HTTP 404): ${msg}`,
        { status },
      );
    }
    if (status === 429) {
      throw new ExtensionError(IntercomErrorCode.RATE_LIMITED, "Intercom rate limit (HTTP 429).", {
        status,
      });
    }
    throw new ExtensionError(
      IntercomErrorCode.API_ERROR,
      `Intercom API error (HTTP ${status}): ${msg}`,
      { status },
    );
  }

  try {
    return JSON.parse(res.body) as T;
  } catch {
    throw new ExtensionError(
      IntercomErrorCode.API_ERROR,
      `Intercom returned a non-JSON response (HTTP ${status}).`,
      { status },
    );
  }
}

// ---------------------------------------------------------------------------
// Conversations
// ---------------------------------------------------------------------------

export async function getConversation(
  conversationId: string,
  sender: AuthenticatedSender = refusingSender,
): Promise<IntercomConversation> {
  requireNonEmpty(conversationId, "conversationId");
  return call<IntercomConversation>(
    sender,
    "GET",
    `/conversations/${seg(conversationId)}`,
    "conversation",
  );
}

export async function replyToConversation(
  conversationId: string,
  params: ReplyToConversationParams,
  sender: AuthenticatedSender = refusingSender,
): Promise<IntercomConversation> {
  requireNonEmpty(conversationId, "conversationId");
  requireObject(params, "params");
  return call<IntercomConversation>(
    sender,
    "POST",
    `/conversations/${seg(conversationId)}/reply`,
    "conversation",
    params,
  );
}

export async function assignConversation(
  conversationId: string,
  assigneeId: string,
  assigneeType: "admin" | "team",
  adminId: string,
  sender: AuthenticatedSender = refusingSender,
): Promise<IntercomConversation> {
  requireNonEmpty(conversationId, "conversationId");
  requireNonEmpty(assigneeId, "assigneeId");
  requireNonEmpty(adminId, "adminId");
  return call<IntercomConversation>(
    sender,
    "POST",
    `/conversations/${seg(conversationId)}/parts`,
    "conversation",
    {
      message_type: "assignment",
      type: "admin",
      admin_id: adminId,
      assignee_id: assigneeId,
      assignee_type: assigneeType,
    },
  );
}

export async function closeConversation(
  conversationId: string,
  adminId: string,
  sender: AuthenticatedSender = refusingSender,
): Promise<IntercomConversation> {
  requireNonEmpty(conversationId, "conversationId");
  requireNonEmpty(adminId, "adminId");
  return call<IntercomConversation>(
    sender,
    "POST",
    `/conversations/${seg(conversationId)}/parts`,
    "conversation",
    { message_type: "close", type: "admin", admin_id: adminId },
  );
}

// ---------------------------------------------------------------------------
// Contacts
// ---------------------------------------------------------------------------

export async function createContact(
  params: CreateContactParams,
  sender: AuthenticatedSender = refusingSender,
): Promise<IntercomContact> {
  requireObject(params, "params");
  return call<IntercomContact>(sender, "POST", "/contacts", "contact", params);
}

export async function updateContact(
  contactId: string,
  updates: UpdateContactParams,
  sender: AuthenticatedSender = refusingSender,
): Promise<IntercomContact> {
  requireNonEmpty(contactId, "contactId");
  requireObject(updates, "updates");
  return call<IntercomContact>(sender, "PUT", `/contacts/${seg(contactId)}`, "contact", updates);
}

export async function searchContacts(
  query: SearchContactsQuery,
  sender: AuthenticatedSender = refusingSender,
): Promise<readonly IntercomContact[]> {
  requireObject(query, "query");
  requireNonEmpty(query.field, "query.field");
  const json = await call<{ data?: unknown }>(sender, "POST", "/contacts/search", "contact", {
    query: { operator: "AND", value: [query] },
  });
  if (json === null || typeof json !== "object" || !Array.isArray(json.data)) {
    throw new ExtensionError(
      IntercomErrorCode.API_ERROR,
      "Intercom contact search response had no data array.",
    );
  }
  return json.data as IntercomContact[];
}

// ---------------------------------------------------------------------------
// Companies
// ---------------------------------------------------------------------------

export async function createCompany(
  params: CreateCompanyParams,
  sender: AuthenticatedSender = refusingSender,
): Promise<IntercomCompany> {
  requireObject(params, "params");
  requireNonEmpty(params.company_id, "company_id");
  requireNonEmpty(params.name, "name");
  return call<IntercomCompany>(sender, "POST", "/companies", "company", params);
}

export async function updateCompany(
  companyId: string,
  updates: UpdateCompanyParams,
  sender: AuthenticatedSender = refusingSender,
): Promise<IntercomCompany> {
  requireNonEmpty(companyId, "companyId");
  requireObject(updates, "updates");
  return call<IntercomCompany>(sender, "PUT", `/companies/${seg(companyId)}`, "company", updates);
}

// ---------------------------------------------------------------------------
// Messages
// ---------------------------------------------------------------------------

export async function sendMessage(
  params: SendMessageParams,
  sender: AuthenticatedSender = refusingSender,
): Promise<IntercomSendMessageResult> {
  requireObject(params, "params");
  requireNonEmpty(params.body, "body");
  return call<IntercomSendMessageResult>(sender, "POST", "/messages", "message", params);
}
