#!/usr/bin/env bash
# Installs pill: https://pill.dev/install.sh, generated from pill/scripts/install.sh in git.
#
#   curl --proto '=https' --tlsv1.2 -fsSL https://pill.dev/install.sh | bash
#
# Before any downloaded byte runs, the release manifest's signature is checked
# against the release keys below (ssh-keygen -Y verify), then its channel,
# expiry, sequence and version, then the tarball's size and SHA-256.
#
#   PILL_VERSION=1.2.3       a release, not the newest
#   PILL_SHA256=<hex>        the tarball's SHA-256, checked as well
#   PILL_INSTALL_DIR=<dir>   default ~/.local/bin
#   PILL_HOME=<dir>          default ${XDG_DATA_HOME:-~/.local/share}/pill
#   PILL_BASE_URL=<url>      a mirror, https:// or file:// (default https://releases.pill.dev)
#   --allow-downgrade        or PILL_ALLOW_DOWNGRADE=1: install an older release
#   --hub                    or PILL_INSTALL_HUB=1: then run a hub as a service
#                            (systemd on Linux, launchd on macOS); --help lists
#                            its options, and --uninstall-hub removes it
set -euo pipefail
umask 022

# Everything below runs from main, called on the last line: a download cut
# short (curl | bash) defines a function at most and runs nothing. The body
# is not indented, so the keys block stays byte for byte what
# check-install-keys.sh writes.
main() {

die() { echo "pill install: $*" >&2; exit 1; }

warn() { echo "pill install: $*" >&2; }

usage() {
cat <<'USAGE'
Installs pill: https://pill.dev/install.sh

  curl --proto '=https' --tlsv1.2 -fsSL https://pill.dev/install.sh | bash
  curl --proto '=https' --tlsv1.2 -fsSL https://pill.dev/install.sh | bash -s -- --hub

  --allow-downgrade        install an older release (PILL_ALLOW_DOWNGRADE=1)
  --hub                    then run a hub as a service: systemd on Linux,
                           launchd on macOS (PILL_INSTALL_HUB=1)
  --uninstall-hub          stop and remove the hub's service, keeping its data
  --workspace <name>       a new hub's workspace (PILL_WORKSPACE, "My hive")
  --owner <name>           its first owner (PILL_OWNER, default your user)
  --data <dir>             the hub's data (PILL_HUB_DATA; root: /var/lib/pill-hub
                           or /Library/Application Support/Pill/hub, else
                           ~/.local/share/pill-hub)
  --clients <host:port>    where the hub listens (PILL_HUB_CLIENTS, 127.0.0.1:7420)
  --service-user <user>    as root: run the service as this user (PILL_HUB_USER)

  PILL_VERSION=1.2.3       a release, not the newest
  PILL_SHA256=<hex>        the tarball's SHA-256, checked as well
  PILL_INSTALL_DIR=<dir>   default ~/.local/bin (/usr/local/bin for root with --hub)
  PILL_HOME=<dir>          default ${XDG_DATA_HOME:-~/.local/share}/pill
  PILL_BASE_URL=<url>      a mirror, https:// or file:// (default https://releases.pill.dev)
  PILL_HUB_HEALTH_TIMEOUT  seconds to wait for the hub to say it is healthy (30)
USAGE
}

allow_downgrade="${PILL_ALLOW_DOWNGRADE:-0}"
hub=0
uninstall_hub=0
workspace="${PILL_WORKSPACE:-My hive}"
owner="${PILL_OWNER:-${USER:-}}"
hub_data="${PILL_HUB_DATA:-}"
clients="${PILL_HUB_CLIENTS:-}"
service_user="${PILL_HUB_USER:-}"
hub_only=""
while [ "$#" -gt 0 ]; do
  opt="$1"
  val=""
  case "$opt" in
    --workspace=* | --owner=* | --data=* | --clients=* | --service-user=*)
      val="${opt#*=}"
      opt="${opt%%=*}"
      [ -n "$val" ] || die "$opt needs a value"
      ;;
    --workspace | --owner | --data | --clients | --service-user)
      { [ "$#" -ge 2 ] && [ -n "$2" ] && [ "${2#-}" = "$2" ]; } || die "$opt needs a value"
      val="$2"
      shift
      ;;
  esac
  case "$opt" in
    --allow-downgrade) allow_downgrade=1 ;;
    --hub) hub=1 ;;
    --uninstall-hub) uninstall_hub=1 ;;
    --workspace) workspace="$val"; hub_only="$opt" ;;
    --owner) owner="$val"; hub_only="$opt" ;;
    --clients) clients="$val"; hub_only="$opt" ;;
    --service-user) service_user="$val"; hub_only="$opt" ;;
    --data) hub_data="$val"; [ -n "$hub_only" ] || hub_only=--data ;;
    -h | --help) usage; exit 0 ;;
    *) die "unknown option $opt" ;;
  esac
  shift
done
[ "$hub" = 0 ] || [ "$uninstall_hub" = 0 ] || die "--hub and --uninstall-hub do not go together"
[ "$uninstall_hub" = 1 ] || [ "${PILL_INSTALL_HUB:-0}" != 1 ] || hub=1
if [ "$hub" = 0 ] && [ -n "$hub_only" ]; then
  [ "$uninstall_hub" = 1 ] && [ "$hub_only" = --data ] || die "$hub_only goes with --hub"
fi

base="${PILL_BASE_URL:-https://releases.pill.dev}"
base="${base%/}"
install_dir="${PILL_INSTALL_DIR:-$HOME/.local/bin}"
pill_home="${PILL_HOME:-${XDG_DATA_HOME:-$HOME/.local/share}/pill}"
github="https://github.com/pill-tech/pill/releases/download"
case "$base" in https://* | file://*) ;; *) die "PILL_BASE_URL must be https:// or file://" ;; esac
[ "$hub" = 0 ] || [ -n "${PILL_INSTALL_DIR:-}" ] || [ "$(id -u)" != 0 ] || install_dir=/usr/local/bin

# The hub as a service (--hub, --uninstall-hub): pill-watchdog -- pill-hub
# run, under systemd (Linux) or launchd (macOS), for root system-wide or for
# the user alone. Set up only after the release is checked and in place; the
# workspace is made once (a record.db there is kept, never made again), the
# service written atomically, and started, or restarted when what it runs
# changed, or reloaded (SIGHUP: pill-watchdog drains the hub onto the new
# programs) when not. --uninstall-hub removes the service, never its data.

# Is $2, said as $1, one line?
hub_one_line() {
  case "$2" in *$'\n'* | *$'\r'*) die "$1 holds a newline or carriage return" ;; esac
}

