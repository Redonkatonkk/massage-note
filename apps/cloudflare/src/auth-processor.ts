import process from "node:process";
import { hashPassword, verifyPassword } from "../../api/src/auth/password-digest.ts";
import { ApiHttpError, apiError, apiResponse } from "./api-http.mts";
import { isFirebaseCredentialRejection } from "../../api/src/auth/firebase-errors.ts";
import {
  createCustomToken,
  createSessionCookie,
  deleteUser,
  revokeRefreshTokens,
  verifyIdToken,
  verifySessionCookie,
  type ServiceAccount,
} from "./firebase-auth.mts";

export const SESSION_AGE_SECONDS = 14 * 24 * 60 * 60;
/**
 * How long a verified session cookie is reused without asking Firebase again. Verification with the revocation check
 * is a network call to Google on every request, and one page load sends several requests at once. A logout clears the
 * entry in the shard that holds it; a revocation from elsewhere takes effect within this window. Account status is
 * still read from D1 on every request.
 */
export const SESSION_VERIFY_CACHE_MS = 60_000;
const SESSION_VERIFY_CACHE_LIMIT = 500;
const AUTH_SHARDS = 8;

export interface FirebaseIdentity {
  uid: string;
  phone?: string | undefined;
  authTime?: number;
  expiresAt?: number;
}

interface AuthProcessorEnv {
  FIREBASE_PROJECT_ID?: string;
  FIREBASE_CLIENT_EMAIL?: string;
  FIREBASE_PRIVATE_KEY?: string;
  FIREBASE_AUTH_EMULATOR_HOST?: string;
}

interface VerifiedSession {
  identity: Promise<FirebaseIdentity>;
  until: number;
}

/**
 * 401 only when Firebase refused the credential itself. A client signs out on that answer, and the iOS App renews its
 * session silently, so an outage must never look like one: it is a 503 and the session stays.
 */
function firebaseFailure(error: unknown, code: string, messageZh: string) {
  return isFirebaseCredentialRejection(error)
    ? new ApiHttpError(401, code, messageZh)
    : new ApiHttpError(503, "AUTH_UNAVAILABLE", "登录服务暂时不可用，请稍后重试");
}

export class AuthProcessor {
  private readonly env: AuthProcessorEnv;
  private readonly sessions = new Map<string, VerifiedSession>();

  constructor(_state: DurableObjectState, env: AuthProcessorEnv) {
    this.env = env;
  }

  private serviceAccount(): ServiceAccount {
    const {
      FIREBASE_PROJECT_ID: projectId,
      FIREBASE_CLIENT_EMAIL: clientEmail,
      FIREBASE_PRIVATE_KEY: key,
    } = this.env;
    // The Firebase Auth emulator accepts unsigned credentials; production sessions never use it.
    if (
      !projectId ||
      !clientEmail ||
      !key ||
      this.env.FIREBASE_AUTH_EMULATOR_HOST ||
      process.env.FIREBASE_AUTH_EMULATOR_HOST
    ) {
      throw new ApiHttpError(503, "FIREBASE_NOT_CONFIGURED", "手机登录尚未配置，请联系系统管理员");
    }
    return { projectId, clientEmail, privateKey: key.replace(/\\n/g, "\n") };
  }

  private verifiedSession(
    cookie: string,
    verify: () => Promise<FirebaseIdentity>,
  ): Promise<FirebaseIdentity> {
    const now = Date.now();
    const cached = this.sessions.get(cookie);
    if (cached && cached.until > now) return cached.identity;
    if (cached) this.sessions.delete(cookie);
    for (const [key, entry] of this.sessions) {
      if (this.sessions.size < SESSION_VERIFY_CACHE_LIMIT && entry.until > now) break;
      this.sessions.delete(key);
    }
    // Requests that arrive together share one Firebase call; a failure is never kept.
    const entry: VerifiedSession = { identity: verify(), until: now + SESSION_VERIFY_CACHE_MS };
    this.sessions.set(cookie, entry);
    entry.identity.then(
      (identity) => {
        if (identity.expiresAt) entry.until = Math.min(entry.until, identity.expiresAt * 1000);
      },
      () => {
        if (this.sessions.get(cookie) === entry) this.sessions.delete(cookie);
      },
    );
    return entry.identity;
  }

