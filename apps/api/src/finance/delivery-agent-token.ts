import { createHash, timingSafeEqual } from "node:crypto";

export function hashDeliveryAgentToken(token: string) {
  return createHash("sha256").update(token).digest("hex");
}

export function deliveryAgentToken(authorization: string | null | undefined) {
  const token = authorization?.match(/^Bearer\s+(.+)$/i)?.[1];
  const prefix = token?.match(/^mna_([a-f0-9]{10})_/)?.[1];
  return token && prefix ? { token, prefix } : null;
}

export function matchesDeliveryAgentHash(stored: string, presented: string) {
  const storedBytes = Buffer.from(stored);
  const presentedBytes = Buffer.from(presented);
  return (
    storedBytes.length === presentedBytes.length && timingSafeEqual(storedBytes, presentedBytes)
  );
}
