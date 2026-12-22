import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import System from 'system';

const [topic, action, arg] = ARGV;
const root = Gio.File.new_for_uri(import.meta.url).get_parent().get_parent().get_path();
const base = GLib.get_user_state_dir() + '/ubuntu-lake-desktop';
const config = GLib.get_user_config_dir();
const file = path => Gio.File.new_for_path(path);
const exists = path => GLib.file_test(path, GLib.FileTest.EXISTS | GLib.FileTest.IS_SYMLINK);
const regular = path => !GLib.file_test(path, GLib.FileTest.IS_SYMLINK) &&
    GLib.file_test(path, GLib.FileTest.IS_REGULAR);
const read = path => GLib.file_get_contents(path)[1];
const digest = path => GLib.compute_checksum_for_bytes(GLib.ChecksumType.SHA256,
    new GLib.Bytes(read(path)));
const snapshot = base + '/' + topic + '.json';
const fromProfile = action === 'apply';
const removing = action === 'restore' || action === 'undo-profile';

function save(record) {
    if (record) {
        GLib.mkdir_with_parents(base, 0o700);
        GLib.file_set_contents(snapshot, JSON.stringify(record) + '\n');
    } else if (exists(snapshot)) {
        file(snapshot).delete(null);
    }
}

function settings(schemaId) {
    const schema = Gio.SettingsSchemaSource.get_default()?.lookup(schemaId, true);
    if (!schema?.get_path()) return null;
    return {schema, group: new Gio.Settings({settings_schema: schema})};
}

function variant(setting, key, value) {
    const schemaKey = setting.schema.get_key(key);
    const result = new GLib.Variant(schemaKey.get_value_type().dup_string(), value);
    if (!schemaKey.range_check(result)) throw new Error('设置值超出支持范围 ' + key);
    return result;
}

function put(setting, key, value) {
    const group = setting.group;
    if (!group.is_writable(key)) throw new Error('设置不可写 ' + key);
    if (value === null) group.reset(key);
    else if (!group.set_value(key, variant(setting, key, value)))
        throw new Error('无法写入设置 ' + key);
    Gio.Settings.sync();
}

function userValue(setting, key) {
    return setting.group.get_user_value(key)?.deepUnpack() ?? null;
}

const dockSchema = 'org.gnome.shell.extensions.dash-to-dock';

function previews(saved) {
    const setting = settings(dockSchema);
    const key = 'click-action';
    const mode = 'previews';
    const schemaKey = setting?.schema.has_key(key) && setting.schema.get_key(key);
    if (!schemaKey || schemaKey.get_value_type().dup_string() !== 's' ||
        !schemaKey.range_check(new GLib.Variant('s', mode))) {
        if (fromProfile || action === 'status' || action === 'undo-profile')
            return print('当前 Dock 不支持窗口缩略图切换，已跳过。');
        throw new Error('当前 Dock 不支持窗口缩略图切换。');
    }
    const {group} = setting;
    const before = userValue(setting, key);
    if (removing) {
        if (!saved) return print('没有需要还原的 Dock 窗口切换设置。');
        if (before === mode) put(setting, key, saved.before);
        else print('保留后来手动调整的 Dock 窗口切换方式。');
        save(null);
    } else if (action !== 'status' && group.get_string(key) !== mode) {
        // A user override or a reset after our first apply takes precedence.
        if (fromProfile && (saved || before !== null))
            return print('保留已有 Dock 窗口切换方式 ' + group.get_string(key));
        if (fromProfile && !group.is_writable(key))
            return print('Dock 窗口切换设置不可写，已跳过。');
        save({before, profile: fromProfile});
        try {
            put(setting, key, mode);
        } catch (error) {
            save(saved);
            throw error;
        }
    }
    const current = group.get_string(key);
    print('Dock 左键切换：' + (current === mode ? '窗口缩略图 (previews)' : current));
}

