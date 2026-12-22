// Install the matching local extension without a network prompt. A new extension
// may not be known to the current Shell until the next login.
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import System from 'system';

const [action, root, extensions] = ARGV;
const local = 'snipaste-quiet@ubuntu-lake.local';
const legacy = 'disable-flash@dev.gafert.org';
const keys = ['enabled-extensions', 'disabled-extensions'];
const schema = Gio.SettingsSchemaSource.get_default().lookup('org.gnome.shell', true);
if (!keys.every(key => schema?.has_key(key))) {
    print('当前会话缺少 GNOME 扩展设置，已跳过截图反馈设置。');
    System.exit(0);
}
const shell = new Gio.Settings({settings_schema: schema});
const snapshot = root + '/quiet.json';
const source = extensions + '/' + local;
const target = GLib.get_user_data_dir() + '/gnome-shell/extensions/' + local;
const files = ['metadata.json', 'extension.js'];
const exists = path => GLib.file_test(path, GLib.FileTest.EXISTS);
const read = path => new TextDecoder().decode(GLib.file_get_contents(path)[1]);
const flags = uuid => keys.map(key => shell.get_strv(key).includes(uuid));
const equal = (a, b) => a.every((v, i) => v === b[i]);

function info(uuid) {
    try {
        const [extension] = Gio.DBus.session.call_sync('org.gnome.Shell', '/org/gnome/Shell',
            'org.gnome.Shell.Extensions', 'GetExtensionInfo', new GLib.Variant('(s)', [uuid]),
            null, Gio.DBusCallFlags.NO_AUTO_START, 1500, null).deepUnpack();
        return {state: extension.state?.unpack(), error: extension.error?.unpack()};
    } catch {
        return {};
    }
}

function status(uuid) {
    const [enabled, disabled] = flags(uuid);
    let {state, error} = info(uuid);
    if (enabled && !disabled && state === 2 && action === 'on') {
        // A known extension can take a moment to process the settings change.
        for (let i = 0; i < 8 && state === 2; i++) {
            GLib.usleep(100000);
            ({state, error} = info(uuid));
        }
    }
    let message;
    if (!enabled || disabled) message = '已停用或未安装';
    else if (schema.has_key('disable-user-extensions') && shell.get_boolean('disable-user-extensions')) message = '用户扩展被全局禁用，未生效';
    else if (state === 1) message = '已生效';
    else if (error || state === 4) message = '未生效，' + (error || '版本不兼容');
    else if (uuid === local && !exists(target + '/extension.js')) message = '文件缺失，请执行 quiet on';
    else message = '已登记，尚未生效，请下次登录 GNOME 后检查';
    print('GNOME 全屏截图静音与去白闪：' + message);
    if (GLib.getenv('XDG_SESSION_TYPE') === 'x11')
        print('Snipaste 在 X11 下直接取图时不触发 GNOME 的快门声和白闪。');
}

function setFlags(uuid, desired, original = []) {
    // Never restore an entire list: other extensions can change independently.
    shell.delay();
    keys.forEach((key, i) => {
        const current = shell.get_strv(key);
        if (current.includes(uuid) === desired[i]) return;
        const next = current.filter(id => id !== uuid);
        if (desired[i]) next.splice(original[i]?.index ?? next.length, 0, uuid);
        if (original[i]?.inherited && next.length === shell.get_default_value(key).deepUnpack().length &&
            equal(next, shell.get_default_value(key).deepUnpack())) {
            shell.reset(key);
        } else if (!shell.set_strv(key, next)) {
            throw new Error('GNOME 扩展设置已被锁定');
        }
    });
    shell.apply();
    Gio.Settings.sync();
}

function sameFiles() {
    return files.every(name => exists(target + '/' + name) &&
        read(target + '/' + name) === read(source + '/' + name));
}

function installFiles() {
    if (exists(target)) {
        if (!sameFiles()) throw new Error('扩展目录已有不同内容，已保留 ' + target);
        return false;
    }
    if (GLib.mkdir_with_parents(target, 0o700) !== 0)
        throw new Error('无法创建扩展目录 ' + target);
    try {
        for (const name of files)
            GLib.file_set_contents(target + '/' + name, read(source + '/' + name));
    } catch (error) {
        removeFiles();
        throw error;
    }
    return true;
}

function removeFiles() {
    for (const name of files) GLib.unlink(target + '/' + name);
    GLib.rmdir(target);
}

function main() {
    let saved = exists(snapshot) ? JSON.parse(read(snapshot)) : null;
    // Older releases saved only the enabled state of the remote extension.
    if (saved && !saved.uuid && typeof saved.before === 'boolean' && typeof saved.applied === 'boolean') {
        saved = {uuid: legacy, before: [saved.before, !saved.before],
            applied: [saved.applied, !saved.applied]};
    }
    if (saved && (![local, legacy].includes(saved.uuid) ||
        ![saved.before, saved.applied].every(v => Array.isArray(v) && v.length === 2 &&
            v.every(b => typeof b === 'boolean'))))
        throw new Error('扩展状态记录无效，未修改设置。');
    const uuid = saved?.uuid ?? (info(legacy).state === 1 ? legacy : local);
    const current = flags(uuid);
    // A user may have disabled the extension directly in GNOME, even after
    // an earlier restore. Only an explicit "quiet on" overrides this choice.
    if (action === 'status' || (action === 'defaults' &&
        (saved || current[1] || (uuid === local && exists(target) && !current[0]))))
        return status(uuid);
    if (action === 'restore') {
        if (!saved) return;
        if (equal(current, saved.applied)) {
            setFlags(uuid, saved.before, saved.original);
            if (uuid === local && saved.created && !saved.before[0] && sameFiles()) removeFiles();
        } else {
            print('保留后来手动变更的扩展状态。');
        }
        Gio.File.new_for_path(snapshot).delete(null);
        return;
    }
    if (!['defaults', 'on', 'off'].includes(action)) throw new Error('请指定 on、off 或 restore。');
    const enable = action !== 'off';
    const applied = [enable, !enable];
    const original = saved?.original ?? keys.map(key => ({
        index: shell.get_strv(key).indexOf(uuid),
        inherited: shell.get_user_value(key) === null,
    }));
    let created = false;
    if (enable && uuid === local) {
        const [, output] = GLib.spawn_command_line_sync('gnome-shell --version');
        const version = new TextDecoder().decode(output).match(/\d+/)?.[0];
        if (!JSON.parse(read(source + '/metadata.json'))['shell-version'].includes(version))
            throw new Error('暂不支持 GNOME ' + version + '，已跳过。');
        created = installFiles();
    }
    try {
        setFlags(uuid, applied);
        GLib.file_set_contents(snapshot, JSON.stringify({uuid, before: saved?.before ?? current, original,
            applied, created: created || saved?.created || false}) + '\n');
    } catch (error) {
        if (created) removeFiles();
        shell.revert();
        setFlags(uuid, current, original);
        throw error;
    }
    status(uuid);
}

try {
    main();
} catch (error) {
    printerr('截图静音与去白闪：' + error.message);
    System.exit(1);
}