# Checks the hub's options and works out where everything goes: hub_os,
# hub_uid, hub_unit (the unit or plist), hub_domain (launchd's), hub_data,
# hub_probe (the host:port /healthz is asked on), hub_wait. What a service
# set up before says (its data folder, address and user) stands unless
# given again: a bare --hub never moves a hub, and --uninstall-hub names the
# data it leaves. What its unit (and the unit's drop-ins) or plist does not
# say plainly is never guessed: --hub asks for --data, --clients or
# --service-user, and --uninstall-hub names no data folder (hub_data left
# empty). hub_prev_clients is the address it was set up on, empty when it
# named none.
hub_check() {
  local host port re_port re_user unread=0 read_back=0 rc from
  hub_uid="$(id -u)"
  case "$(uname -s)" in
    Linux) hub_os=linux ;;
    Darwin) hub_os=macos ;;
    *) die "a hub service needs Linux (systemd) or macOS (launchd), not $(uname -s)" ;;
  esac
  hub_where
  hub_prev_clients=""
  if [ -f "$hub_unit" ]; then
    from="$hub_unit"
    if [ "$hub_os" = linux ] && [ -d "$hub_unit.d" ]; then from="$hub_unit and its drop-ins in $hub_unit.d"; fi
    if [ -z "$hub_data" ]; then
      rc=0
      hub_data="$(hub_said PILL_HUB_DATA)" || rc=$?
      if [ "$rc" = 0 ]; then
        read_back=1
      else
        hub_data=""
        [ "$hub" = 0 ] || die "could not read PILL_HUB_DATA plainly from $from, set up before: pass --data <its folder> so the hub stays on its workspace"
        unread=1
      fi
    fi
    rc=0
    hub_prev_clients="$(hub_said PILL_HUB_CLIENTS)" || rc=$?
    if [ "$rc" != 0 ]; then
      hub_prev_clients=""
      if [ "$rc" = 2 ] && [ "$hub" = 1 ] && [ -z "$clients" ]; then
        die "could not read PILL_HUB_CLIENTS plainly from $from, set up before: pass --clients <host:port> so the hub stays on its address"
      fi
    fi
    [ -n "$clients" ] || clients="$hub_prev_clients"
    if [ -z "$service_user" ]; then
      rc=0
      service_user="$(hub_said User)" || rc=$?
      if [ "$rc" != 0 ]; then
        service_user=""
        if [ "$rc" = 2 ] && [ "$hub" = 1 ]; then
          die "could not read the user it runs as plainly from $from, set up before: pass --service-user <user>, or --uninstall-hub first to set it up afresh"
        fi
      fi
    fi
  fi
  if [ -z "$hub_data" ] && [ "$unread" = 0 ]; then
    if [ "$hub_uid" = 0 ] && [ "$hub_os" = macos ]; then hub_data="/Library/Application Support/Pill/hub"
    elif [ "$hub_uid" = 0 ]; then hub_data=/var/lib/pill-hub
    else hub_data="${XDG_DATA_HOME:-$HOME/.local/share}/pill-hub"; fi
  fi
  [ -n "$clients" ] || clients=127.0.0.1:7420
  # A data folder read back that is no absolute path stops --hub below; it
  # is only not named by --uninstall-hub, which removes the service still.
  if [ "$read_back" = 1 ] && [ "$hub" = 0 ]; then
    case "$hub_data" in /*) ;; *) hub_data="" ;; esac
    case "/$hub_data/" in */../* | */./*) hub_data="" ;; esac
  fi
  if [ -n "$hub_data" ]; then
    hub_one_line "the hub's data folder" "$hub_data"
    case "$hub_data" in /*) ;; *) die "the hub's data folder must be an absolute path, not $hub_data" ;; esac
    case "/$hub_data/" in */../* | */./*) die "the hub's data folder must not hold . or .. ($hub_data)" ;; esac
  fi
  [ "$hub" = 1 ] || return 0
  [ -n "$owner" ] || owner="$(id -un 2>/dev/null || echo owner)"
  hub_one_line "the install folder" "$install_dir"
  hub_one_line "--clients" "$clients"
  hub_one_line "--workspace" "$workspace"
  hub_one_line "--owner" "$owner"
  hub_one_line "--service-user" "$service_user"
  [ -n "$workspace" ] && [ -n "$owner" ] || die "--workspace and --owner need a value"
  case "$install_dir" in /*) ;; *) die "a hub service needs an absolute install folder, not $install_dir" ;; esac
  host="${clients%:*}"
  port="${clients##*:}"
  re_port='^[0-9]{1,5}$'
  if ! { [ "$host" != "$clients" ] && hub_host "$host" && [[ "$port" =~ $re_port ]] && [ "$((10#$port))" -ge 1 ] && [ "$((10#$port))" -le 65535 ]; }; then
    die "--clients must be <host>:<port> (an IPv4 address, a host name or [IPv6], and a port 1 to 65535), not $clients"
  fi
  case "$host" in
    127.0.0.1 | localhost | "[::1]") ;;
    *) warn "--clients $clients can be reached from other machines: 127.0.0.1 with Tailscale Serve, a reverse proxy or the pill.link relay is safer" ;;
  esac
  case "$host" in 0.0.0.0) host=127.0.0.1 ;; "[::]") host="[::1]" ;; esac
  hub_probe="$host:$((10#$port))"
  if [ -n "$service_user" ]; then
    re_user='^[A-Za-z_][A-Za-z0-9_.-]*$'
    [[ "$service_user" =~ $re_user ]] || die "--service-user $service_user is not a user name"
    [ "$hub_uid" = 0 ] || die "--service-user needs root: a user's own service runs as that user"
    id "$service_user" >/dev/null 2>&1 || die "--service-user $service_user: no such user here"
  elif [ "$hub_uid" = 0 ]; then
    warn "the hub, its node and every agent will run as root: --service-user <user> runs them as a user of their own"
  fi
  hub_wait="${PILL_HUB_HEALTH_TIMEOUT:-30}"
  [[ "$hub_wait" =~ ^[0-9]+$ ]] || die "PILL_HUB_HEALTH_TIMEOUT must be a number of seconds, not $hub_wait"
  hub_wait=$((10#$hub_wait))
}

# What the service already set up says of $1 (PILL_HUB_DATA,
# PILL_HUB_CLIENTS, User): read back from its unit (with its drop-ins,
# hub_sd_said) or plist, unescaped. Exits 0 with the value, 1 when it says
# none, 2 when what it says is not plain.
hub_said() {
  local v
  if [ "$hub_os" = linux ]; then
    hub_sd_files | hub_sd_said "$1"
    return
  fi
  [ "$1" != User ] || set -- UserName
  v="$(sed -n "/^[[:blank:]]*<key>$1<\\/key>[[:blank:]]*\$/{n;s/^[[:blank:]]*<string>\\(.*\\)<\\/string>[[:blank:]]*\$/\\1/p;}" "$hub_unit" | head -n 1 \
    | sed -e 's/&lt;/</g' -e 's/&gt;/>/g' -e 's/&quot;/"/g' -e "s/&apos;/'/g" -e 's/&amp;/\&/g')"
  [ -n "$v" ] || return 1
  printf '%s\n' "$v"
}

# The unit, then its drop-ins (pill-hub.service.d/*.conf, as systemctl edit
# writes them) in the order systemd applies them.
hub_sd_files() {
  local f
  cat "$hub_unit"
  for f in "$hub_unit.d"/*.conf; do
    [ -f "$f" ] || continue
    echo
    cat "$f"
  done
}

# The value a unit (on stdin) gives $1, printed (exit 0) when one line
# alone sets it, and plainly: for User, User=name; else Environment="$1=value"
# as hub_systemd_unit writes it, or a bare Environment=$1=value (no space,
# quote or backslash). Spaces around a line's first = are dropped, as
# systemd drops them. Exits 1 when nothing sets it, and 2 when anything
# else might: a line setting more than one, an escape other than \\ or \",
# a % specifier, a second line, a line cut with \, an empty value, any
# EnvironmentFile= or an Environment= that clears the rest. What systemd
# would make of those is not guessed.
hub_sd_said() {
  local line k v kv q found=0 bad=0 out="" re_key='^[A-Za-z_][A-Za-z0-9_]*$'
  while IFS= read -r line || [ -n "$line" ]; do
    case "$line" in *=*) ;; *) continue ;; esac
    k="${line%%=*}"
    v="${line#*=}"
    k="${k#"${k%%[![:space:]]*}"}"
    k="${k%"${k##*[![:space:]]}"}"
    v="${v#"${v%%[![:space:]]*}"}"
    v="${v%"${v##*[![:space:]]}"}"
    case "$k" in
      User) [ "$1" = User ] || continue ;;
      EnvironmentFile) [ "$1" = User ] || bad=1; continue ;;
      Environment) [ "$1" != User ] || continue ;;
      *) continue ;;
    esac
    case "$v" in "" | *\\) bad=1; continue ;; esac
    if [ "$k" = User ]; then
      case "$v" in *[[:space:]\"\'%]*) bad=1 ;; *) found=$((found + 1)); out="$v" ;; esac
      continue
    fi
    case "$v" in
      \"*\") kv="${v:1:${#v}-2}"; q=1 ;;
      *[[:space:]\"\']*) kv=""; q=x ;;
      *) kv="$v"; q=0 ;;
    esac
    if [ "$q" != x ] && [ "${kv%%=*}" != "$kv" ] && [[ "${kv%%=*}" =~ $re_key ]] && hub_sd_unescape "${kv#*=}" "$q"; then
      [ "${kv%%=*}" = "$1" ] || continue
      found=$((found + 1))
      out="$hub_v"
    else
      case "$v" in *"$1="*) bad=1 ;; esac
    fi
  done
  [ "$bad" = 0 ] || return 2
  [ "$found" != 0 ] || return 1
  [ "$found" = 1 ] && [ -n "$out" ] || return 2
  printf '%s\n' "$out"
}

# $1, a value from a unit, unescaped into hub_v: %% is a %, and in quotes
# ($2 = 1) \\ and \" are a \ and a "; anything else, a lone " or %, or a
# backslash out of quotes, fails.
hub_sd_unescape() {
  local s="$1" i=0 c
  hub_v=""
  while [ "$i" -lt "${#s}" ]; do
    c="${s:i:1}"
    case "$c" in
      \\)
        [ "$2" = 1 ] || return 1
        i=$((i + 1))
        c="${s:i:1}"
        case "$c" in \\ | \") ;; *) return 1 ;; esac
        ;;
      \") return 1 ;;
      %)
        i=$((i + 1))
        [ "${s:i:1}" = % ] || return 1
        ;;
    esac
    hub_v="$hub_v$c"
    i=$((i + 1))
  done
}

# $1, a --clients, as where it is asked: 0.0.0.0 and localhost on
# 127.0.0.1, [::] on [::1], the port without leading zeros.
hub_addr() {
  local host="${1%:*}" port="${1##*:}"
  case "$host" in 0.0.0.0 | localhost) host=127.0.0.1 ;; "[::]") host="[::1]" ;; esac
  case "$port" in "" | *[!0-9]*) echo "$1" ;; *) echo "$host:$((10#$port))" ;; esac
}

# Does --clients move a service set up before to another address? One that
# named none had no clients' address of its own: any is a move.
hub_moved() {
  [ -z "${hub_prev_clients:-}" ] || [ "$(hub_addr "$clients")" != "$(hub_addr "$hub_prev_clients")" ]
}

# Is $1 an IPv4 address?
hub_ipv4() {
  local re='^[0-9]{1,3}\.[0-9]{1,3}\.[0-9]{1,3}\.[0-9]{1,3}$' rest="$1." octet
  [[ "$1" =~ $re ]] || return 1
  while [ -n "$rest" ]; do
    octet="${rest%%.*}"
    rest="${rest#*.}"
    [ "$((10#$octet))" -le 255 ] || return 1
  done
}

# Is $1 (no brackets) an IPv6 address: at most eight groups of 1 to 4 hex
# digits (the last two may be an IPv4 address), one :: at most for the rest?
hub_ipv6() {
  local rest="$1:" group groups=0 gap=0 re='^[0-9A-Fa-f]{1,4}$'
  case "$1" in *:*) ;; *) return 1 ;; esac
  case "$1" in *:::* | *::*::*) return 1 ;; *::*) gap=1 ;; esac
  case "$1" in :[!:]* | *[!:]:) return 1 ;; esac
  while [ -n "$rest" ]; do
    group="${rest%%:*}"
    rest="${rest#*:}"
    [ -n "$group" ] || continue
    groups=$((groups + 1))
    [[ "$group" =~ $re ]] && continue
    [ -z "$rest" ] && hub_ipv4 "$group" || return 1
    groups=$((groups + 1))
  done
  if [ "$gap" = 1 ]; then [ "$groups" -le 7 ]; else [ "$groups" = 8 ]; fi
}

# Is $1 the host of --clients: an IPv4 address, [IPv6] or a host name?
hub_host() {
  local re_name='^[A-Za-z0-9]([A-Za-z0-9.-]*[A-Za-z0-9])?$' re_digits='^[0-9.]+$'
  case "$1" in
    "["*"]") hub_ipv6 "${1:1:${#1}-2}" ;;
    *) if [[ "$1" =~ $re_digits ]]; then hub_ipv4 "$1"; else [[ "$1" =~ $re_name ]]; fi ;;
  esac
}

# Where the service goes: a system one for root, else the user's own.
hub_where() {
  hub_domain=""
  if [ "$hub_os" = linux ] && [ "$hub_uid" = 0 ]; then hub_unit=/etc/systemd/system/pill-hub.service
  elif [ "$hub_os" = linux ]; then hub_unit="${XDG_CONFIG_HOME:-$HOME/.config}/systemd/user/pill-hub.service"
  elif [ "$hub_uid" = 0 ]; then hub_unit=/Library/LaunchDaemons/dev.pill.hub.plist; hub_domain=system
  else hub_unit="$HOME/Library/LaunchAgents/dev.pill.hub.plist"; hub_domain="gui/$hub_uid"; fi
}

# Runs a command as the service's user (as root with --service-user), else
# as this one.
hub_as() {
  if [ -z "$service_user" ]; then "$@"
  elif command -v runuser >/dev/null 2>&1; then runuser -u "$service_user" -- "$@"
  elif command -v sudo >/dev/null 2>&1; then sudo -u "$service_user" -- "$@"
  else die "running as $service_user needs runuser or sudo"; fi
}

# The service's environment, a KEY=value a line: the folders and programs
# only when they are there (a PILL_HUB_HARNESSES naming no folder stops the
# hub; left out, it uses the harnesses built into it).
hub_env() {
  local node=""
  echo "PILL_HUB_DATA=$hub_data"
  echo "PILL_HUB_CLIENTS=$clients"
  if [ -d "$share/app" ]; then echo "PILL_HUB_APP=$share/app"; fi
  if [ -d "$share/plugins" ]; then echo "PILL_HUB_PLUGINS=$share/plugins"; fi
  if [ -d "$share/harnesses" ]; then echo "PILL_HUB_HARNESSES=$share/harnesses"; fi
  if [ "$hub_os" = macos ] && [ -x "$share/PillNode.app/Contents/MacOS/pill-node" ]; then node="$share/PillNode.app/Contents/MacOS/pill-node"
  elif [ -x "$install_dir/pill-node" ]; then node="$install_dir/pill-node"; fi
  if [ -n "$node" ]; then echo "PILL_HUB_LOCAL_NODE=$node"; fi
  if [ -x "$install_dir/pill-gateway" ]; then echo "PILL_HUB_GATEWAY=$install_dir/pill-gateway"; fi
  echo "PATH=$install_dir:/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin"
}

# A value inside a unit's double quotes: \ and " escaped, % doubled (no
# specifier expands).
hub_sd_quote() {
  printf '%s\n' "$1" | sed -e 's/\\/\\\\/g' -e 's/"/\\"/g' -e 's/%/%%/g'
}

# A value inside a plist's <string>.
hub_xml() {
  printf '%s\n' "$1" | sed -e 's/&/\&amp;/g' -e 's/</\&lt;/g' -e 's/>/\&gt;/g' -e 's/"/\&quot;/g' -e "s/'/\\&apos;/g"
}

hub_systemd_unit() {
  local kv
  printf '%s\n' "[Unit]" "Description=Pill Hub" "After=network-online.target" "Wants=network-online.target" "" "[Service]" "Type=simple"
  if [ -n "$service_user" ]; then echo "User=$service_user"; fi
  # ExecStart= expands $NAME as well: $$ is a $.
  printf 'ExecStart="%s" -- pill-hub run\n' "$(hub_sd_quote "$install_dir/pill-watchdog" | sed 's/\$/$$/g')"
  echo 'ExecReload=/bin/kill -HUP $MAINPID'
  printf '%s\n' "Restart=on-failure" "RestartSec=2" "KillMode=mixed" "TimeoutStopSec=30"
  if [ "$hub_uid" = 0 ]; then echo "LimitNOFILE=65536"; fi
  hub_env | while IFS= read -r kv; do printf 'Environment="%s"\n' "$(hub_sd_quote "$kv")"; done
  echo
  echo "[Install]"
  if [ "$hub_uid" = 0 ]; then echo "WantedBy=multi-user.target"; else echo "WantedBy=default.target"; fi
}

hub_launchd_plist() {
  local kv
  cat <<'PLIST'
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key>
  <string>dev.pill.hub</string>
  <key>ProgramArguments</key>
  <array>
PLIST
  printf '    <string>%s</string>\n' "$(hub_xml "$install_dir/pill-watchdog")" "--" "pill-hub" "run"
  echo "  </array>"
  echo "  <key>EnvironmentVariables</key>"
  echo "  <dict>"
  hub_env | while IFS= read -r kv; do
    printf '    <key>%s</key>\n    <string>%s</string>\n' "${kv%%=*}" "$(hub_xml "${kv#*=}")"
  done
  echo "  </dict>"
  if [ -n "$service_user" ]; then printf '  <key>UserName</key>\n  <string>%s</string>\n' "$(hub_xml "$service_user")"; fi
  printf '  <key>RunAtLoad</key>\n  <true/>\n  <key>KeepAlive</key>\n  <true/>\n'
  printf '  <key>StandardOutPath</key>\n  <string>%s</string>\n' "$(hub_xml "$hub_data/logs/pill-hub.out.log")"
  printf '  <key>StandardErrorPath</key>\n  <string>%s</string>\n' "$(hub_xml "$hub_data/logs/pill-hub.err.log")"
  printf '</dict>\n</plist>\n'
}

# <file> <render function>: what it prints, renamed over the file;
# hub_changed is 1 when that changed it, 0 when it was the same already.
hub_put() {
  local dir new
  dir="$(dirname "$1")"
  new="$dir/.$(basename "$1").new.$$"
  mkdir -p "$dir" || die "could not make $dir"
  "$2" >"$new" || { rm -f "$new"; die "could not write $1"; }
  if [ -f "$1" ] && cmp -s "$new" "$1"; then
    rm -f "$new"
    hub_changed=0
    return 0
  fi
  chmod 644 "$new"
  mv -f "$new" "$1" || { rm -f "$new"; die "could not put $1 in place"; }
  hub_changed=1
}

# Is folder $1 safe for root to make a folder in that it then gives to the
# service's user: a folder, not a link, root's own, and no one else may
# write in it (so no one can swap what is made there for a link)? A folder
# further up ($2 = above) others may write is taken when it is sticky (as
# /tmp is): there only the owner of what is in it can move or remove it.
hub_safe_parent() {
  local mode owner real suggest=/var/lib/pill-hub
  [ "$hub_os" != macos ] || suggest="/Library/Application Support/Pill/hub"
  if [ -L "$1" ]; then
    real="$(CDPATH='' cd -P -- "$1" 2>/dev/null && pwd -P)" || real=""
    [ -z "$real" ] || die "$1 is a symbolic link (to $real): refusing to make the hub's data folder through it; pass --data under $real instead"
    die "$1 is a symbolic link: refusing to make the hub's data folder in it"
  fi
  [ -d "$1" ] || die "$1 is not a folder"
  owner="$(stat -c '%u' "$1" 2>/dev/null || stat -f '%u' "$1" 2>/dev/null)" || owner=""
  # -O: owned by this user. --service-user runs as root alone, so there it
  # is root's own as well; it lets the tests run this as their own user.
  if [ "$owner" != 0 ] && [ ! -O "$1" ]; then
    die "$1 is not root's own: refusing to make the hub's data folder for --service-user in it. Make $hub_data as $service_user first (sudo -u $service_user mkdir -m 700 -p $(printf %q "$hub_data")), or pass --data under a folder root owns (e.g. $suggest)"
  fi
  mode="$(stat -c '%a' "$1" 2>/dev/null || stat -f '%Lp' "$1" 2>/dev/null)" || mode=""
  [[ "$mode" =~ ^[0-7]+$ ]] || die "could not read the mode of $1"
  [ "$((8#$mode & 8#022))" = 0 ] || { [ "${2:-}" = above ] && [ -n "$(find "$1" -prune -perm -1000 2>/dev/null)" ]; } \
    || die "$1 can be written by others (mode $mode): refusing to make the hub's data folder for --service-user in it"
}

# The data folder, and the workspace in it unless there is one already. As
# root with --service-user, the folder is made (never through a link) and
# given to that user, and nothing in it is ever written as root again:
# logs/ and the workspace are made as that user.
hub_init() {
  local parent up
  if [ -n "$service_user" ] && [ -L "$hub_data" ]; then die "$hub_data is a symbolic link: refusing it as the hub's data folder for --service-user"; fi
  if [ ! -d "$hub_data" ]; then
    parent="$(dirname "$hub_data")"
    if [ -n "$service_user" ]; then
      up="$parent"
      while [ ! -e "$up" ] && [ ! -L "$up" ]; do up="$(dirname "$up")"; done
      hub_safe_parent "$up"
      while [ "$up" != / ]; do
        up="$(dirname "$up")"
        hub_safe_parent "$up" above
      done
    fi
    mkdir -p "$parent" || die "could not make $parent"
    if [ -n "$service_user" ]; then hub_safe_parent "$parent"; fi
    mkdir -m 700 "$hub_data" || die "could not make $hub_data"
    if [ -n "$service_user" ]; then chown -h "$service_user" "$hub_data" || die "could not give $hub_data to $service_user"; fi
  elif [ -n "$service_user" ]; then
    hub_as test -r "$hub_data" -a -w "$hub_data" -a -x "$hub_data" \
      || die "$hub_data is there, but $service_user cannot read and write it: give it to $service_user (chown -R $service_user) or pass another --data"
  fi
  if [ "$hub_os" = macos ]; then
    if [ -n "$service_user" ] && [ -L "$hub_data/logs" ]; then die "$hub_data/logs is a symbolic link: refusing it for --service-user"; fi
    if [ ! -d "$hub_data/logs" ]; then hub_as mkdir -p "$hub_data/logs" || die "could not make $hub_data/logs"; fi
  fi
  if [ -f "$hub_data/record.db" ]; then
    echo "pill hub: keeping the workspace in $hub_data"
    return 0
  fi
  hub_as env "PILL_HUB_DATA=$hub_data" "$install_dir/pill-hub" init "--workspace=$workspace" "--owner=$owner" >/dev/null \
    || die "pill-hub init could not make a workspace in $hub_data"
  echo "pill hub: made the workspace $workspace in $hub_data"
}

# No service manager to run it: the command that runs it by hand, and exit 1.
hub_manual() {
  warn "$1: no service was set up. Run the hub yourself with:"
  printf '  PILL_HUB_DATA=%q PILL_HUB_CLIENTS=%q %q -- pill-hub run\n' "$hub_data" "$clients" "$install_dir/pill-watchdog" >&2
  exit 1
}

hub_sc() {
  if [ "$hub_uid" = 0 ]; then systemctl "$@"; else systemctl --user "$@"; fi
}

# Is systemd here and answering (for a user, the user's own manager)?
hub_systemd_up() {
  command -v systemctl >/dev/null 2>&1 && hub_sc show-environment >/dev/null 2>&1
}

hub_systemd() {
  local linger
  if ! hub_systemd_up; then
    if [ "$hub_uid" = 0 ]; then hub_manual "systemd is not running here"; fi
    hub_manual "systemd's user manager does not answer (systemctl --user; is this a login session with XDG_RUNTIME_DIR set?)"
  fi
  if ! hub_sc is-active --quiet pill-hub.service || hub_moved; then hub_port_free; fi
  hub_put "$hub_unit" hub_systemd_unit
  hub_sc daemon-reload || die "systemctl daemon-reload failed"
  if hub_sc is-active --quiet pill-hub.service; then
    if [ "$hub_changed" = 1 ]; then
      hub_sc restart pill-hub.service || die "could not restart pill-hub.service"
      echo "pill hub: restarted pill-hub.service (its unit changed)"
    else
      hub_sc reload pill-hub.service || die "could not reload pill-hub.service"
      echo "pill hub: reloaded pill-hub.service onto the new programs"
    fi
  else
    hub_sc enable --now pill-hub.service || die "could not start pill-hub.service"
    echo "pill hub: started pill-hub.service"
  fi
  if [ "$hub_uid" != 0 ] && command -v loginctl >/dev/null 2>&1; then
    linger="$(loginctl show-user "$(id -un)" -p Linger --value 2>/dev/null)" || linger=""
    [ "$linger" = yes ] || echo "pill hub: to keep it running after you log out: loginctl enable-linger $(id -un)"
  fi
}

hub_launchd() {
  local job="$hub_domain/dev.pill.hub" loaded=0 n=0
  command -v launchctl >/dev/null 2>&1 || hub_manual "launchctl is not here"
  if launchctl print "$job" >/dev/null 2>&1; then loaded=1; fi
  if [ "$loaded" = 0 ] || hub_moved; then hub_port_free; fi
  hub_put "$hub_unit" hub_launchd_plist
  if [ "$loaded" = 1 ] && [ "$hub_changed" = 0 ]; then
    if launchctl kill SIGHUP "$job" >/dev/null 2>&1; then
      echo "pill hub: reloaded $job onto the new programs"
      return 0
    fi
    launchctl kickstart "$job" >/dev/null 2>&1 || die "could not start $job"
    echo "pill hub: started $job"
    return 0
  fi
  if [ "$loaded" = 1 ]; then launchctl bootout "$job" >/dev/null 2>&1 || true; fi
  launchctl enable "$job" >/dev/null 2>&1 || true
  # A job just booted out can take a moment to be gone.
  until launchctl bootstrap "$hub_domain" "$hub_unit" 2>/dev/null; do
    n=$((n + 1))
    if [ "$n" -ge 5 ]; then
      launchctl bootstrap "$hub_domain" "$hub_unit" || die "could not load $hub_unit into $hub_domain (a user's own hub needs a desktop login; as root it runs system-wide)"
      break
    fi
    sleep 1
  done
  launchctl kickstart "$job" >/dev/null 2>&1 || true
  if [ "$loaded" = 1 ]; then echo "pill hub: restarted $job (its plist changed)"; else echo "pill hub: started $job"; fi
}

# What /healthz answers on hub_probe, in hub_answer: fails unless 200.
hub_get() {
  hub_answer="$(curl -g --proto '=http' --noproxy '*' -fsS --max-time 2 "http://$hub_probe/healthz" 2>/dev/null)"
}

# The release a hub's built version names, as release::release_version
# reads it: build metadata (+...) dropped, and the commit a plain release
# carries (1.2.3-1a2b3c4d5e6f, 12 or more hex digits) as well; a
# pre-release (1.2.3-rc.1) is kept.
hub_release_of() {
  local v="${1#v}" re_core='^[0-9]+\.[0-9]+\.[0-9]+$' re_commit='^[0-9a-f]{12,}$'
  v="${v%%+*}"
  case "$version" in
    *-*) ;;
    *) case "$v" in *-*) [[ "${v%%-*}" =~ $re_core && "${v#*-}" =~ $re_commit ]] && v="${v%%-*}" ;; esac ;;
  esac
  echo "$v"
}

# /healthz says healthy, and the release just installed.
hub_healthy() {
  local said
  hub_get || return 1
  case "$hub_answer" in *'"phase":"healthy"'* | *'"phase": "healthy"'*) ;; *) return 1 ;; esac
  said="$(printf '%s\n' "$hub_answer" | sed -n 's/.*"version": *"\([^"]*\)".*/\1/p' | head -n 1)"
  [ -n "$said" ] && [ "$(hub_release_of "$said")" = "$version" ]
}

