#!/usr/bin/env bash
# Install X11-only helpers as user services. Leave unmanaged units untouched.
set -euo pipefail
umask 077
root=$(cd "$(dirname "$0")/.." && pwd)
config=${XDG_CONFIG_HOME:-$HOME/.config}/systemd/user
state=${XDG_STATE_HOME:-$HOME/.local/state}/ubuntu-lake-desktop
action=${1:-status}
case "$action" in apply|restore|status) ;; *) exit 2 ;; esac
if [[ $action != restore && ${XDG_SESSION_TYPE:-} != x11 ]]; then
    echo "当前会话不使用 X11 弹窗助手。"
    exit
fi
ctl() { systemctl --user "$@"; }
manage() {
    local name=$1 legacy=$2 unit="$1.service" dest="$config/$1.service"
    local saved="$state/$1" exe="$root/libexec/$1" changed=false
    if [[ $action == status ]]; then
        printf '%s  ' "$unit"
        ctl is-active "$unit" || :
        return
    fi
    if [[ $action == restore ]]; then
        [[ -f $saved/applied ]] || return 0
        if ! cmp -s "$dest" "$saved/applied"; then
            echo "保留已手动修改或删除的 $unit"
            return
        fi
        ctl stop "$unit"
        if [[ -e $saved/before ]]; then
            install -m644 "$saved/before" "$dest"
            ctl daemon-reload
            if [[ -f $saved/running ]]; then ctl start "$unit"; fi
        else
            ctl disable "$unit"
            mv "$dest" "$saved/removed"
            ctl daemon-reload
        fi
        mv "$saved" "$(mktemp -d "$state/restored.XXXXXXXX")/"
        return
    fi
    [[ -x $exe ]] || { echo "缺少 $exe，请先完成打包部署。" >&2; return 1; }
    if [[ -f $saved/applied ]]; then
        if ! cmp -s "$dest" "$saved/applied" || ! ctl is-enabled -q "$unit"; then
            echo "保留手动调整的 $unit"
            return
        fi
    else
        mkdir -p "$config" "$saved"
        if [[ -e $dest || -L $dest ]]; then
            if [[ -L $dest || $(sha256sum "$dest" | cut -d' ' -f1) != "$legacy" ]]; then
                echo "保留已有的非项目服务 $unit" >&2
                return 0
            fi
            cp "$dest" "$saved/before"
            if ctl is-active -q "$unit"; then touch "$saved/running"; fi
        elif [[ $(ctl show --value -p LoadState "$unit") != not-found ]]; then
            echo "保留其他位置的 $unit"
            return
        fi
        changed=true
    fi
    local escaped=${exe//%/%%}
    escaped=${escaped//\\/\\\\}
    escaped=${escaped//\"/\\\"}
    cat > "$saved/candidate" <<UNIT
[Unit]
Description=Ubuntu Lake Desktop X11 $name
PartOf=graphical-session.target
After=gnome-session-x11-services-ready.target
ConditionEnvironment=XDG_SESSION_TYPE=x11

[Service]
Type=exec
ExecStart="$escaped"
Restart=on-failure
RestartSec=5
LimitCORE=0
NoNewPrivileges=yes

[Install]
WantedBy=graphical-session.target
UNIT
    if ! cmp -s "$saved/candidate" "$dest"; then
        install -m644 "$saved/candidate" "$dest"
        changed=true
    fi
    mv "$saved/candidate" "$saved/applied"
    if $changed; then
        ctl daemon-reload
        if [[ ! -f $saved/before ]]; then ctl enable "$unit"; fi
    fi
    if ctl is-enabled -q "$unit"; then
        local pid
        pid=$(ctl show "$unit" -p MainPID --value)
        if $changed || [[ $pid == 0 || ! /proc/$pid/exe -ef $exe ]]; then ctl restart "$unit"; fi
        ctl is-active "$unit"
    fi
}
# Hashes identify only earlier generic unit templates. Never replace a custom unit.
manage dingtalk-popup 0a89e9824dd90713496ed2dcefc96377e883e75de1ea72c109de604edb5ccf0e
if [[ $action != apply || -x ${XDG_DATA_HOME:-$HOME/.local/share}/ubuntu-lake-desktop/snipaste/launch || -x $HOME/.local/bin/snipaste-snip ]]; then
    manage snipaste-popup 466fb4ce330b7238502307141befe21511733cccef8a2f1372a3dae108339f56
fi
