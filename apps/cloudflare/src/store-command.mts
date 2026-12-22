import { idempotencyRequestHash } from "../../api/src/common/idempotency-hash.ts";
import { idempotencyKeySchema } from "../../../packages/contracts/src/common.ts";
import {
  ApiHttpError,
  apiJsonResponse,
  serializeApiJson,
  validate,
  type ApiContext,
} from "./api-http.mts";
import {
  accountReceiptStatement,
  CommandConflict,
  commitCommand,
  evaluateReceipt,
  findCommandReceipt,
  receiptStatement,
  type CommandIdentity,
  type Receipt,
} from "./command-transaction.ts";
import { epochFrom, epochPrecondition, epochStatement } from "./identity-d1.mts";
import {
  activeMembershipRequired,
  assertStoreScope,
  confirmStoreScope,
  currentStoreScope,
  readInStoreScope,
  type StoreScope,
} from "./store-scope.mts";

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
} & (
  | { body: object; responseQuery?: never }
  | { body?: never; responseQuery: { sql: string; args: readonly unknown[] } }
);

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

type Row = Record<string, unknown>;
type ConflictHandler = (code: "VERSION_CHANGED" | "CLOSING_CHANGED") => never | Promise<never>;

/** The first read batch of a command, already run: the receipt, the epoch, the hoisted version and the route's reads. */
interface FirstReads {
  receipt: D1Result;
  epoch: D1Result;
  version: D1Result | undefined;
  reads: D1Result<Row>[];
}

function storedRouteOf(route: string | { storedRoute: string }) {
  return typeof route === "string" ? `/api/v1/stores/:storeId/${route}` : route.storedRoute;
}

function idempotencyKey(context: ApiContext) {
  return validate(
    idempotencyKeySchema.safeParse(context.request.headers.get("Idempotency-Key") ?? undefined),
  );
}

/**
 * The part of a command after its first read batch. The receipt is judged first, so a completed request replays even
 * while writes are fenced, and its conflicts win over UPDATE_FENCED; the epoch is still read before prepare's domain reads.
 */
async function finishStoreCommand(
  context: ApiContext,
  scope: StoreScope,
  identity: CommandIdentity,
  requestHash: string,
  now: Date,
  first: FirstReads,
  hoisted: string | undefined,
  status: number,
  httpStatus: number,
  prepare: (now: string, reads: D1Result<Row>[]) => Promise<PreparedCommand>,
  onConflict: ConflictHandler,
) {
  const { database } = context;
  try {
    const previous = evaluateReceipt(
      first.receipt.results[0] as Receipt | undefined,
      requestHash,
      now,
    );
    if (previous) return apiJsonResponse(previous.responseJson, httpStatus);
    const epoch = epochFrom(first.epoch);
    let command: PreparedCommand;
    try {
      command = await prepare(now.toISOString(), first.reads);
    } catch (error) {
      // A previous attempt may finish after our receipt read and before our domain reads.
      const completed = await findCommandReceipt(database, identity, requestHash, now);
      if (completed) return apiJsonResponse(completed.responseJson, httpStatus);
      throw error;
    }
    const expectedVersion =
      command.expectedVersion ??
      (first.version && command.versionScope === hoisted
        ? commandVersionFrom(first.version)
        : ((await database
            .prepare(commandVersionSql)
            .bind(command.versionScope)
            .first<number>("version")) ?? 0));
    const result = await commitCommand(database, {
      identity,
      requestHash,
      status,
      scope: command.versionScope,
      expectedVersion,
      writeEpoch: epoch,
      now,
      responseJson: command.body ? serializeApiJson(command.body) : "{}",
      ...(command.responseQuery && { responseQuery: command.responseQuery }),
      statements: [assertStoreScope(database, scope), ...command.statements],
    });
    return apiJsonResponse(result.responseJson, httpStatus);
  } catch (error) {
    if (!(error instanceof CommandConflict)) throw error;
    if (error.code === "MEMBERSHIP_CHANGED") activeMembershipRequired();
    if (error.code === "VERSION_CHANGED" || error.code === "CLOSING_CHANGED")
      return onConflict(error.code);
    if (error.code === "UPDATE_FENCED")
      throw new ApiHttpError(503, error.code, "系统正在暂停写入，请稍后重试");
    throw new ApiHttpError(409, error.code, idempotencyMessages[error.code]);
  }
}

