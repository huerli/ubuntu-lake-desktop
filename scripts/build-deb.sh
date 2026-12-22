#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
if ! command -v sccache >/dev/null; then export RUSTC_WRAPPER=""; fi
export CARGO_TARGET_DIR="${CARGO_TARGET_DIR:-$PWD/launcher/target}"
cargo build --release --locked --manifest-path launcher/Cargo.toml
bin="$CARGO_TARGET_DIR/release/lake-launchpad"
test -x "$bin"
arch=$(dpkg --print-architecture)
version=$(sed -n 's/^version = "\(.*\)"/\1/p' launcher/Cargo.toml)
root=$(mktemp -d)
trap 'rm -rf -- "$root"' EXIT
chmod 755 "$root"
dest="$root/usr/share/ubuntu-lake-desktop"
install -Dm755 "$bin" "$root/usr/bin/lake-launchpad"
install -Dm644 launcher/launchpad.svg "$root/usr/share/icons/hicolor/scalable/apps/local.raccoon.LakeMenu.svg"
install -Dm644 packaging/local.raccoon.LakeMenu.desktop "$root/usr/share/applications/local.raccoon.LakeMenu.desktop"
for script in desktop.sh snipaste.sh snipaste-launch.sh; do
    install -Dm755 "scripts/$script" "$dest/scripts/$script"
done
install -m644 scripts/snipaste-keys.js scripts/snipaste-quiet.js scripts/desktop-controls.js scripts/lid-awake.js "$dest/scripts/"
for file in profiles/*.json profiles/*.desktop profiles/*.service wallpapers/*.png; do
    install -Dm644 "$file" "$dest/$file"
done
install -Dm644 README.md "$root/usr/share/doc/ubuntu-lake-desktop/README.md"
mkdir -p "$root/DEBIAN" dist
cat >"$root/DEBIAN/control" <<META
Package: ubuntu-lake-desktop
Version: $version
Architecture: $arch
Section: utils
Priority: optional
Maintainer: Ubuntu Lake Desktop contributors <huerli@users.noreply.github.com>
Depends: libgtk-3-0t64, libglib2.0-0t64, libgdk-pixbuf-2.0-0, libcairo2, libpango-1.0-0, libatk1.0-0t64, gsettings-desktop-schemas, libglib2.0-bin, gjs, util-linux
Recommends: yaru-theme-gtk, yaru-theme-icon, gnome-shell-extension-ubuntu-dock
Suggests: curl, gir1.2-gtk-4.0, desktop-file-utils, squashfs-tools, procps
Description: Lake launchpad and optional GNOME desktop profile for Ubuntu
 A native Rust launcher, day and night wallpapers and user-level settings.
META
dpkg-deb --build --root-owner-group "$root" "dist/ubuntu-lake-desktop_${version}_${arch}.deb"
