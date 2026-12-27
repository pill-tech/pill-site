// Whether a release key signed a release manifest: one of the owner's YubiKeys, touched and
// given its PIN. Whoever can write to the release bucket has none of them, so cannot move a
// download or an installer on pill.dev (src/releases.ts).
//
// The checks are pill-tech/pill's, in pill/crates/release/src (root.rs, webauthn.rs,
// sshsig.rs): what a hub or an installer refuses, this refuses. WebCrypto alone, no package.
// What does not read, or is signed by no key of the root, is `false`, never a reason: the
// Worker logs nothing.

/** Over a buffer of their own, so WebCrypto and a Response take them as they are. */
export type Bytes = Uint8Array<ArrayBuffer>;

/** `root.json`: the keys a release may be signed with, and how many of them must. */
export interface Root {
  root_version: number;
  threshold: number;
  keys: readonly RootKey[];
  /** Fingerprints (`SHA256:...`) of keys never taken again. */
  revoked: readonly string[];
}
export interface RootKey {
  id: string;
  /** `sk-ssh-ed25519@openssh.com <key>` or `webauthn-es256 <rp_id> <key> [<credential id>]`. */
  key: string;
  /** The signature must say the PIN was given. A touch it must always say. */
  require_uv: boolean;
}

/**
 * pill/crates/release/keys/root.json: two YubiKeys, each with an OpenSSH and a browser key.
 * A rotation there is a change here, and to the copies in public/install.{sh,ps1}, which
 * test/signature.test.ts holds this to.
 */
export const PINNED_ROOT: Root = {
  root_version: 1,
  threshold: 1,
  keys: [
    {
      id: "yubikey-primary",
      key: "sk-ssh-ed25519@openssh.com AAAAGnNrLXNzaC1lZDI1NTE5QG9wZW5zc2guY29tAAAAIA/+AVc5HgGCHbEVeMJMPMsvSHaN5eXCtIxKR0ENsOgEAAAAEHNzaDpwaWxsLXJlbGVhc2U=",
      require_uv: true,
    },
    {
      id: "yubikey-backup",
      key: "sk-ssh-ed25519@openssh.com AAAAGnNrLXNzaC1lZDI1NTE5QG9wZW5zc2guY29tAAAAIOyWJ9Uz2syL8uvpa9tbe+oIfc/k0fwHFmGIQ8Ytd/mdAAAAEHNzaDpwaWxsLXJlbGVhc2U=",
      require_uv: true,
    },
    {
      id: "yubikey-web-primary",
      key: "webauthn-es256 release-sign.pill.dev MFkwEwYHKoZIzj0CAQYIKoZIzj0DAQcDQgAEr1gJz48a01mX4JzKNo36MR2nHX1Btc773q72vVGuimd8z9KIKBKcgB7iinVlL7SgUytt57Ttnpb3ZGr5SdOowQ==",
      require_uv: true,
    },
    {
      id: "yubikey-web-backup",
      key: "webauthn-es256 release-sign.pill.dev MFkwEwYHKoZIzj0CAQYIKoZIzj0DAQcDQgAEo1uz2Wnt/0aRrd499yJ2o5X1p3Q5pc7vx71VQPXALh+0DoWuwCZaVZKZRBSCxMAQm8Ds1VzmZQOmhNUtIE2Duw==",
      require_uv: true,
    },
  ],
  revoked: [],
};

/** What a manifest is signed as: a signature made for anything else never passes for one. */
const NAMESPACE = "pill-release";

// ---- Bytes ----

/** Throws unless `ok`. Everything below refuses this way, and `isSigned` answers for it. */
function must(ok: unknown): asserts ok {
  if (!ok) throw new Error("refused");
}

/** The bytes as UTF-8 text, a byte order mark kept in it, or undefined when they are not UTF-8. */
export function utf8(bytes: Uint8Array): string | undefined {
  try {
    return new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(bytes);
  } catch {
    return undefined;
  }
}
export const hex = (bytes: Uint8Array): string => Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
export const sha256 = async (bytes: Bytes): Promise<Bytes> => new Uint8Array(await crypto.subtle.digest("SHA-256", bytes));

