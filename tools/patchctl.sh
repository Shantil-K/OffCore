#!/bin/sh
# OffCore patch controller: start|stop|status|autostart_toggle.
# Prints the state JSON read by app.core.js.
TOOLS_DIR="$(cd "$(dirname "$0")" && pwd)"
. "$TOOLS_DIR/lib/common.sh"
. "$TOOLS_DIR/lib/patch.sh"

require_root

SERVICESTATE="unknown"
setServiceState() {
  if is_patched; then
    SERVICESTATE="running"
  elif [ "${1:-}" = "start" ]; then
    SERVICESTATE="error"
  else
    SERVICESTATE="stopped"
  fi
}

AUTOSTART_ENABLED="false"
# An autostart entry of this service that points at another copy of the
# patcher (e.g. one installed under an older app id) is moved to this one, so
# only the running patcher's script is applied at boot.
adoptAutostart() {
  entry="/var/lib/webosbrew/init.d/$AUTOSTART_ENTRY"
  [ -L "$entry" ] || return 0
  [ "$(readlink "$entry")" = "$AUTOSTART_SCRIPT" ] && return 0
  ln -sf "$AUTOSTART_SCRIPT" "$entry" 2>/dev/null && log "Autostart entry moved to $APP_ID"
}

setAutostartState() {
  if [ -e "/var/lib/webosbrew/init.d/$AUTOSTART_ENTRY" ]; then
    AUTOSTART_ENABLED="true"
  else
    AUTOSTART_ENABLED="false"
  fi
}

printState() {
  echo -n "{\"state\":{\"autostart\":${AUTOSTART_ENABLED:-false},\"logs\":\"$(base64 < "$LOG" | tr -d '\n')\", \"service\":\"$SERVICESTATE\", \"target\":\"$TARGET_APP_ID\"}}"
}

case "$1" in
  start)
    : > "$LOG"
    adoptAutostart
    do_patch
    ;;
  stop)
    : > "$LOG"
    adoptAutostart
    do_unpatch
    ;;
  status)
    : > "$LOG"
    adoptAutostart
    patch_status_log
    ;;
  autostart_toggle)
    : > "$LOG"
    adoptAutostart
    setAutostartState
    if [ "$AUTOSTART_ENABLED" = "true" ]; then
      rm -f "/var/lib/webosbrew/init.d/$AUTOSTART_ENTRY" >>"$LOG" 2>&1 && log "Removed Autostart"
    else
      mkdir -p /var/lib/webosbrew/init.d && ln -sf "$AUTOSTART_SCRIPT" "/var/lib/webosbrew/init.d/$AUTOSTART_ENTRY" >>"$LOG" 2>&1 && log "Set Autostart"
    fi
    ;;
  *)
    : > "$LOG"
    log "usage: patchctl.sh start|stop|status|autostart_toggle"
    setServiceState
    setAutostartState
    printState
    exit 1
    ;;
esac

setServiceState "${1:-}"
setAutostartState
printState
exit 0
