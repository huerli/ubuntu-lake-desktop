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
super=false
shortcuts=false
usage() {
    echo "用法：desktop.sh apply [--super] [--shortcuts] 或 desktop.sh restore" >&2
    echo "      desktop.sh snipaste {install [AppImage]|status|quiet on|quiet off|quiet restore|menu|shortcuts|remove}" >&2
    exit 2
}
[[ $EUID != 0 ]] || { echo '请以桌面用户运行，不要使用 sudo。' >&2; exit 1; }
action=${1:-}
case $action in
    snipaste) shift; exec "$root/scripts/snipaste.sh" "$@" ;;
    restore) [[ $# == 1 ]] || usage ;;
    apply)
        shift
        for opt in "$@"; do
            case $opt in
                --super) super=true ;;
                --shortcuts) shortcuts=true ;;
                *) usage ;;
            esac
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
setting() {
    local schema=$1 key=$2 value=$3 file=$snap/$1.$2
    gs get "$schema" "$key" >"$file.old"
    gs set "$schema" "$key" "$value"
    gs get "$schema" "$key" >"$file.applied"
}
profile() {
    local source=$root/profiles/$1 path=$config/$2/$1
    if [[ ! -e $path && ! -L $path ]]; then
        mkdir -p "$(dirname "$path")"
        cp "$source" "$snap/$1.created"
        cp --update=none "$source" "$path"
    fi
}
restore() {
    if [[ ! -d $snap ]]; then echo '没有需要还原的配置。'; return; fi
    local file name key schema before now path folder
    shopt -s nullglob
    for file in "$snap"/*.applied; do
        name=${file%.applied}
        key=${name##*.}
        schema=${name%.*}
        schema=${schema##*/}
        now=$(gs get "$schema" "$key")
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
if [[ $action == restore ]]; then restore; exit 0; fi
command -v lake-launchpad >/dev/null || { echo '请先安装启动台。' >&2; exit 1; }
if $super; then
    [[ -r $schemas/gschemas.compiled ]] &&
        [[ $(gsettings get org.gnome.shell enabled-extensions) == *"'$extension'"* ]] &&
        [[ $(gsettings get org.gnome.shell disable-user-extensions) == false ]] ||
        { echo '请先为当前用户安装并启用 Super Key 扩展，或省略 --super。' >&2; exit 1; }
fi
mkdir -p "$state"
mkdir "$snap" 2>/dev/null || { echo '无法创建快照。若已应用过，请先执行 restore。' >&2; exit 1; }
trap 'echo "应用中断。请运行 desktop.sh restore 还原已记录的设置。" >&2' ERR
profile grid.json raccoon-lake-menu
profile icon-size.json raccoon-lake-menu
profile "$preload" autostart
setting org.gnome.desktop.interface accent-color purple
setting org.gnome.desktop.interface gtk-theme Yaru-purple
setting org.gnome.desktop.interface icon-theme Yaru-purple
setting org.gnome.desktop.background picture-uri "file://$root/wallpapers/Lake-Dawn.png"
setting org.gnome.desktop.background picture-uri-dark "file://$root/wallpapers/Lake-Night.png"
setting org.gnome.desktop.background picture-options zoom
favorites=$(gsettings get org.gnome.shell favorite-apps)
if [[ $favorites != *"'$launch'"* ]]; then
    case $favorites in
        '@as []'|'[]') updated="['$launch']" ;;
        *) updated="['$launch', ${favorites#\[}" ;;
    esac
    setting org.gnome.shell favorite-apps "$updated"
fi
dock=org.gnome.shell.extensions.dash-to-dock
if gsettings list-schemas | grep -Fx "$dock" >/dev/null; then
    setting "$dock" dock-position BOTTOM
    setting "$dock" extend-height false
    setting "$dock" dash-max-icon-size 42
    setting "$dock" custom-theme-shrink false
    setting "$dock" custom-background-color true
    setting "$dock" background-color '#302D4D'
    setting "$dock" transparency-mode FIXED
    setting "$dock" background-opacity 0.76
    setting "$dock" custom-theme-customize-running-dots true
    setting "$dock" custom-theme-running-dots-color '#FFBC80'
    setting "$dock" show-show-apps-button false
else
    echo '未找到 Ubuntu Dock 设置，跳过 Dock 样式。'
fi
if $shortcuts; then
    setting org.gnome.settings-daemon.plugins.media-keys home "['<Super>e', '<Control><Alt>e']"
fi
if $super; then
    setting org.gnome.shell.extensions.super-key overlay-key-action "$(command -v lake-launchpad)"
fi
echo "已应用湖畔桌面。快照保存在 $snap"
