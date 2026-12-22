import { expect, it, vi } from "vitest";
import { UsersController } from "../src/users/users.controller.js";

function response(headers: Record<string, string> = {}) {
  const lower = Object.fromEntries(
    Object.entries(headers).map(([name, value]) => [name.toLowerCase(), value]),
  );
  return {
    locals: { requestId: "request-1" },
    req: { headers: lower, header: (name: string) => lower[name.toLowerCase()] },
    clearCookie: vi.fn(),
  };
}

it("删除账号要求输入 DELETE，网页会话同时清掉 Cookie，App 会话不动 Cookie", async () => {
  const deletions = { deleteAccount: vi.fn().mockResolvedValue({ deleted: true }) };
  const controller = new UsersController({} as never, deletions as never);
  const user = { id: "user-1" } as never;
  const web = response();
  await expect(
    controller.deleteAccount(user, { confirmation: "delete" }, web as never),
  ).rejects.toMatchObject({ status: 400, response: { code: "VALIDATION_FAILED" } });
  await expect(controller.deleteAccount(user, undefined, web as never)).rejects.toMatchObject({
    status: 400,
  });
  expect(deletions.deleteAccount).not.toHaveBeenCalled();
  expect(await controller.deleteAccount(user, { confirmation: "DELETE" }, web as never)).toEqual({
    deleted: true,
  });
  expect(deletions.deleteAccount).toHaveBeenCalledWith(user, "request-1");
  expect(web.clearCookie).toHaveBeenCalledOnce();
  const native = response({ "X-Massage-Note-Client": "ios/1.0.0" });
  await controller.deleteAccount(user, { confirmation: "DELETE" }, native as never);
  expect(native.clearCookie).not.toHaveBeenCalled();
});