const encode = (text: string): Bytes => new Uint8Array(new TextEncoder().encode(text));
/** A character a byte: to compare with ASCII, and for btoa. */
const latin1 = (bytes: Uint8Array): string => String.fromCharCode(...bytes);
const integer = (bytes: Uint8Array): bigint => BigInt(`0x${hex(bytes)}`);
const same = (a: Uint8Array, b: Uint8Array): boolean => a.length === b.length && a.every((byte, i) => byte === b[i]);
function join(...parts: readonly Uint8Array[]): Bytes {
  const out = new Uint8Array(parts.reduce((length, part) => length + part.length, 0));
  let at = 0;
  for (const part of parts) {
    out.set(part, at);
    at += part.length;
  }
  return out;
}

/** Base64 in its one form. atob alone also takes spaces, no padding and stray last bits. */
function unbase64(text: string): Bytes {
  const raw = atob(text);
  must(btoa(raw) === text);
  return Uint8Array.from(raw, (c) => c.charCodeAt(0));
}
const unpadded = (bytes: Uint8Array): string => btoa(latin1(bytes)).replace(/=+$/, "");

// ---- A .sig file ----

const SSH = { begin: "-----BEGIN SSH SIGNATURE-----", end: "-----END SSH SIGNATURE-----" };
const WEB = { begin: "-----BEGIN PILL WEBAUTHN SIGNATURE-----", end: "-----END PILL WEBAUTHN SIGNATURE-----" };

/** The signatures in a `.sig` file, each exactly as it stands there. What is around them, or not closed, is left out. */
export function splitSignatures(text: string): string[] {
  const out: string[] = [];
  let open: { from: number; end: string } | undefined;
  let at = 0;
  for (const line of text.split(/(?<=\n)/)) {
    const kind = [SSH, WEB].find(({ begin }) => line.startsWith(begin));
    if (kind) open = { from: at, end: kind.end };
    at += line.length;
    if (open && line.startsWith(open.end)) {
      out.push(text.slice(open.from, at));
      open = undefined;
    }
  }
  return out;
}

/** Whether at least `threshold` keys of `root` signed exactly these bytes, by the `.sig` file's text. */
export async function isSigned(message: Bytes, sig: string, root: Root): Promise<boolean> {
  const signers = new Set<string>();
  for (const armored of splitSignatures(sig)) {
    try {
      const { id } = await (armored.startsWith(WEB.begin) ? webauthn : openssh)(armored, message, root);
      signers.add(id);
      if (signers.size >= root.threshold) return true;
    } catch {
      // Not a signature by this root: another in the file may be.
    }
  }
  return false;
}

/** The root's key on the line that starts with these words. Throws when it has none, or `print` (the hash the key is known by) is revoked. */
function trusted(root: Root, words: readonly string[], print: Uint8Array): RootKey {
  const found = root.keys.find(({ key }) => {
    const line = key.split(" ");
    return words.every((word, i) => word === line[i]);
  });
  must(found && !root.revoked.includes(`SHA256:${unpadded(print)}`));
  return found;
}

/** The flags a YubiKey signs with: touched (0x01) and, where the key asks for it, its PIN given (0x04). */
const present = (flags: number | undefined, { require_uv }: RootKey): boolean => flags !== undefined && (flags & 0x01) !== 0 && (!require_uv || (flags & 0x04) !== 0);

// ---- WebAuthn: a YubiKey used from a browser on release-sign.pill.dev ----

const WEBAUTHN = "webauthn-es256";
/** More than any authenticator or browser writes in one part. */
const PART_MAX = 4096;
/** The order of P-256: r and s are below it. */
const P256_N = 0xffffffff00000000ffffffffffffffffbce6faada7179e84f3b9cac2fc632551n;

