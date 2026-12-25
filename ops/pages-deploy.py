#!/usr/bin/env python3
"""Deploy a static folder to a Cloudflare Pages project via Direct Upload.

Standard library only (no wrangler/npm), Python 3.9+. Same API flow as
`wrangler pages deploy`: upload token -> check-missing -> upload -> upsert-hashes
-> create deployment -> wait for its last stage.

Auth: CLOUDFLARE_API_TOKEN if set (it wins over --profile), else the OAuth token of
`cf --profile <profile>` (refreshed first by running `cf --profile <profile> auth whoami`).

With --git-rev REV it deploys <dir> as committed at REV (read from git objects into a
temporary folder), not the files on disk: ignored, skip-worktree or otherwise hidden
working-tree changes never reach the site. ops/deploy.zsh uses it for production.

usage: pages-deploy.py <dir> --project NAME --account ID [--branch main] [--profile main]
                       [--git-rev REV]
       pages-deploy.py <dir> --project NAME [--account ID] --dry-run   (no network, prints the plan)

--account is the Cloudflare account ID (32 hex characters); it defaults to
$CLOUDFLARE_ACCOUNT_ID and is required for everything but --dry-run.
"""
import argparse
import base64
import hashlib
import json
import mimetypes
import os
import re
import socket
import subprocess
import sys
import tempfile
import time
import urllib.error
import urllib.request
import uuid

API = "https://api.cloudflare.com/client/v4"
# A Cloudflare account ID: it becomes part of every API path, so nothing else is accepted.
ACCOUNT_RE = re.compile(r"[0-9a-f]{32}")
# Pages config files sent as form fields, not as assets.
CONFIG_FILES = ("_headers", "_redirects")
# Pages Functions files this client cannot deploy: refuse instead of dropping them.
UNSUPPORTED = ("_worker.js", "_routes.json")
# Skipped quietly. Every other dot-name is refused, except the top-level .well-known
# folder (and its non-dot contents): see well_known_dir().
SKIP_NAMES = {".DS_Store", "Thumbs.db", ".git"}
TYPES = {
    ".webmanifest": "application/manifest+json",
    ".woff2": "font/woff2",
    ".ico": "image/x-icon",
    # The film's poster: image/jpeg on every machine (some mimetypes tables give image/pjpeg or nothing).
    ".jpg": "image/jpeg",
    ".svg": "image/svg+xml",
    ".txt": "text/plain",
    # The installers: shown as text in a browser, and the same type whatever this machine's
    # mimetypes table says (.sh: application/x-sh on one, text/x-sh on another; .ps1: none).
    ".sh": "text/plain; charset=utf-8",
    ".ps1": "text/plain; charset=utf-8",
    # The film and its captions: the same type on every machine (.vtt has no mimetypes entry on some).
    ".mp4": "video/mp4",
    ".vtt": "text/vtt; charset=utf-8",
    # The press kit: application/zip on every machine (some tables give application/x-zip-compressed).
    ".zip": "application/zip",
    ".html": "text/html",
    ".css": "text/css",
    ".js": "application/javascript",
    ".json": "application/json",
}
BUCKET_BYTES = 40 * 1024 * 1024
BUCKET_FILES = 2000
POLL_SECONDS = 2
POLL_LIMIT = 300


class DeployError(Exception):
    pass


def clean_token(tok, what, hint="copy the token again"):
    """Strip surrounding whitespace and refuse anything that is not a plain token.

    http.client raises a ValueError holding the whole `Bearer <token>` header for a
    token with a CR or LF in it, which would put the token on stderr. The messages
    here never include the token.
    """
    if not isinstance(tok, str):
        raise DeployError(f"{what} is not a string")
    tok = tok.strip()
    if not tok:
        raise DeployError(f"{what} is empty")
    if not all("!" <= c <= "~" for c in tok):
        raise DeployError(f"{what} contains whitespace, control or non-ASCII characters; {hint}")
    return tok


def token(profile):
    tok = os.environ.get("CLOUDFLARE_API_TOKEN")
    if tok:
        return clean_token(tok, "CLOUDFLARE_API_TOKEN")
    try:
        r = subprocess.run(["cf", "--profile", profile, "auth", "whoami"],
                           stdout=subprocess.DEVNULL, stderr=subprocess.PIPE, text=True)
    except FileNotFoundError:
        raise DeployError("`cf` CLI not found on PATH; install it or set CLOUDFLARE_API_TOKEN")
    if r.returncode != 0:
        tail = "\n".join(r.stderr.strip().splitlines()[-5:])
        raise DeployError(f"`cf --profile {profile} auth whoami` failed (sign in with "
                          f"`cf auth create {profile}`):\n{tail}")
    path = os.path.expanduser(f"~/Library/Preferences/cloudflare/config/{profile}.json")
    try:
        with open(path) as f:
            cfg = json.load(f)
    except (OSError, ValueError) as e:
        raise DeployError(f"cannot read cf profile config {path}: {e}; set CLOUDFLARE_API_TOKEN instead")
    if not isinstance(cfg, dict):
        raise DeployError(f"cannot read cf profile config {path}: not a JSON object; "
                          f"set CLOUDFLARE_API_TOKEN instead")
    tok = cfg.get("oauth_token")
    if not tok:
        raise DeployError(f"no oauth_token in {path}; set CLOUDFLARE_API_TOKEN instead")
    return clean_token(tok, f"oauth_token in {path}",
                       f"sign in again with `cf auth create {profile}`")


