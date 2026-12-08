#!/bin/sh
# Run at boot by Homebrew Channel (/var/lib/webosbrew/init.d).
# Re-applies the patch: app updates replace the target app folder, and the
# overlay mount for preinstalled apps does not survive a reboot.
DIR="$(dirname "$(readlink -f "$0")")"
"$DIR/patchctl.sh" start >/dev/null 2>&1
exit 0
