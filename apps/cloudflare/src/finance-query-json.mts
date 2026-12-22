/**
 * Builds Prisma-shaped JSON rows inside SQLite so large finance reads do not loop over columns in the Worker.
 * D1 limits SQL functions to 32 arguments, so wide objects are assembled from 16-pair `json_object` chunks.
 */
export type JsonField = readonly [key: string, sql: string, nested?: boolean];

const pairsPerChunk = 16;

export function jsonObjectSql(fields: readonly JsonField[]) {
  // A chunk that is not last may only end in a scalar value: its closing brace is trimmed with rtrim().
  const ordered = [...fields.filter((field) => !field[2]), ...fields.filter((field) => field[2])];
  const chunks: string[] = [];
  for (let index = 0; index < ordered.length; index += pairsPerChunk) {
    chunks.push(
      `json_object(${ordered
        .slice(index, index + pairsPerChunk)
        .map(([key, sql]) => `'${key}', ${sql}`)
        .join(", ")})`,
    );
  }
  if (chunks.length === 1) return chunks[0]!;
  if (ordered.slice(0, (chunks.length - 1) * pairsPerChunk).some((field) => field[2])) {
    throw new Error("Nested JSON fields must fit in the last object chunk");
  }
  return chunks
    .map((chunk, index) => {
      const body = index === chunks.length - 1 ? chunk : `rtrim(${chunk}, '}')`;
      return index === 0 ? body : `',' || substr(${body}, 2)`;
    })
    .join(" || ");
}

/** Embeds a JSON text expression as nested JSON instead of a string. */
export function nestedJson(sql: string) {
  return `json(${sql})`;
}

export function camelKey(column: string) {
  return column.replace(/_([a-z])/g, (_, letter: string) => letter.toUpperCase());
}

export function booleanJson(sql: string) {
  return `json(CASE WHEN ${sql} IS NULL THEN NULL WHEN ${sql} THEN 'true' ELSE 'false' END)`;
}

export function prismaDateJson(sql: string) {
  return `${sql} || 'T00:00:00.000Z'`;
}

interface ColumnKinds {
  booleans?: readonly string[];
  dates?: readonly string[];
}

/** Every column of a table as a Prisma field, with booleans and `@db.Date` columns converted. */
export function tableFields(
  alias: string,
  columns: readonly string[],
  kinds: ColumnKinds = {},
): JsonField[] {
  return columns.map((column) => {
    const sql = `${alias}.${column}`;
    return [
      camelKey(column),
      kinds.booleans?.includes(column)
        ? booleanJson(sql)
        : kinds.dates?.includes(column)
          ? prismaDateJson(sql)
          : sql,
    ] as const;
  });
}

const maximumSafeInteger = "9007199254740991";

/** True when any listed integer would make the NAS JSON serializer reject the response. */
export function unsafeIntegerSql(alias: string, columns: readonly string[]) {
  return columns
    .map((column) => `abs(COALESCE(${alias}.${column}, 0)) > ${maximumSafeInteger}`)
    .join(" OR ");
}
