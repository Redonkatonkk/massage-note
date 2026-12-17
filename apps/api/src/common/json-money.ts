export function jsonSafeInteger(value: bigint): number {
  const amount = Number(value);
  if (!Number.isSafeInteger(amount)) throw new RangeError("金额超出 JSON 安全整数范围");
  return amount;
}

/** Converts bigint money to safe JSON numbers, dates to ISO strings and drops undefined fields, as API responses do. */
export function toJsonSafe(value: unknown): unknown {
  if (typeof value === "bigint") return jsonSafeInteger(value);
  if (Array.isArray(value)) return value.map(toJsonSafe);
  if (value instanceof Date) return value.toISOString();
  if (value === null || typeof value !== "object") {
    return value;
  }
  if ("toJSON" in value && typeof value.toJSON === "function") {
    return toJsonSafe(value.toJSON());
  }
  return Object.fromEntries(
    Object.entries(value)
      .filter(([, entry]) => entry !== undefined)
      .map(([key, entry]) => [key, toJsonSafe(entry)]),
  );
}
