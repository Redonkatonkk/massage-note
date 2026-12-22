import { timingSafeEqual } from "node:crypto";
import { parseCookieHeader } from "../../api/src/auth/cookie.ts";
import { appClientRequiredError } from "../../api/src/auth/native-client.ts";
import { ApiHttpError, apiResponse, nativeClient, readForm, type ApiContext } from "./api-http.mts";
import { processAuth, SESSION_AGE_SECONDS, type FirebaseIdentity } from "./auth-processor.ts";
import {
  accountDisabled,
  comparePassword,
  password,
  phone,
  sessionCookie,
  synchronizeIdentity,
  userByPhone,
} from "./identity-d1.mts";

const csrfCookieName = "massage_csrf";

export function issueCsrf() {
  const value = crypto.getRandomValues(new Uint8Array(32));
  const csrfToken = btoa(String.fromCharCode(...value))
    .replaceAll("+", "-")
    .replaceAll("/", "_")
    .replace(/=+$/, "");
  const expires = new Date(Date.now() + 600_000).toUTCString();
  const cookie = `${csrfCookieName}=${csrfToken}; Max-Age=600; Path=/; Expires=${expires}; Secure; SameSite=Lax`;
  return apiResponse({ csrfToken }, 200, { "Set-Cookie": cookie });
}

export async function accountStatus({ request, database }: ApiContext) {
  const phoneE164 = phone((await readForm(request)).phoneE164);
  const row = await database
    .prepare(
      `
    SELECT CASE WHEN password_hash IS NOT NULL AND password_hash <> '' THEN 1 ELSE 0 END AS hasPassword
    FROM users WHERE phone_e164 = ?
  `,
    )
    .bind(phoneE164)
    .first<{ hasPassword: number }>();
  return apiResponse({ exists: row !== null, hasPassword: Boolean(row?.hasPassword) }, 201);
}

export async function passwordLogin(context: ApiContext) {
  const body = await readForm(context.request);
  const phoneE164 = phone(body.phoneE164);
  const value = password(body.password);
  const user = await userByPhone(context.database, phoneE164);
  if (!user?.passwordHash || !(await comparePassword(context, value, user.passwordHash))) {
    throw new ApiHttpError(401, "INVALID_PHONE_OR_PASSWORD", "手机号码或密码不正确");
  }
  if (user.status === "DISABLED") accountDisabled();
  return apiResponse(
    await processAuth<{ customToken: string }>(
      context.authProcessor,
      "custom-token",
      user.firebaseUid,
    ),
    201,
  );
}

/** The part `POST /auth/session` and `POST /auth/app-session` share: the Firebase session string and the synchronized account. */
async function openSession(context: ApiContext, body: Record<string, unknown>, idToken: string) {
  const session = await processAuth<{ cookie: string; identity: FirebaseIdentity }>(
    context.authProcessor,
    "create-session",
    idToken,
  );
  await synchronizeIdentity(context, session.identity, body);
  return { session, expiresAt: new Date(Date.now() + SESSION_AGE_SECONDS * 1000) };
}

export async function createSession(context: ApiContext) {
  const body = await readForm(context.request);
  if (typeof body.idToken !== "string" || typeof body.csrfToken !== "string") {
    throw new ApiHttpError(400, "INVALID_SESSION_REQUEST", "登录请求不完整，请重试");
  }
  const cookieCsrf = parseCookieHeader(context.request.headers.get("Cookie") ?? undefined).get(
    csrfCookieName,
  );
  const encoder = new TextEncoder();
  const left = encoder.encode(cookieCsrf ?? "");
  const right = encoder.encode(body.csrfToken);
  if (!cookieCsrf || left.length !== right.length || !timingSafeEqual(left, right)) {
    throw new ApiHttpError(400, "CSRF_MISMATCH", "登录页面已过期，请刷新后重试");
  }
  const { session, expiresAt } = await openSession(context, body, body.idToken);
  const expires = expiresAt.toUTCString();
  const cookie = `${context.sessionCookieName}=${encodeURIComponent(session.cookie)}; Max-Age=${SESSION_AGE_SECONDS}; Path=/; Expires=${expires}; Secure; HttpOnly; SameSite=Lax`;
  const headers = new Headers({ "Set-Cookie": cookie });
  headers.append(
    "Set-Cookie",
    `${csrfCookieName}=; Path=/; Expires=Thu, 01 Jan 1970 00:00:00 GMT; Secure; SameSite=Lax`,
  );
  return apiResponse({ authenticated: true, uid: session.identity.uid }, 201, headers);
}

/**
 * `POST /auth/app-session`: the native App's login. The same Firebase session as `POST /auth/session`, returned in the
 * body for the App to send as `Authorization: Bearer`; no CSRF token (no cookie is read) and no cookie is set.
 */
export async function createAppSession(context: ApiContext) {
  if (!nativeClient(context.request)) {
    throw new ApiHttpError(
      appClientRequiredError.status,
      appClientRequiredError.code,
      appClientRequiredError.messageZh,
    );
  }
  const body = await readForm(context.request);
  if (typeof body.idToken !== "string")
    throw new ApiHttpError(400, "INVALID_SESSION_REQUEST", "登录请求不完整，请重试");
  const { session, expiresAt } = await openSession(context, body, body.idToken);
  return apiResponse(
    {
      authenticated: true,
      uid: session.identity.uid,
      sessionToken: session.cookie,
      expiresAt: expiresAt.toISOString(),
    },
    201,
  );
}

export async function developmentSession({ request }: ApiContext): Promise<never> {
  phone((await readForm(request)).phoneE164);
  throw new ApiHttpError(404, "DEV_AUTH_DISABLED", "本地测试登录未启用");
}

export function clearSession({ sessionCookieName }: ApiContext) {
  const cookie = `${sessionCookieName}=; Path=/; Expires=Thu, 01 Jan 1970 00:00:00 GMT; Secure; HttpOnly; SameSite=Lax`;
  return apiResponse({ authenticated: false }, 200, { "Set-Cookie": cookie });
}

export async function revokeSessions(context: ApiContext) {
  const cookie = sessionCookie(context);
  if (cookie) {
    const identity = await processAuth<FirebaseIdentity>(context.authProcessor, "revoke", cookie);
    if (context.realtime) {
      const [, stores] = await context.database.batch<{ store_id: string }>([
        context.database
          .prepare(
            `INSERT INTO realtime_user_revocations (user_id, revoked_at_seconds)
          SELECT id, ? FROM users WHERE firebase_uid = ?
          ON CONFLICT (user_id) DO UPDATE SET revoked_at_seconds = MAX(revoked_at_seconds, excluded.revoked_at_seconds)`,
          )
          .bind(Math.floor(Date.now() / 1000), identity.uid),
        context.database
          .prepare(
            `SELECT m.store_id FROM store_memberships m JOIN users u ON u.id = m.user_id
          WHERE u.firebase_uid = ? AND m.status = 'ACTIVE' AND m.deleted_at IS NULL`,
          )
          .bind(identity.uid),
      ]);
      for (const store of stores!.results) context.notifyStore?.(store.store_id);
    }
  }
  return clearSession(context);
}