function dock(saved) {
    const setting = settings(dockSchema);
    const key = 'dash-max-icon-size';
    if (!setting?.schema.has_key(key) ||
        setting.schema.get_key(key).get_value_type().dup_string() !== 'i') {
        if (fromProfile || removing) return print('当前会话没有可用的 Ubuntu Dock 尺寸设置。');
        throw new Error('缺少 Ubuntu Dock 图标大小设置。');
    }
    const before = userValue(setting, key);
    if (removing) {
        if (!saved) return print('没有需要还原的 Dock 尺寸。');
        if (before === saved.applied) put(setting, key, saved.before);
        else print('保留后来手动调整的 Dock 尺寸。');
        save(null);
    } else if (action !== 'status') {
        const size = arg ?? '36';
        if (!/^[0-9]{2}$/.test(size) || Number(size) < 16 || Number(size) > 64)
            throw new Error('Dock 图标大小应为 16 到 64 之间的整数。');
        const applied = Number(size);
        variant(setting, key, applied);
        if (action === 'check') return;
        if (fromProfile && ((!arg && before !== null) || (saved && before !== saved.applied)))
            return print('保留已有 Dock 尺寸 ' + setting.group.get_int(key) + ' px');
        if (fromProfile && saved?.profile === false && before === applied)
            return print('保留已有 Dock 尺寸 ' + applied + ' px');
        const record = {before: saved ? saved.before : before, applied,
            profile: fromProfile && (!saved || saved.profile)};
        save(record);
        try {
            put(setting, key, applied);
        } catch (error) {
            save(saved);
            throw error;
        }
    }
    print('Dock 图标大小：' + setting.group.get_int(key) + ' px');
}

const service = 'lid-awake.service';
const unit = config + '/systemd/user/' + service;
const guard = config + '/ubuntu-lake-desktop/lid-awake.js';
const legacy = GLib.get_home_dir() + '/.local/share/lid-awake/lid-awake.py';
const inputs = [root + '/profiles/' + service, root + '/scripts/lid-awake.js'];
const outputs = [unit, guard];
const oldHashes = [
    '22151ae9a12190ba8ff45e471cef632b0e91e91b71793bc244843f7682b51fe2',
    '4f6583e6a5e8ffb64fb727328ee516ce60705e0f2ec62b7dad1833b96e1a9218',
];
const oldValues = {
    'lid-close-ac-action': 'nothing',
    'lid-close-battery-action': 'nothing',
    'lid-close-suspend-with-external-monitor': false,
};

function ctl(...args) {
    const proc = Gio.Subprocess.new(['systemctl', '--user', ...args],
        Gio.SubprocessFlags.STDOUT_PIPE | Gio.SubprocessFlags.STDERR_PIPE);
    const [, output, error] = proc.communicate_utf8(null, null);
    // On systemd versions that return 4 for a missing unit, show still prints its state.
    if (!proc.get_successful() && !(args[0] === 'show' && output.includes('LoadState=not-found')))
        throw new Error(error.trim() || 'systemctl ' + args[0] + ' 失败');
    return output.trim();
}

function unitInfo() {
    const fields = 'LoadState,ActiveState,MainPID,UnitFileState,FragmentPath';
    const output = ctl('show', '--property=' + fields, service);
    return Object.fromEntries(output.split('\n').map(line => {
        const separator = line.indexOf('=');
        return [line.slice(0, separator), line.slice(separator + 1)];
    }));
}

function systemProperty(name, path, iface, key) {
    const reply = Gio.DBus.system.call_sync(name, path, 'org.freedesktop.DBus.Properties', 'Get',
        new GLib.Variant('(ss)', [iface, key]), new GLib.VariantType('(v)'),
        Gio.DBusCallFlags.NO_AUTO_START, 3000, null);
    return reply.get_child_value(0).get_variant().unpack();
}

const loginName = 'org.freedesktop.login1';
const loginPath = '/org/freedesktop/login1';
const loginInterface = loginName + '.Manager';

function requireOpen() {
    if (systemProperty(loginName, loginPath, loginInterface, 'LidClosed'))
        throw new Error('请先打开笔记本盖，再停止或还原合盖保护。');
    const name = 'org.freedesktop.UPower';
    let closed = false;
    try {
        closed = systemProperty(name, '/org/freedesktop/UPower', name, 'LidIsClosed');
    } catch {
        // Older or unavailable UPower instances can omit this property.
    }
    if (closed) throw new Error('请先打开笔记本盖，再停止或还原合盖保护。');
}

