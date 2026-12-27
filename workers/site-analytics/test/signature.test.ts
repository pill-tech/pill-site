// The release signature, by pill-tech/pill's own vectors: what its hubs, nodes, apps and
// installers take and refuse, this does. The lists follow pill/crates/release/tests/webauthn.rs
// and openssh.rs, and ota-verify-vectors.json is the file its Rust makes for its Swift and Kotlin.

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

import { type Bytes, isSigned, PINNED_ROOT, type Root, splitSignatures } from "../src/signature.ts";
import { APPLICATION, armor, authenticatorData, challengeOf, der, hash, RP, SK, SK_STRANGER, skBlob, skLine, sshKey, sshSig, TEST_ROOT, UP, UV, WEB, WEB_STRANGER, webauthnSig, webLine } from "./signing.ts";

const file = (path: string): Bytes => new Uint8Array(readFileSync(new URL(path, import.meta.url)));
const text = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");
const M = new TextEncoder().encode('{\n  "channel": "stable"\n}\n');
const takes = (sig: string, root = TEST_ROOT, message: Bytes = M) => isSigned(message, sig, root);
type Case = readonly [what: string, sig: string, taken: boolean];
const hold = (kind: string, cases: readonly Case[]) => {
  for (const [what, sig, taken] of cases) test(`${kind}, ${what}: ${taken ? "taken" : "refused"}`, async () => assert.equal(await takes(sig), taken));
};

// ---- WebAuthn ----

const c = challengeOf(M);
const o = `https://${RP}`;
const all = `"type":"webauthn.get","challenge":"${c}","origin":"${o}"`;
const client = (json: string | Uint8Array) => webauthnSig(M, { client: json });
const auth = (bytes: Uint8Array) => webauthnSig(M, { auth: bytes });
const changed = (change: (der: Buffer) => Uint8Array) => webauthnSig(M, { der: change });
const bytes = (...parts: readonly (string | Uint8Array | readonly number[])[]) => Buffer.concat(parts.map((p) => (typeof p === "string" ? Buffer.from(p) : Buffer.from(p))));

hold("WebAuthn", [
  ["low s", webauthnSig(M), true],
  ["high s", webauthnSig(M, { high: true }), true],
  ["an extension after the counter", auth(bytes(authenticatorData(UP | UV | 0x80, RP, 0xffffffff), [0xa1, 0x63], "abc", [0xf5])), true],
  ["touched, no PIN", webauthnSig(M, { flags: UP }), false],
  ["PIN, no touch", webauthnSig(M, { flags: UV }), false],
  ["no flags", webauthnSig(M, { flags: 0 }), false],
  ["another site's authenticatorData", auth(authenticatorData(UP | UV, "pill.dev")), false],
  ["authenticatorData cut short", auth(authenticatorData().subarray(0, 36)), false],
]);