/** Runs a command for a scope the route already read: the receipt, the epoch and the hoisted version in one batch, then prepare. */
export async function executeStoreCommand(
  context: ApiContext,
  scope: StoreScope,
  route: string | { storedRoute: string },
  payload: unknown,
  status: number,
  prepare: (now: string) => Promise<PreparedCommand>,
  onConflict: ConflictHandler,
  httpStatus = status,
  options: StoreCommandOptions = {},
) {
  const { database } = context;
  const key = idempotencyKey(context);
  const identity = {
    storeId: scope.storeId,
    actorId: scope.actorId,
    route: storedRouteOf(route),
    key,
  };
  const now = new Date();
  const requestHash = idempotencyRequestHash(payload);
  const hoisted = options.versionScope;
  const [receipt, epoch, version] = await database.batch<Row>([
    receiptStatement(database, identity),
    epochStatement(database),
    ...(hoisted ? [commandVersionStatement(database, hoisted)] : []),
  ]);
  return finishStoreCommand(
    context,
    scope,
    identity,
    requestHash,
    now,
    { receipt: receipt!, epoch: epoch!, version, reads: [] },
    hoisted,
    status,
    httpStatus,
    (now) => prepare(now),
    onConflict,
  );
}

export interface ScopedStoreCommand<T> {
  route: string | { storedRoute: string };
  status: number;
  /** The HTTP status of the response; `status` by default. */
  httpStatus?: number;
  /**
   * Parses route parameters and the request body that NAS validates after the membership and before the Idempotency-Key.
   * Pure (no I/O): read the body before. Its error is raised after every scope check and before the key's.
   */
  input?: () => T;
  /** The idempotency payload (hashed into the receipt), from the parsed input. */
  payload: (input: T) => unknown;
  /** As `StoreCommandOptions.versionScope`; its version read joins the first batch. */
  versionScope?: (input: T) => string | undefined;
  /** The route's first domain reads, bound to the validated store ID; they join the first batch. */
  reads?: (storeId: string, input: T) => D1PreparedStatement[];
  prepare: (
    scope: StoreScope,
    input: T,
    now: string,
    reads: D1Result<Row>[],
  ) => Promise<PreparedCommand>;
  onConflict: (
    scope: StoreScope,
    input: T,
    code: "VERSION_CHANGED" | "CLOSING_CHANGED",
  ) => never | Promise<never>;
}

/**
 * `executeStoreCommand` without a separate scope read: after the session check, ONE `db.batch` holds the account and
 * membership statement, the idempotency receipt (bound through the Firebase UID), the write epoch, the hoisted command
 * version and the route's own first reads. Nothing from it is used before every check passed, in the same order as
 * `currentStoreScope` + `executeStoreCommand`: session, 401 ACCOUNT_NOT_INITIALIZED, 403 ACCOUNT_DISABLED, 400 store ID,
 * 403 ACTIVE_MEMBERSHIP_REQUIRED, then the `input` error, then the Idempotency-Key error, and only then is the receipt
 * judged (replay or 409), the epoch (503) and prepare run. When the store ID, the input or the key is invalid, only the
 * account statement runs. The membership row comes from the same transaction as the receipt and the reads, and the
 * commit batch asserts it again. The work bot keeps its own scope read followed by `executeStoreCommand`.
 */
