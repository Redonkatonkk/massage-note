/**
 * Firebase Authentication for the AuthProcessor Durable Object, with WebCrypto instead of the Firebase Admin SDK.
 *
 * The Workers Free plan allows 10 ms of CPU per request. On a fresh isolate the SDK (firebase-admin with
 * google-auth-library and jsonwebtoken, keys and certificates parsed in JavaScript) cost 35–51 ms per session check;
 * production starts isolates often, so roughly one check in six ran over the limit. This module repeats what
 * firebase-admin 13.10 does for `verifySessionCookie(cookie, true)`, `verifyIdToken(token, true)`,
 * `createSessionCookie`, `createCustomToken(uid)` and `revokeRefreshTokens(uid)` with the runtime's native crypto, and
 * keeps the imported keys and the access token at module scope, so an isolate pays for each once.
 *
 * A credential is rejected (error code `auth/…`) exactly when the SDK rejected it: malformed or wrongly signed token,
 * `kid`/`alg`/`aud`/`iss`/`sub`/`nbf`/`exp` check failed, unknown, disabled or revoked user. An error reaching Google
 * (public keys, access token, user lookup) is an outage (`app/…`), never a reason to sign the user out.
 */

const TOKEN_URL = "https://oauth2.googleapis.com/token";
const IDENTITY_TOOLKIT_URL = "https://identitytoolkit.googleapis.com/v1/projects/";
// The audience of custom tokens, which the client exchanges for an ID token.
const CUSTOM_TOKEN_AUDIENCE =
  "https://identitytoolkit.googleapis.com/google.identity.identitytoolkit.v1.IdentityToolkit";
