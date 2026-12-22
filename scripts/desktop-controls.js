import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import System from 'system';

const [topic, action, arg] = ARGV;
const root = Gio.File.new_for_uri(import.meta.url).get_parent().get_parent().get_path();
const base = GLib.get_user_state_dir() + '/ubuntu-lake-desktop';
const config = GLib.get_user_config_dir();
const file = path => Gio.File.new_for_path(path);
const exists = path => GLib.file_test(path, GLib.FileTest.EXISTS | GLib.FileTest.IS_SYMLINK);
const read = path => GLib.file_get_contents(path)[1];
const digest = path => GLib.compute_checksum_for_bytes(GLib.ChecksumType.SHA256,
    new GLib.Bytes(read(path)));
const snapshot = base + '/' + topic + '.json';
const fromProfile = action === 'apply';
const restoring = ['restore', 'off', 'undo-profile'].includes(action);
function save(record) {
    GLib.mkdir_with_parents(base, 0o700);
    GLib.file_set_contents(snapshot, JSON.stringify(record) + '\n');
}
function clear() {
    if (exists(snapshot)) file(snapshot).delete(null);
}
function settings(schema) {
    if (!Gio.SettingsSchemaSource.get_default().lookup(schema, true))
        throw new Error('缺少设置组件 ' + schema);
    return new Gio.Settings({schema_id: schema});
}
function put(group, key, value) {
    if (value === null) group.reset(key);
    else if (!group.set_value(key, new GLib.Variant(group.get_value(key).get_type_string(), value)))
        throw new Error('设置不可写 ' + key);
    Gio.Settings.sync();
}
function userValue(group, key) {
    return group.get_user_value(key)?.deepUnpack() ?? null;
}

function dock(saved) {
    const group = settings('org.gnome.shell.extensions.dash-to-dock');
    const key = 'dash-max-icon-size';
    const current = group.get_int(key);
    if (restoring) {
        if (!saved) return print('没有需要还原的 Dock 尺寸。');
        if (current === saved.applied) put(group, key, saved.before);
        else print('保留后来手动调整的 Dock 尺寸。');
        clear();
    } else if (action !== 'status') {
        const size = arg ?? '36';
        if (!/^[0-9]{2}$/.test(size) || Number(size) < 16 || Number(size) > 64)
            throw new Error('Dock 图标大小应为 16 到 64 之间的整数。');
        if (action === 'check') return;
        const before = userValue(group, key);
        if (fromProfile && !arg && before !== null)
            return print('保留已有 Dock 尺寸 ' + current + ' px');
        if (!group.is_writable(key)) throw new Error('Dock 图标大小不可写。');
        save({before: saved ? saved.before : before, applied: Number(size),
            profile: fromProfile && (!saved || saved.profile)});
        put(group, key, Number(size));
    }
    print('Dock 图标大小：' + group.get_int(key) + ' px');
}

const service = 'lid-awake.service';
const unit = config + '/systemd/user/' + service;
const guard = config + '/ubuntu-lake-desktop/lid-awake.js';
const legacy = GLib.get_home_dir() + '/.local/share/lid-awake/lid-awake.py';
const inputs = [root + '/profiles/' + service, root + '/scripts/lid-awake.js'];
const outputs = [unit, guard];
const keys = {
    'lid-close-ac-action': 'nothing',
    'lid-close-battery-action': 'nothing',
    'lid-close-suspend-with-external-monitor': false,
};

