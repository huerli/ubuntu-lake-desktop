#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")"
if ! command -v sccache >/dev/null; then export RUSTC_WRAPPER=""; fi
exec cargo run --manifest-path launcher/Cargo.toml --locked --profile release-fast -- "$@"