hold("clientDataJSON", [
  ["no crossOrigin", client(`{${all}}`), true],
  ["another order, spaced", client(` {\n\t"origin" : "${o}" , "challenge":"${c}",\r\n"type":"webauthn.get"} `), true],
  ["members of its own", client(`{${all},"crossOrigin":false,"other_keys_can_be_added_here":"do not compare clientDataJSON against a template","x":{"type":[1,-2.5e+3,0,true,null,{},[]]},"y":"é\\ud83d\\ude00\\/"}`), true],
  ["a name written with an escape", client(`{"\\u0074ype":"webauthn.get","challenge":"${c}","origin":"${o}"}`), true],
  ["another case beside it", client(`{${all},"Type":"x","ORIGIN":1}`), true],
  ["another name twice", client(`{${all},"a":1,"a":2}`), true],
  ["marks and names inside strings", client(`{${all},"a":"\\",\\"type\\":{[","b":{"type":"x","type":"y"}}`), true],
  ["webauthn.create", client(`{"type":"webauthn.create","challenge":"${c}","origin":"${o}"}`), false],
  ["another case of webauthn.get", client(`{"type":"WebAuthn.Get","challenge":"${c}","origin":"${o}"}`), false],
  ["Type for type", client(`{"Type":"webauthn.get","challenge":"${c}","origin":"${o}"}`), false],
  ["another challenge", client(`{"type":"webauthn.get","challenge":"${"A".repeat(43)}","origin":"${o}"}`), false],
  ["the challenge padded", client(`{"type":"webauthn.get","challenge":"${c}=","origin":"${o}"}`), false],
  ["http", client(`{"type":"webauthn.get","challenge":"${c}","origin":"http://${RP}"}`), false],
  ["a port", client(`{"type":"webauthn.get","challenge":"${c}","origin":"${o}:8443"}`), false],
  ["a longer origin", client(`{"type":"webauthn.get","challenge":"${c}","origin":"${o}.example"}`), false],
  ["an origin with a weightless character", client(`{"type":"webauthn.get","challenge":"${c}","origin":"https://release-\\u00adsign.pill.dev"}`), false],
  ["a NUL in the type", client(`{"type":"webauthn.get\\u0000","challenge":"${c}","origin":"${o}"}`), false],
  ["no type", client(`{"challenge":"${c}","origin":"${o}"}`), false],
  ["no challenge", client(`{"type":"webauthn.get","origin":"${o}"}`), false],
  ["no origin", client(`{"type":"webauthn.get","challenge":"${c}"}`), false],
  ["the type in an array", client(`{"type":["webauthn.get"],"challenge":"${c}","origin":"${o}"}`), false],
  ["type twice", client(`{${all},"type":"webauthn.get"}`), false],
  ["type twice, another first", client(`{"type":"webauthn.create",${all}}`), false],
  ["type twice, once an escape", client(`{${all},"\\u0074ype":"webauthn.get"}`), false],
  ["challenge twice", client(`{"challenge":"x",${all}}`), false],
  ["origin twice", client(`{${all},"origin":"${o}"}`), false],
  ["crossOrigin twice", client(`{${all},"crossOrigin":false,"crossOrigin":false}`), false],
  ["crossOrigin true", client(`{${all},"crossOrigin":true}`), false],
  ["crossOrigin null", client(`{${all},"crossOrigin":null}`), false],
  ['crossOrigin "false"', client(`{${all},"crossOrigin":"false"}`), false],
  ["crossOrigin 0", client(`{${all},"crossOrigin":0}`), false],
  ["the right words in a string", client(`{"x":"{${all.replaceAll('"', '\\"')}}","type":"webauthn.get","challenge":"x","origin":"${o}"}`), false],
  ["the right words one object down", client(`{"x":{${all}}}`), false],
  ["an array around it", client(`[{${all}}]`), false],
  ["a second object", client(`{${all}}{}`), false],
  ["a byte after it", client(`{${all}}x`), false],
  ["a NUL after it", client(`{${all}}\0`), false],
  ["a last comma", client(`{${all},}`), false],
  ["cut short", client(`{${all}`), false],
  ["a comment", client(`{${all}/**/}`), false],
  ["a bare name", client(`{${all},a:1}`), false],
  ["a single-quoted string", client(`{${all},'a':1}`), false],
  ["a leading zero", client(`{${all},"a":01}`), false],
  ["a number with no digits", client(`{${all},"a":-}`), false],
  ["a number too large", client(`{${all},"a":1e999}`), false],
  ["a newline in a string", client(`{${all},"a":"\n"}`), false],
  ["an unknown escape", client(`{${all},"a":"\\x41"}`), false],
  ["half a surrogate pair", client(`{${all},"a":"\\ud83d"}`), false],
  ["half a surrogate pair in a name", client(`{${all},"\\udc00":1}`), false],
  ["a byte order mark", client(`\uFEFF{${all}}`), false],
  ["nested as deep as serde_json goes", client(`{${all},"a":${"[".repeat(126)}${"]".repeat(126)}}`), true],
  ["nested one deeper", client(`{${all},"a":${"[".repeat(127)}${"]".repeat(127)}}`), false],
  ["not JSON", client("webauthn.get"), false],
  ["an empty object", client("{}"), false],
  ["null", client("null"), false],
  ...([["not UTF-8", [0xff]], ["an overlong encoding", [0xc0, 0xaf]], ["a surrogate's encoding", [0xed, 0xa0, 0x80]], ["a character cut short", [0xe2, 0x82]]] as const).map(
    ([what, bad]): Case => [what, client(bytes(`{${all},"a":"`, bad, '"}')), false],
  ),
]);

