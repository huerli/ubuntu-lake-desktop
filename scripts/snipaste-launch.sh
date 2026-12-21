#!/usr/bin/env bash
# Snipaste's Linux CLI sends actions to the existing tray process.
set -euo pipefail
cd "$(dirname "$0")"
run="$PWD/runtime/AppRun"
case ${1:-} in
    start|snip|paste|show-tray-menu) ;;
    *) exit 2 ;;
esac
unset APPDIR APPIMAGE
exec 8>"$PWD/start.lock"
flock -w 4 8 || exit 1
running() {
    local pid
    for pid in $(pgrep -u "$UID" -x Snipaste || true); do
        if [[ /proc/$pid/exe -ef "$PWD/runtime/usr/bin/Snipaste" ]]; then return 0; fi
    done
    return 1
}
if ! running; then
    "$run" 8>&- </dev/null >/dev/null 2>&1 &
    pid=$!
    # The first process needs a moment to set up its local command socket.
    sleep 0.8
    kill -0 "$pid" 2>/dev/null || { echo 'Snipaste 启动失败' >&2; exit 1; }
    if [[ $1 == start ]]; then
        exec 8>&-
        wait "$pid"
        exit
    fi
fi
exec 8>&-
if [[ $1 != start ]]; then exec "$run" "$1"; fi
