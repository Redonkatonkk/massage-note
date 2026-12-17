/**
 * Whether a Firebase Admin error rejects the credential itself (expired, revoked, malformed, disabled user) rather than
 * reporting that Firebase could not be reached. Only the first means the user must sign in again; treating an outage
 * as an expired session sent every open page to the login screen.
 */
export function isFirebaseCredentialRejection(error: unknown): boolean {
  const code = (error as { code?: unknown } | null)?.code;
  return typeof code === "string" && code.startsWith("auth/") && code !== "auth/internal-error";
}
