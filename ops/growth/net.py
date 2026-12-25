"""Shared plumbing: errors, token hygiene, the HTTP transport and the run context.

Standard library only. Every outbound call goes through `Ctx.request`, so tests swap
the transport for a fake one and nothing touches the network.
"""
import datetime as _dt
import http.client
import os
import re
import socket
import subprocess
import sys
import time
import urllib.error
import urllib.parse
import urllib.request

USER_AGENT = "pill-growth/1 (+https://pill.dev)"
DAY_RE = re.compile(r"^\d{4}-\d{2}-\d{2}$")


class GrowthError(Exception):
    """A configured source failed: bad auth, an API error, a malformed answer."""


class PartialFailure(GrowthError):
    """Part of a source failed; what succeeded is kept. `summary` holds the good part."""

    def __init__(self, message, summary=None):
        super().__init__(message)
        self.summary = summary


class NotConfigured(GrowthError):
    """A source has no credentials or settings yet: recorded as skipped, never a failure."""


def clean_token(tok, what, hint="copy the token again"):
    """Strip surrounding whitespace and refuse anything that is not a plain token.

    Same rules as ops/pages-deploy.py: a CR or LF inside a token would make
    http.client raise an error holding the whole header, so it is refused first.
    Messages never include the token.
    """
    if not isinstance(tok, str):
        raise GrowthError(f"{what} is not a string")
    tok = tok.strip()
    if not tok:
        raise GrowthError(f"{what} is empty")
    if not all("!" <= c <= "~" for c in tok):
        raise GrowthError(f"{what} contains whitespace, control or non-ASCII characters; {hint}")
    return tok


def keychain(ctx, service, account):
    """One generic password of the macOS login Keychain, or None: missing, or not on macOS
    (PILL_GROWTH_FORCE_KEYCHAIN is for tests). Asked for by its exact service and account.
    The caller cleans it and registers it with ctx.secret; it is never printed.

    Add one with `security add-generic-password -s SERVICE -a ACCOUNT -w`: with -w last, the
    value is asked for and stays out of the shell history.
    """
    if sys.platform != "darwin" and not ctx.env.get("PILL_GROWTH_FORCE_KEYCHAIN"):
        return None
    out = ctx.cli_output(["security", "find-generic-password", "-s", service, "-a", account,
                          "-w"])
    return out if out and out.strip() else None


def redact(text, secrets):
    """Replace every secret (and its URL-encoded form) in text with `***`."""
    text = str(text)
    for s in secrets:
        if s:
            for form in {s, urllib.parse.quote(s, safe=""), urllib.parse.quote_plus(s)}:
                text = text.replace(form, "***")
    return text


def parse_day(s, what="day"):
    if not isinstance(s, str) or not DAY_RE.match(s):
        raise GrowthError(f"{what} must be YYYY-MM-DD, got {s!r}")
    try:
        return _dt.date.fromisoformat(s)
    except ValueError:
        raise GrowthError(f"{what} is not a real date: {s!r}")


def day_str(d):
    return d.isoformat()


def days_between(start, end):
    """Every day from start to end inclusive, as YYYY-MM-DD strings."""
    out, d = [], start
    while d <= end:
        out.append(d.isoformat())
        d += _dt.timedelta(days=1)
    return out


class Response:
    __slots__ = ("status", "headers", "body")

    def __init__(self, status, headers, body):
        self.status = status
        self.headers = {k.lower(): v for k, v in (headers or {}).items()}
        self.body = body or b""

    def json(self, what):
        import json
        try:
            return json.loads(self.body.decode("utf-8"))
        except (ValueError, UnicodeDecodeError):
            raise GrowthError(f"{what}: answer is not JSON (HTTP {self.status})")

    def text(self, limit=500):
        return self.body[:limit].decode("utf-8", errors="replace")


