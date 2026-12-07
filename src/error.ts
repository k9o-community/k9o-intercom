/**
 * ExtensionError — typed error envelope per broadcast-011 Rule 2 cement.
 *
 * Extension-emitted errors carry a typed `INTERCOM_*` code. Gateway-substrate
 * errors use the `K9O_*` prefix (this extension does not emit those).
 */

export class ExtensionError extends Error {
  constructor(
    public readonly code: string,
    message?: string,
    public readonly details?: Record<string, unknown>,
  ) {
    super(message ?? code);
    this.name = "ExtensionError";
  }
}

/** INTERCOM_* codes emitted by the outbound operations and the credential-seam refusals. */
export const IntercomErrorCode = {
  VALIDATION_ERROR: "INTERCOM_VALIDATION_ERROR",
  AUTH_FAILED: "INTERCOM_AUTH_FAILED",
  NOT_FOUND: "INTERCOM_NOT_FOUND",
  RATE_LIMITED: "INTERCOM_RATE_LIMITED",
  API_ERROR: "INTERCOM_API_ERROR",
  CREDENTIAL_BROKER_UNAVAILABLE: "INTERCOM_CREDENTIAL_BROKER_UNAVAILABLE",
} as const;
