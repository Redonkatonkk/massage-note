/** What Firebase Admin and `apps/cloudflare/src/firebase-auth.mts` say when the credential or its user is refused. */
const REFUSALS = new Set([
  "auth/argument-error",
  "auth/invalid-id-token",
  "auth/id-token-expired",
  "auth/id-token-revoked",
  "auth/session-cookie-expired",
  "auth/session-cookie-revoked",
  "auth/invalid-uid",
  "auth/user-disabled",
  "auth/user-not-found",
]);

/**
 * The SDK checks the signature first and reports a failed download of Google's public keys as `auth/argument-error`, the
 * code of a malformed token. Only the text tells them apart (`lib/utils/jwt.js`, `lib/utils/api-request.js`).
 */
const KEY_DOWNLOAD_FAILED = /^Error (?:fetching public keys|while making request)/;

/**
 * Whether a Firebase Admin error rejects the credential itself (expired, revoked, malformed, disabled user) rather than
 * reporting that Firebase could not be reached. Only the first means the user must sign in again; treating an outage
 * as an expired session sent every open page to the login screen.
 */
export function isFirebaseCredentialRejection(error: unknown): boolean {
  const { code, message } = (error ?? {}) as { code?: unknown; message?: unknown };
  return (
    typeof code === "string" &&
    REFUSALS.has(code) &&
    !(typeof message === "string" && KEY_DOWNLOAD_FAILED.test(message))
  );
}
