#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
dest=${1:?specify an output directory}
mkdir -p "$dest"
build() {
    local target=$1
    shift
    local -a args
    read -ra args <<<"$(pkg-config --libs --cflags "$@")"
    "${CC:-cc}" -std=c11 -Wall -Wextra -Wpedantic -O2 -D_FORTIFY_SOURCE=2 \
        -fstack-protector-strong -Wl,-z,relro,-z,now "native/$target.c" -o "$dest/$target" "${args[@]}"
}
build dingtalk-popup x11 xrandr
build snipaste-popup gio-2.0 x11-xcb xtst
build super-bridge gio-2.0 x11 xi