function currentLocks(info) {
    const pid = Number(info.MainPID);
    if (info.ActiveState !== 'active' || !(pid > 0)) return [];
    const [inhibitors] = Gio.DBus.system.call_sync(loginName, loginPath, loginInterface,
        'ListInhibitors', null, new GLib.VariantType('(a(ssssuu))'),
        Gio.DBusCallFlags.NO_AUTO_START, 3000, null).deepUnpack();
    return inhibitors.filter(([, , , mode, , owner]) => mode === 'block' && owner === pid)
        .flatMap(([what]) => what.split(':'));
}

function enabled(info) {
    return ['enabled', 'enabled-runtime'].includes(info.UnitFileState);
}

function start(info, restart) {
    if (!enabled(info)) ctl('enable', service);
    ctl(restart ? 'restart' : 'start', service);
    const ready = unitInfo();
    if (!enabled(ready) || !currentLocks(ready).includes('handle-lid-switch'))
        throw new Error('合盖保护尚未生效，请检查 lid-awake.service 的用户日志。');
    return ready;
}

function report(info = unitInfo()) {
    const locks = currentLocks(info);
    const active = locks.includes('handle-lid-switch');
    print('合盖保持运行：' + (active ? '已生效（接电和电池）' : '未生效') +
        '，登录自启：' + (enabled(info) ? '已启用' : '未启用'));
    if (active)
        print('logind 空闲抑制锁：' + (locks.includes('idle') ? '已持有' : '当前未持有'));
}

function matches(path, hash) {
    return hash === null ? !exists(path) : regular(path) && digest(path) === hash;
}

function originalInstall() {
    return matches(unit, oldHashes[0]) && matches(legacy, oldHashes[1]) && !exists(guard);
}

function verifyManaged(saved) {
    for (const [i, path] of outputs.entries()) {
        const expected = [saved.hashes[i]];
        if (saved.previous) expected.push(saved.previous[i]);
        if (saved.backup && expected.some(hash => hash !== null &&
            matches(saved.backup + '/' + GLib.path_get_basename(path), hash)))
            expected.push(null);
        if (!expected.some(hash => matches(path, hash)))
            throw new Error('合盖服务文件已变更，保留原文件 ' + path);
    }
}

function restorePower(saved) {
    const setting = settings('org.gnome.settings-daemon.plugins.power');
    if (!setting) return;
    for (const [key, value] of Object.entries(saved.before ?? {})) {
        if (!Object.hasOwn(oldValues, key) || !setting.schema.has_key(key)) continue;
        const current = userValue(setting, key);
        if (current === oldValues[key]) put(setting, key, value);
        else if (current !== value) print('保留后来手动修改的设置 ' + key);
    }
}

function stop(info) {
    if (info.LoadState === 'not-found') return;
    if (info.FragmentPath !== unit)
        throw new Error('发现其他位置提供的同名服务，保留原服务。');
    if (enabled(info)) ctl('disable', '--now', service);
    else if (info.ActiveState !== 'inactive') ctl('stop', service);
}

function backupDirectory() {
    GLib.mkdir_with_parents(base, 0o700);
    const backup = base + '/lid-restored.' + GLib.uuid_string_random();
    file(backup).make_directory(null);
    return backup;
}

function restoreLid(saved, info) {
    const backup = saved.backup ?? backupDirectory();
    save({...saved, backup, disabled: true});
    stop(info);
    restorePower(saved);
    const paths = saved.legacy ? [...outputs, legacy] : outputs;
    for (const path of paths) {
        if (!exists(path)) continue;
        if (path === legacy && !matches(path, oldHashes[1])) {
            print('保留后来修改的原合盖脚本 ' + path);
            continue;
        }
        file(path).move(file(backup + '/' + GLib.path_get_basename(path)),
            Gio.FileCopyFlags.NONE, null, null);
    }
    ctl('daemon-reload');
    save(null);
    print('已还原合盖设置，服务文件保存在 ' + backup);
}

