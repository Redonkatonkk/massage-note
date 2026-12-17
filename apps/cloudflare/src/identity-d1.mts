import { parseCookieHeader } from "../../api/src/auth/cookie.ts";
import { ApiHttpError, type ApiContext } from "./api-http.mts";
import { processAuth, type FirebaseIdentity } from "./auth-processor.ts";

export interface D1User {
  id: string;
  firebaseUid: string;
  phoneE164: string;
  passwordHash: string | null;
  firstName: string | null;
  lastName: string | null;
  status: "ACTIVE" | "DISABLED";
}

interface Registration {
  firstName: string;
  lastName: string;
  password: string;
}

const userFields = `id, firebase_uid AS firebaseUid, phone_e164 AS phoneE164, password_hash AS passwordHash,
  first_name AS firstName, last_name AS lastName, status`;

export const writeFence = "EXISTS (SELECT 1 FROM application_write_control WHERE id = 1 AND enabled = 1 AND epoch = ?)";

export function accountDisabled(): never {
  throw new ApiHttpError(403, "ACCOUNT_DISABLED", "此账号已停用，请联系系统管理员");
}

export async function writeEpoch(database: D1Database): Promise<number> {
  const epoch = await database.prepare("SELECT epoch FROM application_write_control WHERE id = 1 AND enabled = 1").first<number>("epoch");
  if (epoch === null) throw new ApiHttpError(503, "UPDATE_FENCED", "系统正在暂停写入，请稍后重试");
  return epoch;
}

export async function assertWriteEpoch(database: D1Database, expected: number): Promise<void> {
  if (await writeEpoch(database) !== expected) throw new ApiHttpError(503, "UPDATE_FENCED", "系统正在暂停写入，请稍后重试");
}

export function epochPrecondition(database: D1Database, epoch: number) {
  return database.prepare(`INSERT INTO command_preconditions (kind, ok) VALUES ('epoch', EXISTS (
    SELECT 1 FROM application_write_control WHERE id = 1 AND enabled = 1 AND epoch = ?))`).bind(epoch);
}

export function phone(value: unknown): string {
  if (typeof value !== "string" || !/^\+[1-9]\d{7,14}$/.test(value)) {
    throw new ApiHttpError(400, "INVALID_PHONE_NUMBER", "请输入有效的国际格式手机号码");
  }
  return value;
}

export function password(value: unknown): string {
  if (typeof value !== "string" || value.length < 8 || value.length > 72) {
    throw new ApiHttpError(400, "INVALID_PASSWORD", "密码必须为 8 至 72 个字符");
  }
  return value;
}

function registrationInput(value: unknown): Registration {
  const input = value as Partial<Registration> | null;
  const firstName = typeof input?.firstName === "string" ? input.firstName.trim() : "";
  const lastName = typeof input?.lastName === "string" ? input.lastName.trim() : "";
  if (!firstName || !lastName || firstName.length > 50 || lastName.length > 50) {
    throw new ApiHttpError(400, "REGISTRATION_REQUIRED", "首次注册需要填写姓名并设置密码");
  }
  return { firstName, lastName, password: password(input?.password) };
}

function initialPasswordInput(value: unknown): string {
  if (!value || typeof value !== "object" || !("password" in value)) {
    throw new ApiHttpError(400, "PASSWORD_SETUP_REQUIRED", "此老账号尚未设置密码，请先设置登录密码");
  }
  return password(value.password);
}

export function sessionCookie(context: ApiContext) {
  return parseCookieHeader(context.request.headers.get("Cookie") ?? undefined).get(context.sessionCookieName);
}

export async function verifiedIdentity(context: ApiContext): Promise<FirebaseIdentity> {
  if (context.trustedIdentity) return { uid: context.trustedIdentity.uid };
  const cookie = sessionCookie(context);
  if (!cookie) throw new ApiHttpError(401, "SESSION_REQUIRED", "请先登录后再继续");
  return processAuth(context.authProcessor, "verify-session", cookie);
}

export async function currentUser(context: ApiContext, verified?: FirebaseIdentity): Promise<D1User> {
  const identity = verified ?? await verifiedIdentity(context);
  const user = await context.database.prepare(`SELECT ${userFields} FROM users WHERE firebase_uid = ?`).bind(identity.uid).first<D1User>();
  if (!user) throw new ApiHttpError(401, "ACCOUNT_NOT_INITIALIZED", "账号资料尚未建立，请重新登录");
  if (user.status === "DISABLED") accountDisabled();
  return user;
}

export function userByPhone(database: D1Database, phoneE164: string) {
  return database.prepare(`SELECT ${userFields} FROM users WHERE phone_e164 = ?`).bind(phoneE164).first<D1User>();
}

