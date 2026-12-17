import { idempotencyRequestHash } from "../../api/src/common/idempotency-hash.ts";
import { idempotencyKeySchema } from "../../../packages/contracts/src/common.ts";
import { ApiHttpError, apiJsonResponse, serializeApiJson, validate, type ApiContext } from "./api-http.mts";
import { CommandConflict, commitCommand, findCommandReceipt } from "./command-transaction.ts";
import { epochPrecondition, writeEpoch } from "./identity-d1.mts";
import { activeMembershipRequired, assertStoreScope, type StoreScope } from "./store-scope.mts";

type PreparedCommand = {
  versionScope: string;
  statements: D1PreparedStatement[];
} & ({ body: object; responseQuery?: never } | { body?: never; responseQuery: { sql: string; args: readonly unknown[] } });

const idempotencyMessages = {
  IDEMPOTENCY_KEY_REUSED: "同一个幂等编号不能用于不同的请求内容",
  IDEMPOTENCY_KEY_EXPIRED: "该幂等编号已过期，请生成新编号后重试",
  IDEMPOTENCY_REQUEST_IN_PROGRESS: "相同操作正在处理中，请稍后重试",
};

export async function executeStoreCommand(
  context: ApiContext, scope: StoreScope, route: string | { storedRoute: string }, payload: unknown, status: number,
  prepare: (now: string) => Promise<PreparedCommand>, onConflict: (code: "VERSION_CHANGED" | "CLOSING_CHANGED") => never | Promise<never>,
  httpStatus = status,
) {
  const { database, request } = context;
  const key = validate(idempotencyKeySchema.safeParse(request.headers.get("Idempotency-Key") ?? undefined));
  const storedRoute = typeof route === "string" ? `/api/v1/stores/:storeId/${route}` : route.storedRoute;
  const identity = { storeId: scope.storeId, actorId: scope.actorId, route: storedRoute, key };
  const now = new Date();
  const requestHash = idempotencyRequestHash(payload);
  try {
    const previous = await findCommandReceipt(database, identity, requestHash, now);
    if (previous) return apiJsonResponse(previous.responseJson, httpStatus);
    const epoch = await writeEpoch(database);
    let command: PreparedCommand;
    try {
      command = await prepare(now.toISOString());
    } catch (error) {
      // A previous attempt may finish after our receipt read and before our domain reads.
      const completed = await findCommandReceipt(database, identity, requestHash, now);
      if (completed) return apiJsonResponse(completed.responseJson, httpStatus);
      throw error;
    }
    const version = await database.prepare("SELECT version FROM command_versions WHERE scope = ?").bind(command.versionScope).first<number>("version");
    const result = await commitCommand(database, {
      identity, requestHash, status, scope: command.versionScope, expectedVersion: version ?? 0, writeEpoch: epoch,
      now, responseJson: command.body ? serializeApiJson(command.body) : "{}",
      ...(command.responseQuery && { responseQuery: command.responseQuery }),
      statements: [assertStoreScope(database, scope), ...command.statements],
    });
    return apiJsonResponse(result.responseJson, httpStatus);
  } catch (error) {
    if (!(error instanceof CommandConflict)) throw error;
    if (error.code === "MEMBERSHIP_CHANGED") activeMembershipRequired();
    if (error.code === "VERSION_CHANGED" || error.code === "CLOSING_CHANGED") return onConflict(error.code);
    if (error.code === "UPDATE_FENCED") throw new ApiHttpError(503, error.code, "系统正在暂停写入，请稍后重试");
    throw new ApiHttpError(409, error.code, idempotencyMessages[error.code]);
  }
}

class StoreVersionMoved extends Error {}

/**
 * Runs a command whose batch checks the store-wide financial version. That version also moves for unrelated saves, such as
 * another employee's work record, where NAS serialized the writes with a lock and succeeded. Each attempt re-reads and
 * rechecks the caller's own versions and revisions; only a conflict that survives three attempts reaches `exhausted`.
 */
export async function retryWhenStoreMoved<T>(run: (moved: () => never) => Promise<T>, exhausted: () => never | Promise<never>): Promise<T> {
  const moved = (): never => { throw new StoreVersionMoved(); };
  for (let attempt = 0; attempt < 3; attempt += 1) {
    try {
      return await run(moved);
    } catch (error) {
      if (!(error instanceof StoreVersionMoved)) throw error;
    }
  }
  return exhausted();
}

export function assertOneChanged(database: D1Database) {
  return database.prepare("INSERT INTO command_preconditions (kind, ok) VALUES ('version', changes() = 1)");
}

export async function writeAsStoreMember<T>(database: D1Database, scope: StoreScope, epoch: number, statements: readonly D1PreparedStatement[]) {
  try {
    return (await database.batch<T>([epochPrecondition(database, epoch), assertStoreScope(database, scope), ...statements])).slice(2);
  } catch (error) {
    const message = error instanceof Error ? error.message : "";
    if (message.includes("MASSAGE_NOTE_MEMBERSHIP_CHANGED")) activeMembershipRequired();
    if (message.includes("MASSAGE_NOTE_WRITE_FENCED")) throw new ApiHttpError(503, "UPDATE_FENCED", "系统正在暂停写入，请稍后重试");
    if (message.includes("MASSAGE_NOTE_VERSION_CHANGED") || message.includes("MASSAGE_NOTE_CLOSING_CHANGED")) return null;
    throw error;
  }
}