function installLid(saved, old, info, hashes) {
    if (saved?.previous && hashes.some((hash, i) => hash !== saved.hashes[i]))
        throw new Error('合盖服务上次安装未完成。请先运行 lid restore，再重新启用。');
    const previous = outputs.map(path => exists(path) ? read(path) : null);
    const oldUnit = old ? oldHashes[0] : null;
    const record = {
        ...saved, hashes, profile: saved ? saved.profile : fromProfile && !old,
        disabled: false, legacy: saved?.legacy ?? old,
    };
    delete record.previous;
    delete record.backup;
    const changes = outputs.flatMap((path, i) => matches(path, hashes[i]) ? [] : [i]);
    const reload = changes.length > 0 || !!saved?.previous;
    const restart = reload && info.ActiveState === 'active';
    if (restart) requireOpen();
    const previousHashes = saved?.previous ?? saved?.hashes ?? [oldUnit, null];
    save({...record, previous: previousHashes});
    const written = [];
    let ready;
    try {
        for (const i of changes) {
            const path = outputs[i];
            GLib.mkdir_with_parents(GLib.path_get_dirname(path), 0o700);
            GLib.file_set_contents(path, read(inputs[i]));
            written.push(i);
        }
        // A previous attempt may have written both files before reloading systemd.
        if (reload) ctl('daemon-reload');
        ready = start(info, restart);
        save(record);
    } catch (error) {
        try {
            const attempted = unitInfo();
            if (info.ActiveState !== 'active') stop(attempted);
            for (const i of written) {
                const path = outputs[i];
                if (!matches(path, hashes[i])) continue;
                if (previous[i] === null) file(path).delete(null);
                else GLib.file_set_contents(path, previous[i]);
            }
            if (written.length) ctl('daemon-reload');
            if (!saved?.previous && info.ActiveState === 'active') {
                const previousInfo = unitInfo();
                ctl('restart', service);
                if (!enabled(info) && enabled(previousInfo)) ctl('disable', service);
            }
            save(saved);
        } catch (rollbackError) {
            printerr('合盖服务恢复未完成：' + rollbackError.message);
        }
        throw error;
    }
    return report(ready);
}

function lid(saved) {
    const info = unitInfo();
    if (action === 'status') return report(info);
    const old = !saved && originalInstall();
    if ((removing || action === 'off') && !saved && !old)
        return print('没有需要停止或还原的合盖保护。');
    if (saved) verifyManaged(saved);
    if (!saved && !old && (outputs.some(exists) || info.LoadState !== 'not-found'))
        throw new Error('发现同名文件或服务，保留原文件。');
    if (info.LoadState !== 'not-found' && info.FragmentPath !== unit)
        throw new Error('发现其他位置提供的同名服务，保留原服务。');
    if (removing || action === 'off') {
        if (info.ActiveState !== 'inactive') requireOpen();
        const owned = saved ?? {hashes: [oldHashes[0], null], legacy: true, profile: false};
        if (removing) return restoreLid(owned, info);
        save({...owned, disabled: true});
        stop(info);
        restorePower(owned);
        const disabled = {...owned, disabled: true};
        delete disabled.before;
        save(disabled);
        return report();
    }
    if (saved?.backup) throw new Error('请先完成 lid restore，再重新启用合盖保护。');
    if (fromProfile && ((saved && (saved.disabled || (!saved.previous && !enabled(info)))) ||
        (old && !enabled(info))))
        return report(info);
    const hashes = inputs.map(digest);
    if (saved && !saved.previous && !saved.disabled && enabled(info) &&
        hashes.every((hash, i) => hash === saved.hashes[i]) &&
        currentLocks(info).includes('handle-lid-switch'))
        return report(info);
    return installLid(saved, old, info, hashes);
}

try {
    const allowed = {
        dock: ['size', 'check', 'apply', 'undo-profile', 'restore', 'status'],
        previews: ['on', 'apply', 'undo-profile', 'restore', 'status'],
        lid: ['on', 'off', 'apply', 'undo-profile', 'restore', 'status'],
    };
    if (!Object.hasOwn(allowed, topic) || !allowed[topic].includes(action))
        throw new Error('未知操作');
    const saved = exists(snapshot) ? JSON.parse(new TextDecoder().decode(read(snapshot))) : null;
    if (action !== 'undo-profile' || saved?.profile)
        ({dock, previews, lid})[topic](saved);
} catch (error) {
    printerr(error.message);
    System.exit(1);
}