async function matchingIdentities(database: D1Database, uid: string, phoneE164: string) {
  const { results } = await database.prepare(`SELECT ${userFields} FROM users WHERE firebase_uid = ? OR phone_e164 = ?`).bind(uid, phoneE164).all<D1User>();
  return { byUid: results.find(user => user.firebaseUid === uid), byPhone: results.find(user => user.phoneE164 === phoneE164) };
}

export async function comparePassword(context: ApiContext, value: string, digest: string) {
  return (await processAuth<{ valid: boolean }>(context.authProcessor, "compare", value, digest)).valid;
}

export async function hashPassword(context: ApiContext, value: string) {
  return (await processAuth<{ digest: string }>(context.authProcessor, "hash", value)).digest;
}

function accountExists(): never {
  throw new ApiHttpError(409, "ACCOUNT_ALREADY_EXISTS", "此手机号码已经注册，请返回使用密码或验证码登录");
}

async function register(context: ApiContext, uid: string, phoneE164: string, body: unknown) {
  const registration = registrationInput(body);
  const epoch = await writeEpoch(context.database);
  const digest = await hashPassword(context, registration.password);
  const result = await context.database.prepare(`
    INSERT OR IGNORE INTO users (id, firebase_uid, phone_e164, password_hash, first_name, last_name, updated_at)
    SELECT ?, ?, ?, ?, ?, ?, ? WHERE ${writeFence}
  `).bind(crypto.randomUUID(), uid, phoneE164, digest, registration.firstName, registration.lastName, new Date().toISOString(), epoch).run();
  if (result.meta.changes === 1) return;
  await assertWriteEpoch(context.database, epoch);
  const { byUid, byPhone } = await matchingIdentities(context.database, uid, phoneE164);
  const existing = byUid ?? byPhone;
  if (existing?.status === "DISABLED") accountDisabled();
  if (existing?.firebaseUid === uid && existing.phoneE164 === phoneE164 && existing.firstName === registration.firstName
    && existing.lastName === registration.lastName && existing.passwordHash && await comparePassword(context, registration.password, existing.passwordHash)) return;
  accountExists();
}

export async function synchronizeIdentity(context: ApiContext, identity: FirebaseIdentity, body: Record<string, unknown>) {
  const { uid, phone: phoneE164 } = identity;
  if (!phoneE164 || !/^\+[1-9]\d{7,14}$/.test(phoneE164)) {
    throw new ApiHttpError(!phoneE164 ? 400 : 401, "PHONE_NUMBER_REQUIRED", "此登录账号没有可验证的手机号码");
  }
  const first = await matchingIdentities(context.database, uid, phoneE164);
  if (!first.byPhone) return register(context, uid, phoneE164, body.registration);
  // NAS synchronized the identity, which rejects a disabled account, before asking for a first password.
  if ((first.byUid ?? first.byPhone).status === "DISABLED") accountDisabled();
  const initialPassword = first.byPhone.passwordHash ? undefined : initialPasswordInput(body.passwordSetup);
  let pair = first;
  let newHash: string | undefined;
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const { byUid, byPhone } = pair;
    const user = byUid ?? byPhone;
    if (!user) accountExists();
    if (user.status === "DISABLED") accountDisabled();
    if (byUid && byPhone && byUid.id !== byPhone.id) {
      throw new ApiHttpError(409, "PHONE_ACCOUNT_CONFLICT", "此手机号码已关联其他账号，请联系系统管理员");
    }
    if (initialPassword && user.passwordHash && !(await comparePassword(context, initialPassword, user.passwordHash))) {
      throw new ApiHttpError(409, "PASSWORD_ALREADY_SET", "此账号已经设置密码，请直接使用密码登录");
    }
    if (user.firebaseUid === uid && user.phoneE164 === phoneE164 && user.passwordHash) return;
    const epoch = await writeEpoch(context.database);
    if (!user.passwordHash) newHash ??= await hashPassword(context, initialPassword ?? initialPasswordInput(body.passwordSetup));
    const result = await context.database.prepare(`
      UPDATE OR IGNORE users SET firebase_uid = ?, phone_e164 = ?, password_hash = ?, updated_at = ?
      WHERE id = ? AND status = 'ACTIVE' AND firebase_uid = ? AND phone_e164 = ? AND password_hash IS ? AND ${writeFence}
    `).bind(uid, phoneE164, user.passwordHash ?? newHash ?? null, new Date().toISOString(), user.id,
      user.firebaseUid, user.phoneE164, user.passwordHash, epoch).run();
    if (result.meta.changes === 1) return;
    await assertWriteEpoch(context.database, epoch);
    pair = await matchingIdentities(context.database, uid, phoneE164);
  }
  throw new ApiHttpError(409, "ACCOUNT_ALREADY_EXISTS", "此手机号码已经注册，请返回使用密码或验证码登录");
}
