#!/usr/bin/env bash
# Installed entry point. All desktop actions run as the logged-in user.
set -euo pipefail
umask 077
[[ $EUID != 0 ]] || { echo '请用桌面账号运行。' >&2; exit 1; }
root=$(cd "$(dirname "$(readlink -f "$0")")/.." && pwd)
state=${XDG_STATE_HOME:-$HOME/.local/state}/ubuntu-lake-desktop
data=${XDG_DATA_HOME:-$HOME/.local/share}/ubuntu-lake-desktop
export PATH="$HOME/.local/bin:$PATH"
export XDG_SESSION_TYPE=${XDG_SESSION_TYPE:-$(if [[ -n ${WAYLAND_DISPLAY:-} ]]; then echo wayland; elif [[ -n ${DISPLAY:-} ]]; then echo x11; else echo unknown; fi)}
desktop=$root/scripts/desktop.sh
id=local.raccoon.LakeMenu
snip=true lid=true popups=true super=true
extra=() appimage=()
owner() {
    gdbus call --session -d org.freedesktop.DBus -o /org/freedesktop/DBus \
        -m org.freedesktop.DBus.NameHasOwner "$id" | grep -q true
}
preload() {
    if ! owner; then
        setsid -f lake-launchpad --preload 7>&- 8>&- 9>&- </dev/null >/dev/null 2>&1
        for i in {1..40}; do
            if owner; then touch "$state/preloaded"; return; fi
            sleep .15
        done
        echo '启动台未取得会话总线名称。' >&2
        return 1
    fi
}
status() {
    echo "桌面会话 $XDG_SESSION_TYPE  $(gnome-shell --version)  $(dpkg --print-architecture)"
    if owner; then echo '启动台已预载'; else echo '启动台当前未运行'; fi
    for uuid in ubuntu-dock@ubuntu.com lake-super@ubuntu-lake.local arcmenu@arcmenu.com; do
        printf '%s  ' "$uuid"
        LC_ALL=C gnome-extensions info "$uuid" 2>/dev/null | grep -E 'State:' || echo '未加载'
    done
    if systemctl --user is-active -q lake-super-bridge.service 2>/dev/null; then echo '当前会话使用 X11 单键助手'; fi
    for pair in 'org.gnome.settings-daemon.plugins.media-keys home' 'org.gnome.desktop.background picture-uri' \
        'org.gnome.desktop.background picture-uri-dark' 'org.gnome.shell.keybindings show-screenshot-ui'; do
        read -r schema key <<< "$pair"
        if value=$(gsettings get "$schema" "$key" 2>/dev/null); then echo "$key  $value"; fi
    done
    "$desktop" dock status || :
    "$desktop" lid status || :
    "$desktop" snipaste status || :
    "$desktop" popups status || :
}
restore() {
    # Stop only a launcher started by this deployment, not an unrelated process.
    if [[ -f $state/preloaded ]] && owner; then
        local pid
        pid=$(gdbus call --session -d org.freedesktop.DBus -o /org/freedesktop/DBus \
            -m org.freedesktop.DBus.GetConnectionUnixProcessID "$id" | tr -cd '0-9 ' | awk '{print $NF}')
        if [[ /proc/$pid/exe -ef $(command -v lake-launchpad) ]]; then
            gapplication action "$id" quit
        fi
    fi
    if [[ -e $state/preloaded ]]; then unlink "$state/preloaded"; fi
    "$desktop" popups restore
    if [[ -e $state/managed-snipaste ]]; then
        "$desktop" snipaste restore
        if [[ ! -f $data/snipaste/.restored ]]; then unlink "$state/managed-snipaste"; fi
    fi
    "$desktop" restore
}
mode=${1:-apply}
if (( $# )); then shift; fi
case $mode in
    apply|restore)
        mkdir -p "$state"
        exec 8>"$state/deploy.lock"
        flock -n 8 || { echo '另一个部署仍在进行。' >&2; exit 1; } ;;
    validate) ;;
    status|check) status; exit ;;
    dock|lid|snipaste|popups|appearance|super|shortcuts|launcher|dock-style)
        exec "$desktop" "$mode" "$@" ;;
    *) echo '可用操作：apply、status、restore、appearance、dock-style、dock、shortcuts、super、launcher、snipaste、lid、popups。' >&2; exit 2 ;;
esac
if [[ $mode == restore ]]; then restore; exit; fi
while (( $# )); do
    case $1 in
        --no-snipaste) snip=false ;;
        --no-lid) lid=false ;;
        --no-super) super=false ;;
        --no-popups) popups=false ;;
        --dock-size)
            [[ ${2:-} =~ ^(1[6-9]|[2-5][0-9]|6[0-4])$ ]] || { echo 'Dock 尺寸范围为 16 到 64。' >&2; exit 2; }
            extra+=(--dock-size "$2"); shift ;;
        --snipaste-file)
            [[ -r ${2:-} && -f ${2:-} ]] || { echo '无法读取 AppImage 文件。' >&2; exit 2; }
            appimage=("$2"); shift ;;
        *) echo "不支持的参数 $1" >&2; exit 2 ;;
    esac
    shift
done
if [[ $mode == validate ]]; then exit; fi
if [[ $(dpkg --print-architecture) != amd64 ]]; then
    echo 'Snipaste 官方固定版本仅提供 x86_64，保留其他功能。'
    snip=false
fi
if $super; then extra+=(--super); fi
if $lid; then extra+=(--lid-awake); fi
"$desktop" apply --shortcuts "${extra[@]}"
preload
result=0
if $snip; then
    if [[ ! -e $data/snipaste ]]; then touch "$state/managed-snipaste"; fi
    if "$desktop" snipaste install "${appimage[@]}"; then
        setsid -f "$data/snipaste/launch" start 7>&- 8>&- 9>&- </dev/null >/dev/null 2>&1
    else
        echo 'Snipaste 未完成，保留桌面配置，可单独重试 snipaste install。' >&2
        result=1
    fi
fi
if $popups; then "$desktop" popups apply; fi
status
owner || result=1
if [[ -f $state/active/super-managed ]] && LC_ALL=C gnome-extensions info arcmenu@arcmenu.com 2>/dev/null | grep -q 'State: ACTIVE'; then
    echo 'ArcMenu 仍生效，请检查 GNOME 用户扩展设置。' >&2
    result=1
fi
exit "$result"
