#!/usr/bin/env bash
# Per-user Snipaste integration. No root, FUSE or changes to GNOME's Print keys.
set -euo pipefail
umask 077
scripts=$(cd "$(dirname "$0")" && pwd)
data=${XDG_DATA_HOME:-$HOME/.local/share}
config=${XDG_CONFIG_HOME:-$HOME/.config}
root=$data/ubuntu-lake-desktop/snipaste
launcher=$root/launch
existing=$HOME/.local/opt/snipaste/squashfs-root
menu=$data/applications/ubuntu-lake-snipaste.desktop
startup=$config/autostart/ubuntu-lake-snipaste.desktop
version=2.11.3
sha256=e8046ff2045b668ba5fac6d773d83731313a4f00ba171147c6fa1a1385240334
url="https://download.snipaste.com/archives/Snipaste-$version-x86_64.AppImage"
die() { echo "$*" >&2; exit 1; }
keys() { gjs -m "$scripts/snipaste-keys.js" "$1" "$launcher"; }
quiet() { gjs -m "$scripts/snipaste-quiet.js" "$1" "$root" "$scripts/../extensions"; }
using_managed_runtime() {
    local pid
    [[ ! -L $root/runtime ]] || return 1
    for pid in $(pgrep -u "$UID" -x Snipaste || true); do
        if [[ /proc/$pid/exe -ef "$root/runtime/usr/bin/Snipaste" ]]; then return 0; fi
    done
    return 1
}
apply_quiet() {
    if ! quiet defaults; then
        echo 'Snipaste 可继续使用。请稍后运行 desktop.sh snipaste quiet on 重试。' >&2
    fi
}
[[ $EUID != 0 ]] || die '请用当前桌面账号运行，无需 sudo。'
case ${1:-} in
    status)
        if [[ -e $root/.restored ]]; then echo "已还原，运行文件待归档。"
        elif [[ -x $launcher && -x $root/runtime/AppRun ]]; then
            echo "Snipaste $(<"$root/version")"
            if [[ -L $root/runtime ]]; then echo "复用已有安装：$(readlink "$root/runtime")"; fi
        elif [[ -x $existing/AppRun ]]; then echo '检测到已有 Snipaste，尚未启用集成。'
        else echo "未安装或运行文件缺失。"; fi
        keys status
        quiet status || true
        exit ;;
    shortcuts) exec gnome-control-center keyboard ;;
    menu) [[ -x $launcher && ! -e $root/.restored ]] || die '请先安装 Snipaste。'; exec "$launcher" show-tray-menu ;;
    install|remove|restore|quiet) ;;
    *) die '用法：desktop.sh snipaste {install [AppImage]|status|quiet on|quiet off|quiet restore|menu|shortcuts|restore|remove}' ;;
