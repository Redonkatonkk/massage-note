import { expect, it, vi } from "vitest";
import { AuthController } from "../src/auth/auth.controller.js";

it("空登录请求返回校验错误", async () => {
  const controller = new AuthController({} as never, {} as never);
  expect(() => controller.accountStatus(null as never)).toThrow();
  await expect(controller.passwordLogin(null as never)).rejects.toMatchObject({ status: 400 });
  await expect(
    controller.createSession(null as never, {} as never, {} as never),
  ).rejects.toMatchObject({ status: 400 });
});

it.each(["password123", 1, true])("首次密码设置拒绝非对象输入 %s", async (passwordSetup) => {
  const firebase = {
    createSession: vi.fn().mockResolvedValue({ decodedToken: { phone_number: "+13105551234" } }),
  };
  const identities = {
    accountStatus: vi.fn().mockResolvedValue({ exists: true, hasPassword: false }),
    syncFromFirebase: vi.fn().mockResolvedValue({ id: "user" }),
  };
  const controller = new AuthController(firebase as never, identities as never);
  await expect(
    controller.createSession(
      { idToken: "token", csrfToken: "csrf", passwordSetup },
      { headers: { cookie: "massage_csrf=csrf" } } as never,
      {} as never,
    ),
  ).rejects.toMatchObject({ response: { code: "PASSWORD_SETUP_REQUIRED" }, status: 400 });
});

const nativeRequest = (headers: Record<string, string> = {}) => {
  const lower = Object.fromEntries(
    Object.entries({ "X-Massage-Note-Client": "ios/1.0.0", ...headers }).map(([name, value]) => [
      name.toLowerCase(),
      value,
    ]),
  );
  return { headers: lower, header: (name: string) => lower[name.toLowerCase()] } as never;
};

it("App 会话只接受原生请求，返回会话字符串且不设置 Cookie", async () => {
  const firebase = {
    createSession: vi.fn().mockResolvedValue({
      cookie: "firebase-session",
      decodedToken: { uid: "uid-1", phone_number: "+13105551234" },
      expiresInMs: 1_209_600_000,
    }),
  };
  const identities = {
    accountStatus: vi.fn().mockResolvedValue({ exists: true, hasPassword: true }),
    syncFromFirebase: vi.fn().mockResolvedValue({ id: "user" }),
  };
  const controller = new AuthController(firebase as never, identities as never);
  await expect(
    controller.createAppSession({ idToken: "token" }, {
      headers: {},
      header: () => undefined,
    } as never),
  ).rejects.toMatchObject({
    status: 400,
    response: { code: "APP_CLIENT_REQUIRED", messageZh: "此接口仅供 App 使用" },
  });
  await expect(
    controller.createAppSession(
      { idToken: "token" },
      nativeRequest({ "X-Massage-Note-Client": "android/1.0.0" }),
    ),
  ).rejects.toMatchObject({ response: { code: "APP_CLIENT_REQUIRED" } });
  await expect(controller.createAppSession({}, nativeRequest())).rejects.toMatchObject({
    response: { code: "INVALID_SESSION_REQUEST" },
  });
  const before = Date.now();
  const session = await controller.createAppSession({ idToken: "token" }, nativeRequest());
  expect(session).toMatchObject({
    authenticated: true,
    uid: "uid-1",
    sessionToken: "firebase-session",
  });
  expect(Date.parse(session.expiresAt) - before).toBeGreaterThanOrEqual(1_209_600_000 - 1_000);
  expect(identities.syncFromFirebase).toHaveBeenCalledOnce();
});

it("App 本地测试登录与 dev-session 的启用条件相同", async () => {
  const session = {
    cookie: "dev.payload.signature",
    decodedToken: { uid: "dev-1", phone_number: "+13105551234" },
    expiresInMs: 1_209_600_000,
  };
  const identities = { syncFromFirebase: vi.fn().mockResolvedValue({ id: "user" }) };
  const disabled = new AuthController(
    { developmentAuthEnabled: () => false } as never,
    identities as never,
  );
  await expect(
    disabled.createAppDevelopmentSession({ phoneE164: "+13105551234" }, nativeRequest()),
  ).rejects.toMatchObject({ status: 404, response: { code: "DEV_AUTH_DISABLED" } });
  await expect(
    disabled.createAppDevelopmentSession({ phoneE164: "123" }, nativeRequest()),
  ).rejects.toMatchObject({ status: 400, response: { code: "INVALID_PHONE_NUMBER" } });
  const enabled = new AuthController(
    { developmentAuthEnabled: () => true, createDevelopmentSession: () => session } as never,
    identities as never,
  );
  await expect(
    enabled.createAppDevelopmentSession({ phoneE164: "+13105551234" }, {
      headers: {},
      header: () => undefined,
    } as never),
  ).rejects.toMatchObject({ response: { code: "APP_CLIENT_REQUIRED" } });
  expect(
    await enabled.createAppDevelopmentSession({ phoneE164: "+13105551234" }, nativeRequest()),
  ).toMatchObject({
    authenticated: true,
    developmentOnly: true,
    sessionToken: "dev.payload.signature",
    expiresAt: expect.any(String),
  });
});
