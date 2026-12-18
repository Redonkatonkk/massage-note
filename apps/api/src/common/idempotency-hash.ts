import { createHash } from "node:crypto";
import { compareText } from "@massage-note/domain";

function canonicalValue(value: unknown): unknown {
  if (typeof value === "bigint") return value.toString();
  if (value instanceof Date) return value.toISOString();
  if (Array.isArray(value)) return value.map(canonicalValue);
  if (value !== null && typeof value === "object") {
    return Object.fromEntries(
      Object.entries(value)
        .filter(([, entry]) => entry !== undefined)
        .sort(([left], [right]) => compareText(left, right))
        .map(([key, entry]) => [key, canonicalValue(entry)]),
    );
  }
  return value;
}

export function idempotencyRequestHash(payload: unknown): string {
  const encoded = JSON.stringify(canonicalValue(payload)) ?? "null";
  return createHash("sha256").update(encoded).digest("hex");
}
