import { generateKeyPairSync, sign } from "node:crypto";
import { Agent } from "node:http";
import type { Duplex } from "node:stream";
import { cert, deleteApp, initializeApp } from "firebase-admin/app";
import { getAuth } from "firebase-admin/auth";
import { afterAll, describe, expect, it } from "vitest";
import { isFirebaseCredentialRejection } from "../src/auth/firebase-errors.js";

/** Every request of the SDK fails as without a network. */
class OfflineAgent extends Agent {
  override createConnection(): Duplex {
    throw Object.assign(new Error("offline"), { code: "ENOTFOUND" });
  }
}

const { privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
const app = initializeApp(
  {
    projectId: "fixture",
    httpAgent: new OfflineAgent(),
    credential: cert({
      projectId: "fixture",
      clientEmail: "fixture@fixture.test",
      privateKey: privateKey.export({ type: "pkcs8", format: "pem" }) as string,
    }),
  },
  "offline",
);
afterAll(() => deleteApp(app));

function token(issuer: string, claims: object = {}) {
  const now = Math.floor(Date.now() / 1000);
  const part = (value: object) => Buffer.from(JSON.stringify(value)).toString("base64url");
  const body = `${part({ alg: "RS256", kid: "key-1", typ: "JWT" })}.${part({
    aud: "fixture",
    iss: `${issuer}/fixture`,
    sub: "user-1",
    iat: now,
    exp: now + 3600,
    auth_time: now,
    ...claims,
  })}`;
  return `${body}.${sign("RSA-SHA256", Buffer.from(body), privateKey).toString("base64url")}`;
}

describe("Firebase 故障与凭证被拒绝的区分（真实 SDK，断网）", () => {
  const auth = getAuth(app);
  const failure = (work: Promise<unknown>) =>
    work.then(
      () => {
        throw new Error("应当失败");
      },
      (error: { code?: string }) => error,
    );

  it("下载不到 Google 公钥是故障，尽管 SDK 报的是 auth/argument-error", async () => {
    for (const error of [
      await failure(auth.verifyIdToken(token("https://securetoken.google.com"), true)),
      await failure(auth.verifySessionCookie(token("https://session.firebase.google.com"), true)),
    ]) {
      expect(error.code).toBe("auth/argument-error");
      expect(isFirebaseCredentialRejection(error)).toBe(false);
    }
  });

  it("换取会话时连不上 Google 是故障", async () => {
    expect(
      isFirebaseCredentialRejection(
        await failure(
          auth.createSessionCookie(token("https://securetoken.google.com"), { expiresIn: 600_000 }),
        ),
      ),
    ).toBe(false);
  });

  it("格式或签发方不对的令牌不用联网就被拒绝", async () => {
    for (const value of [
      "not-a-token",
      token("https://securetoken.google.com", { aud: "another" }),
      token("https://example.test"),
    ]) {
      expect(isFirebaseCredentialRejection(await failure(auth.verifyIdToken(value, true)))).toBe(
        true,
      );
    }
  });

  it("Google 拒绝服务而不是拒绝凭证时，不当作登录失效", () => {
    for (const code of [
      "auth/internal-error",
      "auth/quota-exceeded",
      "auth/insufficient-permission",
      "auth/project-not-found",
      "app/network-error",
    ]) {
      expect(isFirebaseCredentialRejection(Object.assign(new Error(code), { code }))).toBe(false);
    }
    expect(isFirebaseCredentialRejection(null)).toBe(false);
  });
});
