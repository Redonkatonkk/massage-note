import { afterEach, describe, expect, it, vi } from "vitest";
import {
  AuthProcessor,
  SESSION_VERIFY_CACHE_MS,
  type FirebaseIdentity,
} from "../src/auth-processor.ts";

type Cache = {
  verifiedSession(
    cookie: string,
    verify: () => Promise<FirebaseIdentity>,
  ): Promise<FirebaseIdentity>;
};
const processor = () => new AuthProcessor({} as DurableObjectState, {}) as unknown as Cache;

afterEach(() => {
  vi.useRealTimers();
});

describe("auth processor session verification cache", () => {
  it("shares one Firebase verification among requests that arrive together and reuses it until the window ends", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    const cache = processor();
    const verify = vi.fn(async () => ({
      uid: "user",
      expiresAt: Math.floor(Date.now() / 1000) + 3_600,
    }));
    await Promise.all([
      cache.verifiedSession("cookie", verify),
      cache.verifiedSession("cookie", verify),
      cache.verifiedSession("cookie", verify),
    ]);
    expect(verify).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(SESSION_VERIFY_CACHE_MS - 1);
    await cache.verifiedSession("cookie", verify);
    expect(verify).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(1);
    await cache.verifiedSession("cookie", verify);
    expect(verify).toHaveBeenCalledTimes(2);
    await cache.verifiedSession("another-cookie", verify);
    expect(verify).toHaveBeenCalledTimes(3);
  });

  it("never keeps a rejected session or one past its own expiry", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    const cache = processor();
    const rejected = vi.fn(async (): Promise<FirebaseIdentity> => {
      throw new Error("INVALID_SESSION");
    });
    await expect(cache.verifiedSession("cookie", rejected)).rejects.toThrow("INVALID_SESSION");
    await expect(cache.verifiedSession("cookie", rejected)).rejects.toThrow("INVALID_SESSION");
    expect(rejected).toHaveBeenCalledTimes(2);
    const expiring = vi.fn(async () => ({
      uid: "user",
      expiresAt: Math.floor(Date.now() / 1000) + 5,
    }));
    await cache.verifiedSession("short", expiring);
    vi.advanceTimersByTime(5_000);
    await cache.verifiedSession("short", expiring);
    expect(expiring).toHaveBeenCalledTimes(2);
  });
});
