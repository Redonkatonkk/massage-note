import process from "node:process";
import { hashPassword, verifyPassword } from "../../api/src/auth/password-digest.ts";
import { ApiHttpError, apiError, apiResponse } from "./api-http.mts";
import { isFirebaseCredentialRejection } from "../../api/src/auth/firebase-errors.ts";

export const SESSION_AGE_SECONDS = 14 * 24 * 60 * 60;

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

export class AuthProcessor {
  private readonly env: AuthProcessorEnv;

  constructor(_state: DurableObjectState, env: AuthProcessorEnv) {
    this.env = env;
  }

  private async admin() {
    const { FIREBASE_PROJECT_ID: projectId, FIREBASE_CLIENT_EMAIL: clientEmail, FIREBASE_PRIVATE_KEY: key } = this.env;
    // The Firebase Admin SDK lets its emulator accept unsigned credentials.
    // This class is used for production sessions and never enables that mode.
    if (!projectId || !clientEmail || !key || this.env.FIREBASE_AUTH_EMULATOR_HOST || process.env.FIREBASE_AUTH_EMULATOR_HOST) {
      throw new ApiHttpError(503, "FIREBASE_NOT_CONFIGURED", "手机登录尚未配置，请联系系统管理员");
    }
    const { serviceAccountAuth } = await import("../../api/src/auth/firebase-credential.ts");
    return serviceAccountAuth({ projectId, clientEmail, privateKey: key.replace(/\\n/g, "\n") }, "massage-note-worker-auth");
  }

  async fetch(request: Request): Promise<Response> {
    try {
      const { pathname } = new URL(request.url);
      const { value, digest } = await request.json<{ value: string; digest?: string }>();
      if (pathname === "/hash") return apiResponse({ digest: await hashPassword(value) }, 200);
      if (pathname === "/compare") return apiResponse({ valid: await verifyPassword(value, digest ?? "") }, 200);
      const auth = await this.admin();
      if (pathname === "/create-session") {
        try {
          const claims = await auth.verifyIdToken(value, true);
          const cookie = await auth.createSessionCookie(value, { expiresIn: SESSION_AGE_SECONDS * 1000 });
          return apiResponse({ cookie, identity: { uid: claims.uid, phone: claims.phone_number } }, 200);
        } catch {
          throw new ApiHttpError(401, "INVALID_FIREBASE_TOKEN", "验证码登录已失效，请重新登录");
        }
      }
      if (pathname === "/custom-token") {
        try { return apiResponse({ customToken: await auth.createCustomToken(value) }, 200); }
        catch { throw new ApiHttpError(503, "PASSWORD_LOGIN_UNAVAILABLE", "密码登录暂时不可用，请改用验证码登录"); }
      }
      if (pathname === "/verify-session" || pathname === "/revoke") {
        const claims = await auth.verifySessionCookie(value, true).catch((error: unknown) => {
          if (isFirebaseCredentialRejection(error)) throw new ApiHttpError(401, "INVALID_SESSION", "登录已过期，请重新登录");
          throw new ApiHttpError(503, "AUTH_UNAVAILABLE", "登录服务暂时不可用，请稍后重试");
        });
        if (pathname === "/revoke") await auth.revokeRefreshTokens(claims.uid);
        return apiResponse({ uid: claims.uid, phone: claims.phone_number, authTime: claims.auth_time, expiresAt: claims.exp }, 200);
      }
      throw new ApiHttpError(404, "HTTP_404", "没有找到请求的内容");
    } catch (error) {
      return apiError(error, "auth-processor");
    }
  }
}

export async function processAuth<T>(namespace: DurableObjectNamespace | undefined, operation: string, value: string, digest?: string): Promise<T> {
  if (!namespace) throw new ApiHttpError(503, "FIREBASE_NOT_CONFIGURED", "手机登录尚未配置，请联系系统管理员");
  // Keep cert and service-account caches warm across requests without placing
  // every password calculation in one Durable Object. Names carry no user data.
  const shard = crypto.getRandomValues(new Uint8Array(1))[0]! % 8;
  const response = await namespace.getByName(`auth-${shard}`).fetch(`https://auth.internal/${operation}`, {
    method: "POST",
    body: JSON.stringify({ value, ...(digest && { digest }) }),
  });
  if (response.ok) return response.json<T>();
  const error = await response.json<{ code: string; messageZh: string }>();
  throw new ApiHttpError(response.status, error.code, error.messageZh);
}