# Starting a hub where something answers /healthz already (another hub,
# the desktop app's) would pass the health check on that one's account.
hub_port_free() {
  if hub_get; then
    die "something already answers on http://$hub_probe/ (another hub?): stop it, or pass --clients <host:port> with a free port"
  fi
}

hub_logs() {
  if [ "$hub_os" = macos ]; then echo "$hub_data/logs/pill-hub.err.log"
  elif [ "$hub_uid" = 0 ]; then echo "journalctl -u pill-hub.service -n 100"
  else echo "journalctl --user -u pill-hub.service -n 100"; fi
}

hub_wait_healthy() {
  local until_at
  hub_answer=""
  until_at=$(($(date +%s) + hub_wait))
  until hub_healthy; do
    if [ "$(date +%s)" -ge "$until_at" ]; then
      case "$hub_answer" in
        *healthy*) die "the hub at http://$clients/ is healthy but is not $version, just installed (put back by pill-watchdog?): see $(hub_logs)" ;;
      esac
      die "the hub at http://$clients/ did not say it was healthy within ${hub_wait}s: see $(hub_logs)"
    fi
    sleep 1
  done
}

hub_status() {
  if [ "$hub_os" = macos ] && [ "$hub_uid" = 0 ]; then echo "sudo launchctl print $hub_domain/dev.pill.hub"
  elif [ "$hub_os" = macos ]; then echo "launchctl print $hub_domain/dev.pill.hub"
  elif [ "$hub_uid" = 0 ]; then echo "systemctl status pill-hub.service"
  else echo "systemctl --user status pill-hub.service"; fi
}