  async fetch(request: Request): Promise<Response> {
    try {
      const { pathname } = new URL(request.url);
      const { value, digest } = await request.json<{ value: string; digest?: string }>();
      if (pathname === "/hash") return apiResponse({ digest: await hashPassword(value) }, 200);
      if (pathname === "/compare")
        return apiResponse({ valid: await verifyPassword(value, digest ?? "") }, 200);
      if (
        pathname !== "/verify-session" &&
        pathname !== "/revoke" &&
        pathname !== "/create-session" &&
        pathname !== "/custom-token" &&
        pathname !== "/delete-user"
      ) {
        throw new ApiHttpError(404, "HTTP_404", "没有找到请求的内容");
      }
      // WebCrypto (firebase-auth.mts) instead of the Firebase Admin SDK, whose loading alone took more than the Workers
      // Free plan's 10 ms of CPU on a fresh isolate.
      const account = this.serviceAccount();
      if (pathname === "/create-session") {
        try {
          const claims = await verifyIdToken(value, account);
          const cookie = await createSessionCookie(value, SESSION_AGE_SECONDS * 1000, account);
          return apiResponse(
            { cookie, identity: { uid: claims.uid, phone: claims.phone_number } },
            200,
          );
        } catch (error) {
          throw firebaseFailure(error, "INVALID_FIREBASE_TOKEN", "验证码登录已失效，请重新登录");
        }
      }
      if (pathname === "/custom-token") {
        try {
          return apiResponse({ customToken: await createCustomToken(value, account) }, 200);
        } catch {
          throw new ApiHttpError(
            503,
            "PASSWORD_LOGIN_UNAVAILABLE",
            "密码登录暂时不可用，请改用验证码登录",
          );
        }
      }
      if (pathname === "/delete-user") {
        // `value` is the Firebase uid of an account `DELETE /me` already removed from D1. Revoke first so an old session
        // stops even if the deletion fails; the deletion is still attempted when the revocation fails.
        const revoked = await revokeRefreshTokens(value, account).then(
          () => true,
          () => false,
        );
        try {
          await deleteUser(value, account);
        } catch {
          throw new ApiHttpError(503, "FIREBASE_USER_DELETE_FAILED", "登录账号暂时无法删除");
        }
        return apiResponse({ deleted: true, revoked }, 200);
      }
      const verify = async (): Promise<FirebaseIdentity> => {
        const claims = await verifySessionCookie(value, account).catch((error: unknown) => {
          throw firebaseFailure(error, "INVALID_SESSION", "登录已过期，请重新登录");
        });
        return {
          uid: claims.uid,
          phone: claims.phone_number,
          authTime: claims.auth_time,
          expiresAt: claims.exp,
        };
      };
      if (pathname === "/revoke") {
        this.sessions.delete(value);
        const identity = await verify();
        await revokeRefreshTokens(identity.uid, account);
        // A verification that started before the revocation must not stay cached after it.
        this.sessions.delete(value);
        return apiResponse(identity, 200);
      }
      return apiResponse(await this.verifiedSession(value, verify), 200);
    } catch (error) {
      return apiError(error, "auth-processor");
    }
  }
}

export async function processAuth<T>(
  namespace: DurableObjectNamespace | undefined,
  operation: string,
  value: string,
  digest?: string,
): Promise<T> {
  if (!namespace)
    throw new ApiHttpError(503, "FIREBASE_NOT_CONFIGURED", "手机登录尚未配置，请联系系统管理员");
  // Keep cert and service-account caches warm across requests without placing
  // every password calculation in one Durable Object. A session always reaches
  // the same shard, so its verification cache is shared by a page's parallel
  // requests and cleared there on logout. Names carry no user data.
  const shard =
    operation === "verify-session" || operation === "revoke"
      ? sessionShard(value)
      : crypto.getRandomValues(new Uint8Array(1))[0]! % AUTH_SHARDS;
  const response = await namespace
    .getByName(`auth-${shard}`)
    .fetch(`https://auth.internal/${operation}`, {
      method: "POST",
      body: JSON.stringify({ value, ...(digest && { digest }) }),
    });
  if (response.ok) return response.json<T>();
  const error = await response.json<{ code: string; messageZh: string }>();
  throw new ApiHttpError(response.status, error.code, error.messageZh);
}

function sessionShard(cookie: string): number {
  let hash = 2166136261;
  for (let index = 0; index < cookie.length; index++)
    hash = Math.imul(hash ^ cookie.charCodeAt(index), 16777619);
  return (hash >>> 0) % AUTH_SHARDS;
}
