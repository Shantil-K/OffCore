#!/bin/sh
# OffCore shared shell helpers. Service-specific values come from
# tools/service.conf, which OffCore's build generates from service.json:
#   SERVICE_NAME   display name, e.g. "ZeeOff"
#   SERVICE_SLUG   lowercase id used for paths/markers, e.g. "zeeoff"
#   APP_ID         patcher app id, e.g. "com.zeeoff.patcher"
#   TARGET_NAME    patched app display name, e.g. "ZEE5"
#   TARGET_IDS     space separated candidate app ids of the patched app
#   HOSTS_LABEL    what the hosts block is about, for the log

# The caller sets TOOLS_DIR (the tools/ folder of the installed patcher).
[ -n "$TOOLS_DIR" ] && [ -f "$TOOLS_DIR/service.conf" ] || { echo "OffCore: TOOLS_DIR not set" >&2; exit 1; }
# shellcheck source=/dev/null
. "$TOOLS_DIR/service.conf"

BASE="/tmp/$SERVICE_SLUG"
LOG="$BASE/patcher.log"

mkdir -m 777 -p "$BASE"

log() {
  [ -f "$LOG" ] || : > "$LOG"
  echo "$(date +%H:%M:%S) $*" >> "$LOG"
}

die() {
  log "ERROR: $*"
  cat "$LOG"
  exit 1
}

PATCHER_BASE_DIR="/media/developer/apps/usr/palm/applications/$APP_ID"
PATCHER_RESOURCES_DIR="$PATCHER_BASE_DIR/resources"
SCRIPTS_DIR="$TOOLS_DIR/lib"

# Store-installed apps live in cryptofs and sideloaded ones in /media/developer
# (both writable as root). Apps preinstalled in the read-only rootfs get a
# bind-mount overlay instead.
TARGET_APP_ID=""
TARGET_DIR=""
TARGET_MODE=""
TARGET_DIR_SYSTEM=""
for candidate in $TARGET_IDS; do
  if [ -d "/media/cryptofs/apps/usr/palm/applications/$candidate" ]; then
    TARGET_APP_ID="$candidate"
    TARGET_DIR="/media/cryptofs/apps/usr/palm/applications/$candidate"
    TARGET_MODE="store"
    break
  elif [ -d "/media/developer/apps/usr/palm/applications/$candidate" ]; then
    TARGET_APP_ID="$candidate"
    TARGET_DIR="/media/developer/apps/usr/palm/applications/$candidate"
    TARGET_MODE="developer"
    break
  elif [ -d "/usr/palm/applications/$candidate" ]; then
    TARGET_APP_ID="$candidate"
    TARGET_DIR="/usr/palm/applications/$candidate"
    TARGET_MODE="system"
    break
  fi
done
# Not installed: keep the first id so status output stays meaningful.
[ -n "$TARGET_APP_ID" ] || TARGET_APP_ID="${TARGET_IDS%% *}"
TARGET_DIR_SYSTEM="/usr/palm/applications/$TARGET_APP_ID"
OVERLAY_DIR="/media/developer/$SERVICE_SLUG-overlay/$TARGET_APP_ID"

USERSCRIPT_SRC="$PATCHER_RESOURCES_DIR/webOSUserScripts/userScript.js"
USERSCRIPT_REL="webOSUserScripts/userScript.js"
USERSCRIPT_MARK="$SERVICE_NAME user script"
# Survives minification, so older (minified) builds are recognised as ours too.
USERSCRIPT_GLOBAL="__$(echo "$SERVICE_SLUG" | tr 'a-z' 'A-Z')__"
HOSTS_SRC="$PATCHER_RESOURCES_DIR/config/hosts.block"
HOSTS_SYSTEM="/etc/hosts"
HOSTS_MARK_BEGIN="# >>> $SERVICE_SLUG >>>"
HOSTS_MARK_END="# <<< $SERVICE_SLUG <<<"

AUTOSTART_ENTRY="50-custom-$SERVICE_SLUG"
AUTOSTART_SCRIPT="$TOOLS_DIR/autostart.sh"

require_root() {
  if [ "$(id -u 2>/dev/null)" != "0" ]; then
    die "not root (must be run via hbchannel exec)"
  fi
}

require_target() {
  [ -n "$TARGET_DIR" ] || die "$TARGET_NAME app not installed (looked for $TARGET_IDS in store, developer and system apps)"
  # User scripts are only loaded by WebAppManager, i.e. for "type":"web" apps.
  grep -q '"type"[[:space:]]*:[[:space:]]*"web"' "$TARGET_DIR/appinfo.json" 2>/dev/null ||
    die "$TARGET_APP_ID is not a web app, the user script would not load"
}

# luna-send silently does nothing when stdin is a pipe (seen on webOS 10 over
# ssh), so every call reads from /dev/null.
toast() {
  luna-send -n 1 -a "$APP_ID" luna://com.webos.notification/createToast </dev/null \
    "{\"message\":\"$1\", \"iconUrl\":\"$PATCHER_BASE_DIR/icon.png\", \"sourceId\":\"$APP_ID\"}" >/dev/null 2>&1
}

close_target_app() {
  luna-send -n 1 luna://com.webos.applicationManager/closeByAppId </dev/null \
    "{\"id\":\"$TARGET_APP_ID\"}" >/dev/null 2>&1 && log "Closed running $TARGET_APP_ID app"
  return 0
}