esac
case $1 in
    install) [[ $# -le 2 ]] || die '最多指定一个本地 AppImage 文件。' ;;
    remove|restore) [[ $# == 1 ]] || die '移除操作不接受其他参数。' ;;
esac
[[ $data = /* && $config = /* ]] || die 'XDG 目录须为绝对路径。'
[[ $data != *['"$%\`']* && $data != *$'\n'* ]] || die '数据目录包含无法用于桌面入口的字符。'
mkdir -p "$data/ubuntu-lake-desktop"
exec 9>"$data/ubuntu-lake-desktop/.snipaste.lock"
flock -n 9 || die '已有安装或移除操作正在运行。'
if [[ $1 == install && -f $root/.restored && -f $root/.ubuntu-lake-managed && ! -L $root ]]; then
    if using_managed_runtime; then die '集成已还原。请先从托盘退出 Snipaste 后再安装。'; fi
    saved=$(mktemp -d "$data/ubuntu-lake-desktop/snipaste-removed.XXXXXXXX")
    mv "$root" "$saved/app"
fi
if [[ -e $root || -L $root ]]; then
    [[ ! -L $root && -f $root/.ubuntu-lake-managed ]] ||
        die "目录存在但不属于 Snipaste 集成，请先检查 $root"
    if [[ $1 == quiet ]]; then
        [[ ! -e $root/.restored ]] || die '请先安装 Snipaste 集成。'
        [[ $# == 2 && $2 =~ ^(on|off|restore)$ ]] || die '用法：desktop.sh snipaste quiet {on|off|restore}'
        quiet "$2"
        exit
    fi
    if [[ $1 == install ]]; then
        [[ -f $root/version && -x $launcher && -x $root/runtime/AppRun ]] ||
            die "运行文件缺失，请先执行 snipaste restore 再重装。"
        echo '已安装。保留手动修改的按键和登录偏好。'
        keys status
        apply_quiet
        exit
    fi
    # External installations are never moved. Keep the runtime path intact
    # for a managed tray process until it exits, including on a live restore.
    if [[ -e $root/.restored ]] && using_managed_runtime; then
        echo '已还原，待 Snipaste 退出后可再次执行 restore 归档。'
        exit
    fi
    quiet restore
    keys remove
    # Keep the installed files in a private backup. The user profile is separate.
    saved=$(mktemp -d "$data/ubuntu-lake-desktop/snipaste-removed.XXXXXXXX")
    for file in "$menu" "$startup"; do
        if [[ -f $file && ! -L $file ]] && grep -Fqx 'X-Ubuntu-Lake-Snipaste=true' "$file"; then
            mv "$file" "$saved/$(basename "$(dirname "$file")").desktop"
        fi
    done
    if using_managed_runtime; then
        echo '已保留正在运行的 Snipaste 及运行文件。退出后再次执行 restore 即可归档。'
        touch "$root/.restored"
    else
        mv "$root" "$saved/app"
    fi
    echo "已移除集成。备份保存在 $saved"
    exit
fi
if [[ $1 == quiet ]]; then die '请先安装 Snipaste 集成。'; fi
if [[ $1 == remove || $1 == restore ]]; then echo '未安装。'; exit; fi
[[ $(uname -m) == x86_64 ]] || die '此版本仅支持 x86_64。'
reuse=false
if [[ -x $existing/AppRun && -x $existing/usr/bin/Snipaste ]]; then
    reuse=true
fi
for tool in gjs desktop-file-validate sha256sum; do
    command -v "$tool" >/dev/null || die "缺少 $tool，请参阅 README。"
done
for file in "$menu" "$startup"; do
    [[ ! -e $file && ! -L $file ]] || die "保留已有文件 $file，安装已停止。"
done
keys check
stage=$(mktemp -d "$data/ubuntu-lake-desktop/.snipaste.XXXXXXXX")
cleanup() {
    rm -rf -- "$stage"
}
trap cleanup EXIT
mkdir "$stage/app"
touch "$stage/app/.ubuntu-lake-managed"
if $reuse; then
    echo "复用已有 Snipaste：$existing"
    ln -s -- "$existing" "$stage/app/runtime"
    version='（已有安装）'
else
    command -v unsquashfs >/dev/null || die '缺少 unsquashfs，请安装 squashfs-tools。'
    if [[ $# == 2 ]]; then
        cp -- "$2" "$stage/download"
    else
        for attempt in {1..5}; do
            if curl -q --proto '=https' --proto-redir '=https' -fLSs --connect-timeout 30 --max-time 300 \
                    --continue-at - "$url" -o "$stage/download"; then break; fi
            if [[ $attempt == 5 ]]; then die '下载中断，请从官网获取同版本 AppImage 后使用本地文件安装。'; fi
            sleep 1
        done
    fi
    echo "$sha256  $stage/download" | sha256sum --check --status || die '官方安装包校验失败，未安装。'
    # This offset belongs only to the pinned, checksum-verified AppImage.
    unsquashfs -quiet -no-progress -offset 189632 -d "$stage/app/runtime" "$stage/download"
fi
[[ -x $stage/app/runtime/AppRun && -f $stage/app/runtime/.DirIcon ]] || die '应用或图标缺失。'
printf '%s\n' "$version" > "$stage/app/version"
install -m755 "$scripts/snipaste-launch.sh" "$stage/app/launch"
cp -L "$stage/app/runtime/.DirIcon" "$stage/app/icon.png"
cat > "$stage/menu.desktop" <<DESKTOP
[Desktop Entry]
Type=Application
Name=Snipaste
GenericName=Screenshot and pin
GenericName[zh_CN]=截图与贴图
Comment=Snip, annotate and pin images
Comment[zh_CN]=截图、标注并将剪贴板内容贴在桌面上
Exec="$launcher" show-tray-menu
Icon=$root/icon.png
Terminal=false
StartupNotify=false
StartupWMClass=Snipaste
Categories=Graphics;
Keywords=Snipaste;Screenshot;Pin;截图;贴图;截屏;标注;jietu;tietu;jieping;
Actions=Snip;Paste;Keyboard;
X-Ubuntu-Lake-Snipaste=true

[Desktop Action Snip]
Name=Snip
Name[zh_CN]=截图
Exec="$launcher" snip

[Desktop Action Paste]
Name=Paste as floating window
Name[zh_CN]=贴图
Exec="$launcher" paste

[Desktop Action Keyboard]
Name=Keyboard shortcuts
Name[zh_CN]=系统快捷键
Exec=gnome-control-center keyboard
DESKTOP
cat > "$stage/startup.desktop" <<DESKTOP
[Desktop Entry]
Type=Application
Name=Snipaste
Exec="$launcher" start
Icon=$root/icon.png
Terminal=false
OnlyShowIn=GNOME;
StartupNotify=false
X-Ubuntu-Lake-Snipaste=true
DESKTOP
desktop-file-validate "$stage/menu.desktop" "$stage/startup.desktop"
mkdir -p "$(dirname "$menu")" "$(dirname "$startup")"
mv -T "$stage/app" "$root"
rollback() {
    keys remove || true
    for file in "$menu" "$startup"; do
        if [[ -f $file ]] && grep -Fqx 'X-Ubuntu-Lake-Snipaste=true' "$file"; then rm -- "$file"; fi
    done
    mv "$root" "$stage/app"
}
trap rollback ERR
# Reuse the user's application and login entries, including a manual opt-out.
install_entry() {
    local path=$1 source=$2 candidate
    if $reuse; then
        for candidate in "${path%/*}"/{snipaste,Snipaste,com.snipaste.Snipaste}.desktop; do
            if [[ -f $candidate || -L $candidate ]]; then
                echo "保留已有入口：$candidate"
                return
            fi
        done
    fi
    install -m644 "$source" "$path"
}
install_entry "$menu" "$stage/menu.desktop"
install_entry "$startup" "$stage/startup.desktop"
keys install
trap - ERR
echo "已安装 Snipaste 集成。"
keys status
apply_quiet
