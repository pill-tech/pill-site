// Signs as a release YubiKey would, with pill-tech/pill's published test keys
// (pill/crates/release/src/keys.rs, `test`): no signature here is any real key's. Each part of
// a signature can be given, to make the ones that must be refused.

import { createECDH, createHash, createPrivateKey, createPublicKey, type KeyObject, sign } from "node:crypto";

import type { Root } from "../src/signature.ts";

export const RP = "release-sign.pill.dev";
export const APPLICATION = "ssh:pill-release";
export const UP = 0x01;
export const UV = 0x04;

type Data = string | Uint8Array;
export const hash = (data: Data, algorithm = "sha256"): Buffer => createHash(algorithm).update(data).digest();
const seed = (label: string) => hash(`pill-release test key: ${label}`);

// ---- WebAuthn ----

export interface WebKey {
  spki: Buffer;
  secret: KeyObject;
}
export function webKey(label: string): WebKey {
  const ecdh = createECDH("prime256v1");
  ecdh.setPrivateKey(seed(label));
  const point = ecdh.getPublicKey();
  const part = (from: number) => point.subarray(from, from + 32).toString("base64url");
  const secret = createPrivateKey({ format: "jwk", key: { kty: "EC", crv: "P-256", d: seed(label).toString("base64url"), x: part(1), y: part(33) } });
  return { spki: createPublicKey(secret).export({ format: "der", type: "spki" }), secret };
}
export const WEB = webKey("webauthn-primary");
export const WEB_STRANGER = webKey("webauthn-stranger");
export const webLine = (key: WebKey, rp = RP) => `webauthn-es256 ${rp} ${key.spki.toString("base64")}`;

export const challengeOf = (message: Data, namespace = "pill-release") => hash(Buffer.concat([Buffer.from(`pill-webauthn-v1\0${namespace}\0`), hash(message)])).toString("base64url");
export function authenticatorData(flags = UP | UV, rp = RP, counter = 7): Buffer {
  const rest = Buffer.alloc(5, flags);
  rest.writeUInt32BE(counter, 1);
  return Buffer.concat([hash(rp), rest]);
}

const N = 0xffffffff00000000ffffffffffffffffbce6faada7179e84f3b9cac2fc632551n;
const toInt = (bytes: Uint8Array) => BigInt(`0x${Buffer.from(bytes).toString("hex")}`);
function derInt(value: bigint): Buffer {
  const digits = Buffer.from(value.toString(16).padStart(64, "0"), "hex");
  const from = digits.findIndex((b) => b !== 0);
  const least = digits.subarray(from < 0 ? 31 : from);
  const bytes = (least[0] ?? 0) >= 0x80 ? Buffer.concat([Buffer.of(0), least]) : least;
  return Buffer.concat([Buffer.of(2, bytes.length), bytes]);
}
export const der = (r: bigint, s: bigint) => {
  const both = Buffer.concat([derInt(r), derInt(s)]);
  return Buffer.concat([Buffer.of(0x30, both.length), both]);
};

export interface WebParts {
  key?: WebKey;
  rp?: string;
  namespace?: string;
  flags?: number;
  auth?: Uint8Array;
  client?: Data;
  /** Which of the two forms of `s` comes out. */
  high?: boolean;
  /** Changes the DER once it is made. */
  der?: (der: Buffer) => Uint8Array;
  /** What the armor says, when it is not what was signed. */
  said?: { namespace?: string; key?: WebKey };
}
export function webauthnSig(message: Data, p: WebParts = {}): string {
  const { key = WEB, rp = RP, namespace = "pill-release", flags = UP | UV, high = false, said = {} } = p;
  const auth = p.auth ?? authenticatorData(flags, rp);
  const client = Buffer.from(p.client ?? `{"type":"webauthn.get","challenge":"${challengeOf(message, namespace)}","origin":"https://${rp}","crossOrigin":false}`);
  const raw = sign("sha256", Buffer.concat([auth, hash(client)]), { key: key.secret, dsaEncoding: "ieee-p1363" });
  const s = toInt(raw.subarray(32));
  const made = der(toInt(raw.subarray(0, 32)), s > N / 2n === high ? s : N - s);
  const part = (bytes: Uint8Array) => Buffer.from(bytes).toString("base64url");
  return `-----BEGIN PILL WEBAUTHN SIGNATURE-----
v=1
alg=ES256
ns=${said.namespace ?? namespace}
rp=${rp}
pub=${(said.key ?? key).spki.toString("base64")}
auth=${part(auth)}
client=${part(client)}
sig=${part(p.der ? p.der(made) : made)}
-----END PILL WEBAUTHN SIGNATURE-----
`;
}