class AuthRedirectHandler(urllib.request.HTTPRedirectHandler):
    """Follow redirects, but never carry an Authorization header to another host.

    urllib copies every header (Authorization included) onto the redirected request,
    so a 30x from an API to some other host would hand it the token.
    """

    def redirect_request(self, req, fp, code, msg, headers, newurl):
        old = urllib.parse.urlsplit(req.full_url)
        new = urllib.parse.urlsplit(urllib.parse.urljoin(req.full_url, newurl))
        authed = any(k.lower() == "authorization" for k, _v in req.header_items())
        if authed and (new.scheme, new.netloc.lower()) != (old.scheme, old.netloc.lower()):
            raise GrowthError(f"refused a redirect of an authenticated request from "
                              f"{old.netloc} to another host ({new.netloc or 'unknown'})")
        return super().redirect_request(req, fp, code, msg, headers, newurl)


_OPENER = urllib.request.build_opener(AuthRedirectHandler)


def urllib_transport(method, url, headers, body, timeout):
    """The real transport: returns (status, headers, body) for every HTTP answer."""
    req = urllib.request.Request(url, data=body, method=method)
    for k, v in headers.items():
        req.add_header(k, v)
    try:
        with _OPENER.open(req, timeout=timeout) as r:
            return r.status, dict(r.headers.items()), r.read()
    except urllib.error.HTTPError as e:
        try:
            raw = e.read()
        except OSError:
            raw = b""
        return e.code, dict(e.headers.items()) if e.headers else {}, raw


class Ctx:
    """What a run may touch: the transport, the environment, the clock, subprocesses.

    Tests build one with a fake transport, a dict env, a fixed clock and a fake `run`.
    """

    def __init__(self, transport=None, env=None, now=None, sleep=None, run=None, home=None):
        self.transport = transport or urllib_transport
        self.env = dict(os.environ) if env is None else env
        self._now = now
        self.sleep = sleep or time.sleep
        self.run = run or subprocess.run
        self.home = home or os.path.expanduser("~")
        self.secrets = []  # every token loaded this run, for redaction

    def now(self):
        if self._now is not None:
            return self._now() if callable(self._now) else self._now
        return _dt.datetime.now(_dt.timezone.utc)

    def today(self):
        return self.now().astimezone(_dt.timezone.utc).date()

    def secret(self, tok):
        self.secrets.append(tok)
        return tok

    def getenv(self, *names):
        for n in names:
            v = self.env.get(n)
            if v is not None and v.strip():
                return v
        return None

    def request(self, method, url, headers=None, body=None, timeout=60, what=None):
        """One HTTP call. Network failures raise a GrowthError with secrets redacted."""
        h = {"User-Agent": USER_AGENT}
        h.update(headers or {})
        where = what or f"{method} {redact(url.split('?')[0], self.secrets)}"
        try:
            status, rh, raw = self.transport(method, url, h, body, timeout)
        except urllib.error.URLError as e:
            raise GrowthError(f"{where} -> network error: {redact(e.reason, self.secrets)}")
        except (socket.timeout, TimeoutError):
            raise GrowthError(f"{where} -> timed out")
        except (http.client.HTTPException, OSError) as e:
            # RemoteDisconnected, IncompleteRead, ConnectionResetError...: the type is enough,
            # their text can hold request details.
            raise GrowthError(f"{where} -> connection failed ({type(e).__name__})")
        except ValueError as e:
            # http.client puts a bad header (with its value) in the message: never show it.
            raise GrowthError(f"{where} -> refused a malformed request ({type(e).__name__})")
        return Response(status, rh, raw)

    def fail(self, where, resp):
        """A GrowthError for an unexpected HTTP answer, body trimmed and redacted."""
        return GrowthError(f"{where} -> HTTP {resp.status}: {redact(resp.text(300), self.secrets)}")

    def cli_output(self, argv):
        """stdout of a helper CLI, or None when it is missing or fails. Never echoed."""
        try:
            r = self.run(argv, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, text=True,
                         timeout=30)
        except (FileNotFoundError, PermissionError, subprocess.TimeoutExpired, OSError):
            return None
        if r.returncode != 0:
            return None
        return r.stdout