/** Checks one armored signature, in its one layout, and answers the key that made it. */
async function webauthn(armored: string, message: Bytes, root: Root): Promise<RootKey> {
  const [begin, version, alg, namespace, rp, pub, auth, client, sig, end, last] = armored.split("\n");
  must(begin === WEB.begin && version === "v=1" && alg === "alg=ES256" && namespace === `ns=${NAMESPACE}`);
  // END and its newline are the last there is: splitSignatures ends it there.
  must(end === WEB.end && last === "");
  const rpId = after("rp=", rp);
  const spki = after("pub=", pub);
  const keyBytes = unbase64(spki);
  const key = trusted(root, [WEBAUTHN, rpId, spki], await sha256(join(encode(`${WEBAUTHN}\0${rpId}\0`), keyBytes)));

  const authenticator = part("auth=", auth);
  must(authenticator.length >= 37 && same(authenticator.subarray(0, 32), await sha256(encode(rpId))) && present(authenticator[32], key));

  const said = part("client=", client);
  const challenge = await sha256(join(encode(`pill-webauthn-v1\0${NAMESPACE}\0`), await sha256(message)));
  const { type, challenge: answered, origin, crossOrigin } = clientData(said);
  must(type === "webauthn.get" && origin === `https://${rpId}` && (crossOrigin === undefined || crossOrigin === false));
  must(answered === unpadded(challenge).replaceAll("+", "-").replaceAll("/", "_"));

  const ecdsa = { name: "ECDSA", namedCurve: "P-256" };
  const imported = await crypto.subtle.importKey("spki", keyBytes, ecdsa, false, ["verify"]);
  must(await crypto.subtle.verify({ name: "ECDSA", hash: "SHA-256" }, imported, strictDer(part("sig=", sig)), join(authenticator, await sha256(said))));
  return key;
}

function after(name: string, line: string | undefined): string {
  must(line !== undefined && line.startsWith(name));
  return line.slice(name.length);
}

/** A part in base64url: not empty, not padded. */
function part(name: string, line: string | undefined): Bytes {
  const text = after(name, line);
  must(/^[\w-]+$/.test(text));
  const bytes = unbase64(text.replaceAll("-", "+").replaceAll("_", "/") + "=".repeat(-text.length & 3));
  must(bytes.length <= PART_MAX);
  return bytes;
}

/** The members of clientDataJSON that are read. None may be said twice: two readers could each take another. */
const READ: readonly string[] = ["type", "challenge", "origin", "crossOrigin"];

/**
 * clientDataJSON's members, read as strictly as serde_json does: JSON.parse also takes a name
 * said twice, half a surrogate pair, any depth, and a number too large to hold.
 */
function clientData(bytes: Bytes): Record<string, unknown> {
  const text = utf8(bytes);
  must(text !== undefined);
  const data: unknown = JSON.parse(text);
  must(typeof data === "object" && data !== null && !Array.isArray(data));
  const names: unknown[] = [];
  let depth = 0;
  let before: unknown;
  // It is JSON, so these are its tokens: strings, marks, and numbers and words.
  for (const [token] of text.matchAll(/"(?:[^"\\]|\\.)*"|[{}[\],:]|[^\s"{}[\],:]+/g)) {
    if (token === "{" || token === "[") must(++depth <= 127);
    else if (token === "}" || token === "]") depth--;
    else if (token === ":" && depth === 1) names.push(before);
    else if (token !== ":" && token !== ",") {
      before = JSON.parse(token);
      must(typeof before === "string" ? !/\p{Surrogate}/u.test(before) : typeof before !== "number" || Number.isFinite(before));
    }
  }
  must(READ.every((name) => names.indexOf(name) === names.lastIndexOf(name)));
  return data as Record<string, unknown>;
}

/**
 * A DER ECDSA signature in its one encoding, as the 64 bytes `r || s` WebCrypto takes. `s` may
 * be the higher or the lower of its two forms: a YubiKey makes either.
 */
