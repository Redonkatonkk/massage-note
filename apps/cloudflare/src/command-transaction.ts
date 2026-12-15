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
  now: Date;
  statements: readonly D1PreparedStatement[];
}

interface Receipt {
  request_hash: string;
  response_status: number;
  response_json: string;
  expires_at: string;
}

export class CommandConflict extends Error {
  constructor(readonly code: "IDEMPOTENCY_KEY_REUSED" | "IDEMPOTENCY_KEY_EXPIRED" | "VERSION_CHANGED" | "UPDATE_FENCED") {
    super(code);
  }
}

const hours24 = 24 * 60 * 60 * 1000;

/** The caller supplies only trusted SQL and includes all business and outbox writes in the batch. */
export async function commitCommand(db: D1Database, command: Command) {
  const { storeId, actorId, route, key } = command.identity;
  const identity = JSON.stringify([storeId, actorId, route, key]);
  const receipt = db.prepare(`
    INSERT INTO command_receipts (
      identity, scope, write_epoch, expected_version, request_hash, response_status, response_json, expires_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
  `).bind(identity, command.scope, command.writeEpoch, command.expectedVersion, command.requestHash,
    command.status, command.responseJson, new Date(command.now.getTime() + hours24).toISOString());

  try {
    await db.batch([receipt, ...command.statements]);
    return { status: command.status, responseJson: command.responseJson };
  } catch (error) {
    // A conflict or a lost response can conceal an already committed command.
    const existing = await db.prepare(`
      SELECT request_hash, response_status, response_json, expires_at FROM command_receipts WHERE identity = ?
    `).bind(identity).first<Receipt>();
    if (existing) {
      if (existing.request_hash !== command.requestHash) throw new CommandConflict("IDEMPOTENCY_KEY_REUSED");
      if (existing.expires_at <= command.now.toISOString()) throw new CommandConflict("IDEMPOTENCY_KEY_EXPIRED");
      return { status: existing.response_status, responseJson: existing.response_json };
    }
    const message = error instanceof Error ? error.message : "";
    if (message.includes("MASSAGE_NOTE_VERSION_CHANGED")) throw new CommandConflict("VERSION_CHANGED");
    if (message.includes("MASSAGE_NOTE_WRITE_FENCED")) throw new CommandConflict("UPDATE_FENCED");
    throw error;
  }
}
