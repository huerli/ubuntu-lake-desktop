// GNOME media-keys uses a list of relocatable GSettings objects. Only own our two paths.
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import Gtk from 'gi://Gtk?version=4.0';

const [mode, launcher] = ARGV;
if (!['check', 'install', 'remove', 'status'].includes(mode) || !launcher)
    throw new Error('Missing operation or launcher');
const schema = 'org.gnome.settings-daemon.plugins.media-keys';
const media = new Gio.Settings({schema_id: schema});
const field = 'custom-keybindings';
const paths = media.get_strv(field);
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

function checkAvailable(key) {
    for (const path of paths) {
        if (matches(custom(path).get_string('binding'), key))
            throw new Error(key + ' 已被其他自定义快捷键占用');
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

if (mode === 'status') {
    for (const {label, path, item} of entries)
        print(label + '  ' + (paths.includes(path) ? item.get_string('binding') || '已禁用' : '未添加'));
} else if (mode === 'remove') {
    const owned = entries.filter(e => e.item.get_string('command') === e.command);
    const keep = paths.filter(p => !owned.some(e => p === e.path));
    if (keep.length !== paths.length && !media.set_strv(field, keep))
        throw new Error('无法更新自定义快捷键列表');
    for (const {item} of owned)
        for (const name of ['name', 'binding', 'command']) item.reset(name);
} else {
    if (!media.is_writable(field)) throw new Error('系统锁定了自定义快捷键设置');
    const additions = [];
    for (const entry of entries) {
        const {path, label, key, item, command} = entry;
        if (paths.includes(path)) {
            if (item.get_string('command') !== command)
                throw new Error(label + ' 对应的路径已用于其他命令');
            continue; // Preserve manual edits, including a disabled shortcut.
        }
        if (['name', 'binding', 'command'].some(k => !item.is_writable(k) || item.get_user_value(k)))
            throw new Error(label + ' 的配置路径不可写或已有设置');
        checkAvailable(key);
        additions.push(entry);
    }
    if (mode === 'install' && additions.length) {
        for (const {label, key, item, command} of additions) {
            item.delay();
            item.set_string('name', label);
            item.set_string('command', command);
            item.set_string('binding', key);
            item.apply();
        }
        if (!media.set_strv(field, [...paths, ...additions.map(e => e.path)]))
            throw new Error('无法添加快捷键');
    }
}
Gio.Settings.sync();