// The scopes firebase-admin requests for a service-account credential.
const SCOPES = [
  "https://www.googleapis.com/auth/cloud-platform",
  "https://www.googleapis.com/auth/firebase.database",
  "https://www.googleapis.com/auth/firebase.messaging",
  "https://www.googleapis.com/auth/identitytoolkit",
  "https://www.googleapis.com/auth/userinfo.email",
].join(" ");
const REQUEST_TIMEOUT_MS = 25_000;
// firebase-admin refreshes its access token five minutes before it expires.
const TOKEN_REFRESH_MARGIN_MS = 5 * 60_000;
// The session cookie lifetimes Firebase accepts.
const SESSION_COOKIE_SECONDS = { min: 5 * 60, max: 14 * 24 * 60 * 60 };
const RSA_SHA256 = { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" } as const;

/** The two Firebase JWTs this module verifies, with the key URL, issuer and error codes the SDK uses for each. */
export const FIREBASE_JWT = {
  session: {
    name: "Firebase session cookie",
    certificates: "https://www.googleapis.com/identitytoolkit/v3/relyingparty/publicKeys",
    issuer: "https://session.firebase.google.com/",
    expired: "auth/session-cookie-expired",
    revoked: "auth/session-cookie-revoked",
  },
  id: {
    name: "Firebase ID token",
    certificates:
      "https://www.googleapis.com/robot/v1/metadata/x509/securetoken@system.gserviceaccount.com",
    issuer: "https://securetoken.google.com/",
    expired: "auth/id-token-expired",
    revoked: "auth/id-token-revoked",
  },
} as const;
export type FirebaseJwtKind = keyof typeof FIREBASE_JWT;

export interface ServiceAccount {
  projectId: string;
  clientEmail: string;
  privateKey: string;
}

export interface FirebaseClaims {
  uid: string;
  sub: string;
  phone_number?: string;
  // Typed as firebase-admin's DecodedIdToken types them; Google always sets both.
  auth_time: number;
  exp: number;
  [claim: string]: unknown;
}

/** Carries a Firebase Admin style code, so `isFirebaseCredentialRejection` sorts rejections from outages. */
export class FirebaseCheckError extends Error {
  constructor(
    readonly code: string,
    message: string,
  ) {
    super(message);
    this.name = "FirebaseCheckError";
  }
}

const unavailable = (message: string) => new FirebaseCheckError("app/network-error", message);

const publicKeys = new Map<string, { certificates: Record<string, unknown>; until: number }>();
const publicKeysLoading = new Map<string, Promise<Record<string, unknown>>>();
const verifyKeys = new Map<string, Promise<CryptoKey>>();
let signingKey: { pem: string; key: Promise<CryptoKey> } | undefined;
let accessToken: { account: string; value: string; until: number } | undefined;
let accessTokenLoading: { account: string; value: Promise<string> } | undefined;

/** Clears the module caches; tests use it to start like a fresh isolate. */
export function resetFirebaseAuthCaches() {
  publicKeys.clear();
  publicKeysLoading.clear();
  verifyKeys.clear();
  signingKey = undefined;
  accessToken = undefined;
  accessTokenLoading = undefined;
}

/** `verifySessionCookie(cookie, true)`: signature, claims, and the user's disabled flag and revocation time. */
export async function verifySessionCookie(
  cookie: string,
  account: ServiceAccount,
): Promise<FirebaseClaims> {
  return checkNotRevokedOrDisabled(
    await verifyFirebaseJwt(cookie, account.projectId, "session"),
    "session",
    account,
  );
}

/** `verifyIdToken(token, true)`: the same checks for the ID token the client signed in with. */
export async function verifyIdToken(
  token: string,
  account: ServiceAccount,
): Promise<FirebaseClaims> {
  return checkNotRevokedOrDisabled(
    await verifyFirebaseJwt(token, account.projectId, "id"),
    "id",
    account,
  );
}

async function checkNotRevokedOrDisabled(
  claims: FirebaseClaims,
  kind: FirebaseJwtKind,
  account: ServiceAccount,
) {
  const user = await lookupUser(claims.sub, account);
  if (user.disabled)
    throw new FirebaseCheckError("auth/user-disabled", "The user record is disabled.");
  if (user.validSince !== undefined) {
    // As the SDK's UserRecord: whole seconds through Date#toUTCString; an unparsable value means no revocation time.
    const validAfter = new Date(Number.parseInt(String(user.validSince), 10) * 1000);
    if (
      !Number.isNaN(validAfter.getTime()) &&
      claims.auth_time * 1000 < Date.parse(validAfter.toUTCString())
    ) {
      throw new FirebaseCheckError(
        FIREBASE_JWT[kind].revoked,
        `The ${FIREBASE_JWT[kind].name} has been revoked.`,
      );
    }
  }
  return claims;
}

/** Google's reasons for refusing the ID token itself, as the SDK names them. */
const REFUSED_ID_TOKEN = new Map([
  ["INVALID_ID_TOKEN", "auth/invalid-id-token"],
  ["TOKEN_EXPIRED", "auth/id-token-expired"],
  ["USER_DISABLED", "auth/user-disabled"],
  ["USER_NOT_FOUND", "auth/user-not-found"],
]);

/** `createSessionCookie(idToken, { expiresIn })`: Firebase exchanges a verified ID token for a session cookie. */
export async function createSessionCookie(
  idToken: string,
  expiresInMs: number,
  account: ServiceAccount,
): Promise<string> {
  const validDuration = Math.floor(expiresInMs / 1000);
  if (!idToken)
    throw new FirebaseCheckError(
      "auth/invalid-id-token",
      "The provided ID token is not a valid Firebase ID token.",
    );
  if (
    !Number.isFinite(expiresInMs) ||
    validDuration < SESSION_COOKIE_SECONDS.min ||
    validDuration > SESSION_COOKIE_SECONDS.max
  ) {
    throw new FirebaseCheckError(
      "auth/invalid-session-cookie-duration",
      "The session cookie duration must be from 5 minutes to 2 weeks.",
    );
  }
  const response = await identityToolkit(
    ":createSessionCookie",
    { idToken, validDuration },
    account,
  );
  type Exchange = { sessionCookie?: unknown; error?: { message?: unknown } };
  const result = await response.json<Exchange>().catch(() => ({}) as Exchange);
  if (!response.ok || typeof result.sessionCookie !== "string" || !result.sessionCookie) {
    // The message may carry a detail after the reason: `INVALID_ID_TOKEN : …`.
    const reason =
      response.status === 400 ? String(result.error?.message ?? "").split(" ")[0]! : "";
    throw new FirebaseCheckError(
      REFUSED_ID_TOKEN.get(reason) ?? "auth/internal-error",
      `Creating a session cookie failed with HTTP ${response.status}`,
    );
  }
  return result.sessionCookie;
}

/** `createCustomToken(uid)`: an hour-long token, signed with the service account's key, that signs the client in as `uid`. */
export async function createCustomToken(uid: string, account: ServiceAccount): Promise<string> {
  if (typeof uid !== "string" || !uid || uid.length > 128) {
    throw new FirebaseCheckError(
      "auth/argument-error",
      "`uid` argument must be a non-empty string uid of at most 128 characters.",
    );
  }
  const issuedAt = Math.floor(Date.now() / 1000);
  return signJwt(
    { alg: "RS256", typ: "JWT" },
    {
      aud: CUSTOM_TOKEN_AUDIENCE,
      iat: issuedAt,
      exp: issuedAt + 3600,
      iss: account.clientEmail,
      sub: account.clientEmail,
      uid,
    },
    account.privateKey,
  );
}

/** `revokeRefreshTokens(uid)`: every session created before this second stops being accepted. */
export async function revokeRefreshTokens(uid: string, account: ServiceAccount): Promise<void> {
  const response = await identityToolkit(
    "/accounts:update",
    { localId: uid, validSince: Math.floor(Date.now() / 1000) },
    account,
  );
  if (!response.ok) throw new Error(`Revoking refresh tokens failed with HTTP ${response.status}`);
  const result = await response
    .json<{ localId?: string }>()
    .catch(() => ({}) as { localId?: string });
  if (!result.localId) throw new Error("Revoking refresh tokens returned no user");
}

/** `deleteUser(uid)`: removes the Firebase account, so its sessions fail verification and the phone number signs up afresh. */
export async function deleteUser(uid: string, account: ServiceAccount): Promise<void> {
  const response = await identityToolkit("/accounts:delete", { localId: uid }, account);
  if (!response.ok)
    throw new Error(`Deleting the Firebase user failed with HTTP ${response.status}`);
}

/** The JWT part of the check: what firebase-admin's FirebaseTokenVerifier and jsonwebtoken verify. */
export async function verifyFirebaseJwt(
  token: string,
  projectId: string,
  kind: FirebaseJwtKind,
): Promise<FirebaseClaims> {
  const { name, certificates: certificateUrl, issuer, expired } = FIREBASE_JWT[kind];
  const rejected = (message: string) =>
    new FirebaseCheckError("auth/argument-error", `${name} ${message}`);
  if (typeof token !== "string" || !token) throw rejected("must be a non-empty string.");
  const parts = token.split(".");
  // jws accepts three base64url parts, the signature possibly empty; jsonwebtoken then requires a signature.
  if (
    parts.length !== 3 ||
    !/^[A-Za-z0-9_-]+$/.test(parts[0]!) ||
    !/^[A-Za-z0-9_-]+$/.test(parts[1]!) ||
    !/^[A-Za-z0-9_-]*$/.test(parts[2]!)
  ) {
    throw rejected("could not be decoded.");
  }
  const header = parseJson(parts[0]!);
  const payload = parseJson(parts[1]!);
  if (!isObject(header) || !isObject(payload)) throw rejected("could not be decoded.");
  if (header.kid === undefined) throw rejected('has no "kid" claim.');
  if (header.alg !== "RS256") throw rejected("has incorrect algorithm.");
  if (payload.aud !== projectId) throw rejected('has incorrect "aud" (audience) claim.');
  if (payload.iss !== issuer + projectId) throw rejected('has incorrect "iss" (issuer) claim.');
  // The SDK skips the subject checks for beforeSendSms/beforeSendEmail events, but its revocation lookup then rejects
  // such a token as an invalid uid; requiring the subject here rejects the same tokens.
  if (typeof payload.sub !== "string" || payload.sub === "" || payload.sub.length > 128)
    throw rejected('has an invalid "sub" (subject) claim.');
  if (parts[2] === "") throw rejected("has no signature.");

  const signature = base64UrlBytes(parts[2]!);
  const signed = new TextEncoder().encode(`${parts[0]}.${parts[1]}`);
  const certificates = await googlePublicKeys(certificateUrl);
  // A falsy but present kid makes the SDK try every key.
  const candidates = header.kid ? [header.kid] : Object.keys(certificates);
  if (header.kid && !Object.hasOwn(certificates, String(header.kid))) {
    throw rejected('has "kid" claim which does not correspond to a known public key.');
  }
  let valid = false;
  for (const kid of candidates) {
    const key = await verifyKey(certificates[String(kid)]).catch(() => undefined);
    if (key && (await crypto.subtle.verify(RSA_SHA256, key, signature, signed))) {
      valid = true;
      break;
    }
  }
  if (!valid) throw rejected("has invalid signature.");

  const now = Math.floor(Date.now() / 1000);
  if (payload.nbf !== undefined) {
    if (typeof payload.nbf !== "number" || payload.nbf > now) throw rejected("is not yet valid.");
  }
  if (payload.exp !== undefined) {
    if (typeof payload.exp !== "number") throw rejected('has an invalid "exp" claim.');
    if (now >= payload.exp) throw new FirebaseCheckError(expired, `The ${name} has expired.`);
  }
  return { ...payload, uid: payload.sub, sub: payload.sub } as FirebaseClaims;
}

async function lookupUser(uid: string, account: ServiceAccount) {
  let response = await identityToolkit("/accounts:lookup", { localId: [uid] }, account);
  // The SDK retries a 503; one retry covers a momentary failure without holding the request for long.
  if (response.status === 503)
    response = await identityToolkit("/accounts:lookup", { localId: [uid] }, account);
  if (!response.ok) throw unavailable(`Firebase user lookup failed with HTTP ${response.status}`);
  const result = await response
    .json<{ users?: { disabled?: boolean; validSince?: string | number | null }[] }>()
    .catch(() => {
      throw unavailable("Firebase user lookup returned no JSON");
    });
  const user = result.users?.[0];
  if (!user)
    throw new FirebaseCheckError(
      "auth/user-not-found",
      "There is no user record corresponding to the provided identifier.",
    );
  return user;
}

/** `api` follows the project path as the SDK writes it: `/accounts:lookup`, `:createSessionCookie`. */
async function identityToolkit(api: string, body: object, account: ServiceAccount) {
  const token = await serviceAccessToken(account);
  return googleFetch(`${IDENTITY_TOOLKIT_URL}${account.projectId}${api}`, {
    method: "POST",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
}

/** Google's public keys for one JWT kind, cached for the response's max-age as the SDK does (no max-age: not cached). */
async function googlePublicKeys(url: string): Promise<Record<string, unknown>> {
  const cached = publicKeys.get(url);
  if (cached && cached.until > Date.now()) return cached.certificates;
  let loading = publicKeysLoading.get(url);
  if (!loading) {
    loading = (async () => {
      const response = await googleFetch(url);
      const certificates = await response.json<Record<string, unknown>>().catch(() => undefined);
      if (!response.ok || !isObject(certificates) || "error" in certificates) {
        throw unavailable(`Fetching Firebase public keys failed with HTTP ${response.status}`);
      }
      const maxAge = /(?:^|,)\s*max-age=(\d+)/.exec(
        response.headers.get("Cache-Control") ?? "",
      )?.[1];
      publicKeys.set(url, { certificates, until: maxAge ? Date.now() + Number(maxAge) * 1000 : 0 });
      const current = new Set(
        [...publicKeys.values()].flatMap((entry) => Object.values(entry.certificates)),
      );
      for (const pem of verifyKeys.keys()) if (!current.has(pem)) verifyKeys.delete(pem);
      return certificates;
    })().finally(() => publicKeysLoading.delete(url));
    publicKeysLoading.set(url, loading);
  }
  return loading;
}

function verifyKey(certificate: unknown): Promise<CryptoKey> {
  if (typeof certificate !== "string") return Promise.reject(new Error("Not a certificate"));
  let key = verifyKeys.get(certificate);
  if (!key) {
    key = Promise.resolve().then(() =>
      crypto.subtle.importKey("spki", certificateSpki(pemBytes(certificate)), RSA_SHA256, false, [
        "verify",
      ]),
    );
    verifyKeys.set(certificate, key);
  }
  return key;
}

/** An OAuth access token for the service account, from a JWT signed with its key, as google-auth-library gets one. */
async function serviceAccessToken(account: ServiceAccount): Promise<string> {
  if (accessToken && accessToken.account === account.clientEmail && accessToken.until > Date.now())
    return accessToken.value;
  if (accessTokenLoading?.account === account.clientEmail) return accessTokenLoading.value;
  const loading = {
    account: account.clientEmail,
    value: (async () => {
      const issuedAt = Math.floor(Date.now() / 1000);
      const assertion = await signJwt(
        { alg: "RS256", typ: "JWT" },
        {
          iss: account.clientEmail,
          scope: SCOPES,
          aud: TOKEN_URL,
          iat: issuedAt,
          exp: issuedAt + 3600,
        },
        account.privateKey,
      );
      const response = await googleFetch(TOKEN_URL, {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({
          grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer",
          assertion,
        }),
      });
      const result = await response
        .json<{ access_token?: string; expires_in?: number }>()
        .catch(() => ({}) as { access_token?: string; expires_in?: number });
      if (!response.ok || !result.access_token) {
        throw new FirebaseCheckError(
          "app/invalid-credential",
          `Getting a Google access token failed with HTTP ${response.status}`,
        );
      }
      accessToken = {
        account: account.clientEmail,
        value: result.access_token,
        until: Date.now() + (result.expires_in ?? 3600) * 1000 - TOKEN_REFRESH_MARGIN_MS,
      };
      return result.access_token;
    })().finally(() => {
      if (accessTokenLoading === loading) accessTokenLoading = undefined;
    }),
  };
  accessTokenLoading = loading;
  return loading.value;
}

async function signJwt(header: object, payload: object, privateKeyPem: string): Promise<string> {
  if (signingKey?.pem !== privateKeyPem) {
    const key = crypto.subtle.importKey("pkcs8", pemBytes(privateKeyPem), RSA_SHA256, false, [
      "sign",
    ]);
    signingKey = { pem: privateKeyPem, key };
    key.catch(() => {
      if (signingKey?.key === key) signingKey = undefined;
    });
  }
  const input = `${base64UrlJson(header)}.${base64UrlJson(payload)}`;
  const signature = await crypto.subtle.sign(
    RSA_SHA256,
    await signingKey.key,
    new TextEncoder().encode(input),
  );
  return `${input}.${base64Url(new Uint8Array(signature))}`;
}

async function googleFetch(url: string, init: RequestInit = {}): Promise<Response> {
  try {
    return await fetch(url, { ...init, signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS) });
  } catch (error) {
    throw unavailable(
      `Request to Google failed: ${error instanceof Error ? error.message : String(error)}`,
    );
  }
}

/** The DER SubjectPublicKeyInfo inside an X.509 certificate (Certificate → TBSCertificate → seventh field). */
export function certificateSpki(der: Uint8Array): Uint8Array {
  const certificate = derElement(der, 0);
  const tbs = derElement(der, certificate.contentStart);
  let offset = tbs.contentStart;
  // version [0] is optional; then serialNumber, signature, issuer, validity, subject.
  if (der[offset] === 0xa0) offset = derElement(der, offset).end;
  for (let field = 0; field < 5; field += 1) offset = derElement(der, offset).end;
  const spki = derElement(der, offset);
  if (der[offset] !== 0x30 || spki.end > tbs.end) throw new Error("Malformed certificate");
  return der.subarray(offset, spki.end);
}

function derElement(der: Uint8Array, offset: number) {
  let length = der[offset + 1];
  let contentStart = offset + 2;
  if (length === undefined) throw new Error("Malformed certificate");
  if (length & 0x80) {
    const bytes = length & 0x7f;
    if (bytes < 1 || bytes > 4) throw new Error("Malformed certificate");
    length = 0;
    for (let index = 0; index < bytes; index += 1)
      length = length * 256 + (der[contentStart + index] ?? Number.NaN);
    contentStart += bytes;
  }
  const end = contentStart + length;
  if (!Number.isFinite(end) || end > der.length) throw new Error("Malformed certificate");
  return { contentStart, end };
}

function pemBytes(pem: string): Uint8Array {
  return base64Bytes(pem.replace(/-----(?:BEGIN|END)[^-]*-----/g, "").replace(/\s+/g, ""));
}

function base64Bytes(base64: string): Uint8Array {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);
  return bytes;
}

function base64UrlBytes(value: string): Uint8Array {
  const base64 = value.replace(/-/g, "+").replace(/_/g, "/");
  // atob rejects a lone trailing character; such a signature is invalid anyway.
  try {
    return base64Bytes(base64 + "=".repeat((4 - (base64.length % 4)) % 4));
  } catch {
    return new Uint8Array(0);
  }
}

function parseJson(part: string): unknown {
  try {
    return JSON.parse(new TextDecoder().decode(base64UrlBytes(part)));
  } catch {
    return undefined;
  }
}

function base64Url(bytes: Uint8Array): string {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function base64UrlJson(value: object): string {
  return base64Url(new TextEncoder().encode(JSON.stringify(value)));
}

function isObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}