def call(method, url, auth, body=None, content_type="application/json"):
    data = body if isinstance(body, (bytes, type(None))) else json.dumps(body).encode()
    req = urllib.request.Request(url, data=data, method=method)
    req.add_header("Authorization", f"Bearer {auth}")
    if data is not None:
        req.add_header("Content-Type", content_type)
    where = f"{method} {url.replace(API, '')}"
    try:
        with urllib.request.urlopen(req, timeout=120) as r:
            raw = r.read()
    except urllib.error.HTTPError as e:
        raise DeployError(f"{where} -> HTTP {e.code}: {e.read().decode(errors='replace')[:2000]}")
    except urllib.error.URLError as e:
        raise DeployError(f"{where} -> network error: {e.reason}")
    except (socket.timeout, TimeoutError):
        raise DeployError(f"{where} -> timed out")
    try:
        out = json.loads(raw)
    except ValueError:
        raise DeployError(f"{where} -> not JSON: {raw[:300]!r}")
    if not out.get("success", True):
        raise DeployError(f"{where} failed: {out.get('errors')}")
    return out.get("result")


def asset_key(b64, ext):
    # Content-addressed key Pages stores the file under: 32 hex chars of a hash of the
    # base64 body plus the extension. Wrangler uses BLAKE3; the standard library has no
    # BLAKE3, so this is BLAKE2b-128 on purpose. Pages treats keys as opaque, so it works,
    # but the keys differ from wrangler's: switching tools re-uploads every file once.
    return hashlib.blake2b((b64 + ext).encode(), digest_size=16).hexdigest()


def well_known_dir(rel_dir, name, full):
    # Exact match on the whole name, at the top level only, and only as a real folder:
    # `.well-known.bak`, `.well-knownfoo/`, `assets/.well-known/` and `.well-known/.env`
    # are all still refused as dotfiles.
    return name == ".well-known" and rel_dir == "." and os.path.isdir(full)


def collect(root, shown_root=None):
    """Walk root and return (assets by URL path, config file contents by name).

    Refuses symlinks, stray dotfiles and Pages Functions files with a DeployError.
    `shown_root` names root in messages (an exported commit lives in a temp folder).
    """
    files, config = {}, {}
    for name in UNSUPPORTED:
        if os.path.lexists(os.path.join(root, name)):
            raise DeployError(f"{name} found in {shown_root or root}: Pages Functions are not "
                              f"supported by "
                              f"this deploy client (it would be dropped); remove it")
    for dirpath, dirnames, filenames in os.walk(root):
        rel_dir = os.path.relpath(dirpath, root)
        for name in sorted(dirnames + filenames):
            full = os.path.join(dirpath, name)
            shown = os.path.normpath(os.path.join(rel_dir, name))
            if name in SKIP_NAMES:
                continue
            if os.path.islink(full):
                raise DeployError(f"symlink {shown} -> {os.readlink(full)}: symlinks are not "
                                  f"deployed; replace it with a real file")
            if name.startswith(".") and not well_known_dir(rel_dir, name, full):
                raise DeployError(f"dotfile {shown}: refusing to publish it; remove it "
                                  f"(only the top-level .well-known/ folder is allowed)")
        dirnames[:] = sorted(d for d in dirnames if d not in SKIP_NAMES)
        for name in sorted(filenames):
            if name in SKIP_NAMES:
                continue
            full = os.path.join(dirpath, name)
            rel = "/" + os.path.relpath(full, root).replace(os.sep, "/")
            with open(full, "rb") as f:
                raw = f.read()
            if rel.lstrip("/") in CONFIG_FILES:
                config[rel.lstrip("/")] = raw.decode()
                continue
            b64 = base64.b64encode(raw).decode()
            ext = os.path.splitext(name)[1]
            ctype = TYPES.get(ext.lower()) or mimetypes.guess_type(name)[0] or "application/octet-stream"
            files[rel] = {"key": asset_key(b64, ext.lstrip(".")), "b64": b64, "type": ctype,
                          "size": len(raw)}
    return files, config