export async function executeScopedStoreCommand<T = undefined>(
  context: ApiContext,
  command: ScopedStoreCommand<T>,
) {
  const { database } = context;
  const httpStatus = command.httpStatus ?? command.status;
  const parse = () => (command.input ? command.input() : (undefined as T));
  if (context.trustedWorkBot) {
    // The work bot's own scope read, then the route's reads behind a `confirmStoreScope` at the start of prepare, as
    // before: the same queries `workBotRouteQueries` budgets.
    const scope = await currentStoreScope(context);
    const input = parse();
    const versionScope = command.versionScope?.(input);
    const reads = command.reads?.(scope.storeId, input) ?? [];
    return executeStoreCommand(
      context,
      scope,
      command.route,
      command.payload(input),
      command.status,
      async (now) => {
        if (!reads.length) return command.prepare(scope, input, now, []);
        const [confirmed, ...results] = await database.batch<Row>([
          confirmStoreScope(database, scope),
          ...reads,
        ]);
        if (!confirmed?.results.length) activeMembershipRequired();
        return command.prepare(scope, input, now, results);
      },
      (code) => command.onConflict(scope, input, code),
      httpStatus,
      versionScope ? { versionScope } : {},
    );
  }
  const route = storedRouteOf(command.route);
  const now = new Date();
  let hoisted: string | undefined;
  const {
    scope,
    input: { value, key },
    results,
  } = await readInStoreScope(
    context,
    {
      input: () => {
        const value = parse();
        return { value, key: idempotencyKey(context) };
      },
    },
    ({ storeId, firebaseUid }, { value, key }) => {
      hoisted = command.versionScope?.(value);
      return [
        accountReceiptStatement(database, { storeId, firebaseUid, route, key }),
        epochStatement(database),
        ...(hoisted ? [commandVersionStatement(database, hoisted)] : []),
        ...(command.reads?.(storeId, value) ?? []),
      ];
    },
  );
  const [receipt, epoch, ...rest] = results;
  const version = hoisted ? rest.shift() : undefined;
  const identity = { storeId: scope.storeId, actorId: scope.actorId, route, key };
  return finishStoreCommand(
    context,
    scope,
    identity,
    idempotencyRequestHash(command.payload(value)),
    now,
    { receipt: receipt!, epoch: epoch!, version, reads: rest },
    hoisted,
    command.status,
    httpStatus,
    (iso, reads) => command.prepare(scope, value, iso, reads),
    (code) => command.onConflict(scope, value, code),
  );
}

class StoreVersionMoved extends Error {}

/**
 * Runs a command whose batch checks the store-wide financial version. That version also moves for unrelated saves, such as
 * another employee's work record, where NAS serialized the writes with a lock and succeeded. Each attempt re-reads and
 * rechecks the caller's own versions and revisions; only a conflict that survives three attempts reaches `exhausted`.
 */
export async function retryWhenStoreMoved<T>(
  run: (moved: () => never) => Promise<T>,
  exhausted: () => never | Promise<never>,
): Promise<T> {
  const moved = (): never => {
    throw new StoreVersionMoved();
  };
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
  return database.prepare(
    "INSERT INTO command_preconditions (kind, ok) VALUES ('version', changes() = 1)",
  );
}

export async function writeAsStoreMember<T>(
  database: D1Database,
  scope: StoreScope,
  epoch: number,
  statements: readonly D1PreparedStatement[],
) {
  try {
    return (
      await database.batch<T>([
        epochPrecondition(database, epoch),
        assertStoreScope(database, scope),
        ...statements,
      ])
    ).slice(2);
  } catch (error) {
    const message = error instanceof Error ? error.message : "";
    if (message.includes("MASSAGE_NOTE_MEMBERSHIP_CHANGED")) activeMembershipRequired();
    if (message.includes("MASSAGE_NOTE_WRITE_FENCED"))
      throw new ApiHttpError(503, "UPDATE_FENCED", "系统正在暂停写入，请稍后重试");
    if (
      message.includes("MASSAGE_NOTE_VERSION_CHANGED") ||
      message.includes("MASSAGE_NOTE_CLOSING_CHANGED")
    )
      return null;
    throw error;
  }
}
