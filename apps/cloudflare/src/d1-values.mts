// Column names repeat on every row; converting each name once keeps large reads within the Workers Free CPU budget.
const camelNames = new Map<string, string>();

function camelName(key: string) {
  let name = camelNames.get(key);
  if (name === undefined) {
    name = key.replace(/_([a-z])/g, (_, letter: string) => letter.toUpperCase());
    if (camelNames.size < 4096) camelNames.set(key, name);
  }
  return name;
}

export function camelize(row: Record<string, unknown>) {
  const result: Record<string, unknown> = {};
  for (const key in row) result[camelName(key)] = row[key];
  return result;
}

// Read integer money through SQLite text to avoid the D1 JavaScript Number conversion.
export function moneyProjection(alias: string, fields: readonly string[]) {
  return fields.map((field) => `CAST(${alias}.${field} AS TEXT) AS __${field}`).join(", ");
}

export function restoreMoneyColumns(row: Record<string, unknown>) {
  // Same key order as copying the row and replacing each "__name" with "name", but without `delete`, which would
  // move every row to V8's slow dictionary representation.
  const result: Record<string, unknown> = {};
  for (const key in row) {
    if (key.charCodeAt(0) !== 95 || key.charCodeAt(1) !== 95) result[key] = row[key];
  }
  for (const key in row) {
    if (key.charCodeAt(0) === 95 && key.charCodeAt(1) === 95) {
      const raw = row[key] as string | null;
      result[key.slice(2)] = raw === null ? null : BigInt(raw);
    }
  }
  return result;
}

export function prismaDate(day: string | null) {
  return day === null ? null : `${day}T00:00:00.000Z`;
}

export function serializeMembership(row: Record<string, unknown>) {
  return camelize({
    ...row,
    is_service_provider: Boolean(row.is_service_provider),
    closing_delivery_enabled: Boolean(row.closing_delivery_enabled),
    daily_settlement_enabled: Boolean(row.daily_settlement_enabled),
  });
}

const centLimb = 4_294_967_296;

// PostgreSQL sums BIGINT columns into NUMERIC. Two integer limbs preserve the
// same sums in D1 without an overflow or a JavaScript Number conversion.
export function centTotal(column: string, key: string) {
  return `CAST(SUM(${column} / ${centLimb}) AS TEXT) AS ${key}High, CAST(SUM(${column} % ${centLimb}) AS TEXT) AS ${key}Low`;
}

export function readCentTotal(row: Record<string, unknown>, key: string) {
  return (
    BigInt((row[`${key}High`] ?? "0") as string) * BigInt(centLimb) +
    BigInt((row[`${key}Low`] ?? "0") as string)
  );
}
