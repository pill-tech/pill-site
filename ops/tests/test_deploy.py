#!/usr/bin/env python3
"""Tests for ops/pages-deploy.py and the ops/deploy.zsh production guard.

Standard library only (Python 3.9+), plus zsh and git. No network, no Cloudflare auth.
Run: python3 -I ops/tests/test_deploy.py
"""
import argparse
import importlib.util
import io
import json
import os
import shutil
import subprocess
import sys
import tempfile
import unittest
import urllib.error
from unittest import mock

OPS = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SCRIPT = os.path.join(OPS, "pages-deploy.py")
DEPLOY = os.path.join(OPS, "deploy.zsh")
ZSH = shutil.which("zsh")
GIT = shutil.which("git")
# Two halves of a fake token: no error message may contain either.
SECRET_A, SECRET_B = "AAAsecretAAA", "BBBsecretBBB"
# Fake Cloudflare account IDs (32 lowercase hex characters, the only shape accepted).
ACCOUNT = "0123456789abcdef0123456789abcdef"
OTHER_ACCOUNT = "fedcba9876543210fedcba9876543210"
ACCOUNT_ENVS = ("PILL_SITE_CF_ACCOUNT", "CLOUDFLARE_ACCOUNT_ID")
# A dead proxy makes the first API call fail with URLError, after the request is built.
DEAD_PROXY = {"https_proxy": "http://127.0.0.1:9", "HTTPS_PROXY": "http://127.0.0.1:9"}

# Importing pages-deploy.py would otherwise leave an untracked ops/__pycache__/ behind.
sys.dont_write_bytecode = True
spec = importlib.util.spec_from_file_location("pages_deploy", SCRIPT)
pd = importlib.util.module_from_spec(spec)
spec.loader.exec_module(pd)

GIT_ENV = {
    "GIT_CONFIG_NOSYSTEM": "1",
    "GIT_CONFIG_GLOBAL": os.devnull,
    "GIT_AUTHOR_NAME": "t", "GIT_AUTHOR_EMAIL": "t@example.com",
    "GIT_COMMITTER_NAME": "t", "GIT_COMMITTER_EMAIL": "t@example.com",
}


def write(path, data="x"):
    os.makedirs(os.path.dirname(path), exist_ok=True)
    with open(path, "w") as f:
        f.write(data)


def site(root):
    write(os.path.join(root, "index.html"), "<h1>hi</h1>")
    write(os.path.join(root, "404.html"), "<h1>404</h1>")
    write(os.path.join(root, "privacy", "index.html"), "<h1>privacy</h1>")
    write(os.path.join(root, "assets", "site.css"), "body{}")
    write(os.path.join(root, "assets", "copy.css"), "body{}")
    write(os.path.join(root, "_headers"), "/*\n  X-Frame-Options: DENY\n")


def fake_cf(tmp, exit_code=0, stderr_lines=()):
    """Put a stub `cf` alone in a fresh PATH dir; return that dir."""
    bindir = os.path.join(tmp, "bin")
    path = os.path.join(bindir, "cf")
    body = "".join(f"echo '{line}' >&2\n" for line in stderr_lines)
    write(path, f"#!/bin/sh\n{body}exit {exit_code}\n")
    os.chmod(path, 0o755)
    return bindir


def run_script(root, *extra, env=None):
    return run_raw(root, "--account", ACCOUNT, *extra, env=env)


def run_raw(root, *extra, env=None):
    """pages-deploy.py with only `--project p` and `extra`; env defaults to ours minus the
    account variables."""
    if env is None:
        env = {k: v for k, v in os.environ.items() if k not in ACCOUNT_ENVS}
    return subprocess.run([sys.executable, "-I", SCRIPT, root, "--project", "p", *extra],
                          capture_output=True, text=True, env=env)


