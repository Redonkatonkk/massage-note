import { createHash } from "node:crypto";
import { BadRequestException } from "@nestjs/common";
import { Prisma } from "@massage-note/database";
import type { BackupRow, StoreBackup, StoreBackupTable } from "@massage-note/contracts";
import {
  anonymizeSteps,
  canonicalJson,
  runHashing,
  sealSteps,
  validateSteps,
  type BackupRuntime,
} from "./store-backup-values.js";

export { canonicalJson, remapBackupData } from "./store-backup-values.js";

export const backupModels = new Map(
  Prisma.dmmf.datamodel.models.map((model) => [
    model.name[0]!.toLowerCase() + model.name.slice(1),
    model,
  ]),
);
export const childScopes: Partial<Record<StoreBackupTable, object>> = {
  serviceItemPriceOption: { serviceItem: {} },
  workRecordServiceSnapshot: { workRecord: {} },
  workRecordAddonSnapshot: { workRecord: {} },
  workRecordDiscountSnapshot: { workRecord: {} },
  paymentBreakdown: { workRecord: {} },
  payrollSettlementConfirmation: { payrollSettlement: {} },
  expenseRuleRevision: { item: {} },
  expensePeriodOverride: { rule: { item: {} } },
};
export function tableScope(table: StoreBackupTable, storeId: string): object {
  if (table === "expensePeriodOverride") return { rule: { item: { storeId } } };
  const scope = childScopes[table];
  return scope ? { [Object.keys(scope)[0]!]: { storeId } } : { storeId };
}
export interface BackupDelegate {
  findMany(args: object): Promise<unknown[]>;
  createMany(args: object): Promise<unknown>;
  deleteMany(args: object): Promise<unknown>;
}
export function delegate(tx: Prisma.TransactionClient, table: StoreBackupTable): BackupDelegate {
  return (tx as unknown as Record<string, BackupDelegate>)[table]!;
}
export function jsonValue(value: unknown): BackupRow[string] {
  if (value === null || value === undefined) return null;
  if (typeof value === "bigint") return value.toString();
  if (value instanceof Date) return value.toISOString();
  if (Array.isArray(value)) return value.map(jsonValue);
  if (typeof value === "object") {
    if (Prisma.Decimal.isDecimal(value)) return value.toFixed();
    if ("toJSON" in value && typeof value.toJSON === "function") return jsonValue(value.toJSON());
    return Object.fromEntries(Object.entries(value).map(([key, entry]) => [key, jsonValue(entry)]));
  }
  if (typeof value === "string" || typeof value === "boolean" || typeof value === "number")
    return value;
  throw new Error("Unsupported backup value");
}
function digest(text: string) {
  return createHash("sha256").update(text).digest("hex");
}
export function checksum(value: unknown): string {
  return digest(canonicalJson(value));
}
export function sealBackup(backup: Omit<StoreBackup, "checksum"> | StoreBackup): StoreBackup {
  return runHashing(sealSteps(backup), digest);
}
export function invalidBackup(detail: string): never {
  throw new BadRequestException({
    code: "STORE_BACKUP_INVALID",
    message: `数据文件校验失败：${detail}`,
    messageZh: `数据文件校验失败：${detail}`,
  });
}
export const backupSchemaInfo: BackupRuntime["schema"] = {
  models: backupModels,
  enums: new Map(
    Prisma.dmmf.datamodel.enums.map((item) => [item.name, item.values.map((value) => value.name)]),
  ),
  dbNames: Prisma.dmmf.datamodel.models.map((model) => model.dbName),
};
const runtime: BackupRuntime = { schema: backupSchemaInfo, invalid: invalidBackup };
export function validateBackup(input: unknown): StoreBackup {
  return runHashing(validateSteps(runtime, input), digest);
}
/** Construct a copy with a closed string policy, including nested historical JSON. */
export function anonymizeBackup(backup: StoreBackup): StoreBackup {
  return runHashing(anonymizeSteps(runtime, backup), digest);
}

export function decodeRow(table: string, row: BackupRow): Record<string, unknown> {
  return Object.fromEntries(
    backupModels
      .get(table)!
      .fields.filter((field) => field.kind !== "object")
      .map((field) => {
        const value = row[field.name];
        return [
          field.name,
          value === null
            ? field.type === "Json"
              ? Prisma.DbNull
              : null
            : field.type === "BigInt"
              ? BigInt(value as string)
              : field.type === "DateTime"
                ? new Date(value as string)
                : value,
        ];
      }),
  );
}
