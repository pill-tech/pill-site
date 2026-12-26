"""Which GitHub Release assets are real installs, and what each one is.

pill-tech/pill's release workflow (.github/workflows/release.yml) attaches far more to a
release than the packages people install: SHA256SUMS, signatures, manifests, SLSA
provenance, the Isolated VM's guest images and the apps' self-update payloads. GitHub
counts a download of every one of them, so summing gh_release_assets_daily whole counts
one install several times over. Only these are installs:

    Pill-v<ver>-macos-<arch>.dmg                 the desktop app, macOS
    Pill-v<ver>-linux-<arch>.(deb|rpm|AppImage)  the desktop app, Linux
    pill-v<ver>-<os>-<arch>.(tar.gz|zip)         the CLI / node tarball (package.sh)

Everything else is left out: `.sig`, `.sha256`, `SHA256SUMS`, `*.json` (manifest.json,
node-manifest.json...), `*.intoto.jsonl`, `*.txt`, `pill-vm-*` guest images, source
archives, `pill-desktop-v*` (the desktop updater's payload) and `pill-web-ui-v*` (the mobile
app's UI bundle, fetched here when releases.pill.dev cannot be reached): an existing install
updating itself, not a new download.

os, arch and format follow the releases worker's taxonomy
(workers/releases-analytics/src/classify.ts) so GitHub and releases.pill.dev rows read
alike: os macos|linux|windows, arch universal|aarch64|x86_64 (amd64 and x64 ->
x86_64, arm64 -> aarch64), format dmg|deb|rpm|appimage|tar.gz|zip, version without its
`v`, channel `redpill` for a `-redpill.` prerelease and `stable` otherwise.
"""
import re

_OS = {"macos": "macos", "darwin": "macos", "linux": "linux", "windows": "windows"}
_ARCH = {"universal": "universal", "aarch64": "aarch64", "arm64": "aarch64",
         "x86_64": "x86_64", "amd64": "x86_64", "x64": "x86_64"}
_FORMAT = {"dmg": "dmg", "deb": "deb", "rpm": "rpm", "appimage": "appimage",
           "tar.gz": "tar.gz", "tgz": "tar.gz", "zip": "zip"}
# The formats each stem ships in, and the OS each desktop format is for.
_DESKTOP = {"dmg": ("macos",), "deb": ("linux",), "rpm": ("linux",), "appimage": ("linux",)}
_TARBALL = {"tar.gz": ("macos", "linux", "windows"), "zip": ("macos", "linux", "windows")}

_ASSET_RE = re.compile(
    r"^(?P<stem>Pill|pill)-v(?P<ver>\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?)"
    r"-(?P<os>" + "|".join(_OS) + r")-(?P<arch>" + "|".join(_ARCH) + r")"
    r"\.(?P<ext>dmg|deb|rpm|AppImage|appimage|tar\.gz|tgz|zip)$")


def normalize_arch(arch):
    """An arch alias as the taxonomy names it (arm64 -> aarch64, amd64/x64 -> x86_64);
    anything unknown comes back unchanged."""
    return _ARCH.get((arch or "").lower(), arch)


def parse_gh_asset(name):
    """{os, arch, format, version, channel} for an installable release asset; None for
    anything else (checksums, signatures, manifests, provenance, VM images, the desktop and
    mobile update payloads, source archives, unknown names)."""
    m = _ASSET_RE.match(name or "")
    if not m:
        return None
    fmt = _FORMAT[m["ext"].lower()]
    os_ = _OS[m["os"]]
    allowed = (_DESKTOP if m["stem"] == "Pill" else _TARBALL).get(fmt)
    if not allowed or os_ not in allowed:
        return None
    ver = m["ver"]
    return {"os": os_, "arch": _ARCH[m["arch"]], "format": fmt, "version": ver,
            "channel": "redpill" if "-redpill." in ver else "stable"}


def is_installable_gh_asset(name):
    return parse_gh_asset(name) is not None
