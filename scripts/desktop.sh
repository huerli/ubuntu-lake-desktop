#!/usr/bin/env bash
set -euo pipefail
umask 077
root=$(cd "$(dirname "$0")/.." && pwd)
config=${XDG_CONFIG_HOME:-$HOME/.config}
data=${XDG_DATA_HOME:-$HOME/.local/share}
state=${XDG_STATE_HOME:-$HOME/.local/state}/ubuntu-lake-desktop
snap=$state/active
extension=super-key@tommimon.github.com
schemas=$data/gnome-shell/extensions/$extension/schemas
launch=local.raccoon.LakeMenu.desktop
preload=local.raccoon.LakeMenu-preload.desktop
groups=(appearance dock launcher)
super=false
shortcuts=false
lid_awake=false
dock_size=()
controls() { gjs -m "$root/scripts/desktop-controls.js" "$@"; }
usage() {
    echo "用法：desktop.sh apply [--super] [--shortcuts] [--lid-awake] [--dock-size 16..64] 或 desktop.sh restore" >&2
    echo "      desktop.sh {appearance|shortcuts|super|launcher|dock-style} 或 desktop.sh popups {apply|status|restore}" >&2
    echo "      desktop.sh lid {status|on|off|restore}" >&2
    echo "      desktop.sh dock {status|size 16..64|settings|restore}" >&2
    echo "      desktop.sh dock previews {on|status|restore}" >&2
    echo "      desktop.sh snipaste {install [AppImage]|status|quiet on|quiet off|quiet restore|menu|shortcuts|remove}" >&2
    exit 2
}
[[ $EUID != 0 ]] || { echo '请以桌面用户运行，不要使用 sudo。' >&2; exit 1; }
action=${1:-}
case $action in
    dock|lid|apply|restore|appearance|shortcuts|super|launcher|dock-style|popups)
        mkdir -p "$state"
        exec 9>"$state/controls.lock"
        flock -n 9 || { echo '已有桌面设置操作正在进行。' >&2; exit 1; }
        ;;
esac
case $action in
    dock|lid)
        shift
        case "$action/${1:-status}" in
            dock/settings) [[ $# == 1 ]] || usage; exec 9>&-; exec gnome-control-center ubuntu ;;
            dock/size) [[ $# == 2 ]] || usage; controls dock size "$2" ;;
            dock/previews)
                [[ $# -le 2 ]] || usage
                case ${2:-status} in
                    on|status|restore) controls previews "${2:-status}" ;;
                    *) usage ;;
                esac ;;
            dock/status)
                [[ $# -le 1 ]] || usage
                controls dock status
                controls previews status ;;
            dock/restore|lid/status|lid/on|lid/off|lid/restore)
                [[ $# -le 1 ]] || usage; controls "$action" "${1:-status}" ;;
            *) usage ;;
        esac
        exit ;;
    appearance|shortcuts|super|launcher|dock-style)
        [[ $# == 1 ]] || usage
        groups=("${action%-style}")
        if [[ $action == super ]]; then super=true; groups=(); fi ;;
    popups) shift; "$root/scripts/popups.sh" "$@"; exit ;;
    snipaste) shift; exec "$root/scripts/snipaste.sh" "$@" ;;
    restore) [[ $# == 1 ]] || usage ;;
    apply)
        shift
        while (( $# )); do
            case $1 in
                --super) super=true ;;
                --shortcuts) shortcuts=true ;;
                --lid-awake) lid_awake=true ;;
                --dock-size)
                    [[ $# -ge 2 ]] || usage
                    shift
                    controls dock check "$1"
                    dock_size=("$1") ;;
                *) usage ;;
            esac
            shift
        done ;;
    *) usage ;;
esac