/** Changed once its r is as `is` asks: what a lax reader would still take. */
const shaped = (is: (der: Buffer) => boolean, change: (der: Buffer) => Uint8Array): string => {
  for (;;) {
    let hit = false;
    const sig = changed((d) => ((hit = is(d)) ? change(d) : d));
    if (hit) return sig;
  }
};
hold("DER", [
  ...[1, 2, 9, 64].flatMap((more): Case[] => [
    [`${more} bytes after it`, changed((d) => bytes(d, new Uint8Array(more))), false],
    [`${more} bytes inside its sequence`, changed((d) => bytes([0x30, (d[1] ?? 0) + more], d.subarray(2), new Uint8Array(more))), false],
  ]),
  ["cut short", changed((d) => d.subarray(0, -1)), false],
  ["empty but for its mark", changed(() => bytes([0x30])), false],
  ["a long-form length", changed((d) => bytes([0x30, 0x81], d.subarray(1))), false],
  ["a length not its own", changed((d) => bytes([0x30, (d[1] ?? 0) - 1], d.subarray(2))), false],
  ["a padded r", shaped((d) => d[3] === 32, (d) => bytes([0x30, (d[1] ?? 0) + 1, 2, 33, 0], d.subarray(4))), false],
  ["a negative r", shaped((d) => d[3] === 33, (d) => bytes([0x30, (d[1] ?? 0) - 1, 2, 32], d.subarray(5))), false],
  ["r of 0", changed(() => bytes([0x30, 6, 2, 1, 0, 2, 1, 1])), false],
  ["s of 0", changed(() => bytes([0x30, 6, 2, 1, 1, 2, 1, 0])), false],
  ["an empty r", changed(() => bytes([0x30, 5, 2, 0, 2, 1, 1])), false],
  ["r and s of 1", changed(() => bytes([0x30, 6, 2, 1, 1, 2, 1, 1])), false],
  ["r of n", changed(() => der(0xffffffff00000000ffffffffffffffffbce6faada7179e84f3b9cac2fc632551n, 1n)), false],
  ["s of n", changed(() => der(1n, 0xffffffff00000000ffffffffffffffffbce6faada7179e84f3b9cac2fc632551n)), false],
  ["a bit flipped", changed((d) => bytes(d.subarray(0, -1), [(d.at(-1) ?? 0) ^ 1])), false],
  ["r || s, not DER", changed(() => new Uint8Array(64).fill(0x11)), false],
]);