class Collect(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.mkdtemp()
        self.root = os.path.join(self.tmp, "public")
        site(self.root)

    def tearDown(self):
        shutil.rmtree(self.tmp)

    def assertRefused(self, needle):
        r = run_script(self.root, "--dry-run")
        self.assertNotEqual(r.returncode, 0, r.stdout)
        self.assertIn(needle, r.stderr)
        self.assertNotIn("Traceback", r.stderr)

    def test_dry_run_manifest(self):
        r = run_script(self.root, "--dry-run")
        self.assertEqual(r.returncode, 0, r.stderr)
        out = json.loads(r.stdout)
        self.assertEqual(sorted(out["manifest"]), ["/404.html", "/assets/copy.css",
                                                    "/assets/site.css", "/index.html",
                                                    "/privacy/index.html"])
        self.assertEqual(out["config"], ["_headers"])
        keys = out["manifest"]
        self.assertTrue(all(len(k) == 32 and int(k, 16) >= 0 for k in keys.values()))
        self.assertEqual(keys["/assets/site.css"], keys["/assets/copy.css"])
        self.assertNotEqual(keys["/index.html"], keys["/404.html"])

    def test_skips_ds_store_and_allows_well_known(self):
        write(os.path.join(self.root, ".DS_Store"))
        write(os.path.join(self.root, "assets", ".DS_Store"))
        write(os.path.join(self.root, ".well-known", "security.txt"), "Contact: x")
        r = run_script(self.root, "--dry-run")
        self.assertEqual(r.returncode, 0, r.stderr)
        manifest = json.loads(r.stdout)["manifest"]
        self.assertIn("/.well-known/security.txt", manifest)
        self.assertFalse(any("DS_Store" in p for p in manifest))

    def test_allows_well_known_files(self):
        write(os.path.join(self.root, ".well-known", "apple-app-site-association"), "{}")
        write(os.path.join(self.root, ".well-known", "security.txt"), "Contact: x")
        write(os.path.join(self.root, ".well-known", "acme-challenge", "tok"), "t")
        r = run_script(self.root, "--dry-run")
        self.assertEqual(r.returncode, 0, r.stderr)
        manifest = json.loads(r.stdout)["manifest"]
        for p in ("/.well-known/apple-app-site-association", "/.well-known/security.txt",
                  "/.well-known/acme-challenge/tok"):
            self.assertIn(p, manifest)

    def test_refuses_well_known_lookalike_file(self):
        write(os.path.join(self.root, ".well-known.bak"), "SECRET=1")
        self.assertRefused("dotfile .well-known.bak")

    def test_refuses_well_known_lookalike_dir(self):
        write(os.path.join(self.root, ".well-knownfoo", "creds"), "SECRET=1")
        self.assertRefused("dotfile .well-knownfoo")

    def test_refuses_dotfile_inside_well_known(self):
        write(os.path.join(self.root, ".well-known", "security.txt"), "Contact: x")
        write(os.path.join(self.root, ".well-known", ".env"), "SECRET=1")
        self.assertRefused("dotfile .well-known/.env")

    def test_refuses_dotdir_inside_well_known(self):
        write(os.path.join(self.root, ".well-known", ".git-old", "config"), "x")
        self.assertRefused("dotfile .well-known/.git-old")

    def test_refuses_nested_well_known(self):
        write(os.path.join(self.root, "assets", ".well-known", "security.txt"), "Contact: x")
        self.assertRefused("dotfile assets/.well-known")

    def test_refuses_well_known_as_file(self):
        write(os.path.join(self.root, ".well-known"), "x")
        self.assertRefused("dotfile .well-known:")

    def test_refuses_dotfile(self):
        write(os.path.join(self.root, ".env"), "SECRET=1")
        self.assertRefused("dotfile .env")

    def test_refuses_nested_dotdir(self):
        write(os.path.join(self.root, "assets", ".cache", "x"))
        self.assertRefused("dotfile assets/.cache")

    def test_refuses_symlink_outside(self):
        secret = os.path.join(self.tmp, "secret.txt")
        write(secret, "secret")
        os.symlink(secret, os.path.join(self.root, "assets", "leak.txt"))
        self.assertRefused("symlink assets/leak.txt")

    def test_refuses_symlink_inside(self):
        os.symlink("site.css", os.path.join(self.root, "assets", "alias.css"))
        self.assertRefused("symlink assets/alias.css")

    def test_refuses_symlinked_dir(self):
        os.symlink(self.tmp, os.path.join(self.root, "up"))
        self.assertRefused("symlink up")

    def test_refuses_symlinked_headers(self):
        os.remove(os.path.join(self.root, "_headers"))
        os.symlink(os.path.join(self.tmp, "x"), os.path.join(self.root, "_headers"))
        self.assertRefused("symlink _headers")

    def test_refuses_worker_js(self):
        write(os.path.join(self.root, "_worker.js"), "export default {}")
        self.assertRefused("_worker.js found")

    def test_refuses_worker_js_dir(self):
        write(os.path.join(self.root, "_worker.js", "index.js"), "export default {}")
        self.assertRefused("_worker.js found")

    def test_refuses_routes_json(self):
        write(os.path.join(self.root, "_routes.json"), "{}")
        self.assertRefused("_routes.json found")

    def test_installers_are_plain_text(self):
        # /install.sh and /install.ps1: shown in a browser, the same type on macOS and Linux
        # (no mimetypes guess: application/x-sh or text/x-sh for .sh, nothing for .ps1).
        write(os.path.join(self.root, "install.sh"), "#!/usr/bin/env bash\n")
        write(os.path.join(self.root, "install.ps1"), "param()\n")
        for guess in (None, ("application/x-sh", None)):
            with mock.patch.object(pd.mimetypes, "guess_type", return_value=guess or (None, None)):
                files, _ = pd.collect(self.root)
            for name in ("/install.sh", "/install.ps1"):
                self.assertEqual(files[name]["type"], "text/plain; charset=utf-8")

    def test_film_types_are_fixed(self):
        # The hero film and its captions: video/mp4 and text/vtt whatever this machine guesses.
        write(os.path.join(self.root, "assets", "film.mp4"), "x")
        write(os.path.join(self.root, "assets", "film.vtt"), "WEBVTT\n")
        for guess in (None, ("application/octet-stream", None)):
            with mock.patch.object(pd.mimetypes, "guess_type", return_value=guess or (None, None)):
                files, _ = pd.collect(self.root)
            self.assertEqual(files["/assets/film.mp4"]["type"], "video/mp4")
            self.assertEqual(files["/assets/film.vtt"]["type"], "text/vtt; charset=utf-8")

    def test_poster_jpg_type_is_fixed(self):
        # The film's poster: image/jpeg whatever this machine guesses (image/pjpeg, or nothing).
        write(os.path.join(self.root, "assets", "film.jpg"), "x")
        for guess in (None, ("image/pjpeg", None)):
            with mock.patch.object(pd.mimetypes, "guess_type", return_value=guess or (None, None)):
                files, _ = pd.collect(self.root)
            self.assertEqual(files["/assets/film.jpg"]["type"], "image/jpeg")

    def test_press_kit_zip_type_is_fixed(self):
        # The press kit: application/zip whatever this machine guesses.
        write(os.path.join(self.root, "assets", "kit.zip"), "x")
        for guess in (None, ("application/x-zip-compressed", None)):
            with mock.patch.object(pd.mimetypes, "guess_type", return_value=guess or (None, None)):
                files, _ = pd.collect(self.root)
            self.assertEqual(files["/assets/kit.zip"]["type"], "application/zip")

    def test_redirects_sent_as_config(self):
        # public/_redirects goes up as a config field beside _headers, never as an asset.
        rules = "/assets/old.mp4 /assets/new.mp4 301\n"
        write(os.path.join(self.root, "_redirects"), rules)
        files, config = pd.collect(self.root)
        self.assertNotIn("/_redirects", files)
        self.assertEqual(config["_redirects"], rules)
        r = run_script(self.root, "--dry-run")
        self.assertEqual(r.returncode, 0, r.stderr)
        self.assertEqual(json.loads(r.stdout)["config"], ["_headers", "_redirects"])

    def test_refuses_missing_index(self):
        os.remove(os.path.join(self.root, "index.html"))
        self.assertRefused("index.html missing")


class FakeResp:
    def __init__(self, body):
        self.body = body

    def __enter__(self):
        return self

    def __exit__(self, *a):
        return False

    def read(self):
        return self.body


class Errors(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.mkdtemp()
        self.root = os.path.join(self.tmp, "public")
        site(self.root)

    def tearDown(self):
        shutil.rmtree(self.tmp)

    def test_missing_cf_is_clean(self):
        env = {"PATH": "/nonexistent", "HOME": self.tmp}
        r = run_script(self.root, env=env)
        self.assertNotEqual(r.returncode, 0)
        self.assertIn("`cf` CLI not found", r.stderr)
        self.assertNotIn("Traceback", r.stderr)

    def test_network_error_is_clean(self):
        env = {"PATH": os.environ.get("PATH", ""), "HOME": self.tmp,
               "CLOUDFLARE_API_TOKEN": "test-token", **DEAD_PROXY}
        r = run_script(self.root, env=env)
        self.assertNotEqual(r.returncode, 0)
        self.assertIn("network error", r.stderr)
        self.assertNotIn("Traceback", r.stderr)
        self.assertNotIn("test-token", r.stderr)

    def assertCleanFailure(self, r, needle):
        self.assertNotEqual(r.returncode, 0, r.stdout)
        self.assertIn(needle, r.stderr)
        self.assertNotIn("Traceback", r.stderr)

    def test_whoami_failure_is_clean(self):
        lines = [f"noise {i}" for i in range(6)] + ["not signed in to profile main"]
        bindir = fake_cf(self.tmp, exit_code=1, stderr_lines=lines)
        r = run_script(self.root, env={"PATH": bindir, "HOME": self.tmp})
        self.assertCleanFailure(r, "`cf --profile main auth whoami` failed")
        # Only the last 5 stderr lines are shown.
        self.assertIn("noise 2\nnoise 3\nnoise 4\nnoise 5\nnot signed in to profile main", r.stderr)
        self.assertNotIn("noise 1", r.stderr)

    def profile_env(self, config=None):
        bindir = fake_cf(self.tmp)
        path = os.path.join(self.tmp, "Library", "Preferences", "cloudflare", "config", "main.json")
        if config is not None:
            write(path, config)
        return {"PATH": bindir, "HOME": self.tmp}

    def test_missing_profile_config_is_clean(self):
        r = run_script(self.root, env=self.profile_env())
        self.assertCleanFailure(r, "cannot read cf profile config")

    def test_broken_profile_config_is_clean(self):
        r = run_script(self.root, env=self.profile_env("{not json"))
        self.assertCleanFailure(r, "cannot read cf profile config")
        self.assertIn("Expecting property name", r.stderr)

    def test_non_object_profile_config_is_clean(self):
        for config in ("[]", "null", '"token"'):
            with self.subTest(config=config):
                r = run_script(self.root, env=self.profile_env(config))
                self.assertCleanFailure(r, "cannot read cf profile config")
                self.assertIn("not a JSON object", r.stderr)

    def test_profile_config_without_token_is_clean(self):
        r = run_script(self.root, env=self.profile_env('{"account": "x"}'))
        self.assertCleanFailure(r, "no oauth_token")

    def patch_urlopen(self, fn):
        orig = pd.urllib.request.urlopen
        pd.urllib.request.urlopen = fn
        self.addCleanup(setattr, pd.urllib.request, "urlopen", orig)

    def test_http_error_is_clean(self):
        def raise_403(req, **k):
            raise urllib.error.HTTPError(req.full_url, 403, "Forbidden", {},
                                         io.BytesIO(b'{"errors":[{"code":10000}]}'))
        self.patch_urlopen(raise_403)
        with self.assertRaises(pd.DeployError) as cm:
            pd.call("GET", pd.API + "/accounts/a/pages/projects/p/upload-token", "secret-token")
        msg = str(cm.exception)
        self.assertIn("GET /accounts/a/pages/projects/p/upload-token -> HTTP 403", msg)
        self.assertIn('"code":10000', msg)
        self.assertNotIn("secret-token", msg)

    def test_unsuccessful_response_raises(self):
        self.patch_urlopen(lambda *a, **k: FakeResp(b'{"success": false, "errors": ["nope"]}'))
        with self.assertRaisesRegex(pd.DeployError, r"GET /x failed: \['nope'\]"):
            pd.call("GET", pd.API + "/x", "t")

    def test_non_json_is_clean(self):
        self.patch_urlopen(lambda *a, **k: FakeResp(b"<html>gateway</html>"))
        with self.assertRaisesRegex(pd.DeployError, "not JSON"):
            pd.call("GET", pd.API + "/x", "t")


class Token(unittest.TestCase):
    """CLOUDFLARE_API_TOKEN / oauth_token cleaning: never a token in an error message."""

    def setUp(self):
        self.tmp = tempfile.mkdtemp()
        self.root = os.path.join(self.tmp, "public")
        site(self.root)

    def tearDown(self):
        shutil.rmtree(self.tmp)

    def assertNoSecret(self, text):
        self.assertNotIn(SECRET_A, text)
        self.assertNotIn(SECRET_B, text)

    def run_with_token(self, value):
        env = {"PATH": os.environ.get("PATH", ""), "HOME": self.tmp,
               "CLOUDFLARE_API_TOKEN": value, **DEAD_PROXY}
        return run_script(self.root, env=env)

    def test_surrounding_whitespace_stripped(self):
        for raw in (SECRET_A + "\n", SECRET_A + "\r\n", "  " + SECRET_A + "  ",
                    "\t" + SECRET_A + "\r\n "):
            with self.subTest(raw=raw), \
                    mock.patch.dict(os.environ, {"CLOUDFLARE_API_TOKEN": raw}):
                self.assertEqual(pd.token("main"), SECRET_A)

    def test_trailing_newline_reaches_network_cleanly(self):
        # Before the fix http.client raised ValueError('Invalid header value
        # b"Bearer <token>\\r\\n"') and the traceback printed the token.
        for raw in (SECRET_A + "\n", SECRET_A + "\r\n", " " + SECRET_A + " "):
            with self.subTest(raw=raw):
                r = self.run_with_token(raw)
                self.assertNotEqual(r.returncode, 0)
                self.assertIn("network error", r.stderr)
                self.assertNotIn("Traceback", r.stderr)
                self.assertNoSecret(r.stdout + r.stderr)

    def test_embedded_bad_characters_refused(self):
        for sep in ("\n", "\r", "\r\n", " ", "\t", "\x00", "\x1b", "\x7f", "\x0b",
                    "\u00a0", "\u2028", "\u20ac"):
            with self.subTest(sep=sep):
                with self.assertRaises(pd.DeployError) as cm:
                    pd.clean_token(SECRET_A + sep + SECRET_B, "CLOUDFLARE_API_TOKEN")
                msg = str(cm.exception)
                self.assertIn("CLOUDFLARE_API_TOKEN contains whitespace, control or non-ASCII", msg)
                self.assertIn("copy the token again", msg)
                self.assertNoSecret(msg)

    def test_embedded_bad_characters_refused_end_to_end(self):
        for sep in ("\n", "\r\n", "\r", " ", "\t", "\x1b", "\x7f", "\u2028"):
            with self.subTest(sep=sep):
                r = self.run_with_token(SECRET_A + sep + SECRET_B + "\n")
                self.assertNotEqual(r.returncode, 0)
                self.assertIn("CLOUDFLARE_API_TOKEN contains", r.stderr)
                self.assertNotIn("Traceback", r.stderr)
                self.assertNotIn("network error", r.stderr)  # refused before any request
                self.assertNoSecret(r.stdout + r.stderr)

    def test_blank_token_refused(self):
        for raw in (" ", "\n", "\r\n\t "):
            with self.subTest(raw=raw):
                with self.assertRaisesRegex(pd.DeployError, "^CLOUDFLARE_API_TOKEN is empty$"):
                    pd.clean_token(raw, "CLOUDFLARE_API_TOKEN")
                r = self.run_with_token(raw)
                self.assertNotEqual(r.returncode, 0)
                self.assertIn("CLOUDFLARE_API_TOKEN is empty", r.stderr)
                self.assertNotIn("Traceback", r.stderr)
        with self.assertRaisesRegex(pd.DeployError, "is empty"):
            pd.clean_token("", "CLOUDFLARE_API_TOKEN")

    def test_empty_env_token_falls_back_to_profile(self):
        # CLOUDFLARE_API_TOKEN= (empty) still means "not set", as documented.
        r = run_script(self.root, env={"PATH": "/nonexistent", "HOME": self.tmp,
                                       "CLOUDFLARE_API_TOKEN": ""})
        self.assertNotEqual(r.returncode, 0)
        self.assertIn("`cf` CLI not found", r.stderr)

    def profile_env(self, config):
        bindir = fake_cf(self.tmp)
        write(os.path.join(self.tmp, "Library", "Preferences", "cloudflare", "config",
                           "main.json"), config)
        return {"PATH": bindir, "HOME": self.tmp, **DEAD_PROXY}

    def test_profile_token_whitespace_stripped(self):
        r = run_script(self.root, env=self.profile_env(json.dumps({"oauth_token": SECRET_A + "\r\n"})))
        self.assertNotEqual(r.returncode, 0)
        self.assertIn("network error", r.stderr)
        self.assertNotIn("Traceback", r.stderr)
        self.assertNoSecret(r.stdout + r.stderr)

    def test_profile_token_with_newline_refused(self):
        r = run_script(self.root, env=self.profile_env(
            json.dumps({"oauth_token": SECRET_A + "\n" + SECRET_B})))
        self.assertNotEqual(r.returncode, 0)
        self.assertIn("oauth_token in ", r.stderr)
        self.assertIn("contains whitespace, control or non-ASCII", r.stderr)
        self.assertIn("sign in again with `cf auth create main`", r.stderr)
        self.assertNotIn("copy the token again", r.stderr)
        self.assertNotIn("Traceback", r.stderr)
        self.assertNoSecret(r.stdout + r.stderr)

    def test_profile_token_not_a_string_refused(self):
        for value in (12345, ["x"], {"t": "x"}, True):
            with self.subTest(value=value):
                r = run_script(self.root, env=self.profile_env(json.dumps({"oauth_token": value})))
                self.assertNotEqual(r.returncode, 0)
                self.assertIn("is not a string", r.stderr)
                self.assertNotIn("Traceback", r.stderr)

    def test_bad_upload_token_refused(self):
        # The JWT Cloudflare returns is a bearer token too: same checks, same silence.
        seen = []

        def fake_call(method, url, auth, *a, **k):
            seen.append(auth)
            return {"jwt": SECRET_A + "\n" + SECRET_B}
        orig = pd.call
        pd.call = fake_call
        self.addCleanup(setattr, pd, "call", orig)
        args = argparse.Namespace(dir=self.root, project="p", account="a", branch="main",
                                  profile="main", dry_run=False, git_rev=None)
        with mock.patch.dict(os.environ, {"CLOUDFLARE_API_TOKEN": "tok\n"}):
            with self.assertRaises(pd.DeployError) as cm:
                pd.deploy(args)
        self.assertEqual(seen, ["tok"])
        self.assertIn("Pages upload token contains", str(cm.exception))
        self.assertIn("Cloudflare sent a malformed one", str(cm.exception))
        self.assertNotIn("copy the token again", str(cm.exception))
        self.assertNoSecret(str(cm.exception))


class Poll(unittest.TestCase):
    def setUp(self):
        self.orig_call, self.orig_sleep = pd.call, pd.time.sleep
        pd.time.sleep = lambda s: None

    def tearDown(self):
        pd.call, pd.time.sleep = self.orig_call, self.orig_sleep

    def stages(self, *seq):
        it = iter(seq)
        pd.call = lambda *a, **k: {"latest_stage": dict(zip(("name", "status"), next(it)))}

    def test_waits_until_deploy_success(self):
        self.stages(("queued", "active"), ("deploy", "active"), ("deploy", "success"))
        dep = pd.wait_for("proj", "id", "t")
        self.assertEqual(dep["latest_stage"], {"name": "deploy", "status": "success"})

    def test_failure_raises(self):
        self.stages(("initialize", "active"), ("deploy", "failure"))
        with self.assertRaisesRegex(pd.DeployError, "stage deploy failure"):
            pd.wait_for("proj", "id", "t")

    def test_timeout_raises(self):
        clock = iter(range(0, 10 * pd.POLL_LIMIT, 100))
        orig = pd.time.monotonic
        pd.time.monotonic = lambda: next(clock)
        self.addCleanup(setattr, pd.time, "monotonic", orig)
        pd.call = lambda *a, **k: {"latest_stage": {"name": "deploy", "status": "active"}}
        with self.assertRaisesRegex(pd.DeployError,
                                    f"still at stage deploy/active after {pd.POLL_LIMIT}s"):
            pd.wait_for("proj", "id", "t")

    def test_canceled_raises(self):
        self.stages(("build", "canceled"))
        with self.assertRaisesRegex(pd.DeployError, "canceled"):
            pd.wait_for("proj", "id", "t")


class RepoCase(unittest.TestCase):
    """A throwaway git repo on main holding the test site in public/ and the ops scripts."""

    def setUp(self):
        self.tmp = tempfile.mkdtemp()
        self.repo = os.path.join(self.tmp, "site")
        self.public = os.path.join(self.repo, "public")
        site(self.public)
        os.makedirs(os.path.join(self.repo, "ops"))
        for f in (SCRIPT, DEPLOY):
            shutil.copy(f, os.path.join(self.repo, "ops"))
        self.git("init", "-q")
        self.git("checkout", "-q", "-b", "main")
        self.commit("site")

    def tearDown(self):
        shutil.rmtree(self.tmp)

    def git(self, *args):
        env = dict(os.environ, **GIT_ENV)
        return subprocess.run(["git", "-C", self.repo, "-c", "commit.gpgsign=false",
                               "-c", "core.hooksPath=/dev/null", *args],
                              check=True, capture_output=True, text=True, env=env).stdout.strip()

    def commit(self, msg):
        self.git("add", "-A")
        self.git("commit", "-q", "-m", msg)

    def commit_change(self):
        write(os.path.join(self.public, "index.html"), "v2")
        self.commit("v2")


@unittest.skipUnless(ZSH and GIT, "zsh or git not installed")
class DeployGuard(RepoCase):
    def deploy(self, **extra):
        env = dict(os.environ, **GIT_ENV, PILL_SITE_DRY_RUN="1")
        for k in ("PILL_SITE_BRANCH", "PILL_SITE_FORCE", *ACCOUNT_ENVS):
            env.pop(k, None)
        env.update(extra)
        return subprocess.run([ZSH, "-f", os.path.join(self.repo, "ops", "deploy.zsh")],
                              capture_output=True, text=True, env=env)

    def assertDeploys(self, r, branch="main"):
        self.assertEqual(r.returncode, 0, r.stderr)
        self.assertEqual(json.loads(r.stdout)["branch"], branch)

    def assertGuarded(self, r, needle):
        self.assertNotEqual(r.returncode, 0, r.stdout)
        self.assertIn(needle, r.stderr)
        self.assertEqual(r.stdout, "")

    def test_clean_main_deploys(self):
        self.assertDeploys(self.deploy())

    def test_untracked_file_refused(self):
        write(os.path.join(self.repo, "public", "new.html"))
        self.assertGuarded(self.deploy(), "uncommitted or untracked")

    def test_modified_file_refused(self):
        write(os.path.join(self.repo, "public", "index.html"), "changed")
        self.assertGuarded(self.deploy(), "uncommitted or untracked")

    def test_dirty_outside_public_allowed(self):
        write(os.path.join(self.repo, "notes.txt"), "scratch")
        self.assertDeploys(self.deploy())

    def test_feature_branch_refused(self):
        self.git("checkout", "-q", "-b", "feat")
        write(os.path.join(self.repo, "public", "index.html"), "feature")
        self.commit("feature")
        self.assertGuarded(self.deploy(), "is not on main")

    def test_feature_branch_preview_allowed(self):
        self.git("checkout", "-q", "-b", "feat")
        write(os.path.join(self.repo, "public", "index.html"), "feature")
        self.commit("feature")
        self.assertDeploys(self.deploy(PILL_SITE_BRANCH="preview"), "preview")

    def test_dirty_preview_allowed(self):
        write(os.path.join(self.repo, "public", "new.html"))
        self.assertDeploys(self.deploy(PILL_SITE_BRANCH="preview"), "preview")

    def test_force_overrides(self):
        self.git("checkout", "-q", "-b", "feat")
        self.commit_change()
        write(os.path.join(self.repo, "public", "new.html"))
        self.assertDeploys(self.deploy(PILL_SITE_FORCE="1"))

    def test_rollback_to_older_main_commit_allowed(self):
        self.commit_change()
        self.git("checkout", "-q", "--detach", "HEAD~1")
        self.assertDeploys(self.deploy())

    def test_untracked_refused_despite_local_config(self):
        # A repo-local status.showUntrackedFiles=no must not hide new files from the guard.
        self.git("config", "status.showUntrackedFiles", "no")
        write(os.path.join(self.repo, "public", "new", "page.html"))
        self.assertGuarded(self.deploy(), "public/new/page.html")

    def test_tag_named_main_not_trusted(self):
        # `main` alone resolves a tag before the branch; the guard must check refs/heads/main.
        self.git("checkout", "-q", "-b", "feat")
        self.commit_change()
        self.git("tag", "main")
        self.assertGuarded(self.deploy(), "is not on main")

    def test_not_a_git_repo_refused(self):
        shutil.rmtree(os.path.join(self.repo, ".git"))
        self.assertGuarded(self.deploy(), "cannot read git status")

    # Production uploads public/ as committed at the checked HEAD, not the files on disk.

    def test_production_deploys_checked_head(self):
        out = json.loads(self.deploy().stdout)
        self.assertEqual(out["commit"], self.git("rev-parse", "HEAD"))

    def test_rollback_deploys_that_commit(self):
        old = self.git("rev-parse", "HEAD")
        old_manifest = json.loads(self.deploy().stdout)["manifest"]
        self.commit_change()
        self.git("checkout", "-q", "--detach", old)
        out = json.loads(self.deploy().stdout)
        self.assertEqual((out["commit"], out["manifest"]), (old, old_manifest))

    def test_ignored_file_not_deployed(self):
        # git status hides ignored files from the guard; they must not reach production.
        write(os.path.join(self.repo, ".gitignore"), "public/secret.html\n")
        self.commit("ignore")
        write(os.path.join(self.public, "secret.html"), "SECRET=1")
        r = self.deploy()
        self.assertDeploys(r)
        self.assertNotIn("/secret.html", json.loads(r.stdout)["manifest"])

    def test_hidden_index_change_not_deployed(self):
        # skip-worktree / assume-unchanged edits are invisible to git status.
        clean = json.loads(self.deploy().stdout)["manifest"]
        for flag in ("--skip-worktree", "--assume-unchanged"):
            with self.subTest(flag=flag):
                self.git("update-index", flag, "public/index.html")
                write(os.path.join(self.public, "index.html"), "edited, not committed")
                r = self.deploy()
                self.assertDeploys(r)
                self.assertEqual(json.loads(r.stdout)["manifest"], clean)
                self.git("update-index", flag.replace("--", "--no-"), "public/index.html")
                self.git("checkout", "--", "public/index.html")

    def test_preview_deploys_working_tree(self):
        write(os.path.join(self.public, "new.html"))
        r = self.deploy(PILL_SITE_BRANCH="preview")
        self.assertDeploys(r, "preview")
        out = json.loads(r.stdout)
        self.assertIsNone(out["commit"])
        self.assertIn("/new.html", out["manifest"])

    def test_force_deploys_working_tree(self):
        write(os.path.join(self.public, "new.html"))
        r = self.deploy(PILL_SITE_FORCE="1")
        self.assertDeploys(r)
        out = json.loads(r.stdout)
        self.assertIsNone(out["commit"])
        self.assertIn("/new.html", out["manifest"])


# A stand-in for ops/build-flagship.mjs: --check fails while public/stale.html exists.
STUB_BUILD = """import {existsSync} from 'node:fs';
if (!process.argv.includes('--check')) process.exit(2);
if (existsSync(new URL('../public/stale.html', import.meta.url))) {
  console.error('build-flagship: out of date: public/stale.html');
  process.exit(1);
}
console.log('build-flagship: public/ matches src/landing/');
"""


@unittest.skipUnless(ZSH and GIT and shutil.which("node"), "zsh, git or node not installed")
class DeployBuildCheck(RepoCase):
    """deploy.zsh runs ops/build-flagship.mjs --check before any upload, when that script exists."""

    deploy = DeployGuard.deploy
    assertDeploys = DeployGuard.assertDeploys
    assertGuarded = DeployGuard.assertGuarded

    def setUp(self):
        super().setUp()
        write(os.path.join(self.repo, "ops", "build-flagship.mjs"), STUB_BUILD)
        self.commit("build script")

    def test_check_passes_and_stdout_stays_json(self):
        r = self.deploy()
        self.assertDeploys(r)
        self.assertIn("build-flagship: public/ matches", r.stderr)

    def test_stale_build_refused_on_clean_main(self):
        write(os.path.join(self.public, "stale.html"), "old")
        self.commit("stale")
        r = self.deploy()
        self.assertGuarded(r, "build-flagship.mjs --check failed")
        self.assertIn("out of date: public/stale.html", r.stderr)

    def test_stale_build_refused_for_preview_and_force(self):
        write(os.path.join(self.public, "stale.html"), "old")
        for extra in ({"PILL_SITE_BRANCH": "preview"}, {"PILL_SITE_FORCE": "1"}):
            with self.subTest(**extra):
                self.assertGuarded(self.deploy(**extra), "build-flagship.mjs --check failed")


@unittest.skipUnless(GIT, "git not installed")
class GitExport(RepoCase):
    """pages-deploy.py --git-rev, called directly (no deploy.zsh guard)."""

    def run_rev(self, rev="HEAD", folder=None):
        return subprocess.run([sys.executable, "-I", SCRIPT, folder or self.public,
                               "--project", "p", "--account", ACCOUNT, "--dry-run",
                               "--git-rev", rev],
                              capture_output=True, text=True, env=dict(os.environ, **GIT_ENV))

    def assertCleanFailure(self, r, needle):
        self.assertNotEqual(r.returncode, 0, r.stdout)
        self.assertIn(needle, r.stderr)
        self.assertNotIn("Traceback", r.stderr)
        self.assertEqual(r.stdout, "")

    def exports_left(self):
        return {n for n in os.listdir(tempfile.gettempdir()) if n.startswith("pages-deploy-")}

    def assertRefusedWithoutLeftovers(self, rev, needle):
        before = self.exports_left()
        r = self.run_rev(rev)
        self.assertCleanFailure(r, needle)
        self.assertEqual(self.exports_left() - before, set())
        return r

    def git_in(self, data, *args):
        env = dict(os.environ, **GIT_ENV)
        return subprocess.run(["git", "-C", self.repo, *args], input=data, check=True,
                              capture_output=True, env=env).stdout.decode().strip()

    def blob(self, data):
        return self.git_in(data, "hash-object", "-w", "--stdin")

    def raw_tree(self, entries):
        """Write a tree exactly as given: no sorting, no duplicate or fsck checks."""
        body = b"".join(mode.encode() + b" " + name + b"\0" + bytes.fromhex(oid)
                        for mode, name, oid in entries)
        return self.git_in(body, "hash-object", "-t", "tree", "--literally", "-w", "--stdin")

    def crafted_commit(self, entries):
        """A commit whose public/ holds `entries` (mode, bytes name, oid) plus index.html."""
        public = self.raw_tree([*entries, ("100644", b"index.html", self.blob(b"<h1>hi</h1>"))])
        root = self.raw_tree([("40000", b"public", public)])
        return self.git_in(b"crafted", "commit-tree", root)

    def test_export_matches_disk_byte_for_byte(self):
        with open(os.path.join(self.public, "assets", "blob.bin"), "wb") as f:
            f.write(bytes(range(256)) + b"\r\n\r\x00")
        write(os.path.join(self.public, ".well-known", "security.txt"), "Contact: x\r\n")
        self.commit("binary")
        r = self.run_rev()
        self.assertEqual(r.returncode, 0, r.stderr)
        exported = json.loads(r.stdout)
        disk = json.loads(run_script(self.public, "--dry-run").stdout)
        self.assertEqual(exported["manifest"], disk["manifest"])
        self.assertEqual(exported["config"], disk["config"])
        self.assertIn("/assets/blob.bin", exported["manifest"])
        self.assertEqual(exported["commit"], self.git("rev-parse", "HEAD"))

    def test_untracked_and_modified_files_ignored(self):
        committed = json.loads(self.run_rev().stdout)["manifest"]
        write(os.path.join(self.public, "new.html"))
        write(os.path.join(self.public, "index.html"), "changed")
        r = self.run_rev()
        self.assertEqual(r.returncode, 0, r.stderr)
        self.assertEqual(json.loads(r.stdout)["manifest"], committed)

    def test_older_rev(self):
        first = self.git("rev-parse", "HEAD")
        first_manifest = json.loads(self.run_rev().stdout)["manifest"]
        self.commit_change()
        out = json.loads(self.run_rev(first).stdout)
        self.assertEqual((out["commit"], out["manifest"]), (first, first_manifest))

    def test_committed_symlink_refused(self):
        os.symlink("index.html", os.path.join(self.public, "alias.html"))
        self.commit("link")
        # On disk it is a plain file now; the commit still holds the symlink.
        os.remove(os.path.join(self.public, "alias.html"))
        write(os.path.join(self.public, "alias.html"), "plain")
        self.assertCleanFailure(self.run_rev(), "symlink alias.html -> index.html")

    def test_crafted_symlink_never_written_through(self):
        # A link followed by a folder of the same name (a duplicate entry, or `A` and `a/` on a
        # case-insensitive disk) used to write the folder's files into the link's target.
        sentinel = os.path.join(self.tmp, "sentinel")
        os.mkdir(sentinel)
        link = self.blob(sentinel.encode())
        sub = self.raw_tree([("100644", b"x", self.blob(b"escaped"))])
        deep = self.raw_tree([("40000", b"deep", sub)])
        for name, desc, tree in ((b"a", "duplicate", sub), (b"a", "duplicate-deep", deep),
                                 (b"A", "case", sub)):
            with self.subTest(desc=desc):
                sha = self.crafted_commit([("120000", name, link), ("40000", b"a", tree)])
                self.assertRefusedWithoutLeftovers(
                    sha, f"symlink {name.decode()} -> {sentinel}: symlinks are not deployed; "
                         f"replace it with a real file")
                self.assertEqual(os.listdir(sentinel), [])

    def test_symlink_target_with_nul_refused_cleanly(self):
        sha = self.crafted_commit([("120000", b"n", self.blob(b"x\0y"))])
        self.assertRefusedWithoutLeftovers(sha, "symlink n -> x")

    def test_clashing_paths_refused(self):
        b1, b2 = self.blob(b"one"), self.blob(b"two")
        sub = self.raw_tree([("100644", b"x", b1)])
        cases = {
            "duplicate file": ([("100644", b"a.html", b1), ("100644", b"a.html", b2)],
                               "public/a.html clashes with public/a.html"),
            "file and folder": ([("100644", b"a", b1), ("40000", b"a", sub)],
                                "public/a clashes with public/a"),
            "case": ([("100644", b"A.html", b1), ("100644", b"a.html", b2)],
                     "public/a.html clashes with public/A.html"),
            "folder case": ([("40000", b"A", sub), ("40000", b"a", sub)],
                            "public/a clashes with public/A"),
        }
        for desc, (entries, needle) in cases.items():
            with self.subTest(desc=desc):
                self.assertRefusedWithoutLeftovers(self.crafted_commit(entries), needle)

    def test_odd_names_exported_exactly(self):
        sha = self.crafted_commit([("100644", b"a\rb.html", self.blob(b"cr"))])
        r = self.run_rev(sha)
        self.assertEqual(r.returncode, 0, r.stderr)
        self.assertIn("/a\rb.html", json.loads(r.stdout)["manifest"])
        # Not UTF-8: exported as is where the disk allows it (Linux), else a clean refusal.
        r = self.run_rev(self.crafted_commit([("100644", b"\xff.html", self.blob(b"ff"))]))
        self.assertNotIn("Traceback", r.stderr)
        if r.returncode == 0:
            self.assertIn("/\udcff.html", json.loads(r.stdout)["manifest"])
        else:
            self.assertIn("cannot export public/", r.stderr)

    def test_empty_rev_fails_closed(self):
        write(os.path.join(self.public, "new.html"))
        self.assertCleanFailure(self.run_rev(""), "`git rev-parse")

    def test_replace_refs_ignored(self):
        clean = json.loads(self.run_rev().stdout)["manifest"]
        orig = self.git("rev-parse", "HEAD:public/index.html")
        self.git("replace", orig, self.blob(b"<h1>replaced</h1>"))
        r = self.run_rev()
        self.assertEqual(r.returncode, 0, r.stderr)
        self.assertEqual(json.loads(r.stdout)["manifest"], clean)

    def test_pages_functions_refusal_names_the_commit(self):
        write(os.path.join(self.public, "_worker.js"), "export default {}")
        self.commit("worker")
        os.remove(os.path.join(self.public, "_worker.js"))
        r = self.assertRefusedWithoutLeftovers(
            "HEAD", f"_worker.js found in {self.public} at {self.git('rev-parse', 'HEAD')[:12]}:")
        self.assertNotIn("pages-deploy-", r.stderr)

    def test_committed_dotfile_refused(self):
        write(os.path.join(self.public, ".env"), "SECRET=1")
        self.commit("env")
        os.remove(os.path.join(self.public, ".env"))
        # Refused by collect() after the export was written: the export is still removed.
        self.assertRefusedWithoutLeftovers("HEAD", "dotfile .env")

    def test_committed_submodule_refused(self):
        head = self.git("rev-parse", "HEAD")
        self.git("update-index", "--add", "--cacheinfo", f"160000,{head},public/sub")
        self.git("commit", "-q", "-m", "gitlink")
        self.assertCleanFailure(self.run_rev(), "submodule public/sub")

    def test_missing_index_in_commit_refused(self):
        self.git("rm", "-q", "--cached", "public/index.html")
        self.git("commit", "-q", "-m", "drop index")
        self.assertTrue(os.path.isfile(os.path.join(self.public, "index.html")))
        self.assertCleanFailure(self.run_rev(), "index.html missing")

    def test_bad_rev_refused(self):
        self.assertCleanFailure(self.run_rev("no-such-rev"), "`git rev-parse")

    def test_folder_not_in_commit_refused(self):
        other = os.path.join(self.repo, "other")
        site(other)
        self.assertCleanFailure(self.run_rev(folder=other), "`git ls-tree")

    def test_not_a_repo_refused(self):
        self.assertCleanFailure(self.run_rev(folder=os.path.join(self.tmp)), "`git rev-parse")

    def test_temp_export_removed(self):
        before = self.exports_left()
        self.assertEqual(self.run_rev().returncode, 0)
        self.assertEqual(self.exports_left() - before, set())
        self.assertRefusedWithoutLeftovers("no-such-rev", "`git rev-parse")



class Account(unittest.TestCase):
    """pages-deploy.py --account: from the flag or $CLOUDFLARE_ACCOUNT_ID; never hardcoded."""

    def setUp(self):
        self.tmp = tempfile.mkdtemp()
        self.root = os.path.join(self.tmp, "public")
        site(self.root)
        self.env = {k: v for k, v in os.environ.items() if k not in ACCOUNT_ENVS}

    def tearDown(self):
        shutil.rmtree(self.tmp)

    def assertUsage(self, r, needle):
        self.assertEqual(r.returncode, 2, r.stdout)
        self.assertIn(needle, r.stderr)
        self.assertEqual(r.stdout, "")
        self.assertNotIn("Traceback", r.stderr)

    def test_missing_account_refused_before_any_network(self):
        # No --account, no $CLOUDFLARE_ACCOUNT_ID: refused before auth (no `cf` on PATH).
        env = dict(self.env, PATH="/nonexistent", HOME=self.tmp)
        r = run_raw(self.root, env=env)
        self.assertUsage(r, "no Cloudflare account; pass --account or set CLOUDFLARE_ACCOUNT_ID")
        self.assertNotIn("`cf` CLI not found", r.stderr)

    def test_empty_env_account_counts_as_missing(self):
        r = run_raw(self.root, env=dict(self.env, CLOUDFLARE_ACCOUNT_ID=""))
        self.assertUsage(r, "no Cloudflare account")

    def test_env_account_used(self):
        r = run_raw(self.root, "--dry-run", env=dict(self.env, CLOUDFLARE_ACCOUNT_ID=ACCOUNT))
        self.assertEqual(r.returncode, 0, r.stderr)
        self.assertEqual(json.loads(r.stdout)["account"], ACCOUNT)

    def test_flag_wins_over_env(self):
        r = run_raw(self.root, "--dry-run", "--account", OTHER_ACCOUNT,
                    env=dict(self.env, CLOUDFLARE_ACCOUNT_ID=ACCOUNT))
        self.assertEqual(r.returncode, 0, r.stderr)
        self.assertEqual(json.loads(r.stdout)["account"], OTHER_ACCOUNT)

    def test_dry_run_needs_no_account(self):
        r = run_raw(self.root, "--dry-run", env=self.env)
        self.assertEqual(r.returncode, 0, r.stderr)
        self.assertIsNone(json.loads(r.stdout)["account"])

    def test_malformed_account_refused(self):
        for bad in ("a", ACCOUNT.upper(), ACCOUNT[:-1], ACCOUNT + "0", f"{ACCOUNT}/../x",
                    f" {ACCOUNT}", "../../zones"):
            for extra in ((), ("--dry-run",)):
                with self.subTest(bad=bad, extra=extra):
                    self.assertUsage(run_raw(self.root, "--account", bad, *extra, env=self.env),
                                     "32 lowercase hex characters")
        with self.subTest("from env"):
            self.assertUsage(run_raw(self.root, env=dict(self.env, CLOUDFLARE_ACCOUNT_ID="x")),
                             "32 lowercase hex characters")

    def test_configured_account_reaches_auth(self):
        # A valid account passes the check and the run goes on to auth (a failing stub `cf`).
        env = dict(self.env, PATH=fake_cf(self.tmp, exit_code=1), HOME=self.tmp)
        env.pop("CLOUDFLARE_API_TOKEN", None)
        r = run_raw(self.root, "--account", ACCOUNT, env=env)
        self.assertNotEqual(r.returncode, 0)
        self.assertIn("auth whoami` failed", r.stderr)
        self.assertNotIn("Traceback", r.stderr)


@unittest.skipUnless(ZSH and GIT, "zsh or git not installed")
class DeployAccount(RepoCase):
    """ops/deploy.zsh reads the account from PILL_SITE_CF_ACCOUNT or CLOUDFLARE_ACCOUNT_ID."""

    deploy = DeployGuard.deploy
    assertDeploys = DeployGuard.assertDeploys
    assertGuarded = DeployGuard.assertGuarded

    def test_script_holds_no_account_id(self):
        with open(DEPLOY) as f:
            self.assertNotRegex(f.read(), r"\b[0-9a-f]{32}\b")

    def test_dry_run_without_account(self):
        r = self.deploy()
        self.assertDeploys(r)
        self.assertIsNone(json.loads(r.stdout)["account"])

    def test_cloudflare_account_id_used(self):
        r = self.deploy(CLOUDFLARE_ACCOUNT_ID=ACCOUNT)
        self.assertDeploys(r)
        self.assertEqual(json.loads(r.stdout)["account"], ACCOUNT)

    def test_pill_site_cf_account_used(self):
        r = self.deploy(PILL_SITE_CF_ACCOUNT=ACCOUNT)
        self.assertDeploys(r)
        self.assertEqual(json.loads(r.stdout)["account"], ACCOUNT)

    def test_pill_site_cf_account_wins(self):
        r = self.deploy(PILL_SITE_CF_ACCOUNT=OTHER_ACCOUNT, CLOUDFLARE_ACCOUNT_ID=ACCOUNT)
        self.assertDeploys(r)
        self.assertEqual(json.loads(r.stdout)["account"], OTHER_ACCOUNT)

    def test_empty_pill_site_cf_account_falls_back(self):
        r = self.deploy(PILL_SITE_CF_ACCOUNT="", CLOUDFLARE_ACCOUNT_ID=ACCOUNT)
        self.assertDeploys(r)
        self.assertEqual(json.loads(r.stdout)["account"], ACCOUNT)

    def upload(self, **extra):
        # A real (not dry) run, with a stub `cf` that fails, so nothing can reach the network.
        env = {"PATH": fake_cf(self.tmp, exit_code=1) + os.pathsep + os.environ.get("PATH", ""),
               "HOME": self.tmp}
        env.update(extra)
        r = self.deploy(**env)
        return r

    def test_upload_without_account_refused(self):
        for extra in ({}, {"PILL_SITE_BRANCH": "preview"}, {"PILL_SITE_FORCE": "1"}):
            with self.subTest(**extra):
                r = self.upload(PILL_SITE_DRY_RUN="", **extra)
                self.assertGuarded(r, "set CLOUDFLARE_ACCOUNT_ID or PILL_SITE_CF_ACCOUNT")
                self.assertNotIn("auth whoami", r.stderr)

    def test_upload_with_account_reaches_auth(self):
        r = self.upload(PILL_SITE_DRY_RUN="", CLOUDFLARE_ACCOUNT_ID=ACCOUNT,
                        CLOUDFLARE_API_TOKEN="")
        self.assertNotEqual(r.returncode, 0)
        self.assertNotIn("Cloudflare account", r.stderr)
        self.assertIn("auth whoami` failed", r.stderr)

    def test_malformed_account_refused(self):
        for bad in ("abc", ACCOUNT.upper(), ACCOUNT + "0", f"{ACCOUNT}/../x", f"{ACCOUNT}\n"):
            for name in ACCOUNT_ENVS:
                with self.subTest(bad=bad, name=name):
                    self.assertGuarded(self.deploy(**{name: bad}), "32 lowercase hex characters")


if __name__ == "__main__":
    unittest.main(verbosity=2)
