/**
 * k9o-intercom — Intercom customer-messaging connector, NOT INSTALLABLE in this version.
 *
 * Pattern B: OAuth-2 install + webhook receiver + bidirectional conversation
 * + contact sync to project collections.
 *
 * RETIRED: an extension holds no vendor
 * credential. Intercom's client secret was used both for the OAuth code
 * exchange and as the HMAC key for inbound webhooks; both uses are removed
 * from the extension. Install and webhook handling refuse with
 * INTERCOM_CREDENTIAL_BROKER_UNAVAILABLE; the gateway verifies webhooks. The
 * package made no outbound Intercom call before the port below; src/outbound.ts
 * holds the authenticated-send seam and the ported operations.
 *
 * PENDING platform support: no `requires` entry is declared because the
 * platform's OAuth provider registry (gateway extensions/oauth-provider-registry)
 * holds only `salesforce`. Needed:
 *   - role:     intercom-api
 *   - shape:    oauth2_authorization_code
 *   - provider: intercom
 *   - scopes:   none requested in code (the authorize URL carried client_id,
 *               redirect_uri, response_type and state only). The listing copy
 *               documents "Read/Write conversation scopes" on the Intercom app.
 *   - vendor operations that use the token: the ten ported operations listed
 *     below (src/outbound.ts), all sent under role intercom-api with the
 *     non-secret header `Intercom-Version: 2.10`.
 * Intercom's webhook signature is HMAC-SHA1 (X-Hub-Signature: sha1=<hex>)
 * keyed with the OAuth client secret; the gateway must verify it with the
 * platform-held app secret.
 *
 * Ported from root B (src/intercom.ts), behind the credential seam, role
 * intercom-api: getConversation GET /conversations/{id}, replyToConversation
 * POST /conversations/{id}/reply, assignConversation and closeConversation
 * POST /conversations/{id}/parts, createContact POST /contacts, updateContact
 * PUT /contacts/{id}, searchContacts POST /contacts/search, createCompany
 * POST /companies, updateCompany PUT /companies/{id}, sendMessage POST
 * /messages. The destination host is bound by the install, never named here.
 *
 * LAUNCH SCOPE: ships WITHOUT `hooks` and WITHOUT `webhook_ingress` (the
 * validator refuses both for this package). The credential-free normaliser in
 * src/main.ts is kept, unwired.
 *
 * Schema (k9o_<proj_id>_ext_intercom): declared tables and migrations only;
 * no code in this version writes to them.
 *   - intercom_events, intercom_conversations, intercom_contacts
 */

import type { Manifest } from "@k9o/extension-manifest";
import { MANIFEST_VERSION_V2_LAUNCH } from "@k9o/extension-manifest";

type ListingExtension = {
  listing: {
    tagline: string;
    summary: string;
    description: string;
    app_icon_url?: string;
    banner_url?: string;
    preview_urls?: readonly string[];
    categories_secondary: readonly string[];
    keywords: readonly string[];
    // app_icon_url, banner_url and preview_urls are not declared: the validator requires an https:// URL and the
    // `/brand/extensions/intercom/...` paths are not one. Declare them with the real asset host once it exists.
  };
};

export const manifest: Manifest & ListingExtension = {
  manifest_version: MANIFEST_VERSION_V2_LAUNCH,
  slug: "intercom",
  name: "Intercom",
  version: "1.1.2",
  publisher: {
    name: "Kilimanjaro",
    url: "https://kilimanjaro.dev"
  },
  description:
    "Intercom customer messaging integration: conversation lifecycle webhooks.",
  permissions: [
    {
      domain: "webhooks",
      action: "subscribe",
      qualifier: [
        "intercom.conversation.user.created",
        "intercom.conversation.user.replied",
        "intercom.conversation.admin.replied",
        "intercom.conversation.admin.assigned",
        "intercom.conversation.admin.closed",
        "intercom.contact.created",
        "intercom.contact.updated",
      ],
    },
    { domain: "tables", action: "write", qualifier: "_self" },
  ],
  surfaces: {
    console: null,
    runtime_api: { spec: "./openapi.yaml", function: "receive_webhook" },
    background_logic: {
      runtime_tier: "wasm",
      functions: [
        {
          name: "receive_webhook",
          runtime: "bun",
          tier: "sandbox",
          entry_point: "src/background.ts",
          description: "Receives the gateway-verified Intercom webhook and materialises conversation and contact events in the extension's tables.",
        },
      ],
    },
  },
  // Intercom signs with HMAC-SHA1 in X-Hub-Signature (scheme intercom-hmac-sha1). The gateway verifies it against the per-path
  // secret the operator sets; no secret is named here.
  webhook_ingress: [
    {
      path: "/intercom",
      signature_scheme: "intercom-hmac-sha1",
      signature_header: "x-hub-signature",
      enabled: true,
    },
  ],
  schema: {
    tables: ["intercom_events", "intercom_conversations", "intercom_contacts"],
    migrations: "./migrations/",
  },
  // Rows are keyed by the person's email (contact); the vendor id (contact_id) is never a subject column. The raw webhook body is stored only when the contact's email is known.
  personal_data: [
    {
      table: "intercom_events",
      subject_kind: "contact",
      subject_column: "contact_email",
      columns: [
        { name: "contact_email", class: "contact" },
        { name: "payload", class: "content" },
      ],
    },
    {
      table: "intercom_conversations",
      subject_kind: "contact",
      subject_column: "contact_email",
      columns: [
        { name: "contact_email", class: "contact" },
        { name: "contact_id", class: "identifier" },
        { name: "assignee_id", class: "identifier" },
        { name: "subject", class: "content" },
      ],
    },
    {
      table: "intercom_contacts",
      subject_kind: "contact",
      subject_column: "email",
      columns: [
        { name: "email", class: "contact" },
        { name: "name", class: "contact" },
        { name: "external_id", class: "identifier" },
        { name: "contact_id", class: "identifier" },
      ],
    },
  ],
  attribution: {
    built_by: "Kilimanjaro",
    function_category: "crm-support",
  },
  listing: {
    tagline: "Conversations in Pathmaker Workflows.",
    documentation_url: "https://github.com/k9o-community/k9o-intercom/docs/",
    summary: "Intercom conversations in Pathmaker Workflows.",
    description: [
      "**Run Intercom customer-messaging through Kilimanjaro.** This extension brings Intercom conversations into Pathmaker Workflows.",
      "",
      "- **Listen for conversation events** via webhook (X-Hub-Signature sha1=<hex>): user.created / user.replied / admin.replied / closed",
    ].join("\n"),

    categories_secondary: ["customer-messaging", "support", "saas"],
    keywords: ["intercom", "messaging", "customer-support", "conversation", "plg"],
  },
};
