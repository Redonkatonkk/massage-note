export interface CommandIdentity {
  storeId: string;
  actorId: string;
  route: string;
  key: string;
}

interface Command {
  identity: CommandIdentity;
  scope: string;
  writeEpoch: number;
  expectedVersion: number;
  requestHash: string;
  status: number;
  responseJson: string;
  responseQuery?: { sql: string; args: readonly unknown[] };
  now: Date;
  statements: readonly D1PreparedStatement[];
}

export interface Receipt {
  request_hash: string;
  status: string;
  response_code: number | null;
  response_json: string | null;
  expires_at: string;
}

export class CommandConflict extends Error {
  constructor(
    readonly code:
      | "IDEMPOTENCY_KEY_REUSED"
      | "IDEMPOTENCY_KEY_EXPIRED"
      | "IDEMPOTENCY_REQUEST_IN_PROGRESS"
      | "MEMBERSHIP_CHANGED"
      | "VERSION_CHANGED"
      | "CLOSING_CHANGED"
      | "UPDATE_FENCED",
  ) {
    super(code);
  }
}

const hours24 = 24 * 60 * 60 * 1000;

/** The idempotency receipt read of `findCommandReceipt` as a statement, so it can share a `db.batch` with other reads. */
export function receiptStatement(db: D1Database, identity: CommandIdentity) {
  const { storeId, actorId, route, key } = identity;
  return db
    .prepare(
      `
    SELECT request_hash, status, response_code, response_json, expires_at FROM idempotency_requests
    WHERE store_id = ? AND user_id = ? AND route = ? AND key = ?
  `,
    )
    .bind(storeId, actorId, route, key);
}

/**
 * `receiptStatement` for a signed-in account known only by its Firebase UID, so it can join the account and membership
 * read in one `db.batch` before `users.id` is known. `users.firebase_uid` is unique, so it reads the same row
 * `receiptStatement` reads for that account's `users.id`, and nothing when the account does not exist. Judge the row
 * only after the session and the membership were confirmed from the same batch.
 */
export function accountReceiptStatement(
  db: D1Database,
  identity: Omit<CommandIdentity, "actorId"> & { firebaseUid: string },
) {
  const { storeId, firebaseUid, route, key } = identity;
  return db
    .prepare(
      `
    SELECT request_hash, status, response_code, response_json, expires_at FROM idempotency_requests
    WHERE store_id = ? AND user_id = (SELECT id FROM users WHERE firebase_uid = ?) AND route = ? AND key = ?
  `,
    )
    .bind(storeId, firebaseUid, route, key);
}

/**
 * Judges a receipt row read by `receiptStatement`: null when there is none, the stored response when the same request
 * completed, and otherwise the same `CommandConflict` (KEY_REUSED, KEY_EXPIRED, REQUEST_IN_PROGRESS, in that order).
 */
export function evaluateReceipt(
  existing: Receipt | null | undefined,
  requestHash: string,
  now: Date,
) {
  if (!existing) return null;
  if (existing.request_hash !== requestHash) throw new CommandConflict("IDEMPOTENCY_KEY_REUSED");
  if (existing.expires_at <= now.toISOString())
    throw new CommandConflict("IDEMPOTENCY_KEY_EXPIRED");
  if (
    existing.status !== "COMPLETED" ||
    existing.response_code === null ||
    existing.response_json === null ||
    existing.response_json === "null"
  ) {
    throw new CommandConflict("IDEMPOTENCY_REQUEST_IN_PROGRESS");
  }
  return { status: existing.response_code, responseJson: existing.response_json };
}

export async function findCommandReceipt(
  db: D1Database,
  identity: CommandIdentity,
  requestHash: string,
  now: Date,
) {
  return evaluateReceipt(await receiptStatement(db, identity).first<Receipt>(), requestHash, now);
}

/** The caller supplies only trusted SQL and includes all business and outbox writes in the batch. */
export async function commitCommand(db: D1Database, command: Command) {
  const { storeId, actorId, route, key } = command.identity;
  const identity = JSON.stringify([storeId, actorId, route, key]);
  const receiptId = crypto.randomUUID();
  const now = command.now.toISOString();
  const expiresAt = new Date(command.now.getTime() + hours24).toISOString();
  const receipt = db
    .prepare(
      `
    INSERT INTO command_receipts (
      identity, scope, write_epoch, expected_version, request_hash, response_status, response_json, expires_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
  `,
    )
    .bind(
      identity,
      command.scope,
      command.writeEpoch,
      command.expectedVersion,
      command.requestHash,
      command.status,
      command.responseJson,
      expiresAt,
    );

  // The NAS service and the transfer both read idempotency_requests. Keep the
  // completed response there even when the write originated on Cloudflare.
  const businessReceipt = db
    .prepare(
      `
    INSERT INTO idempotency_requests (
      id, store_id, user_id, route, key, request_hash, status, response_code, response_json, expires_at, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, 'COMPLETED', ?, ?, ?, ?, ?)
  `,
    )
    .bind(
      receiptId,
      storeId,
      actorId,
      route,
      key,
      command.requestHash,
      command.status,
      command.responseJson,
      expiresAt,
      now,
      now,
    );

  try {
    const query = command.responseQuery;
    const finalize = query
      ? [
          db
            .prepare(
              `UPDATE idempotency_requests SET response_json = COALESCE((${query.sql}), json(''))
        WHERE id = ? RETURNING response_json`,
            )
            .bind(...query.args, receiptId),
          db
            .prepare(
              `UPDATE command_receipts SET response_json = (SELECT response_json FROM idempotency_requests WHERE id = ?) WHERE identity = ?`,
            )
            .bind(receiptId, identity),
        ]
      : [];
    const result = await db.batch<{ response_json: string }>([
      receipt,
      businessReceipt,
      ...command.statements,
      ...finalize,
    ]);
    return {
      status: command.status,
      responseJson: query ? result.at(-2)!.results[0]!.response_json : command.responseJson,
    };
  } catch (error) {
    // A conflict or a lost response can conceal an already committed command.
    const existing = await findCommandReceipt(
      db,
      command.identity,
      command.requestHash,
      command.now,
    );
    if (existing) return existing;
    const message = error instanceof Error ? error.message : "";
    if (message.includes("MASSAGE_NOTE_VERSION_CHANGED"))
      throw new CommandConflict("VERSION_CHANGED");
    if (message.includes("MASSAGE_NOTE_WRITE_FENCED")) throw new CommandConflict("UPDATE_FENCED");
    if (message.includes("MASSAGE_NOTE_MEMBERSHIP_CHANGED"))
      throw new CommandConflict("MEMBERSHIP_CHANGED");
    if (message.includes("MASSAGE_NOTE_CLOSING_CHANGED"))
      throw new CommandConflict("CLOSING_CHANGED");
    throw error;
  }
}
