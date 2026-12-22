import { readFile, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { expect, it } from "vitest";
import { getPlatformProxy } from "wrangler";
import { storeBackupTables } from "../../../packages/contracts/src/store-data.ts";
import { backupSchemaInfo } from "../../api/src/store-data/store-backup.js";
import { backupModelRegistry } from "../src/store-data-registry.mts";
import { applyD1Migrations } from "./fixtures/d1-migrations.ts";

const registryFile = new URL("../src/store-data-registry.mts", import.meta.url);
const format = (value: unknown): string =>
  Array.isArray(value) ? `[${value.map(format).join(", ")}]` : JSON.stringify(value);

/** The registry source the NAS Prisma metadata implies; UPDATE_STORE_DATA_REGISTRY=1 rewrites the file. */
function registrySource() {
  const enums = new Set<string>();
  const lines = [
    "// Generated from packages/database/prisma/schema.prisma (Prisma DMMF). Do not edit by hand:",
    "// tests/store-data-registry.test.ts checks it against Prisma metadata and the D1 schema and prints the replacement.",
    `import type { BackupFieldInfo, BackupModelInfo } from "../../api/src/store-data/store-backup-values.ts";`,
    "",
    "export interface D1BackupField extends BackupFieldInfo {",
    "  /** The D1 column; absent when it equals the field name. */",
    "  readonly column?: string;",
    "}",
    "export interface D1BackupModel extends BackupModelInfo {",
    "  readonly key: string;",
    "  readonly dbName: string;",
    "  readonly fields: readonly D1BackupField[];",
    "}",
    "",
    "export const backupModelRegistry: readonly D1BackupModel[] = [",
  ];
  for (const key of ["store", ...storeBackupTables]) {
    const model = backupSchemaInfo.models.get(key)!;
    lines.push(
      `  { key: ${JSON.stringify(key)}, name: ${JSON.stringify(model.name)}, dbName: ${JSON.stringify(model.dbName)}, fields: [`,
    );
    for (const field of model.fields as ReadonlyArray<
      (typeof model.fields)[number] & { dbName?: string | null }
    >) {
      if (field.kind === "object" && !field.relationFromFields?.length) continue;
      if (field.kind === "enum") enums.add(field.type);
      const entry: Record<string, unknown> = {
        name: field.name,
        kind: field.kind,
        type: field.type,
        isRequired: field.isRequired,
      };
      if (field.nativeType) entry.nativeType = field.nativeType;
      if (field.kind === "object") entry.relationFromFields = field.relationFromFields;
      if (field.kind !== "object" && field.dbName) entry.column = field.dbName;
      lines.push(
        `    { ${Object.entries(entry)
          .map(([name, value]) => `${name}: ${format(value)}`)
          .join(", ")} },`,
      );
    }
    lines.push("  ] },");
  }
  lines.push(
    "];",
    "",
    "export const backupEnumRegistry: Readonly<Record<string, readonly string[]>> = {",
  );
  for (const [name, values] of backupSchemaInfo.enums)
    if (enums.has(name)) lines.push(`  ${name}: ${JSON.stringify(values).replace(/,/g, ", ")},`);
  lines.push(
    "};",
    "",
    "/** Every table of the schema; anonymized audit history keeps entity types that name one of them. */",
    `export const backupTableNames: readonly string[] = ${JSON.stringify(backupSchemaInfo.dbNames).replace(/,/g, ", ")};`,
  );
  return lines.join("\n") + "\n";
}

it("matches the Prisma schema the NAS backup format is defined by", async () => {
  const expected = registrySource();
  if (process.env.UPDATE_STORE_DATA_REGISTRY === "1") await writeFile(registryFile, expected);
  expect(await readFile(registryFile, "utf8")).toBe(expected);
});

it("names every D1 column of the backup tables with a matching storage class", async () => {
  const proxy = await getPlatformProxy<{ DB: D1Database }>({
    configPath: fileURLToPath(new URL("../wrangler.jsonc", import.meta.url)),
    persist: false,
    envFiles: [],
    remoteBindings: false,
  });
  try {
    await applyD1Migrations(proxy.env.DB);
    for (const model of backupModelRegistry) {
      const { results } = await proxy.env.DB.prepare(
        'SELECT name, type, "notnull" AS required FROM pragma_table_info(?)',
      )
        .bind(model.dbName)
        .all<{ name: string; type: string; required: number }>();
      const columns = new Map(results.map((column) => [column.name, column]));
      const fields = model.fields.filter((field) => field.kind !== "object");
      expect(fields.map((field) => field.column ?? field.name).sort(), model.dbName).toEqual(
        [...columns.keys()].sort(),
      );
      for (const field of fields) {
        const column = columns.get(field.column ?? field.name)!;
        const integer =
          field.kind === "scalar" && ["Int", "BigInt", "Boolean"].includes(field.type);
        expect(column.type, `${model.dbName}.${column.name}`).toBe(integer ? "INTEGER" : "TEXT");
        expect(column.required === 1, `${model.dbName}.${column.name}`).toBe(field.isRequired);
      }
    }
  } finally {
    await proxy.dispose();
  }
});
