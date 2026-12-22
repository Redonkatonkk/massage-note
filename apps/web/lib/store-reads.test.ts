import { beforeEach, expect, it, vi } from "vitest";
import { apiRequest } from "./api";
import {
  loadBoardFor,
  loadCurrentDayFor,
  loadDetailsFor,
  minRevision,
  parseStoreRevision,
} from "./store-reads";

vi.mock("./api", async (original) => ({
  ...(await original<typeof import("./api")>()),
  apiRequest: vi.fn(),
}));
const request = vi.mocked(apiRequest);
const board = "/stores/s/boards/2026-12-17";
type Reply = { body: unknown; headers?: Record<string, string> };
let replies: Map<string, Reply[]>;
const calls = () =>
  request.mock.calls.map(([path, options]) => `${options?.method ?? "GET"} ${String(path)}`);

beforeEach(() => {
  replies = new Map();
  request.mockReset().mockImplementation(async (path, options) => {
    const reply = replies.get(`${options?.method ?? "GET"} ${String(path)}`)?.shift();
    if (!reply) throw new Error(`unexpected ${String(path)}`);
    options?.responseHeaders?.(new Headers(reply.headers));
    return reply.body;
  });
});
const reply = (key: string, ...list: Reply[]) => replies.set(key, list);

it("sends no weekly dispatch apply when the board reports it settled", async () => {
  reply(`GET ${board}`, {
    body: { rows: [] },
    headers: { "X-Massage-Store-Revision": "41", "X-Massage-Weekly-Dispatch": "settled" },
  });
  await expect(loadBoardFor("s", "2026-12-17", true)).resolves.toEqual({
    value: { rows: [] },
    revision: 41,
    weeklyDispatchSettled: true,
  });
  expect(calls()).toEqual([`GET ${board}`]);
});

it("applies after a board without the settled header (the NAS, a new day) and rereads a board the apply changed", async () => {
  reply(
    `GET ${board}`,
    { body: { n: 1 }, headers: { "X-Massage-Store-Revision": "41" } },
    { body: { n: 2 }, headers: { "X-Massage-Store-Revision": "43" } },
  );
  reply(`POST ${board}/apply-weekly-dispatch`, { body: { applied: true } });
  // The revision is that of the board returned: the read after the apply.
  await expect(loadBoardFor("s", "2026-12-17", true)).resolves.toMatchObject({
    value: { n: 2 },
    revision: 43,
  });
  expect(calls()).toEqual([`GET ${board}`, `POST ${board}/apply-weekly-dispatch`, `GET ${board}`]);

  request.mockClear();
  reply(`GET ${board}`, { body: { n: 3 } });
  // The portfolio demo answers the apply with null.
  reply(`POST ${board}/apply-weekly-dispatch`, { body: null });
  await expect(loadBoardFor("s", "2026-12-17", true)).resolves.toEqual({
    value: { n: 3 },
    revision: undefined,
    weeklyDispatchSettled: false,
  });
  expect(calls()).toEqual([`GET ${board}`, `POST ${board}/apply-weekly-dispatch`]);
});

it("reads only the board without an apply, and does not treat other header values as settled", async () => {
  reply(`GET ${board}`, { body: {}, headers: { "X-Massage-Weekly-Dispatch": "pending" } });
  await loadBoardFor("s", "2026-12-17", false);
  expect(calls()).toEqual([`GET ${board}`]);
  reply(`GET ${board}`, { body: {}, headers: { "X-Massage-Weekly-Dispatch": "pending" } });
  reply(`POST ${board}/apply-weekly-dispatch`, { body: { applied: false } });
  await loadBoardFor("s", "2026-12-17", true);
  expect(calls()).toContain(`POST ${board}/apply-weekly-dispatch`);
});

it("returns each store read with its revision; employees read no members", async () => {
  reply("GET /stores/s/catalog", { body: "catalog", headers: { "X-Massage-Store-Revision": "5" } });
  reply("GET /stores/s", { body: "store", headers: { "X-Massage-Store-Revision": "6" } });
  reply("GET /stores/s/members", { body: "members" });
  reply("GET /stores/s/business-days/current", {
    body: "day",
    headers: { "X-Massage-Store-Revision": "7" },
  });
  await expect(loadDetailsFor("s", "OWNER")).resolves.toEqual([
    { value: "catalog", revision: 5 },
    { value: "store", revision: 6 },
    { value: "members", revision: undefined },
  ]);
  await expect(loadCurrentDayFor("s")).resolves.toEqual({ value: "day", revision: 7 });
  reply("GET /stores/s/catalog", { body: "catalog" });
  reply("GET /stores/s", { body: "store" });
  await expect(loadDetailsFor("s", "EMPLOYEE")).resolves.toEqual([
    { value: "catalog", revision: undefined },
    { value: "store", revision: undefined },
    null,
  ]);
  expect(calls().filter((path) => path.endsWith("/members"))).toHaveLength(1);
});

it("parses only non-negative integer revisions and takes the minimum only when every response has one", () => {
  expect(parseStoreRevision("0")).toBe(0);
  expect(parseStoreRevision(" 12 ")).toBe(12);
  for (const value of [null, "", "-1", "1.5", "1e3", "abc", "99999999999999999"])
    expect(parseStoreRevision(value)).toBeUndefined();
  expect(minRevision([4, 2, 9])).toBe(2);
  expect(minRevision([4, undefined, 9])).toBeUndefined();
  expect(minRevision([])).toBeUndefined();
});