const good = webauthnSig(M);
const line = (name: string) => good.split("\n").find((l) => l.startsWith(name)) ?? "";
hold("WebAuthn", [
  ["another key", webauthnSig(M, { key: WEB_STRANGER }), false],
  ["another key said to be ours", webauthnSig(M, { key: WEB_STRANGER, said: { key: WEB } }), false],
  ["our key for another site", webauthnSig(M, { rp: "pill.dev" }), false],
  ["another message", webauthnSig("another"), false],
  ["another namespace", webauthnSig(M, { namespace: "pill-whats-new" }), false],
  ["another namespace said to be ours", webauthnSig(M, { namespace: "pill-whats-new", said: { namespace: "pill-release" } }), false],
  ["ours said to be another", webauthnSig(M, { said: { namespace: "pill-whats-new" } }), false],
  // The armor: its one layout.
  ["no last newline", good.trimEnd(), false],
  ["CRLF", good.replaceAll("\n", "\r\n"), false],
  ["v=2", good.replace("v=1\n", "v=2\n"), false],
  ["alg=RS256", good.replace("ES256", "RS256"), false],
  ["an unknown line", good.replace("v=1\n", "v=1\nx=1\n"), false],
  ["a line twice", good.replace("v=1\n", "v=1\nv=1\n"), false],
  ["a line left out", good.replace("alg=ES256\n", ""), false],
  ["two lines swapped", good.replace(`${line("ns=")}\n${line("rp=")}`, `${line("rp=")}\n${line("ns=")}`), false],
  ["base64url padded", good.replace(line("auth="), `${line("auth=")}==`), false],
  // 37 bytes leave 4 bits over in the last letter.
  ["base64url with its other bits set", good.replace(line("auth="), line("auth=").replace(/.$/, (last) => String.fromCharCode(last.charCodeAt(0) + 1))), false],
  ["base64 for base64url", good.replace(line("auth="), line("auth=").replace(/[A-Za-z0-9_-]$/, "+")), false],
  ["an empty part", good.replace(line("sig="), "sig="), false],
  ["a part too long", client(`{${all},"a":"${"a".repeat(5000)}"}`), false],
  ["a space in a part", good.replace("client=", "client= "), false],
  ["the key without its padding", good.replace(line("pub="), line("pub=").replaceAll("=", "").replace("pub", "pub=")), false],
  ["another BEGIN", good.replace("BEGIN PILL", "BEGIN  PILL"), false],
  ["another END", good.replace("-----END PILL WEBAUTHN SIGNATURE-----", "-----END PILL WEBAUTHN SIGNATURE-----x"), false],
  ["nothing", "", false],
]);

test("WebAuthn: r and s of every length, in both forms", async () => {
  for (let i = 0; i < 200; i++) {
    const m = new Uint8Array(4).fill(i);
    for (const high of [false, true]) {
      const sig = webauthnSig(m, { high });
      assert.equal(await takes(sig, TEST_ROOT, m), true, sig);
      assert.equal(await takes(sig), false);
    }
  }
});

// ---- OpenSSH ----

const L = 2n ** 252n + 27742317777372353535851937790883648493n;
/** The same signature with the order added to `s`: good to a lax reader. */
const addL = (signature: Buffer) => {
  const s = BigInt(`0x${Buffer.from(signature.subarray(32)).reverse().toString("hex")}`) + L;
  return Buffer.concat([signature.subarray(0, 32), Buffer.from(s.toString(16).padStart(64, "0"), "hex").reverse()]);
};
const ssh = sshSig(M);
hold("OpenSSH", [
  ["sha512", ssh, true],
  ["sha256", sshSig(M, { hash: "sha256" }), true],
  ["other flags beside them", sshSig(M, { flags: UP | UV | 0x40 }), true],
  ["touched, no PIN", sshSig(M, { flags: UP }), false],
  ["PIN, no touch", sshSig(M, { flags: UV }), false],
  ["no flags", sshSig(M, { flags: 0 }), false],
  ["its reserved field filled", sshSig(M, { reserved: "x" }), false],
  ["s of L and more", sshSig(M, { edit: addL }), false],
  ["a bit flipped", sshSig(M, { edit: (s) => bytes(s.subarray(0, 63), [(s[63] ?? 0) ^ 1]) }), false],
  ["63 bytes", sshSig(M, { edit: (s) => s.subarray(1) }), false],
  ["65 bytes", sshSig(M, { edit: (s) => bytes(s, [0]) }), false],
  ["another hash", sshSig(M, { hash: "sha1" }), false],
  ["a hash that is an object's own word", sshSig(M, { hash: "constructor" }), false],
  ["no SSHSIG mark", sshSig(M, { magic: "SSHSIX" }), false],
  ["version 2", sshSig(M, { version: 2 }), false],
  ["a signature of another kind than its key", sshSig(M, { kind: "ssh-ed25519" }), false],
  ["bytes after the counter", sshSig(M, { inside: Buffer.of(UP | UV, 0, 0, 0, 9) }), false],
  ["bytes after it", sshSig(M, { behind: Buffer.of(0) }), false],
  ["another key", sshSig(M, { key: SK_STRANGER }), false],
  ["another key said to be ours", sshSig(M, { key: SK_STRANGER, said: { key: skBlob(SK) } }), false],
  ["our key for another application", sshSig(M, { application: "ssh:pill-tags" }), false],
  ["another application said to be ours", sshSig(M, { application: "ssh:pill-tags", said: { key: skBlob(SK, APPLICATION) } }), false],
  ["another message", sshSig("another"), false],
  ["another namespace", sshSig(M, { namespace: "git" }), false],
  ["another namespace said to be ours", sshSig(M, { namespace: "git", said: { namespace: "pill-release" } }), false],
  ["ours said to be another", sshSig(M, { said: { namespace: "git" } }), false],
  ["no last newline", ssh.trimEnd(), true],
  ["CRLF", ssh.replaceAll("\n", "\r\n"), true],
  ["on one line", ssh.replace(/(?<=[A-Za-z0-9+/=])\n(?=[A-Za-z0-9+/=])/g, ""), true],
  ["a word after its END", ssh.replace(/\n$/, " x\n"), false],
  ["a byte order mark after its END", ssh.replace(/\n$/, "\uFEFF\n"), false],
  ["a byte order mark in its base64", ssh.replace("\nU1", "\n\uFEFFU1"), false],
  ["a mark in its base64", ssh.replace("\nU1", "\nU-"), false],
  ["cut short", armor(Buffer.from("SSHSIG")), false],
  ["empty", "-----BEGIN SSH SIGNATURE-----\n-----END SSH SIGNATURE-----\n", false],
  ["a length past its end", armor(bytes("SSHSIG", [0, 0, 0, 1, 0xff, 0xff, 0xff, 0xff], "x")), false],
]);

