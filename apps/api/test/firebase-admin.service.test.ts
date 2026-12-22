import {
  NotFoundException,
  ServiceUnavailableException,
  UnauthorizedException,
} from "@nestjs/common";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FirebaseAdminService } from "../src/auth/firebase-admin.service.js";

const firebase = vi.hoisted(() => ({
  verifyIdToken: vi.fn(),
  createSessionCookie: vi.fn(),
  verifySessionCookie: vi.fn(),
}));
vi.mock("firebase-admin/app", () => ({
  applicationDefault: vi.fn(),
  cert: vi.fn(),
  getApps: () => [{}],
  initializeApp: vi.fn(),
}));
vi.mock("firebase-admin/auth", () => ({ getAuth: () => firebase }));

const originalNodeEnv = process.env.NODE_ENV;
const originalEnabled = process.env.DEV_AUTH_ENABLED;
const originalSecret = process.env.DEV_AUTH_SECRET;

function restore(name: string, value: string | undefined) {
  if (value === undefined) delete process.env[name];
  else process.env[name] = value;
}

describe("本地开发登录", () => {
  beforeEach(() => {
    process.env.NODE_ENV = "development";
    process.env.DEV_AUTH_ENABLED = "true";
    process.env.DEV_AUTH_SECRET = "unit-test-development-secret-at-least-32-characters";
  });

  afterEach(() => {
    restore("NODE_ENV", originalNodeEnv);
    restore("DEV_AUTH_ENABLED", originalEnabled);
    restore("DEV_AUTH_SECRET", originalSecret);
  });

  it("签发并校验带签名和过期时间的本地会话", async () => {
    const service = new FirebaseAdminService();
    const created = service.createDevelopmentSession("+14701234567");
    const verified = await service.verifySession(created.cookie);
    expect(verified.phone_number).toBe("+14701234567");
    expect(verified.uid).toMatch(/^dev-/);
  });

  it("拒绝被篡改的本地会话", async () => {
    const service = new FirebaseAdminService();
    const created = service.createDevelopmentSession("+14701234567");
    await expect(service.verifySession(`${created.cookie.slice(0, -1)}x`)).rejects.toBeInstanceOf(
      UnauthorizedException,
    );
  });

  it("生产环境始终禁用本地登录", () => {
    process.env.NODE_ENV = "production";
    const service = new FirebaseAdminService();
    expect(() => service.createDevelopmentSession("+14701234567")).toThrow(NotFoundException);
  });
});

describe("Firebase 会话", () => {
  const service = new FirebaseAdminService();
  const failure = (code: string) => Object.assign(new Error(code), { code });

  beforeEach(() => {
    firebase.verifyIdToken.mockReset().mockResolvedValue({ uid: "user-1" });
    firebase.createSessionCookie.mockReset().mockResolvedValue("session");
    firebase.verifySessionCookie.mockReset().mockResolvedValue({ uid: "user-1" });
  });

  it("用 ID 令牌换取会话", async () => {
    await expect(service.createSession("token")).resolves.toMatchObject({
      cookie: "session",
      decodedToken: { uid: "user-1" },
    });
  });

  // iOS App 静默续期时收到 401 会退出登录，所以只有凭证本身被拒绝才能回答 401。
  it.each(["app/network-error", "app/invalid-credential", "auth/internal-error"])(
    "Firebase 故障（%s）回答 503，不当作登录失效",
    async (code) => {
      const unavailable = { status: 503, response: { code: "AUTH_UNAVAILABLE" } };
      firebase.verifyIdToken.mockRejectedValueOnce(failure(code));
      await expect(service.createSession("token")).rejects.toMatchObject(unavailable);
      firebase.createSessionCookie.mockRejectedValueOnce(failure(code));
      await expect(service.createSession("token")).rejects.toMatchObject(unavailable);
      firebase.verifySessionCookie.mockRejectedValueOnce(failure(code));
      await expect(service.verifySession("session")).rejects.toBeInstanceOf(
        ServiceUnavailableException,
      );
    },
  );

  it.each([
    "auth/id-token-expired",
    "auth/id-token-revoked",
    "auth/invalid-id-token",
    "auth/user-disabled",
    "auth/argument-error",
  ])("凭证被拒绝（%s）回答 401", async (code) => {
    firebase.verifyIdToken.mockRejectedValueOnce(failure(code));
    await expect(service.createSession("token")).rejects.toMatchObject({
      status: 401,
      response: { code: "INVALID_FIREBASE_TOKEN" },
    });
    firebase.verifySessionCookie.mockRejectedValueOnce(failure(code));
    await expect(service.verifySession("session")).rejects.toMatchObject({
      status: 401,
      response: { code: "INVALID_SESSION" },
    });
  });
});