def multipart(fields):
    boundary = uuid.uuid4().hex
    parts = []
    for name, value, filename in fields:
        disp = f'form-data; name="{name}"' + (f'; filename="{filename}"' if filename else "")
        parts.append(f"--{boundary}\r\nContent-Disposition: {disp}\r\n\r\n".encode()
                     + value.encode() + b"\r\n")
    parts.append(f"--{boundary}--\r\n".encode())
    return b"".join(parts), f"multipart/form-data; boundary={boundary}"


def git(root, *args):
    try:
        return subprocess.run(["git", "-C", root, *args], check=True, capture_output=True,
                              text=True).stdout.strip()
    except (subprocess.CalledProcessError, FileNotFoundError):
        return ""


def git_strict(top, *args, binary=False):
    """Run git in `top` and return its stdout; raise a DeployError when it fails."""
    try:
        # --no-replace-objects: refs/replace/* must not change what a commit holds.
        r = subprocess.run(["git", "--no-replace-objects", "-C", top, *args],
                           capture_output=True, text=not binary)
    except FileNotFoundError:
        raise DeployError("`git` not found on PATH")
    if r.returncode != 0:
        err = r.stderr if not binary else r.stderr.decode(errors="replace")
        tail = "\n".join(err.strip().splitlines()[-3:])
        raise DeployError(f"`git {' '.join(args)}` failed in {top}:\n{tail}")
    return r.stdout


def export_commit(src, rev, dest):
    """Write folder `src` as committed at `rev` into `dest`, byte for byte from the blobs.

    The whole listing is checked before anything is written: symlinks, submodules, unsafe
    path parts and paths that clash (duplicates, a file and a folder of one name, or names
    that differ only in case) are refused, so the export only ever holds plain folders and
    regular files and cannot write through a link. Returns {"sha", "message"}.
    """
    sha = git_strict(src, "rev-parse", "--verify", "--end-of-options",
                     f"{rev}^{{commit}}").strip()
    top = git_strict(src, "rev-parse", "--show-toplevel").strip()
    prefix = git_strict(src, "rev-parse", "--show-prefix").strip()
    listing = git_strict(top, "ls-tree", "-r", "-z", "--full-tree", f"{sha}:{prefix}",
                         binary=True)
    at = f"in commit {sha[:12]}"
    blobs, seen = [], {}

    def claim(name, is_dir):
        # Folders may repeat; anything else that folds to a name already seen is refused.
        key = name.casefold()
        if key in seen and not (is_dir and seen[key] == (name, True)):
            raise DeployError(f"{prefix}{name} clashes with {prefix}{seen[key][0]} {at} "
                              f"(same path, or names that differ only in case)")
        seen[key] = (name, is_dir)

    for entry in filter(None, listing.split(b"\0")):
        meta, raw_path = entry.split(b"\t", 1)
        mode, kind, oid = meta.decode("ascii").split()
        path = os.fsdecode(raw_path)
        shown = prefix + path
        parts = path.split("/")
        if any(part in ("", ".", "..") for part in parts):
            raise DeployError(f"unsafe path {shown!r} {at}")
        if kind == "commit":
            raise DeployError(f"submodule {shown} {at}: submodules are not deployed; "
                              f"commit its files instead")
        if kind != "blob":
            raise DeployError(f"unexpected {kind} {shown} {at}")
        if mode == "120000":
            target = os.fsdecode(git_strict(top, "cat-file", "blob", oid, binary=True))
            raise DeployError(f"symlink {path} -> {target}: symlinks are not deployed; "
                              f"replace it with a real file")
        for i in range(1, len(parts)):
            claim("/".join(parts[:i]), True)
        claim(path, False)
        blobs.append((parts, oid, shown))

    for parts, oid, shown in blobs:
        full = os.path.join(dest, *parts)
        raw = git_strict(top, "cat-file", "blob", oid, binary=True)
        try:
            os.makedirs(os.path.dirname(full), exist_ok=True)
            with open(full, "xb") as f:
                f.write(raw)
        except (OSError, ValueError) as e:
            raise DeployError(f"cannot export {shown} {at}: {getattr(e, 'strerror', None) or e}")
    message = git_strict(top, "log", "-1", "--format=%s", sha).strip()
    return {"sha": sha, "message": message}


def working_tree_commit(root):
    """Commit metadata for a deploy of the files on disk (empty outside a git repo)."""
    sha = git(root, "rev-parse", "HEAD")
    if not sha:
        return None
    status = git(root, "status", "--porcelain", "--untracked-files=all", "--", ".")
    return {"sha": sha, "message": git(root, "log", "-1", "--format=%s"),
            "dirty": bool(status)}