test("a plain Ed25519 key signs for no root, one that names it included", async () => {
  // As `ssh-keygen -Y sign` makes it with a key in a file: the key's kind is `ssh-ed25519`.
  const vector = VECTORS.vectors.find((v) => v.name === "ed25519-valid");
  assert.ok(vector);
  assert.equal(await takes(vector.sig, vector.root, new Uint8Array(Buffer.from(vector.manifest_b64, "base64"))), false);
});

// ---- The root ----

test("a revoked key, by its fingerprint, is refused, and the root's others are not", async () => {
  const print = (...parts: Buffer[]) => `SHA256:${hash(Buffer.concat(parts)).toString("base64").replace(/=+$/, "")}`;
  const web = { ...TEST_ROOT, revoked: [print(Buffer.from(`webauthn-es256\0${RP}\0`), WEB.spki)] };
  assert.deepEqual([await takes(good, web), await takes(ssh, web)], [false, true]);
  const sk = { ...TEST_ROOT, revoked: [print(skBlob(SK))] };
  assert.deepEqual([await takes(good, sk), await takes(ssh, sk)], [true, false]);
});

test("a key that asks for no PIN still needs its touch", async () => {
  const root = { ...TEST_ROOT, keys: TEST_ROOT.keys.map((k) => ({ ...k, require_uv: false })) };
  for (const sign of [webauthnSig, sshSig]) assert.deepEqual([await takes(sign(M, { flags: UP }), root), await takes(sign(M, { flags: UV }), root)], [true, false]);
});

test("a threshold is of keys, not signatures, and none is never enough", async () => {
  const two = { ...TEST_ROOT, threshold: 2 };
  assert.equal(await takes(good + ssh, two), true);
  assert.equal(await takes(good + webauthnSig(M, { high: true }), two), false);
  for (const sig of ["", webauthnSig(M, { key: WEB_STRANGER })]) assert.equal(await takes(sig, { ...TEST_ROOT, threshold: 0 }), false);
});

test("a root's line may end in a credential id, which is no part of the key", async () => {
  const root = (key: string): Root => ({ ...TEST_ROOT, keys: [{ id: "web", key, require_uv: true }] });
  assert.equal(await takes(good, root(`${webLine(WEB)} AQID`)), true);
  assert.equal(await takes(good, root(webLine(WEB, "pill.dev"))), false);
  assert.equal(await takes(ssh, root(skLine(sshKey("backup")))), false);
});

