import { idempotencyRequestHash } from "../../api/src/common/idempotency-hash.ts";
import { idempotencyKeySchema } from "../../../packages/contracts/src/common.ts";
import { ApiHttpError, apiJsonResponse, serializeApiJson, validate, type ApiContext } from "./api-http.mts";
import { CommandConflict, commitCommand, evaluateReceipt, findCommandReceipt, receiptStatement, type Receipt } from "./command-transaction.ts";
import { epochFrom, epochPrecondition, epochStatement } from "./identity-d1.mts";
import { activeMembershipRequired, assertStoreScope, type StoreScope } from "./store-scope.mts";

export type PreparedCommand = {
  versionScope: string;
  /**
   * The `command_versions` version of `versionScope` the commit expects, when `prepare` already knows it: read with
   * `commandVersionStatement` in prepare's own first read batch (no later than the domain reads the commit relies on),
   * or 0 when `versionScope` embeds a UUID generated in this request (and never a client-supplied or existing ID), which
   * no other request can have committed under. When given, `executeStoreCommand` skips its separate version read.
   */
  expectedVersion?: number;
  statements: D1PreparedStatement[];
} & ({ body: object; responseQuery?: never } | { body?: never; responseQuery: { sql: string; args: readonly unknown[] } });

export interface StoreCommandOptions {
  /**
   * The version scope, when it is known before `prepare` runs. Its `command_versions` read then joins the idempotency
   * receipt and write epoch batch, before prepare's domain reads. Use it only for entity scopes whose every commit also
   * bumps a row version that prepare guards. If prepare returns a different `versionScope`, the version is read again.
   */
  versionScope?: string;
}

const commandVersionSql = "SELECT version FROM command_versions WHERE scope = ?";

/** The optimistic version read for a command scope, to place in a route's own `db.batch`; read it with `commandVersionFrom`. */
export function commandVersionStatement(database: D1Database, versionScope: string) {
  return database.prepare(commandVersionSql).bind(versionScope);
}

/** The version from a `commandVersionStatement` result; 0 when the scope has never committed. */
export function commandVersionFrom(result: D1Result): number {
  return (result.results[0] as { version?: number | null } | undefined)?.version ?? 0;
}

const idempotencyMessages = {
  IDEMPOTENCY_KEY_REUSED: "同一个幂等编号不能用于不同的请求内容",
  IDEMPOTENCY_KEY_EXPIRED: "该幂等编号已过期，请生成新编号后重试",
  IDEMPOTENCY_REQUEST_IN_PROGRESS: "相同操作正在处理中，请稍后重试",
};

export async function executeStoreCommand(
  context: ApiContext, scope: StoreScope, route: string | { storedRoute: string }, payload: unknown, status: number,
  prepare: (now: string) => Promise<PreparedCommand>, onConflict: (code: "VERSION_CHANGED" | "CLOSING_CHANGED") => never | Promise<never>,
  httpStatus = status, options: StoreCommandOptions = {},
) {
  const { database, request } = context;
  const key = validate(idempotencyKeySchema.safeParse(request.headers.get("Idempotency-Key") ?? undefined));
  const storedRoute = typeof route === "string" ? `/api/v1/stores/:storeId/${route}` : route.storedRoute;
  const identity = { storeId: scope.storeId, actorId: scope.actorId, route: storedRoute, key };
  const now = new Date();
  const requestHash = idempotencyRequestHash(payload);
  try {
    // One round trip and one transaction. The receipt is judged first, so a completed request replays even while writes
    // are fenced, and its conflicts win over UPDATE_FENCED; the epoch is still read before prepare's domain reads.
    const hoisted = options.versionScope;
    const [receiptRows, epochRows, versionRows] = await database.batch([
      receiptStatement(database, identity), epochStatement(database), ...(hoisted ? [commandVersionStatement(database, hoisted)] : []),
    ]);
    const previous = evaluateReceipt(receiptRows!.results[0] as Receipt | undefined, requestHash, now);
    if (previous) return apiJsonResponse(previous.responseJson, httpStatus);
    const epoch = epochFrom(epochRows!);
    let command: PreparedCommand;
    try {
      command = await prepare(now.toISOString());
    } catch (error) {
      // A previous attempt may finish after our receipt read and before our domain reads.
      const completed = await findCommandReceipt(database, identity, requestHash, now);
      if (completed) return apiJsonResponse(completed.responseJson, httpStatus);
      throw error;
    }
    const expectedVersion = command.expectedVersion
      ?? (versionRows && command.versionScope === hoisted ? commandVersionFrom(versionRows)
        : await database.prepare(commandVersionSql).bind(command.versionScope).first<number>("version") ?? 0);
    const result = await commitCommand(database, {
      identity, requestHash, status, scope: command.versionScope, expectedVersion, writeEpoch: epoch,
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
