/**
 * k9o-intercom: install and webhooks are not handled here.
 *
 * No extension holds a vendor credential at install, at rest or at use. The
 * OAuth consent step, code exchange and token storage belong to the platform,
 * whose OAuth provider registry does not offer an Intercom provider yet.
 * Intercom signs webhooks with the app's OAuth client secret; that dual use
 * goes away from the extension: the gateway verifies inbound webhooks and no
 * client secret is accepted, stored or used here. Until the platform pieces
 * exist, install and webhook handling refuse.
 *
 * What remains is credential-free: the outbound seam (outbound.ts, no
 * operations: the package never called Intercom with the access token) and the
 * pure normaliser `normaliseIntercomWebhook`, which performs NO signature check.
 */

import { ExtensionError, IntercomErrorCode } from "./error.ts";

// ---------------------------------------------------------------------------
// Public types
// ---------------------------------------------------------------------------

export type IntercomConversationEvent = {
  eventId: string;
  topic: string;
  createdAtMs: number;
  conversationId: string;
  state: "open" | "closed" | "snoozed" | string;
  priority: "priority" | "not_priority" | string;
  assigneeId?: string;
  teamAssigneeId?: string;
  contactId?: string;
  /** The contact's email when the payload carries it (contacts.contacts[0].email, else the source author's when a user, lead or contact). */
  contactEmail?: string;
  subject?: string;
};

export type IntercomContactEvent = {
  eventId: string;
  topic: string;
  createdAtMs: number;
  contactId: string;
  email: string;
  name?: string;
  role?: string;
  externalId?: string;
};

export type WebhookHandleResult =
  | { accepted: true; eventType: "conversation"; event: IntercomConversationEvent }
  | { accepted: true; eventType: "contact"; event: IntercomContactEvent }
  | { accepted: true; eventType: "unknown"; topic: string; email?: string }
  | { accepted: false; reason: string };

/** Why every credential-handling entry point refuses. */
export const RETIRED_MESSAGE =
  "Intercom install and webhook handling are retired until the platform's OAuth provider support is available. An extension may not hold a client secret, OAuth token or webhook signing key, so the OAuth consent step, code exchange and webhook verification must run in the platform, which does not offer them for Intercom yet (ruling 2026-10-10/11).";

// Outbound seam and operations (refuse by default).
export {
  refusingSender,
  INTERCOM_API_ROLE,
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
  type AuthenticatedSender,
  type SenderRequest,
  type SenderResponse,
} from "./outbound.ts";

function retired(): ExtensionError {
  return new ExtensionError(IntercomErrorCode.CREDENTIAL_BROKER_UNAVAILABLE, RETIRED_MESSAGE);
}

/** Retired: refuses. See RETIRED_MESSAGE. */
export async function installStart(..._args: unknown[]): Promise<never> {
  throw retired();
}

/** Retired: refuses. See RETIRED_MESSAGE. */
export async function installComplete(..._args: unknown[]): Promise<never> {
  throw retired();
}

/** Retired: nothing is held, so there is nothing to clear. */
export function uninstall(): void {}

/** Retired: refuses. Signature verification runs in the gateway. */
export async function verifyIntercomSignature(..._args: unknown[]): Promise<never> {
  throw retired();
}

/** Retired: refuses. At runtime the gateway verifies the webhook signature. */
export async function handleWebhook(..._args: unknown[]): Promise<never> {
  throw retired();
}

/**
 * normaliseIntercomWebhook — classify topic + normalise an already-verified
 * Intercom event body. Pure: performs NO signature check and holds no secret;
 * the gateway verifies before delivery.
 *
 * Intercom delivers a single event per POST. Topic is in `topic`; data shape
 * varies by topic (conversation, contact, etc.).
 */
export function normaliseIntercomWebhook(rawBody: string): WebhookHandleResult {
  let parsed: Record<string, unknown>;
  try {
    parsed = JSON.parse(rawBody);
  } catch {
    return { accepted: false, reason: "invalid JSON body" };
  }
  if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) {
    return { accepted: false, reason: "invalid JSON body" };
  }

  const topic = String(parsed["topic"] ?? "");
  const data = (parsed["data"] as Record<string, unknown> | undefined) ?? {};
  const item = (data["item"] as Record<string, unknown> | undefined) ?? data;

  if (topic.startsWith("conversation.")) {
    return {
      accepted: true,
      eventType: "conversation",
      event: normaliseConversationEvent(parsed, topic, item),
    };
  }
  if (topic.startsWith("contact.")) {
    return {
      accepted: true,
      eventType: "contact",
      event: normaliseContactEvent(parsed, topic, item),
    };
  }
  const email = cleanEmail(item["email"]);
  return { accepted: true, eventType: "unknown", topic, ...(email !== undefined ? { email } : {}) };
}

/** A non-empty trimmed string containing "@", else undefined. */
function cleanEmail(v: unknown): string | undefined {
  if (typeof v !== "string") return undefined;
  const t = v.trim();
  return t !== "" && t.includes("@") ? t : undefined;
}

function normaliseConversationEvent(
  raw: Record<string, unknown>,
  topic: string,
  item: Record<string, unknown>,
): IntercomConversationEvent {
  const assignee = item["assignee"] as Record<string, unknown> | undefined;
  const teamAssignee = item["team_assignee_id"];
  const contacts = item["contacts"] as { contacts?: Array<{ id: string; email?: unknown }> } | undefined;
  const firstContact = contacts?.contacts?.[0];
  const author = (item["source"] as { author?: Record<string, unknown> } | undefined)?.author;
  const authorIsPerson = author !== undefined && ["user", "lead", "contact"].includes(String(author["type"] ?? ""));
  const contactEmail = cleanEmail(firstContact?.email) ?? (authorIsPerson ? cleanEmail(author["email"]) : undefined);

  return {
    eventId: String(raw["id"] ?? ""),
    topic,
    createdAtMs: Number(raw["created_at"] ?? Date.now() / 1000) * 1000,
    conversationId: String(item["id"] ?? ""),
    state: String(item["state"] ?? "open") as IntercomConversationEvent["state"],
    priority: String(item["priority"] ?? "not_priority") as IntercomConversationEvent["priority"],
    ...(assignee?.["id"] ? { assigneeId: String(assignee["id"]) } : {}),
    ...(teamAssignee ? { teamAssigneeId: String(teamAssignee) } : {}),
    ...(firstContact?.id ? { contactId: firstContact.id } : {}),
    ...(contactEmail !== undefined ? { contactEmail } : {}),
    ...(item["subject"] ? { subject: String(item["subject"]) } : {}),
  };
}

function normaliseContactEvent(
  raw: Record<string, unknown>,
  topic: string,
  item: Record<string, unknown>,
): IntercomContactEvent {
  return {
    eventId: String(raw["id"] ?? ""),
    topic,
    createdAtMs: Number(raw["created_at"] ?? Date.now() / 1000) * 1000,
    contactId: String(item["id"] ?? ""),
    email: String(item["email"] ?? ""),
    ...(item["name"] ? { name: String(item["name"]) } : {}),
    ...(item["role"] ? { role: String(item["role"]) } : {}),
    ...(item["external_id"] ? { externalId: String(item["external_id"]) } : {}),
  };
}