test("a .sig file is split into its signatures byte for byte", async () => {
  for (const one of [good, ssh]) {
    assert.deepEqual(splitSignatures(one), [one]);
    assert.deepEqual(splitSignatures(one + one), [one, one]);
    assert.deepEqual(splitSignatures(one.replaceAll("\n", "\r\n")), [one.replaceAll("\n", "\r\n")]);
    assert.deepEqual(splitSignatures(one.trimEnd()), [one.trimEnd()]);
    const end = one.indexOf("-----END");
    assert.deepEqual([splitSignatures(one.slice(0, end)), splitSignatures(one.slice(end))], [[], []]);
    assert.deepEqual(splitSignatures(one.slice(0, end) + one), [one], "begun again");
  }
  assert.deepEqual(splitSignatures(`a note\n${good}\n${ssh}more\n`), [good, ssh]);
  assert.deepEqual(splitSignatures(good.slice(0, good.indexOf("-----END")) + ssh.slice(ssh.indexOf("-----END"))), [], "closed as the other kind");
  // One good signature is enough, whatever is around it.
  const stranger = webauthnSig(M, { key: WEB_STRANGER });
  for (const sig of [`a note\n${good}more\n`, stranger + ssh, ssh + stranger, good + good]) assert.equal(await takes(sig), true);
  assert.equal(await takes(` ${good}`), false);
});

// ---- pill's own files ----

interface Vector {
  name: string;
  root: Root;
  manifest_b64: string;
  sig: string;
  expected_reason: string;
}
/** pill/mobile/test-vectors/ota-verify-vectors.json, as pill made it. */
const VECTORS = JSON.parse(text("ota-verify-vectors.json")) as { vectors: Vector[] };

test("pill's vectors: every YubiKey signature it takes is taken, and every one it refuses is refused", async () => {
  const yubikey = VECTORS.vectors.filter((v) => !v.name.startsWith("ed25519-"));
  assert.deepEqual([yubikey.length, yubikey.filter((v) => v.expected_reason === "ok").length], [18, 5]);
  for (const v of yubikey) assert.equal(await takes(v.sig, v.root, new Uint8Array(Buffer.from(v.manifest_b64, "base64"))), v.expected_reason === "ok", v.name);
});

test("the pinned keys took v1.0.1, and not one bit of it changed", async () => {
  const manifest = file("stable-v1.0.1.json");
  const sig = text("stable-v1.0.1.json.sig");
  assert.equal(await isSigned(manifest, sig, PINNED_ROOT), true);
  for (const at of [0, manifest.length >> 1, manifest.length - 1]) {
    const other = manifest.slice();
    other[at] = (other[at] ?? 0) ^ 1;
    assert.equal(await isSigned(other, sig, PINNED_ROOT), false, `byte ${at}`);
  }
  assert.equal(await isSigned(manifest, sig, TEST_ROOT), false);
  assert.equal(await isSigned(M, good + ssh, PINNED_ROOT), false, "the test keys sign for nothing real");
});

test("the pinned keys are the ones both installers bake in, each with its PIN", () => {
  const ours = (kind: string) => PINNED_ROOT.keys.filter((k) => k.key.startsWith(kind));
  for (const script of ["install.sh", "install.ps1"]) {
    const block = (name: string) => new RegExp(`^# BEGIN PILL ${name} KEYS\\n([^]*?)^# END PILL ${name} KEYS$`, "m").exec(text(`../../../public/${script}`).replaceAll("\r\n", "\n"))?.[1]?.trimEnd().split("\n");
    assert.deepEqual(block("RELEASE"), ours("sk-ssh-ed25519@openssh.com ").map((k) => `pill-release namespaces="pill-release" ${k.key}`), script);
    assert.deepEqual(block("WEBAUTHN"), ours("webauthn-es256 ").map((k) => `${k.id} ${k.key.split(" ")[1]} 1 ${k.key.split(" ")[2]}`), script);
  }
  assert.deepEqual([PINNED_ROOT.root_version, PINNED_ROOT.threshold, PINNED_ROOT.keys.length, PINNED_ROOT.revoked], [1, 1, 4, []]);
  assert.ok(PINNED_ROOT.keys.every((k) => k.require_uv));
});
