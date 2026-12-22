// GNOME's non-interactive screenshot portal uses one flag for sound and flash.
// Leave the native screenshot UI, portal permissions and global audio settings alone.
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import System from 'system';

const [action, root] = ARGV;
const uuid = 'disable-flash@dev.gafert.org';
const service = 'org.gnome.Shell.Extensions';
const snapshot = GLib.build_filenamev([root, 'quiet.json']);
const active = 1; // GNOME Shell ExtensionState.ACTIVE

function call(method, timeout = 4000) {
    const result = Gio.DBus.session.call_sync(service, '/org/gnome/Shell/Extensions',
        service, method, new GLib.Variant('(s)', [uuid]), null,
        Gio.DBusCallFlags.NONE, timeout, null);
    return result.deepUnpack()[0];
}

function info() {
    const data = call('GetExtensionInfo');
    if (!data.uuid) return null;
    return {
        enabled: data.enabled?.unpack() ?? data.state.unpack() === active,
        state: data.state.unpack(),
        error: data.error?.unpack(),
    };
}

function status(ext) {
    if (!ext) print('截图静音与去白闪：扩展未安装');
    else if (ext.state === active) print('截图静音与去白闪：已生效');
    else if (!ext.enabled) print('截图静音与去白闪：已停用');
    else print('截图静音与去白闪：未生效，' + (ext.error || '请检查 GNOME 扩展设置'));
}

function apply(ext, enable) {
    if (!ext && !enable) return null;
    if (enable && new Gio.Settings({schema_id: 'org.gnome.shell'}).get_boolean('disable-user-extensions'))
        throw new Error('GNOME 已全局禁用用户扩展，请在“扩展”中检查。');
    let issue;
    if (!ext) {
        if (GLib.file_test(GLib.build_filenamev([GLib.get_user_data_dir(),
            'gnome-shell', 'extensions', uuid]), GLib.FileTest.EXISTS))
            throw new Error('扩展文件已存在但 GNOME 尚未加载，请重新登录后重试。');
        print('请在 GNOME 安装提示中确认 Disable Screenshot Flash and Sound。');
        let result;
        try {
            result = call('InstallRemoteExtension', 120000);
        } catch (error) {
            // The extensions service may disconnect just after successful installation.
            issue = error.message;
        }
        if (result === 'cancelled') throw new Error('已取消扩展安装。');
    } else if (ext.enabled !== enable) {
        if (!call(enable ? 'EnableExtension' : 'DisableExtension'))
            throw new Error('GNOME 拒绝切换扩展。');
    }
    // Confirm the actual Shell state, including after a lost D-Bus reply.
    for (let i = 0; i < 16; i++) {
        let current;
        try {
            current = info();
        } catch (error) {
            // A lost bus owner may take a moment to reappear.
            if (i >= 2) throw error;
            GLib.usleep(150000);
            continue;
        }
        if (current && current.enabled === enable && (current.state === active) === enable)
            return current;
        if (current?.error && enable) throw new Error(current.error);
        GLib.usleep(150000);
    }
    throw new Error(issue || '扩展未达到预期状态，请检查 GNOME 扩展设置。');
}

function readSnapshot() {
    if (!GLib.file_test(snapshot, GLib.FileTest.EXISTS)) return null;
    const [, contents] = GLib.file_get_contents(snapshot);
    const saved = JSON.parse(new TextDecoder().decode(contents));
    if (typeof saved.before !== 'boolean' || typeof saved.applied !== 'boolean')
        throw new Error('扩展状态记录无效，未修改设置。');
    return saved;
}

function main() {
    if (action === 'status') return status(info());
    const saved = readSnapshot();
    if (action === 'restore') {
        if (!saved) {
            print('没有需要还原的截图反馈设置。');
            return;
        }
        if (saved.before !== saved.applied) {
            const ext = info();
            if (ext && ext.enabled === saved.applied)
                status(apply(ext, saved.before));
            else
                print('保留后来手动变更的扩展状态。');
        }
        Gio.File.new_for_path(snapshot).delete(null);
        return;
    }
    const ext = info();
    if (action === 'defaults' && saved) return status(ext);
    if (!['defaults', 'on', 'off'].includes(action))
        throw new Error('请指定 on、off 或 restore。');
    const enable = action !== 'off';
    const before = saved?.before ?? ext?.enabled ?? false;
    const current = apply(ext, enable);
    GLib.file_set_contents(snapshot, JSON.stringify({before, applied: enable}) + '\n');
    status(current);
}

try {
    main();
} catch (error) {
    printerr('截图静音与去白闪：' + error.message);
    System.exit(1);
}
