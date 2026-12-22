import { createSign, generateKeyPairSync, type KeyObject } from "node:crypto";

// Test stand-ins for Google's session-cookie signing keys and a service account: RSA keys made per test run, public
// keys wrapped in self-signed X.509 certificates as Google publishes them. Nothing here is a real credential.

export const TEST_PROJECT_ID = "massage-note-auth-test";
export const TEST_CLIENT_EMAIL = "fixture@massage-note-auth-test.iam.gserviceaccount.com";

function der(tag: number, ...parts: Uint8Array[]): Uint8Array {
  const length = parts.reduce((sum, part) => sum + part.length, 0);
  const header =
    length < 0x80
      ? [tag, length]
      : length < 0x100
        ? [tag, 0x81, length]
        : [tag, 0x82, length >> 8, length & 0xff];
  return Buffer.concat([Uint8Array.from(header), ...parts]);
}

const SHA256_WITH_RSA = der(
  0x30,
  der(0x06, Uint8Array.from([0x2a, 0x86, 0x48, 0x86, 0xf7, 0x0d, 0x01, 0x01, 0x0b])),
  der(0x05),
);
const name = (common: string) =>
  der(
    0x30,
    der(
      0x31,
      der(0x30, der(0x06, Uint8Array.from([0x55, 0x04, 0x03])), der(0x0c, Buffer.from(common))),
    ),
  );
const time = (value: string) => der(0x17, Buffer.from(value));

/** A self-signed X.509 v3 certificate PEM for the key pair, in the shape of Google's published certificates. */
export function certificatePem(
  publicKey: KeyObject,
  privateKey: KeyObject,
  common = "securetoken.system.gserviceaccount.com",
): string {
  const spki = publicKey.export({ type: "spki", format: "der" });
  const tbs = der(
    0x30,
    der(0xa0, der(0x02, Uint8Array.from([2]))),
    der(0x02, Uint8Array.from([0x01, 0x23, 0x45, 0x67])),
    SHA256_WITH_RSA,
    name(common),
    der(0x30, time("260101000000Z"), time("491231235959Z")),
    name(common),
    spki,
  );
  const signature = createSign("RSA-SHA256").update(tbs).sign(privateKey);
  const certificate = der(
    0x30,
    tbs,
    SHA256_WITH_RSA,
    der(0x03, Buffer.concat([Uint8Array.from([0]), signature])),
  );
  return `-----BEGIN CERTIFICATE-----\n${Buffer.from(certificate)
    .toString("base64")
    .match(/.{1,64}/g)!
    .join("\n")}\n-----END CERTIFICATE-----\n`;
}

export function rsaKeys() {
  const { publicKey, privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
  return {
    publicKey,
    privateKey,
    certificate: certificatePem(publicKey, privateKey),
    privateKeyPem: privateKey.export({ type: "pkcs8", format: "pem" }).toString(),
  };
}

const base64Url = (value: string | Uint8Array) => Buffer.from(value).toString("base64url");

/** Signs header.payload with RS256 (or leaves the signature empty), as Google signs session cookies. */
export function signJwt(
  header: object,
  payload: object,
  privateKey: KeyObject | undefined,
): string {
  const input = `${base64Url(JSON.stringify(header))}.${base64Url(JSON.stringify(payload))}`;
  return `${input}.${privateKey ? createSign("RSA-SHA256").update(input).sign(privateKey).toString("base64url") : ""}`;
}

/** The claims of a session cookie Google would issue for the test project. */
export function sessionClaims(
  now = Math.floor(Date.now() / 1000),
  uid = "firebase-user-1",
): Record<string, unknown> {
  return {
    iss: `https://session.firebase.google.com/${TEST_PROJECT_ID}`,
    aud: TEST_PROJECT_ID,
    auth_time: now - 600,
    user_id: uid,
    sub: uid,
    iat: now - 60,
    exp: now + 14 * 24 * 3600,
    phone_number: "+15555550100",
    firebase: { identities: { phone: ["+15555550100"] }, sign_in_provider: "phone" },
  };
}
