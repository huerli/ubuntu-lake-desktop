#!/usr/bin/env bash
# Per-user Snipaste integration. No root, FUSE or changes to GNOME's Print keys.
set -euo pipefail
umask 077
scripts=$(cd "$(dirname "$0")" && pwd)
data=${XDG_DATA_HOME:-$HOME/.local/share}
config=${XDG_CONFIG_HOME:-$HOME/.config}
root=$data/ubuntu-lake-desktop/snipaste
launcher=$root/launch
menu=$data/applications/ubuntu-lake-snipaste.desktop
startup=$config/autostart/ubuntu-lake-snipaste.desktop
version=2.11.3
sha256=e8046ff2045b668ba5fac6d773d83731313a4f00ba171147c6fa1a1385240334
url="https://download.snipaste.com/archives/Snipaste-$version-x86_64.AppImage"
die() { echo "$*" >&2; exit 1; }
keys() { gjs -m "$scripts/snipaste-keys.js" "$1" "$launcher"; }
quiet() { gjs -m "$scripts/snipaste-quiet.js" "$1" "$root"; }
apply_quiet() {
    if ! quiet defaults; then
        echo 'Snipaste 可继续使用。请稍后运行 desktop.sh snipaste quiet on 重试。' >&2
    fi
}
[[ $EUID != 0 ]] || die '请用当前桌面账号运行，无需 sudo。'
case ${1:-} in
    status)
        if [[ -x $launcher ]]; then echo "Snipaste $(<"$root/version")"; else echo "未安装"; fi
        keys status
        quiet status || true
        exit ;;
    shortcuts) exec gnome-control-center keyboard ;;
    menu) [[ -x $launcher ]] || die '请先安装 Snipaste。'; exec "$launcher" show-tray-menu ;;
    install|remove|quiet) ;;
    *) die '用法：desktop.sh snipaste {install [AppImage]|status|quiet on|quiet off|quiet restore|menu|shortcuts|remove}' ;;
esac
[[ $data = /* && $config = /* ]] || die 'XDG 目录须为绝对路径。'
[[ $data != *['"$%\`']* && $data != *$'\n'* ]] || die '数据目录包含无法用于桌面入口的字符。'
mkdir -p "$data/ubuntu-lake-desktop"
exec 9>"$data/ubuntu-lake-desktop/.snipaste.lock"
flock -n 9 || die '已有安装或移除操作正在运行。'
if [[ -e $root || -L $root ]]; then
    [[ ! -L $root && -f $root/version && -f $root/.ubuntu-lake-managed && -x $launcher && -x $root/runtime/AppRun ]] ||
        die "目录存在但不属于完整的 Snipaste 集成，请先检查 $root"
    if [[ $1 == quiet ]]; then
        [[ $# == 2 && $2 =~ ^(on|off|restore)$ ]] || die '用法：desktop.sh snipaste quiet {on|off|restore}'
        quiet "$2"
        exit
    fi
    if [[ $1 == install ]]; then
        echo '已安装。保留手动修改的按键和登录偏好。'
        keys status
        apply_quiet
        exit
    fi
    for pid in $(pgrep -u "$UID" -x Snipaste || true); do
        if [[ /proc/$pid/exe -ef "$root/runtime/usr/bin/Snipaste" ]]; then
            die '请先从系统托盘中退出 Snipaste，再移除集成。'
        fi
    done
    quiet restore
    keys remove
    # Keep the installed files in a private backup. The user profile is separate.
    saved=$(mktemp -d "$data/ubuntu-lake-desktop/snipaste-removed.XXXXXXXX")
    for file in "$menu" "$startup"; do
        if [[ -f $file && ! -L $file ]] && grep -Fqx 'X-Ubuntu-Lake-Snipaste=true' "$file"; then
            mv "$file" "$saved/$(basename "$(dirname "$file")").desktop"
        fi
    done
    mv "$root" "$saved/app"
    echo "已移除集成。备份保存在 $saved"
    exit
fi
if [[ $1 == quiet ]]; then die '请先安装 Snipaste 集成。'; fi
if [[ $1 == remove ]]; then echo '未安装。'; exit; fi
[[ $(uname -m) == x86_64 ]] || die '此版本仅支持 x86_64。'
for tool in unsquashfs gjs desktop-file-validate sha256sum; do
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
if [[ $# == 2 ]]; then
    cp -- "$2" "$stage/download"
elif [[ $# == 1 ]]; then
    for attempt in {1..5}; do
        if curl --proto '=https' --proto-redir '=https' -fLSs --connect-timeout 12 --max-time 300 \
                --continue-at - "$url" -o "$stage/download"; then break; fi
        if [[ $attempt == 5 ]]; then die '下载中断，请从官网获取同版本 AppImage 后使用本地文件安装。'; fi
        sleep 1
    done
else
    die '最多指定一个本地 AppImage 文件。'
fi
echo "$sha256  $stage/download" | sha256sum --check --status || die '官方安装包校验失败，未安装。'
mkdir "$stage/app"
touch "$stage/app/.ubuntu-lake-managed"
# This SquashFS offset belongs only to the pinned, checksum-verified AppImage.
unsquashfs -quiet -no-progress -offset 189632 -d "$stage/app/runtime" "$stage/download"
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
install -m644 "$stage/menu.desktop" "$menu"
install -m644 "$stage/startup.desktop" "$startup"
keys install
trap - ERR
echo "已安装 Snipaste $version。下次登录自动启动。"
keys status
apply_quiet
