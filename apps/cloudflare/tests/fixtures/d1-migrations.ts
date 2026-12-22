import { readdir, readFile } from "node:fs/promises";
import { unstable_splitSqlQuery } from "wrangler";
import type { commitCommand } from "../../src/command-transaction.ts";

export async function applyD1Migrations(database: Parameters<typeof commitCommand>[0]) {
  const directory = new URL("../../migrations/", import.meta.url);
  const files = (await readdir(directory)).filter((file) => file.endsWith(".sql")).sort();
  for (const file of files) {
    const statements = unstable_splitSqlQuery(await readFile(new URL(file, directory), "utf8"));
    for (let offset = 0; offset < statements.length; offset += 40) {
      await database.batch(
        statements.slice(offset, offset + 40).map((sql) => database.prepare(sql)),
      );
    }
  }
}
