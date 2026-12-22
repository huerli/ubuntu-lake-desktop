#!/usr/bin/env bash
# Build once on the target system, then deploy the verified payload per user.
set -euo pipefail
cd "$(dirname "$0")"
[[ $EUID != 0 ]] || { echo '请在自己的 GNOME 桌面中运行，不要 sudo 整个脚本。' >&2; exit 1; }
export PATH="$HOME/.local/bin:$PATH"
data=${XDG_DATA_HOME:-$HOME/.local/share}
state=${XDG_STATE_HOME:-$HOME/.local/state}/ubuntu-lake-desktop
app=$data/ubuntu-lake-desktop
runtime=$app/runtime
backup=$state/payload
arch=$(dpkg --print-architecture)
version=$(sed -n 's/^version = "\(.*\)"/\1/p' launcher/Cargo.toml)
deb="$PWD/dist/ubuntu-lake-desktop_${version}_${arch}.deb"
. /etc/os-release
session=${XDG_SESSION_TYPE:-}
if [[ -z $session || $session == unspecified ]]; then
    if [[ -n ${WAYLAND_DISPLAY:-} ]]; then session=wayland
    elif [[ -n ${DISPLAY:-} ]]; then session=x11
    else session=unknown; fi
fi
export XDG_SESSION_TYPE="$session"
gnome=$(gnome-shell --version 2>/dev/null || :)
installed() { [[ $(dpkg-query -W -f='${db:Status-Status}' "$1" 2>/dev/null) == installed ]]; }
need=()
deps() {
    local packages=(build-essential pkg-config libgtk-3-dev libglib2.0-dev libx11-dev
        libx11-xcb-dev libxcb1-dev libxrandr-dev libxtst-dev libxi-dev desktop-file-utils
        libglib2.0-bin gsettings-desktop-schemas gjs gir1.2-gtk-4.0 gir1.2-glib-2.0
        util-linux procps nautilus yaru-theme-gtk yaru-theme-icon gnome-settings-daemon)
    if [[ $arch == amd64 ]]; then packages+=(squashfs-tools curl); fi
    if [[ ! -f /usr/share/gnome-shell/extensions/ubuntu-dock@ubuntu.com/metadata.json ]]; then
        if [[ $VERSION_ID == 26.04 ]]; then packages+=(gnome-shell-ubuntu-extensions)
        else packages+=(gnome-shell-extension-ubuntu-dock); fi
    fi
    for name in "${packages[@]}"; do installed "$name" || need+=("$name"); done
    for name in cargo rustc; do
        if ! command -v "$name" >/dev/null || ! dpkg --compare-versions "$("$name" --version | awk '{print $2}')" ge 1.75; then
            need+=("$name")
        fi
    done
}
report() {
    echo "$PRETTY_NAME  $arch ($(uname -m))  $gnome  $session"
    for tool in rustc cargo gjs; do "$tool" --version 2>/dev/null || :; done
    for lib in gtk+-3.0 glib-2.0; do printf '%s %s\n' "$lib" "$(pkg-config --modversion "$lib" 2>/dev/null || echo 缺失)"; done
    if command -v gnome-extensions >/dev/null; then
        gnome-extensions list --enabled 2>/dev/null || :
    fi
    if (( ${#need[@]} )); then echo "待安装：${need[*]}"; else echo '构建和桌面依赖已满足。'; fi
}
ensure_deps() {
    if (( ${#need[@]} )); then
        echo '只安装缺少的依赖，不执行系统升级。'
        sudo apt-get update
        sudo apt-get install --no-install-recommends -y "${need[@]}"
        if ! dpkg --compare-versions "$(rustc --version | awk '{print $2}')" ge 1.75 ||
           ! dpkg --compare-versions "$(cargo --version | awk '{print $2}')" ge 1.75; then
            export PATH="/usr/bin:$PATH"
        fi
    fi
    pkg-config --atleast-version=3.24 gtk+-3.0
    pkg-config --atleast-version=2.66 glib-2.0
    pkg-config --exists x11-xcb xrandr xtst xi gio-2.0
}
# A pre-existing user entry is moved into the private snapshot once. Later
# manual replacements are never followed or deleted.
id=local.raccoon.LakeMenu
links=("$HOME/.local/bin/lake-launchpad" "$HOME/.local/bin/lake-desktop"
       "$data/applications/$id.desktop" "$data/icons/hicolor/scalable/apps/$id.svg")
targets=(bin/lake-launchpad bin/lake-desktop "share/applications/$id.desktop" "share/icons/hicolor/scalable/apps/$id.svg")
entry_points() {
    local index target link
    for index in "${!links[@]}"; do
        target=$runtime/usr/${targets[index]}
        link=${links[index]}
        if [[ $1 == add ]]; then
            if [[ ! -e $backup/$index.owned ]]; then
                mkdir -p "$(dirname "$link")"
                if [[ -e $link || -L $link ]]; then
                    [[ ! -d $link ]] || { echo "保留已有目录 $link" >&2; return 1; }
                    mv "$link" "$backup/$index.old"
                fi
                ln -s "$target" "$link"
                touch "$backup/$index.owned"
            fi
        elif [[ -e $backup/$index.owned && -L $link && $(readlink "$link") == "$target" ]]; then
            unlink "$link"
            if [[ -e $backup/$index.old || -L $backup/$index.old ]]; then mv "$backup/$index.old" "$link"; fi
        fi
    done
    update-desktop-database "$data/applications" >/dev/null 2>&1 || :
}
deploy() {
    [[ $(dpkg-deb -f "$deb" Package) == ubuntu-lake-desktop &&
       $(dpkg-deb -f "$deb" Architecture) == "$arch" && $(dpkg-deb -f "$deb" Version) == "$version" ]]
    mkdir -p "$app" "$backup"
    if [[ -e $runtime && ! -f $runtime/.lake-managed || -L $runtime ]]; then
        echo "保留非项目目录 $runtime" >&2; return 1
    fi
    stage=$(mktemp -d "$app/.stage.XXXXXXXX")
    trap 'if [[ -d ${stage:-} ]]; then rm -rf -- "$stage"; fi' EXIT
    dpkg-deb -x "$deb" "$stage"
    touch "$stage/.lake-managed"
    # GUI sessions created before ~/.local/bin existed may have an older PATH.
    local bin="$runtime/usr/bin/lake-launchpad" entry="$stage/usr/share/applications/$id.desktop"
    [[ $bin != *['"$%`']* && $bin != *$'\n'* ]] || { echo '部署路径含特殊字符。' >&2; return 1; }
    awk -v p="$bin" '/^Exec=/{print "Exec=\"" p "\""; next} {print}' "$entry" >"$entry.new"
    mv "$entry.new" "$entry"
    desktop-file-validate "$entry"
    entry="$stage/usr/share/ubuntu-lake-desktop/profiles/local.raccoon.LakeMenu-preload.desktop"
    awk -v p="$bin" '
        /^Exec=/ {print "Exec=\"" p "\" --preload"; next}
        /^TryExec=/ {print "TryExec=" p; next}
        {print}
    ' "$entry" >"$entry.new"
    mv "$entry.new" "$entry"
    desktop-file-validate "$entry"
    if [[ -d $runtime ]] && diff -qr "$stage/usr" "$runtime/usr" >/dev/null; then
        echo '运行文件未变化。'
    else
        if [[ -d $runtime ]]; then mv "$runtime" "$(mktemp -d "$app/previous.XXXXXXXX")/runtime"; fi
        mv "$stage" "$runtime"
    fi
    entry_points add
}
mode=${1:-install}
case $mode in
    -h|--help)
        echo './install.sh [install|check|build|status|restore|apply|appearance|dock-style|dock|shortcuts|super|lid|snipaste|popups]'
        echo './install.sh dock previews [on|status|restore]'
        echo '选项 --dock-size 16..64 --no-lid --no-super --no-snipaste --no-popups --snipaste-file 文件'
        exit ;;
    check|build|install) if (( $# )); then shift; fi ;;
    --*) mode=install ;;
    restore|status|apply|super|appearance|shortcuts|launcher|dock|dock-style|lid|popups|snipaste) ;;
    *) echo '使用 ./install.sh --help 查看用法' >&2; exit 2 ;;
esac
if [[ $mode == install || $mode == build || $mode == check ]]; then
    deps; report
    if [[ $mode == check ]]; then exit; fi
    if [[ $mode == install ]]; then
        [[ $ID == ubuntu && ( $VERSION_ID == 24.04 || $VERSION_ID == 26.04 ) &&
           $gnome =~ (46|50)\. && ( $session == wayland || $session == x11 ) ]] ||
            { echo '需要 Ubuntu 24.04 / 26.04 的 GNOME 46 / 50 图形会话。' >&2; exit 1; }
        gdbus call --session -d org.freedesktop.DBus -o /org/freedesktop/DBus \
            -m org.freedesktop.DBus.NameHasOwner org.gnome.Shell | grep -q true ||
            { echo '请在已登录的 GNOME 桌面中运行。' >&2; exit 1; }
    fi
    if [[ $mode == install ]]; then
        ./scripts/lake.sh validate "$@"
    fi
    ensure_deps
    (umask 022; ./scripts/build-deb.sh)
    if [[ $mode == build ]]; then exit; fi
fi
umask 077
mkdir -p "$state"
exec 7>"$state/install.lock"
flock -n 7 || { echo '安装任务正在执行。' >&2; exit 1; }
if [[ $mode == install ]]; then
    deploy
    set -- apply "$@"
fi
entry=$runtime/usr/share/ubuntu-lake-desktop/scripts/lake.sh
if [[ ! -x $entry ]]; then entry=$PWD/scripts/lake.sh; fi
"$entry" "$@"
if [[ $mode == restore && -f $runtime/.lake-managed && -d $backup ]]; then
    entry_points remove
    mv "$backup" "$(mktemp -d "$state/restored.XXXXXXXX")/"
    mv "$runtime" "$(mktemp -d "$app/restored.XXXXXXXX")/"
    echo '已还原本次用户部署。历史快照和用户手动设置保留。'
fi