# Use GVariant values directly. Never execute anything stored in a snapshot.
gs() {
    local -a args=()
    if [[ $2 == org.gnome.shell.extensions.super-key ]]; then
        args=(--schemadir "$schemas")
    fi
    gsettings "${args[@]}" "$@"
}
profile() {
    local source=$root/profiles/$1 path=$config/$2/$1
    if [[ ! -e $path && ! -L $path && ! -f $snap/$1.created ]]; then
        mkdir -p "$(dirname "$path")"
        cp "$source" "$snap/$1.created"
        cp --update=none "$source" "$path"
    fi
}
restore() {
    if [[ ! -d $snap ]]; then echo '没有需要还原的配置。'; return; fi
    if [[ -f $snap/super-managed ]]; then
        if systemctl --user is-active -q lake-super-bridge.service 2>/dev/null; then
            systemctl --user stop lake-super-bridge.service
        fi
    fi
    if [[ -f $snap/settings.json ]]; then
        gjs -m "$root/scripts/profile.js" restore "$snap"
    fi
    if [[ -d $snap/extension-created && -d $extPath ]] && diff -qr "$snap/extension-created" "$extPath" >/dev/null; then
        mv "$extPath" "$snap/extension-restored"
    fi
    controls lid undo-profile
    controls previews undo-profile
    controls dock undo-profile
    local file name key schema before now path folder
    shopt -s nullglob
    for file in "$snap"/*.applied; do
        name=${file%.applied}
        key=${name##*.}
        schema=${name%.*}
        schema=${schema##*/}
        now=$(gs get "$schema" "$key") || { echo "旧设置当前不可用，保留快照 $schema $key"; continue; }
        if [[ $now == "$(<"$file")" ]]; then
            before=$(<"$name.old")
            gs set "$schema" "$key" "$before"
        elif [[ $now != "$(<"$name.old")" ]]; then
            echo "保留后来修改的设置 $schema $key"
        fi
    done
    for file in "$snap"/*.created; do
        name=${file##*/}
        name=${name%.created}
        case $name in
            "$preload") folder=autostart ;;
            grid.json|icon-size.json) folder=raccoon-lake-menu ;;
            *) continue ;;
        esac
        path=$config/$folder/$name
        if [[ -f $path && ! -L $path ]] && cmp -s "$path" "$file"; then
            mv "$path" "$snap/$name.restored"
        fi
    done
    local saved
    saved=$(mktemp -d "$state/restored.XXXXXXXX")
    mv "$snap" "$saved/"
    echo "已还原。原始快照保存在 $saved"
}
uuid=lake-super@ubuntu-lake.local
extPath=$data/gnome-shell/extensions/$uuid
if [[ $action == restore ]]; then restore; exit 0; fi
if $super || [[ " ${groups[*]} " == *' launcher '* ]]; then
    command -v lake-launchpad >/dev/null || { echo '请先安装启动台。' >&2; exit 1; }
fi
mkdir -p "$snap"
trap 'echo "应用中断。请运行 desktop.sh restore 还原已记录的设置。" >&2' ERR
if $shortcuts; then groups+=(shortcuts); fi
if $super; then
    major=$(gnome-shell --version | grep -oE '[0-9]+' | head -1)
    if [[ $major == 46 || $major == 50 ]]; then
        src=$root/extensions/$uuid
        if [[ ! -e $extPath && ! -L $extPath && ! -d $snap/extension-created ]]; then
            mkdir -p "$(dirname "$extPath")"
            cp -R "$src" "$snap/extension-created"
            cp -R "$src" "$extPath"
        fi
        if [[ -d $extPath ]] && diff -qr "$src" "$extPath" >/dev/null; then
            groups+=(super)
            touch "$snap/super-managed"
        else
            echo '保留用户修改的 Win 扩展，跳过快捷键接管。'
            super=false
        fi
    else
        echo "扩展不支持 GNOME $major，跳过 Win 设置。"
        super=false
    fi
fi
for group in "${groups[@]}"; do
    case $group in
        launcher)
            profile grid.json raccoon-lake-menu
            profile icon-size.json raccoon-lake-menu
            profile "$preload" autostart ;;
        dock)
            controls dock apply "${dock_size[@]}"
            controls previews apply ;;
    esac
done
gjs -m "$root/scripts/profile.js" apply "$snap" "${groups[@]}"
if $super; then
    # A running Shell does not discover new local extensions until next login.
    # Use a transient X11 bridge for this session; do not restart Shell.
    if LC_ALL=C gnome-extensions info "$uuid" 2>/dev/null | grep -qE 'State: (ACTIVE|ENABLED)'; then
        echo '单按 Win 扩展已生效。'
    elif systemctl --user is-active -q lake-super-bridge.service 2>/dev/null; then
        echo '本次登录继续使用 X11 单键助手。'
    elif [[ ${XDG_SESSION_TYPE:-} == x11 && -x $root/libexec/super-bridge ]] &&
        [[ $(gsettings get org.gnome.shell enabled-extensions) == *"'$uuid'"* &&
           $(gsettings get org.gnome.shell disabled-extensions) != *"'$uuid'"* &&
           $(gsettings get org.gnome.shell disable-user-extensions) == false ]] &&
        [[ $(gsettings get org.gnome.mutter overlay-key) == "'Super_L'" ]]; then
        systemd-run --user --unit=lake-super-bridge --collect --property=PartOf=graphical-session.target \
            --property=Type=exec -- "$root/libexec/super-bridge" "$(command -v lake-launchpad)"
    else
        echo '当前会话未加载单按 Win 扩展。已启用的本地扩展在下次登录时加载。'
    fi
fi
if $lid_awake; then controls lid apply; fi
echo "已处理湖畔桌面配置。快照保存在 $snap"
