#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
if ! command -v sccache >/dev/null; then export RUSTC_WRAPPER=""; fi
arch=$(dpkg --print-architecture)
version=$(sed -n 's/^version = "\(.*\)"/\1/p' launcher/Cargo.toml)
scratch=$(mktemp -d)
trap 'rm -rf -- "$scratch"' EXIT
root=$scratch/deb
dest=$root/usr/share/ubuntu-lake-desktop
export CARGO_TARGET_DIR="${CARGO_TARGET_DIR:-$scratch/target}"
# Cargo splits RUSTFLAGS at spaces. Use its encoded form so checkout paths
# containing spaces stay intact, including a separate Cargo registry cache.
flags=()
if [[ -n ${CARGO_ENCODED_RUSTFLAGS:-} ]]; then
    IFS=$'\x1f' read -ra flags <<<"$CARGO_ENCODED_RUSTFLAGS"
else
    read -ra flags <<<"${RUSTFLAGS:-}"
fi
flags+=("--remap-path-prefix=$HOME=/build" "--remap-path-prefix=${CARGO_HOME:-$HOME/.cargo}=/build/cargo"
        "--remap-path-prefix=$PWD=/usr/src/ubuntu-lake-desktop")
CARGO_ENCODED_RUSTFLAGS=$(IFS=$'\x1f'; echo "${flags[*]}")
export CARGO_ENCODED_RUSTFLAGS
cargo build --release --locked --manifest-path launcher/Cargo.toml
bin="$CARGO_TARGET_DIR/release/lake-launchpad"
test -x "$bin"
install -Dm755 "$bin" "$root/usr/bin/lake-launchpad"
install -Dm644 launcher/launchpad.svg "$root/usr/share/icons/hicolor/scalable/apps/local.raccoon.LakeMenu.svg"
install -Dm644 packaging/local.raccoon.LakeMenu.desktop "$root/usr/share/applications/local.raccoon.LakeMenu.desktop"
./scripts/build-native.sh "$dest/libexec"
for script in desktop.sh snipaste.sh snipaste-launch.sh popups.sh lake.sh; do
    install -Dm755 "scripts/$script" "$dest/scripts/$script"
done
for file in scripts/*.js profiles/*.json profiles/*.desktop profiles/*.service wallpapers/*.png extensions/*/{extension.js,metadata.json}; do
    install -Dm644 "$file" "$dest/$file"
done
for file in README.md docs/compatibility.md; do
    install -Dm644 "$file" "$root/usr/share/doc/ubuntu-lake-desktop/$file"
done
ln -s ../share/ubuntu-lake-desktop/scripts/lake.sh "$root/usr/bin/lake-desktop"
mkdir -p "$root/DEBIAN" dist
cat >"$root/DEBIAN/control" <<META
Package: ubuntu-lake-desktop
Version: $version
Architecture: $arch
Section: utils
Priority: optional
Maintainer: Ubuntu Lake Desktop contributors <maintainers@ubuntu-lake.invalid>
Depends: libgtk-3-0t64, libglib2.0-0t64, libgdk-pixbuf-2.0-0, libcairo2, libpango-1.0-0, libatk1.0-0t64, gsettings-desktop-schemas, libglib2.0-bin, gjs, gir1.2-gtk-4.0, util-linux, libx11-6, libxi6, libxtst6, libxcb1, libx11-xcb1, libxrandr2
Recommends: yaru-theme-gtk, yaru-theme-icon, gnome-shell-extension-ubuntu-dock | gnome-shell-ubuntu-extensions, nautilus, curl, desktop-file-utils, squashfs-tools, procps
Description: Lake launchpad and optional GNOME desktop profile for Ubuntu
 Native Rust launcher, wallpapers, GNOME extensions and optional session helpers.
META
for entry in packaging/*.desktop profiles/*.desktop; do desktop-file-validate "$entry"; done
out="dist/ubuntu-lake-desktop_${version}_${arch}.deb"
dpkg-deb --build --root-owner-group "$root" "$out"
dpkg-deb --extract "$out" "$scratch/verify"
cmp "$bin" "$scratch/verify/usr/bin/lake-launchpad"
for item in "$dest/libexec/"*; do cmp "$item" "$scratch/verify/usr/share/ubuntu-lake-desktop/libexec/${item##*/}"; done
echo "已核对 DEB 内的启动台及会话助手。"