function strictDer(der: Bytes): Bytes {
  // At most 72 bytes, so every length is one byte.
  must(der.length <= 72 && der[0] === 0x30 && der[1] === der.length - 2);
  const out = new Uint8Array(64);
  let at = 2;
  for (const end of [32, 64]) {
    const length = der[at + 1];
    must(der[at] === 0x02 && length !== undefined && length > 0 && at + 2 + length <= der.length);
    const [first = 0, second = 0] = der.subarray(at + 2, at + 2 + length);
    // Not negative, and no zero in front but the one that says so.
    must(first < 0x80 && (first !== 0 || (length > 1 && second >= 0x80)));
    const digits = der.subarray(at + (first === 0 ? 3 : 2), at + 2 + length);
    must(digits.length <= 32 && integer(digits) < P256_N);
    out.set(digits, end - digits.length);
    at += 2 + length;
  }
  must(at === der.length);
  return out;
}

// ---- OpenSSH: `ssh-keygen -Y sign` with a YubiKey (PROTOCOL.sshsig, PROTOCOL.u2f) ----

const SK_ED25519 = "sk-ssh-ed25519@openssh.com";
const HASHES: ReadonlyMap<string, string> = new Map([["sha256", "SHA-256"], ["sha512", "SHA-512"]]);
/** The order of Ed25519's base point: s is below it, or the signature is another's, changed. */
const ED25519_L = 2n ** 252n + 27742317777372353535851937790883648493n;

/** Checks one armored signature and answers the key that made it. */
async function openssh(armored: string, message: Bytes, root: Root): Promise<RootKey> {
  // White_Space is what Rust trims; \s is not the same set.
  const body = after(SSH.begin, armored.replace(/\p{White_Space}+$/u, ""));
  must(body.endsWith(SSH.end));
  const sig = reader(unbase64(body.slice(0, -SSH.end.length).replace(/\p{White_Space}+/gu, "")));
  must(latin1(sig.take(6)) === "SSHSIG" && sig.u32() === 1);
  const blob = sig.string();
  // The reserved field is signed as empty, so words in it are nobody's.
  must(latin1(sig.string()) === NAMESPACE && sig.string().length === 0);
  const hash = latin1(sig.string());
  const algorithm = HASHES.get(hash);
  const inner = reader(sig.string());
  must(algorithm && latin1(inner.string()) === SK_ED25519);
  const signature = inner.string();
  const flags = inner.take(1);
  const counter = inner.take(4);
  must(sig.done() && inner.done());
  const key = trusted(root, [SK_ED25519, btoa(latin1(blob))], await sha256(blob));
  must(present(flags[0], key));

  const named = reader(blob);
  must(latin1(named.string()) === SK_ED25519);
  const point = named.string();
  const application = named.string();
  must(named.done());

  const digest = new Uint8Array(await crypto.subtle.digest(algorithm, message));
  const signed = join(encode("SSHSIG"), sshString(encode(NAMESPACE)), sshString(encode("")), sshString(encode(hash)), sshString(digest));
  must(signature.length === 64 && integer(signature.slice(32).reverse()) < ED25519_L);
  const imported = await crypto.subtle.importKey("raw", point, "Ed25519", false, ["verify"]);
  must(await crypto.subtle.verify("Ed25519", imported, signature, join(await sha256(application), flags, counter, await sha256(signed))));
  return key;
}

/** Bytes as SSH writes a string: their length, then them. */
function sshString(bytes: Uint8Array): Bytes {
  const out = join(new Uint8Array(4), bytes);
  new DataView(out.buffer).setUint32(0, bytes.length);
  return out;
}

/** Reads what SSH wrote, in order. Throws where it is cut short. */
function reader(bytes: Bytes) {
  let at = 0;
  const take = (length: number): Bytes => {
    must(length <= bytes.length - at);
    at += length;
    return bytes.subarray(at - length, at);
  };
  const u32 = (): number => {
    const four = take(4);
    return new DataView(four.buffer, four.byteOffset, 4).getUint32(0);
  };
  return { take, u32, string: (): Bytes => take(u32()), done: (): boolean => at === bytes.length };
}
