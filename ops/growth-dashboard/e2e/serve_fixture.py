#!/usr/bin/env python3
"""A throwaway dashboard for browser tests: a seeded (or empty) temp store, a fixed
clock (today 2026-12-09), and a stub sync runner, so nothing touches the network.

    python3 -I -B ops/growth-dashboard/e2e/serve_fixture.py --mode seeded --port 8601
    python3 -I -B ops/growth-dashboard/e2e/serve_fixture.py --mode empty --port 8602

Runs until killed. Never point it at a real store.
"""
import argparse
import datetime as dt
import importlib.util
import json
import os
import sys
import tempfile

HERE = os.path.dirname(os.path.abspath(__file__))
XSS_REFERRER = '<script>alert("xss")</script>'


def load_tests():
    spec = importlib.util.spec_from_file_location(
        "growth_dashboard_tests", os.path.join(HERE, "..", "test_dashboard.py"))
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod


def stub_sync(*_args):
    return 0, json.dumps({"day": "2026-12-09", "sources": {
        "github": {"status": "ok"}, "wae": {"status": "ok"},
        "bing": {"status": "skipped", "reason": "set BING_WEBMASTER_API_KEY"},
        "r2_archive": {"status": "ok"}}}), ""


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--mode", choices=("seeded", "empty"), required=True)
    ap.add_argument("--port", type=int, required=True)
    a = ap.parse_args()
    t = load_tests()
    path = os.path.join(tempfile.mkdtemp(prefix="growth-e2e-"), "growth.sqlite3")
    if a.mode == "seeded":
        t.seed(path)
        c = t.db.open_db(path)
        t.db.upsert(c, "wae_site_daily", {
            "day": "2026-12-03", "event": "pageview", "path": "/", "target": "",
            "referrer_host": XSS_REFERRER, "utm_source": "", "utm_campaign": "",
            "os": "linux", "country": "DE", "events_count": 6, "unique_sessions": 6,
            "engaged_ms_sum": 0})
        c.commit()
        c.close()
    cfg = t.server.Config(db_path=path, env={}, today=dt.date(2026, 12, 9),
                          sync_runner=stub_sync, r2_probe=lambda: True, port=a.port)
    srv = t.server.make_server(cfg, "127.0.0.1", a.port)
    print(f"fixture {a.mode} on http://127.0.0.1:{a.port} ({path})", file=sys.stderr, flush=True)
    try:
        srv.serve_forever()
    finally:
        srv.server_close()


if __name__ == "__main__":
    main()
