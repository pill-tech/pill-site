#!/usr/bin/env python3
"""Tests for ops/pages-deploy.py and the ops/deploy.zsh production guard.

Standard library only (Python 3.9+), plus zsh and git. No network, no Cloudflare auth.
Run: python3 -I ops/tests/test_deploy.py
"""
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

OPS = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SCRIPT = os.path.join(OPS, "pages-deploy.py")
DEPLOY = os.path.join(OPS, "deploy.zsh")
ZSH = shutil.which("zsh")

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
    return subprocess.run([sys.executable, "-I", SCRIPT, root, "--project", "p",
                           "--account", "a", *extra],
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
        # A dead proxy makes the first API call fail with URLError.
        env = {"PATH": os.environ.get("PATH", ""), "HOME": self.tmp,
               "CLOUDFLARE_API_TOKEN": "test-token", "https_proxy": "http://127.0.0.1:9",
               "HTTPS_PROXY": "http://127.0.0.1:9"}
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


@unittest.skipUnless(ZSH, "zsh not installed")
class DeployGuard(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.mkdtemp()
        self.repo = os.path.join(self.tmp, "site")
        site(os.path.join(self.repo, "public"))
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

    def deploy(self, **extra):
        env = dict(os.environ, **GIT_ENV, PILL_SITE_DRY_RUN="1")
        for k in ("PILL_SITE_BRANCH", "PILL_SITE_FORCE"):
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

    def test_not_a_git_repo_refused(self):
        shutil.rmtree(os.path.join(self.repo, ".git"))
        self.assertGuarded(self.deploy(), "cannot read git status")

    def commit_change(self):
        write(os.path.join(self.repo, "public", "index.html"), "v2")
        self.commit("v2")


if __name__ == "__main__":
    unittest.main(verbosity=2)
