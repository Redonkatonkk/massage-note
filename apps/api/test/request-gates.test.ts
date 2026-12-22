import type { NextFunction, Request, Response } from "express";
import { describe, expect, it, vi } from "vitest";
import { UnauthorizedException } from "@nestjs/common";
import { clientUpgradeRequired, parseNativeClient } from "../src/auth/native-client.js";
import { SessionAuthGuard } from "../src/auth/session-auth.guard.js";
import {
  clientVersionGate,
  originGate,
  requestSessionCredential,
} from "../src/common/request-gates.js";

const webOrigin = "https://web.test";

function request(method: string, path: string, headers: Record<string, string> = {}) {
  const lower = Object.fromEntries(
    Object.entries(headers).map(([name, value]) => [name.toLowerCase(), value]),
  );
  return {
    method,
    path,
    headers: lower,
    header: (name: string) => lower[name.toLowerCase()],
  } as unknown as Request;
}

function run(
  gate: (request: Request, response: Response, next: NextFunction) => void,
  input: Request,
) {
  const result: { next: boolean; status?: number; body?: unknown } = { next: false };
  const response = {
    locals: { requestId: "request-1" },
    status(code: number) {
      result.status = code;
      return this;
    },
    json(body: unknown) {
      result.body = body;
      return this;
    },
  } as unknown as Response;
  gate(input, response, () => {
    result.next = true;
  });
  return result;
}

describe("原生 App 请求识别", () => {
  it.each([
    ["ios/1.0.0", true],
    ["ios/12.3.4567", true],
    ["ios/abc", false],
    ["android/1.0.0", false],
    ["ios/1.0", false],
    ["iOS/1.0.0", false],
    ["ios/12345.0.0", false],
    [" ios/1.0.0", false],
  ])("%s 是否为原生请求：%s", (header, native) => {
    expect(Boolean(parseNativeClient(header))).toBe(native);
  });

  it("原生请求只从 Authorization 读会话，网页请求只从 Cookie 读会话", () => {
    const cookie = "massage_session=web-session";
    expect(
      requestSessionCredential(
        request("GET", "/api/v1/me", { "X-Massage-Note-Client": "ios/1.0.0", Cookie: cookie }),
        "massage_session",
      ),
    ).toBeUndefined();
    expect(
      requestSessionCredential(
        request("GET", "/api/v1/me", {
          "X-Massage-Note-Client": "ios/1.0.0",
          Authorization: "Bearer app-session",
          Cookie: cookie,
        }),
        "massage_session",
      ),
    ).toBe("app-session");
    expect(
      requestSessionCredential(
        request("GET", "/api/v1/me", { Authorization: "Bearer app-session" }),
        "massage_session",
      ),
    ).toBeUndefined();
    expect(
      requestSessionCredential(
        request("GET", "/api/v1/me", { Authorization: "Bearer app-session", Cookie: cookie }),
        "massage_session",
      ),
    ).toBe("web-session");
    expect(
      requestSessionCredential(
        request("GET", "/api/v1/me", {
          "X-Massage-Note-Client": "ios/abc",
          Authorization: "Bearer app-session",
        }),
        "massage_session",
      ),
    ).toBeUndefined();
  });
});

describe("来源检查", () => {
  const gate = originGate(webOrigin);

  it("原生写请求不带 Origin 可以通过，网页写请求不带 Origin 仍然 403", () => {
    expect(
      run(gate, request("DELETE", "/api/v1/me", { "X-Massage-Note-Client": "ios/1.0.0" })),
    ).toMatchObject({ next: true });
    expect(run(gate, request("DELETE", "/api/v1/me"))).toMatchObject({
      next: false,
      status: 403,
      body: { code: "CSRF_ORIGIN_REJECTED" },
    });
    expect(
      run(gate, request("DELETE", "/api/v1/me", { "X-Massage-Note-Client": "android/1.0.0" })),
    ).toMatchObject({ status: 403 });
    expect(run(gate, request("DELETE", "/api/v1/me", { Origin: webOrigin }))).toMatchObject({
      next: true,
    });
    expect(run(gate, request("GET", "/api/v1/me"))).toMatchObject({ next: true });
  });
});

describe("最低 App 版本", () => {
  const gate = (minimum: string | undefined) => clientVersionGate(() => minimum);

  it.each([
    ["ios/1.1.9", "1.2.0", 426],
    ["ios/1.2.0", "1.2.0", undefined],
    ["ios/1.10.0", "1.2.0", undefined],
    ["ios/0.0.1", undefined, undefined],
    [undefined, "9.0.0", undefined],
  ])("%s 对门槛 %s 的结果为 %s", (client, minimum, status) => {
    const result = run(
      gate(minimum),
      request("GET", "/api/v1/me", client ? { "X-Massage-Note-Client": client } : {}),
    );
    expect(result.status).toBe(status);
    expect(result.next).toBe(status === undefined);
    if (status)
      expect(result.body).toEqual({
        code: "CLIENT_UPGRADE_REQUIRED",
        messageZh: "当前 App 版本过旧，请更新后继续使用",
        requestId: "request-1",
      });
  });

  it("门槛格式不正确时不做检查", () => {
    expect(clientUpgradeRequired({ platform: "ios", version: "0.0.1" }, "latest")).toBe(false);
  });
});

describe("会话守卫", () => {
  const guard = (verifySession = vi.fn().mockResolvedValue({ uid: "uid-1" })) => ({
    verifySession,
    guard: new SessionAuthGuard(
      { verifySession } as never,
      { findActiveByFirebaseUid: vi.fn().mockResolvedValue({ id: "user-1" }) } as never,
    ),
  });
  const context = (headers: Record<string, string>) =>
    ({
      switchToHttp: () => ({ getRequest: () => request("GET", "/api/v1/me", headers) }),
    }) as never;

  it("原生请求带网页 Cookie 但没有 Authorization 返回 SESSION_REQUIRED", async () => {
    const { guard: target } = guard();
    await expect(
      target.canActivate(
        context({ "X-Massage-Note-Client": "ios/1.0.0", Cookie: "massage_session=web" }),
      ),
    ).rejects.toMatchObject({ response: { code: "SESSION_REQUIRED" } });
  });

  it("网页请求带 Authorization 但没有 Cookie 返回 SESSION_REQUIRED", async () => {
    const { guard: target } = guard();
    await expect(
      target.canActivate(context({ Authorization: "Bearer app-session" })),
    ).rejects.toBeInstanceOf(UnauthorizedException);
  });

  it("原生请求用 Authorization 里的会话", async () => {
    const { guard: target, verifySession } = guard();
    await expect(
      target.canActivate(
        context({ "X-Massage-Note-Client": "ios/1.0.0", Authorization: "Bearer app-session" }),
      ),
    ).resolves.toBe(true);
    expect(verifySession).toHaveBeenCalledWith("app-session");
  });
});