function ctl(...args) {
    const proc = Gio.Subprocess.new(['systemctl', '--user', ...args],
        Gio.SubprocessFlags.STDOUT_PIPE | Gio.SubprocessFlags.STDERR_PIPE);
    const [, text, error] = proc.communicate_utf8(null, null);
    if (!proc.get_successful() && args[0] !== 'is-enabled')
        throw new Error(error.trim() || 'systemctl ' + args[0] + ' 失败');
    return text.trim();
}
function loginCall(iface, method, args = null) {
    return Gio.DBus.system.call_sync('org.freedesktop.login1', '/org/freedesktop/login1',
        iface, method, args, null, Gio.DBusCallFlags.NONE, 4000, null).deepUnpack()[0];
}
function lidClosed() {
    return loginCall('org.freedesktop.DBus.Properties', 'Get',
        new GLib.Variant('(ss)', ['org.freedesktop.login1.Manager', 'LidClosed'])).unpack();
}
function protectedNow() {
    const pid = Number(ctl('show', '--value', '--property=MainPID', service));
    return pid > 0 && loginCall('org.freedesktop.login1.Manager', 'ListInhibitors')
        .some(([what, , , mode, , owner]) =>
            what.split(':').includes('handle-lid-switch') && mode === 'block' && owner === pid);
}
function enabled() {
    return ctl('is-enabled', service) === 'enabled';
}
function start() {
    ctl('enable', '--now', service);
    for (let i = 0; i < 25; i++) {
        if (protectedNow() && enabled()) return;
        GLib.usleep(120000);
    }
    throw new Error('合盖保护尚未生效，请检查用户服务。');
}
function report(group) {
    const active = protectedNow();
    print('合盖保持运行：' + (active ? '已生效' : '未生效') +
        '，登录自启：' + (enabled() ? '已启用' : '未启用'));
    print('接电：' + group.get_string('lid-close-ac-action') +
        '，电池：' + group.get_string('lid-close-battery-action'));
}
function hasFiles(paths, hashes) {
    return paths.every((path, i) => exists(path) &&
        !GLib.file_test(path, GLib.FileTest.IS_SYMLINK) && digest(path) === hashes[i]);
}
// Only recognize the original two-file installation. Do not overwrite another
// user's similarly named unit. Its original keys were both unset.
function originalInstall() {
    return hasFiles([unit, legacy], [
        '22151ae9a12190ba8ff45e471cef632b0e91e91b71793bc244843f7682b51fe2',
        '4f6583e6a5e8ffb64fb727328ee516ce60705e0f2ec62b7dad1833b96e1a9218',
    ]);
}
function restoreLid(group, saved, old) {
    if (lidClosed()) throw new Error('请先打开笔记本盖，再还原合盖设置。');
    if (!old && !hasFiles(outputs, saved.hashes))
        throw new Error('合盖服务文件已变更，已停止还原以保留修改。');
    ctl('disable', '--now', service);
    for (const [key, value] of Object.entries(keys)) {
        if (old && typeof value !== 'string') continue;
        if (group.get_value(key).deepUnpack() === value)
            put(group, key, old ? null : saved.before[key]);
        else print('保留后来手动修改的设置 ' + key);
    }
    const backup = base + '/lid-restored.' + GLib.uuid_string_random();
    GLib.mkdir_with_parents(base, 0o700);
    file(backup).make_directory(null);
    for (const path of old ? [unit, legacy] : outputs)
        file(path).move(file(backup + '/' + GLib.path_get_basename(path)), Gio.FileCopyFlags.NONE, null, null);
    ctl('daemon-reload');
    clear();
    print('已还原合盖设置，原服务文件保存在 ' + backup);
}

function lid(saved) {
    const group = settings('org.gnome.settings-daemon.plugins.power');
    if (action === 'status') return report(group);
    const old = !saved && originalInstall();
    if (restoring) {
        if (!saved && !old) return print('没有需要还原的合盖设置。');
        return restoreLid(group, saved, old);
    }
    if (saved || old) {
        if (!old && !hasFiles(outputs, saved.hashes))
            throw new Error('合盖服务文件已变更，不会覆盖。');
        if (!fromProfile && (!protectedNow() || !enabled())) start();
        if (old) print('复用已有的合盖保护服务。');
        return report(group);
    }
    if (outputs.some(exists) || ctl('show', '--property=LoadState', '--value', service) !== 'not-found')
        throw new Error('发现非本项目管理的同名文件或服务，不会覆盖。');
    if (lidClosed()) throw new Error('请先打开笔记本盖，再安装合盖保护。');
    const before = {};
    for (const key of Object.keys(keys)) {
        if (!group.is_writable(key)) throw new Error('设置不可写 ' + key);
        before[key] = userValue(group, key);
    }
    const hashes = inputs.map(digest);
    const created = [];
    try {
        for (const [i, path] of outputs.entries()) {
            GLib.mkdir_with_parents(GLib.path_get_dirname(path), 0o700);
            file(inputs[i]).copy(file(path), Gio.FileCopyFlags.NONE, null, null);
            created.push(path);
        }
        ctl('daemon-reload');
        start();
        save({before, hashes, profile: fromProfile});
        for (const [key, value] of Object.entries(keys)) put(group, key, value);
    } catch (error) {
        if (created.length === outputs.length) {
            ctl('disable', '--now', service);
            for (const [key, value] of Object.entries(before)) put(group, key, value);
        }
        for (const path of created) file(path).delete(null);
        ctl('daemon-reload');
        clear();
        throw error;
    }
    report(group);
}

try {
    const allowed = {
        dock: ['size', 'check', 'apply', 'undo-profile', 'restore', 'status'],
        lid: ['on', 'off', 'apply', 'undo-profile', 'restore', 'status'],
    };
    if (!Object.hasOwn(allowed, topic) || !allowed[topic].includes(action))
        throw new Error('未知操作');
    const saved = exists(snapshot) ? JSON.parse(new TextDecoder().decode(read(snapshot))) : null;
    if (action !== 'undo-profile' || saved?.profile)
        (topic === 'dock' ? dock : lid)(saved);
} catch (error) {
    printerr(error.message);
    System.exit(1);
}