hub_provision() {
  local said link
  hub_init
  if [ "$hub_os" = linux ]; then hub_systemd; else hub_launchd; fi
  hub_wait_healthy
  echo "pill hub $version is running at http://$clients/"
  echo "  data:    $hub_data (back it up: record.db, and master.key when the hub keeps its key there)"
  echo "  status:  $(hub_status)"
  said="$(hub_as env "PILL_HUB_DATA=$hub_data" "$install_dir/pill-hub" cmd device.pair_link '{}' 2>/dev/null)" || said=""
  link="$(printf '%s\n' "$said" | sed -n 's/.*"url":"\([^"]*\)".*/\1/p' | head -n 1)"
  if [ -n "$link" ]; then
    echo "  pair:    $link (once, for a little while)"
  else
    printf '  pair:    PILL_HUB_DATA=%q %q cmd device.pair_link %q\n' "$hub_data" "$install_dir/pill-hub" '{}'
  fi
  echo "  remote:  tailscale serve --bg http://$hub_probe (or turn on the pill.link relay in the app)"
  if [ -n "$service_user" ] && ! hub_as test -w "$install_dir"; then
    echo "  updates: re-run this installer as root (in-app self-update needs a service-user-writable install dir)"
  fi
}

hub_uninstall() {
  local found=0 said="" kind=unit
  [ "$hub_os" = linux ] || kind=plist
  if [ -f "$hub_unit" ] && [ -z "$hub_data" ]; then
    if [ "$hub_os" = linux ]; then said="$(hub_sd_files 2>/dev/null | grep -E 'PILL_HUB_DATA|^[[:space:]]*EnvironmentFile[[:space:]]*=')" || said=""
    else said="$(grep -A 1 '<key>PILL_HUB_DATA</key>' "$hub_unit" 2>/dev/null)" || said=""; fi
  fi
  if [ -f "$hub_unit" ]; then found=1; fi
  if [ "$hub_os" = linux ]; then
    if hub_systemd_up; then
      if hub_sc cat pill-hub.service >/dev/null 2>&1; then found=1; hub_sc disable --now pill-hub.service >/dev/null 2>&1 || true; fi
      rm -f "$hub_unit" || die "could not remove $hub_unit"
      hub_sc daemon-reload >/dev/null 2>&1 || true
      hub_sc reset-failed pill-hub.service >/dev/null 2>&1 || true
    else
      rm -f "$hub_unit" || die "could not remove $hub_unit"
    fi
  else
    if command -v launchctl >/dev/null 2>&1 && launchctl print "$hub_domain/dev.pill.hub" >/dev/null 2>&1; then
      found=1
      launchctl bootout "$hub_domain/dev.pill.hub" >/dev/null 2>&1 || true
    fi
    rm -f "$hub_unit" || die "could not remove $hub_unit"
  fi
  if [ "$found" = 1 ]; then echo "pill hub: the service is stopped and removed ($hub_unit)"; else echo "pill hub: no hub service was set up here ($hub_unit)"; fi
  if [ -n "$hub_data" ]; then
    echo "pill hub: its data is kept in $hub_data (record.db, master.key): remove that folder yourself to delete the workspace"
  else
    echo "pill hub: its data folder was left untouched: $hub_unit did not name it plainly, so it is wherever that $kind's PILL_HUB_DATA pointed"
    if [ -n "$said" ]; then printf '%s\n' "$said" | sed 's/^/  as it said: /'; fi
  fi
  if [ "$hub_os" = linux ] && [ -d "$hub_unit.d" ]; then
    echo "pill hub: its drop-ins in $hub_unit.d are left in place (they apply again to a hub set up later): remove them yourself if they are done with"
  fi
}

if [ "$hub" = 1 ] || [ "$uninstall_hub" = 1 ]; then hub_check; fi
if [ "$uninstall_hub" = 1 ]; then
  hub_uninstall
  exit 0
fi

fetch() { # url file; the caller says what failed, in one line
  case "$1" in
    https://*) curl --proto '=https' --tlsv1.2 -fsSL --retry 2 -o "$2" "$1" 2>/dev/null ;;
    file://*) [ "${base#file://}" != "$base" ] || return 1; curl --proto '=file' -fsSL -o "$2" "$1" 2>/dev/null ;;
    *) return 1 ;;
  esac
}

sha256() {
  if command -v sha256sum >/dev/null 2>&1; then sha256sum "$1" | cut -d' ' -f1
  elif command -v shasum >/dev/null 2>&1; then shasum -a 256 "$1" | cut -d' ' -f1
  else die "no sha256sum or shasum found"; fi
}

# Is $1 older than $2? MAJOR.MINOR.PATCH[-pre], ordered as semver orders them.
older() {
  local a="${1%%+*}" b="${2%%+*}" x y i
  local ac="${a%%-*}" bc="${b%%-*}" ap="" bp=""
  [ "$a" != "$ac" ] && ap="${a#*-}"
  [ "$b" != "$bc" ] && bp="${b#*-}"
  IFS=. read -r -a x <<<"$ac"; IFS=. read -r -a y <<<"$bc"
  for i in 0 1 2; do
    [ "$((10#${x[i]}))" -lt "$((10#${y[i]}))" ] && return 0
    [ "$((10#${x[i]}))" -gt "$((10#${y[i]}))" ] && return 1
  done
  [ -z "$ap" ] && return 1
  [ -z "$bp" ] && return 0
  IFS=. read -r -a x <<<"$ap"; IFS=. read -r -a y <<<"$bp"
  for ((i = 0; i < ${#x[@]} && i < ${#y[@]}; i++)); do
    [ "${x[i]}" = "${y[i]}" ] && continue
    if [[ "${x[i]}" =~ ^[0-9]+$ && "${y[i]}" =~ ^[0-9]+$ ]]; then [ "$((10#${x[i]}))" -lt "$((10#${y[i]}))" ]; return; fi
    [[ "${x[i]}" =~ ^[0-9]+$ ]] && return 0
    [[ "${y[i]}" =~ ^[0-9]+$ ]] && return 1
    [[ "${x[i]}" < "${y[i]}" ]]; return
  done
  [ "${#x[@]}" -lt "${#y[@]}" ]
}

command -v curl >/dev/null 2>&1 || die "curl is needed"
command -v ssh-keygen >/dev/null 2>&1 || die "ssh-keygen (OpenSSH 8.2 or later) is needed to check the release signature"
ssh_v="$(ssh -V 2>&1 | sed -n 's/^OpenSSH_\([0-9]*\)\.\([0-9]*\).*/\1 \2/p')" || ssh_v=""
if [ -n "$ssh_v" ]; then
  read -r major minor <<<"$ssh_v"
  [ "$major" -gt 8 ] || { [ "$major" -eq 8 ] && [ "$minor" -ge 2 ]; } || die "OpenSSH $major.$minor is too old to check the release signature; 8.2 or later is needed"
fi

tmp="$(mktemp -d)"
trap 'rm -rf "$tmp"' EXIT

# Did the YubiKey that made the release signature have its PIN given? The
# release keys are YubiKeys made with -O verify-required, but ssh-keygen -Y
# verify takes a YubiKey signature whatever its FIDO flags say (neither touch
# nor PIN), and its allowed signers have no option to ask for them. So they
# are read from what ssh-keygen -vv says of the signature it has just
# verified (the flags are signed with the rest): it must say it was touched
# (0x01) and its PIN given (0x04). A plain Ed25519 key's (the test keys') has
# no flags. OpenSSH prints them from 8.2 on (checked above); output without
# them fails closed.
pin_given() { # ssh-keygen -vv -Y verify's output
  local flags
  if grep -q '^Good "pill-release" signature for pill-release with ED25519 key SHA256:' "$1"; then return 0; fi
  grep -q '^Good "pill-release" signature for pill-release with ED25519-SK key SHA256:' "$1" || return 1
  # Its log lines end in \r\n.
  flags="$(tr -d '\r' <"$1" | sed -n 's/^debug[0-9]: [A-Za-z_]*: signature details: counter = [0-9]*, flags = 0x\([0-9a-f][0-9a-f]\)$/\1/p')"
  [ "$(printf '%s\n' "$flags" | grep -c .)" = 1 ] && [ $((0x$flags & 5)) = 5 ]
}

cat >"$tmp/allowed_signers" <<'KEYS'
# BEGIN PILL RELEASE KEYS
pill-release namespaces="pill-release" sk-ssh-ed25519@openssh.com AAAAGnNrLXNzaC1lZDI1NTE5QG9wZW5zc2guY29tAAAAIA/+AVc5HgGCHbEVeMJMPMsvSHaN5eXCtIxKR0ENsOgEAAAAEHNzaDpwaWxsLXJlbGVhc2U=
pill-release namespaces="pill-release" sk-ssh-ed25519@openssh.com AAAAGnNrLXNzaC1lZDI1NTE5QG9wZW5zc2guY29tAAAAIOyWJ9Uz2syL8uvpa9tbe+oIfc/k0fwHFmGIQ8Ytd/mdAAAAEHNzaDpwaWxsLXJlbGVhc2U=
# END PILL RELEASE KEYS
KEYS

# 1. The manifest and its signature, checked before a field is read.
if [ -n "${PILL_VERSION:-}" ]; then
  want="${PILL_VERSION#v}"
  [[ "$want" =~ ^[0-9]+\.[0-9]+\.[0-9]+(-[0-9A-Za-z.-]+)?$ ]] || die "PILL_VERSION $PILL_VERSION is not a version"
  where="$base/v$want/manifest.json"
else
  want=""
  where="$base/channels/stable.json"
fi
m="$tmp/manifest.json"
fetch "$where" "$m" || die "could not download $where"
fetch "$where.sig" "$m.sig" || die "could not download $where.sig"
ssh-keygen -vv -Y verify -f "$tmp/allowed_signers" -I pill-release -n pill-release -s "$m.sig" <"$m" >"$tmp/verify.log" 2>&1 \
  || die "the release signature does not verify: refusing to install"
pin_given "$tmp/verify.log" || die "the release signature does not say the YubiKey was touched and its PIN given: refusing to install"

# 2. Its fields, in the manifest's fixed one-field-a-line layout.
field() { sed -n "s/^  \"$1\": \(.*\),\$/\1/p" "$m" | head -n 1; }
channel="$(field channel | tr -d '"')"
version="$(field version | tr -d '"')"
seq="$(field manifest_seq)"
expires="$(field expires_at)"
[ "$channel" = stable ] || die "the manifest is for the '$channel' channel, not stable"
[[ "$version" =~ ^[0-9]+\.[0-9]+\.[0-9]+(-[0-9A-Za-z.-]+)?$ ]] || die "the manifest's version is unreadable"
[[ "$seq" =~ ^[0-9]+$ && "$expires" =~ ^[0-9]+$ ]] || die "the manifest is unreadable"
[ -z "$want" ] || [ "$version" = "$want" ] || die "asked for $want, the manifest is for $version"
[ "$(date +%s)" -lt "$expires" ] || die "the manifest expired at $expires: the mirror is stale"
msha="$(sha256 "$m")"
if [ -f "$pill_home/manifest_seq" ]; then
  read -r seen_seq seen_sha <"$pill_home/manifest_seq" || true
  if [[ "${seen_seq:-}" =~ ^[0-9]+$ ]]; then
    [ "$seq" -ge "$seen_seq" ] || die "the manifest's sequence $seq is older than $seen_seq, already installed: refusing a replay"
    [ "$seq" -gt "$seen_seq" ] || [ "$msha" = "${seen_sha:-}" ] || die "a different manifest under sequence $seq, already installed: refusing it"
  fi
fi
if [ -x "$install_dir/pill" ]; then
  current="$("$install_dir/pill" --version 2>/dev/null | sed -n 's/^pill \([^ ]*\).*/\1/p' | head -n 1)" || current=""
  if [[ "$current" =~ ^[0-9]+\.[0-9]+\.[0-9]+(-[0-9A-Za-z.-]+)?$ ]] && older "$version" "$current" && [ "$allow_downgrade" != 1 ]; then
    die "$version is older than $current, installed; pass --allow-downgrade to go back"
  fi
fi

# 3. This system's tarball, checked against the manifest (and PILL_SHA256).
case "$(uname -s)" in Linux) os=linux ;; Darwin) os=macos ;; *) die "no build for $(uname -s); see https://pill.dev/download" ;; esac
case "$(uname -m)" in x86_64 | amd64) arch=x86_64 ;; aarch64 | arm64) arch=aarch64 ;; *) die "no build for $(uname -m)" ;; esac
line="$(grep -F "\"os\":\"$os\",\"arch\":\"$arch\",\"kind\":\"cli\"" "$m" | head -n 1)" || true
[ -n "$line" ] || [ "$os" != macos ] || line="$(grep -F "\"os\":\"macos\",\"arch\":\"universal\",\"kind\":\"cli\"" "$m" | head -n 1)" || true
[ -n "$line" ] || die "release $version has no build for $os $arch"
name="$(sed -n 's/.*"name":"\([^"]*\)".*/\1/p' <<<"$line")"
want_sha="$(sed -n 's/.*"sha256":"\([0-9a-f]*\)".*/\1/p' <<<"$line")"
want_size="$(sed -n 's/.*"size":\([0-9]*\).*/\1/p' <<<"$line")"
[[ "$name" =~ ^pill-v[0-9A-Za-z.-]+-(linux|macos)-(x86_64|aarch64|universal)\.tar\.gz$ && ${#want_sha} -eq 64 && -n "$want_size" ]] \
  || die "the manifest's entry for $os $arch is unreadable"
fetch "$base/v$version/$name" "$tmp/$name" || { [ "$base" = https://releases.pill.dev ] && fetch "$github/v$version/$name" "$tmp/$name"; } \
  || die "could not download $name"
[ "$(wc -c <"$tmp/$name" | tr -d ' ')" = "$want_size" ] || die "$name is not the size the manifest says: refusing to install"
got_sha="$(sha256 "$tmp/$name")"
[ "$got_sha" = "$want_sha" ] || die "$name does not match the manifest's SHA-256: refusing to install"
[ -z "${PILL_SHA256:-}" ] || [ "$got_sha" = "$(tr 'A-F' 'a-f' <<<"$PILL_SHA256")" ] || die "$name does not match PILL_SHA256: refusing to install"

# PillNode.app (a macOS tarball's; pill/packaging/macos-node): the node's own
# app, which macOS charges what the node does on screen to, listed in System
# Settings as Pill Node. Put in place whole as share/pill/PillNode.app, where
# its launchd job runs Contents/MacOS/pill-node: copied with cp -Rp beside it
# (links stay links, modes and times kept: its signature seals every file, so
# nothing in it is changed), then the old one renamed aside, the new one
# renamed in, the old one removed. Put back when the new one cannot go in.
place_app() { # <unpacked PillNode.app> <share folder>
  local from="$1" to="$2" new old
  new="$to/.PillNode.app.new.$$"
  old="$to/.PillNode.app.old.$$"
  [ -d "$from/Contents" ] || die "$from is not an app"
  mkdir -p "$to"
  rm -rf "$new" "$old"
  cp -Rp "$from" "$new" || { rm -rf "$new"; die "could not copy PillNode.app into $to"; }
  if [ -e "$to/PillNode.app" ] || [ -L "$to/PillNode.app" ]; then
    mv "$to/PillNode.app" "$old" || { rm -rf "$new"; die "could not move the installed PillNode.app aside"; }
  fi
  if ! mv "$new" "$to/PillNode.app"; then
    if [ -e "$old" ] || [ -L "$old" ]; then mv "$old" "$to/PillNode.app" || true; fi
    rm -rf "$new"
    die "could not put PillNode.app in place in $to"
  fi
  rm -rf "$old"
}

# The programs, in $install_dir: the CLI, the hub, the node and their
# helpers; the Isolated VM's: pill-vm-krun with
# libkrun in lib/ beside it (where its rpath, @executable_path/lib or
# $ORIGIN/lib, finds it), pill-vm-darwin and pill-vm-net, with their
# licences and notices (0644). Each one the tarball has is copied beside its
# place and renamed over it, so a program is never half written; anything
# else in $install_dir or its lib/ is left as it is.
place_bins() { # <unpacked release> <install dir>
  local from="$1" to="$2" f mode new
  for f in pill pill-hub pill-node pill-gateway pill-watchdog pill-shim pill-sendblue pill-linq pill-photon pill-whatsapp pill-telegram pill-sandbox-boat pill-sandbox-instabox pill-sandbox-daytona pill-sandbox-e2b pill-sandbox-boxd pill-sandbox-sprites pill-sandbox-modal pill-sandbox-blaxel pill-sandbox-morph \
    lib/libkrun.1.dylib lib/libkrun.so.1 lib/LICENSE-libkrun lib/NOTICE-libkrun pill-vm-krun pill-vm-darwin pill-vm-net LICENSES-pill-vm-net.txt; do
    [ -f "$from/$f" ] || continue
    case "$f" in *LICENSE* | *NOTICE*) mode=644 ;; *) mode=755 ;; esac
    mkdir -p "$(dirname "$to/$f")" || die "could not make $(dirname "$to/$f")"
    new="$(dirname "$to/$f")/.$(basename "$f").new.$$"
    cp "$from/$f" "$new" || { rm -f "$new"; die "could not copy $f into $to"; }
    chmod "$mode" "$new"
    mv -f "$new" "$to/$f" || { rm -f "$new"; die "could not put $f in place in $to"; }
  done
}

# 4. Only now unpacked, checked, and moved into place.
top="${name%.tar.gz}"
tar -tzf "$tmp/$name" | while IFS= read -r entry; do
  case "$entry" in "$top" | "$top"/*) case "$entry" in *..*) die "$name holds an unsafe path" ;; esac ;; *) die "$name holds a path outside $top/" ;; esac
done
mkdir -p "$tmp/x"
tar -xzf "$tmp/$name" -C "$tmp/x"
src="$tmp/x/$top"
[ -f "$src/pill" ] || die "$name has no pill program"
[ "$("$src/pill" --version 2>/dev/null | head -n 1)" = "pill $version" ] || die "the downloaded pill does not say it is $version"
mkdir -p "$install_dir" "$pill_home"
place_bins "$src" "$install_dir"
share="$(dirname "$install_dir")/share/pill"
# cua/ is Cua Driver (bundled from trycua/cua, MIT): Pill's own copy, in
# share/pill/cua/ where pill-node looks (../share/pill/cua/ from it), never
# in $install_dir, where a person's own cua-driver may be on PATH.
for dir in app harnesses plugins cua; do
  [ -d "$src/$dir" ] || continue
  mkdir -p "$share"
  rm -rf "$share/.$dir.new.$$" "$share/.$dir.old.$$"
  cp -R "$src/$dir" "$share/.$dir.new.$$"
  if [ "$dir" = cua ]; then
    for b in cua-driver cua-cursor-theme; do [ ! -f "$share/.cua.new.$$/$b" ] || chmod 755 "$share/.cua.new.$$/$b"; done
  fi
  [ ! -e "$share/$dir" ] || mv "$share/$dir" "$share/.$dir.old.$$"
  mv "$share/.$dir.new.$$" "$share/$dir"
  rm -rf "$share/.$dir.old.$$"
done
# pill-node stays in $install_dir as well, for the CLI and a launchd job that
# still names it (pill-deploy macos-node --app moves a job into the app).
if [ "$os" = macos ] && [ -d "$src/PillNode.app" ]; then
  place_app "$src/PillNode.app" "$share"
fi
[ "$("$install_dir/pill" --version 2>/dev/null | head -n 1)" = "pill $version" ] || die "the installed pill does not say it is $version"
echo "$seq $msha" >"$pill_home/.manifest_seq.$$"
mv -f "$pill_home/.manifest_seq.$$" "$pill_home/manifest_seq"
echo "pill $version installed in $install_dir"
case ":$PATH:" in *":$install_dir:"*) ;; *) echo "Add $install_dir to your PATH to run pill." ;; esac
if [ "$hub" = 1 ]; then hub_provision; fi
}

main "$@"
