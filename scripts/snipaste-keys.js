// GNOME media-keys uses a list of relocatable GSettings objects. Only own our two paths.
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import Gtk from 'gi://Gtk?version=4.0';
import System from 'system';

const [mode, launcher] = ARGV;
if (!['check', 'install', 'remove', 'status'].includes(mode) || !launcher)
    throw new Error('Missing operation or launcher');
const schema = 'org.gnome.settings-daemon.plugins.media-keys';
const field = 'custom-keybindings';
const schemas = Gio.SettingsSchemaSource.get_default();
const customSchema = schemas.lookup(schema + '.custom-keybinding', true);
if (!schemas.lookup(schema, true)?.has_key(field) ||
    !['name', 'command', 'binding'].every(key => customSchema?.has_key(key))) {
    print('GNOME 未提供自定义快捷键，已跳过 Snipaste 按键配置。');
    System.exit(0);
}
const media = new Gio.Settings({schema_id: schema});
const paths = media.get_strv(field);
const inherited = GLib.path_get_dirname(launcher) + '/.keys-inherited';
const base = '/org/gnome/settings-daemon/plugins/media-keys/custom-keybindings/';
const custom = path => new Gio.Settings({schema_id: schema + '.custom-keybinding', path});
const entries = [
    ['snip', 'Snipaste 截图', '<Control><Alt>a'],
    ['paste', 'Snipaste 贴图', '<Control><Alt>s'],
].map(([action, label, key]) => {
    const path = base + 'ubuntu-lake-snipaste-' + action + '/';
    const command = GLib.shell_quote(launcher) + ' ' + action;
    return {path, label, key, command, item: custom(path)};
});

function matches(value, key) {
    if (!value) return false;
    const [ok, sym, mods] = Gtk.accelerator_parse(value);
    const [, target, mask] = Gtk.accelerator_parse(key);
    return ok && sym === target && mods === mask;
}

function checkAvailable(key, ownPath) {
    for (const path of paths) {
        if (path === ownPath) continue;
        const item = custom(path);
        if (matches(item.get_string('binding'), key))
            throw new Error(key + ' 已被自定义快捷键占用：' + (item.get_string('name') || path));
    }
    for (const id of [schema, 'org.gnome.desktop.wm.keybindings', 'org.gnome.shell.keybindings',
                       'org.gnome.mutter.keybindings', 'org.gnome.mutter.wayland.keybindings']) {
        const source = Gio.SettingsSchemaSource.get_default().lookup(id, true);
        if (!source) continue;
        const group = new Gio.Settings({settings_schema: source});
        for (const name of source.list_keys()) {
            const value = group.get_value(name);
            if (value.get_type_string() === 'as' && value.deepUnpack().some(v => matches(v, key)))
                throw new Error(key + ' 已被 ' + id + ' ' + name + ' 占用');
        }
    }
}

function status() {
    for (const {label, path, item, command} of entries) {
        const binding = item.get_string('binding');
        if (!paths.includes(path)) print(label + '  未添加');
        else if (item.get_string('command') !== command) print(label + '  已改用其他命令');
        else {
            print(label + '  ' + (binding || '已禁用'));
            if (!binding) continue;
            try {
                checkAvailable(binding, path);
            } catch (error) {
                printerr('快捷键冲突：' + error.message);
            }
        }
    }
}

function remove() {
    const owned = entries.filter(e => e.item.get_string('command') === e.command);
    const keep = paths.filter(p => !owned.some(e => e.path === p));
    const defaults = media.get_default_value(field).deepUnpack();
    if (keep.length !== paths.length) {
        if (!media.is_writable(field)) throw new Error('系统锁定了自定义快捷键设置');
        if (GLib.file_test(inherited, GLib.FileTest.EXISTS) &&
            keep.length === defaults.length && keep.every((v, i) => defaults[i] === v))
            media.reset(field);
        else if (!media.set_strv(field, keep))
            throw new Error('无法更新自定义快捷键列表');
    }
    for (const {item, label, key} of owned) {
        // An unlisted relocatable binding cannot fire. Keep the user's edits
        // at our own path so a later install can re-check and reuse them.
        if (item.get_string('binding') !== key || item.get_string('name') !== label) {
            print(label + ' 已撤下，保留自定义设置供下次安装使用。');
            continue;
        }
        for (const name of ['name', 'binding', 'command']) item.reset(name);
    }
}

function install() {
    if (!media.is_writable(field)) throw new Error('系统锁定了自定义快捷键设置');
    const fresh = [];
    const bindings = [];
    for (const entry of entries) {
        const {path, label, key, item, command} = entry;
        if (paths.includes(path)) throw new Error(label + ' 对应的路径已在使用，请检查自定义快捷键。');
        let binding = key;
        if (item.get_string('command') === command) {
            binding = item.get_string('binding'); // A saved empty string means disabled.
        } else {
            if (['name', 'binding', 'command'].some(k => !item.is_writable(k) || item.get_user_value(k)))
                throw new Error(label + ' 的配置路径不可写或已有设置');
            fresh.push(entry);
        }
        if (!binding) continue;
        checkAvailable(binding);
        if (bindings.some(v => matches(v, binding)))
            throw new Error('截图和贴图使用了相同的快捷键 ' + binding);
        bindings.push(binding);
    }
    if (mode === 'check') return;
    if (media.get_user_value(field) === null) GLib.file_set_contents(inherited, '');
    for (const {label, key, item, command} of fresh) {
        item.delay();
        item.set_string('name', label);
        item.set_string('command', command);
        item.set_string('binding', key);
        item.apply();
    }
    if (!media.set_strv(field, [...paths, ...entries.map(e => e.path)]))
        throw new Error('无法添加快捷键');
}

try {
    if (mode === 'status') status();
    else if (mode === 'remove') remove();
    else install();
    Gio.Settings.sync();
} catch (error) {
    printerr('Snipaste 快捷键：' + error.message);
    System.exit(1);
}