// ---- OpenSSH ----

export interface SshKey {
  raw: Buffer;
  secret: KeyObject;
}
export function sshKey(label: string): SshKey {
  const secret = createPrivateKey({ key: Buffer.concat([Buffer.from("302e020100300506032b657004220420", "hex"), seed(label)]), format: "der", type: "pkcs8" });
  return { raw: createPublicKey(secret).export({ format: "der", type: "spki" }).subarray(-32), secret };
}
export const SK = sshKey("primary");
export const SK_STRANGER = sshKey("stranger");

export function sshString(data: Data): Buffer {
  const bytes = Buffer.from(data);
  const length = Buffer.alloc(4);
  length.writeUInt32BE(bytes.length);
  return Buffer.concat([length, bytes]);
}
export const skBlob = (key: SshKey, application = APPLICATION) => Buffer.concat([sshString("sk-ssh-ed25519@openssh.com"), sshString(key.raw), sshString(application)]);
export const skLine = (key: SshKey, application = APPLICATION) => `sk-ssh-ed25519@openssh.com ${skBlob(key, application).toString("base64")}`;
export const armor = (blob: Uint8Array) => `-----BEGIN SSH SIGNATURE-----\n${Buffer.from(blob).toString("base64").replace(/.{70}(?=.)/g, "$&\n")}\n-----END SSH SIGNATURE-----\n`;

export interface SshParts {
  key?: SshKey;
  application?: string;
  namespace?: string;
  flags?: number;
  hash?: string;
  magic?: string;
  version?: number;
  reserved?: string;
  /** The signature's own kind, beside its key's. */
  kind?: string;
  /** Changes the 64 bytes once they are made. */
  edit?: (signature: Buffer) => Uint8Array;
  /** Bytes after the counter, and after all of it. */
  inside?: Uint8Array;
  behind?: Uint8Array;
  /** What the blob says, when it is not what was signed. */
  said?: { key?: Buffer; namespace?: string };
}
export function sshSig(message: Data, p: SshParts = {}): string {
  const { key = SK, application = APPLICATION, namespace = "pill-release", flags = UP | UV, hash: name = "sha512", kind = "sk-ssh-ed25519@openssh.com", said = {} } = p;
  const algorithm = ["sha256", "sha512", "sha1"].includes(name) ? name : "sha512";
  const signed = Buffer.concat([Buffer.from("SSHSIG"), sshString(namespace), sshString(""), sshString(name), sshString(hash(message, algorithm))]);
  const presence = Buffer.of(flags, 0, 0, 0, 7);
  const made = sign(null, Buffer.concat([hash(application), presence, hash(signed)]), key.secret);
  const inner = Buffer.concat([sshString(kind), sshString(p.edit ? p.edit(made) : made), presence, p.inside ?? Buffer.alloc(0)]);
  const head = Buffer.concat([Buffer.from(p.magic ?? "SSHSIG"), Buffer.of(0, 0, 0, p.version ?? 1)]);
  const parts = [said.key ?? skBlob(key, application), said.namespace ?? namespace, p.reserved ?? "", name, inner].map(sshString);
  return armor(Buffer.concat([head, ...parts, p.behind ?? Buffer.alloc(0)]));
}

/** A root like the pinned one, of the test keys. */
export const TEST_ROOT: Root = {
  root_version: 1,
  threshold: 1,
  keys: [
    { id: "yubikey-primary", key: skLine(SK), require_uv: true },
    { id: "yubikey-web-primary", key: webLine(WEB), require_uv: true },
  ],
  revoked: [],
};