def wait_for(proj, dep_id, auth):
    """Poll the deployment until its last stage is terminal; raise on failure."""
    deadline = time.monotonic() + POLL_LIMIT
    while True:
        dep = call("GET", f"{proj}/deployments/{dep_id}", auth)
        stage = dep.get("latest_stage") or {}
        name, status = stage.get("name"), stage.get("status")
        if status in ("failure", "canceled"):
            raise DeployError(f"deployment {dep_id} stage {name} {status}")
        if name == "deploy" and status == "success":
            return dep
        if time.monotonic() > deadline:
            raise DeployError(f"deployment {dep_id} still at stage {name}/{status} after {POLL_LIMIT}s")
        time.sleep(POLL_SECONDS)


def deploy(a):
    src = os.path.abspath(a.dir)
    if a.git_rev is None:
        publish(a, src, src, None)
        return
    if not os.path.isdir(src):
        raise DeployError(f"{src} is not a folder")
    with tempfile.TemporaryDirectory(prefix="pages-deploy-") as tmp:
        commit = export_commit(src, a.git_rev, tmp)
        publish(a, tmp, f"{src} at {commit['sha'][:12]}", commit)


def publish(a, root, shown, commit):
    """Deploy folder `root`. `commit` is set when root is an exported commit."""
    if not os.path.isfile(os.path.join(root, "index.html")):
        raise DeployError(f"index.html missing in {shown}; refusing to deploy")
    files, config = collect(root, shown)
    if a.dry_run:
        print(json.dumps({"project": a.project, "account": a.account, "branch": a.branch,
                          "commit": commit["sha"] if commit else None,
                          "manifest": {p: f["key"] for p, f in sorted(files.items())},
                          "config": sorted(config)}, indent=2))
        return

    auth = token(a.profile)
    proj = f"{API}/accounts/{a.account}/pages/projects/{a.project}"
    jwt = clean_token(call("GET", f"{proj}/upload-token", auth)["jwt"], "Pages upload token",
                      "Cloudflare sent a malformed one; try the deploy again")

    by_key = {f["key"]: f for f in files.values()}
    missing = call("POST", f"{API}/pages/assets/check-missing", jwt, {"hashes": list(by_key)}) or []
    bucket, size = [], 0

    def flush():
        if bucket:
            call("POST", f"{API}/pages/assets/upload", jwt, [
                {"key": f["key"], "value": f["b64"], "metadata": {"contentType": f["type"]},
                 "base64": True} for f in bucket])
            bucket.clear()
    for key in missing:
        f = by_key[key]
        if bucket and (size + len(f["b64"]) > BUCKET_BYTES or len(bucket) >= BUCKET_FILES):
            flush()
            size = 0
        bucket.append(f)
        size += len(f["b64"])
    flush()
    call("POST", f"{API}/pages/assets/upsert-hashes", jwt, {"hashes": list(by_key)})

    if commit is None:
        commit = working_tree_commit(root)
    fields = [("manifest", json.dumps({p: f["key"] for p, f in files.items()}), None),
              ("branch", a.branch, None)]
    if commit:
        fields += [("commit_hash", commit["sha"], None),
                   ("commit_message", commit["message"][:384], None),
                   ("commit_dirty", "true" if commit.get("dirty") else "false", None)]
    for name in CONFIG_FILES:
        if name in config:
            fields.append((name, config[name], name))
    body, ctype = multipart(fields)
    dep = call("POST", f"{proj}/deployments", auth, body, ctype)
    print(f"uploaded {len(missing)}/{len(files)} files; deployment {dep['id']} "
          f"({dep.get('environment')}) {dep.get('url')}; waiting for it to finish")
    wait_for(proj, dep["id"], auth)
    print(f"deployment {dep['id']} live")


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("dir")
    ap.add_argument("--project", required=True)
    ap.add_argument("--account", default=os.environ.get("CLOUDFLARE_ACCOUNT_ID") or None,
                    help="Cloudflare account ID, 32 hex characters (default "
                         "$CLOUDFLARE_ACCOUNT_ID); not needed for --dry-run")
    ap.add_argument("--branch", default="main")
    ap.add_argument("--profile", default="main")
    ap.add_argument("--git-rev", metavar="REV",
                    help="deploy <dir> as committed at REV, not the files on disk")
    ap.add_argument("--dry-run", action="store_true",
                    help="check and print the manifest; no auth, no network")
    a = ap.parse_args()
    if a.account is None and not a.dry_run:
        ap.error("no Cloudflare account; pass --account or set CLOUDFLARE_ACCOUNT_ID")
    if a.account is not None and not ACCOUNT_RE.fullmatch(a.account):
        ap.error("--account must be a Cloudflare account ID: 32 lowercase hex characters")
    try:
        deploy(a)
    except DeployError as e:
        sys.exit(f"pages-deploy: {e}")
    except KeyboardInterrupt:
        sys.exit("pages-deploy: interrupted")


if __name__ == "__main__":
    main()
