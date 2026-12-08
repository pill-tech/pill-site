#!/usr/bin/env python3
"""Tests for ops/pages-deploy.py and the ops/deploy.zsh production guard.

Standard library only (Python 3.9+), plus zsh and git. No network, no Cloudflare auth.
Run: python3 -I ops/tests/test_deploy.py
"""
import importlib.util
import json
import os
import shutil
import subprocess
import sys
import tempfile
import unittest

OPS = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SCRIPT = os.path.join(OPS, "pages-deploy.py")
DEPLOY = os.path.join(OPS, "deploy.zsh")
ZSH = shutil.which("zsh")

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

    def test_non_json_is_clean(self):
        class Resp:
            def __enter__(self):
                return self

            def __exit__(self, *a):
                return False

            def read(self):
                return b"<html>gateway</html>"
        orig = pd.urllib.request.urlopen
        pd.urllib.request.urlopen = lambda *a, **k: Resp()
        try:
            with self.assertRaises(pd.DeployError) as cm:
                pd.call("GET", pd.API + "/x", "t")
            self.assertIn("not JSON", str(cm.exception))
        finally:
            pd.urllib.request.urlopen = orig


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

    def test_not_a_git_repo_refused(self):
        shutil.rmtree(os.path.join(self.repo, ".git"))
        self.assertGuarded(self.deploy(), "cannot read git status")

    def commit_change(self):
        write(os.path.join(self.repo, "public", "index.html"), "v2")
        self.commit("v2")


if __name__ == "__main__":
    unittest.main(verbosity=2)
