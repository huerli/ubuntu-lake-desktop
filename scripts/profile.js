// Every write is preceded by a persistent record of the exact user value.
// An absent user value is reset on restore so future distribution defaults apply.
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import Gtk from 'gi://Gtk?version=4.0';

const [action, snap, ...groups] = ARGV;
const root = Gio.File.new_for_uri(import.meta.url).get_parent().get_parent().get_path();
const shell = 'org.gnome.shell';
const dock = shell + '.extensions.dash-to-dock';
const media = 'org.gnome.settings-daemon.plugins.media-keys';
const app = 'local.raccoon.LakeMenu.desktop';
const superId = 'lake-super@ubuntu-lake.local';
const path = snap + '/settings.json';
const read = name => new TextDecoder().decode(GLib.file_get_contents(name)[1]);
const exists = name => GLib.file_test(name, GLib.FileTest.EXISTS);
const records = exists(path) ? JSON.parse(read(path)) : [];
const equal = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const save = () => GLib.file_set_contents(path, JSON.stringify(records, null, 2));
const source = Gio.SettingsSchemaSource.get_default();

function get(id, key, quiet = false) {
    const schema = source.lookup(id, true);
    if (!schema?.has_key(key)) {
        if (!quiet) print('当前桌面未提供，跳过 ' + id + ' ' + key);
        return null;
    }
    return new Gio.Settings({settings_schema: schema});
}
const readKey = (id, key) => get(id, key, true)?.get_value(key).deepUnpack();
function apply(id, key, value, member = null) {
    const group = get(id, key);
    if (!group || exists(snap + '/' + id + '.' + key + '.applied')) return;
    const current = group.get_value(key).deepUnpack();
    const previous = records.find(row => row.id === id && row.key === key && row.member === member);
    if (previous) {
        if (!equal(current, previous.after) && !member) print('保留手动调整 ' + key);
        return;
    }
    if (member) {
        if (current.includes(member) === value) value = current;
        else value = value ? [...current, member] : current.filter(item => item !== member);
    }
    let variant;
    try {
        variant = new GLib.Variant(group.get_value(key).get_type_string(), value);
    } catch {
        print('当前版本的设置类型不同，跳过 ' + id + ' ' + key);
        return;
    }
    if (!group.is_writable(key) || !group.settings_schema.get_key(key).range_check(variant)) {
        print('不可写或当前版本不支持该值，跳过 ' + id + ' ' + key);
        return;
    }
    const before = group.get_user_value(key)?.deepUnpack() ?? null;
    records.push({id, key, before, initial: current, after: value, member});
    save();
    if (!equal(current, value) && !group.set_value(key, variant))
        throw new Error('写入失败 ' + id + ' ' + key);
    Gio.Settings.sync();
}
function restore() {
    let pending = false;
    for (const row of [...records].reverse()) {
        const {id, key, initial, before, after, member} = row;
        if (equal(initial, after)) continue;
        const group = get(id, key);
        if (!group || !group.is_writable(key)) {
            pending = true;
            continue;
        }
        const now = group.get_value(key).deepUnpack();
        let target = before;
        if (!equal(now, after)) {
            // Only remove entries introduced by this profile. Keep additions and reordering.
            if (member && now.includes(member) === after.includes(member)) {
                target = initial.includes(member)
                    ? [...now.slice(0, initial.indexOf(member)), member, ...now.slice(initial.indexOf(member))]
                    : now.filter(item => item !== member);
            } else if (id === media && key === 'home') {
                const added = after.filter(binding => !initial.includes(binding));
                target = now.filter(binding => !added.includes(binding));
            } else if (key === 'favorite-apps' && !initial.includes(app) && now.includes(app)) {
                target = now.filter(item => item !== app);
            } else {
                print('保留后来修改的设置 ' + id + ' ' + key);
                continue;
            }
        }
        if (target === null) group.reset(key);
        else if (!group.set_value(key, new GLib.Variant(group.get_value(key).get_type_string(), target)))
            throw new Error('还原失败 ' + key);
        Gio.Settings.sync();
    }
    if (pending) print('部分旧版设置当前不可用，快照将保留在归档中。');
}
function extension(uuid, on) {
    apply(shell, 'enabled-extensions', on, uuid);
    apply(shell, 'disabled-extensions', !on, uuid);
}
function conflicts(accel) {
    const [, key, mask] = Gtk.accelerator_parse(accel);
    const matches = value => {
        if (!value) return false;
        const [ok, code, mods] = Gtk.accelerator_parse(value);
        return ok && code === key && mask === mods;
    };
    const custom = source.lookup(media + '.custom-keybinding', true);
    if (custom?.has_key('binding')) {
        for (const path of readKey(media, 'custom-keybindings') ?? []) {
            const item = new Gio.Settings({settings_schema: custom, path});
            if (matches(item.get_string('binding'))) return 'GNOME 自定义快捷键';
        }
    }
    for (const id of [media, 'org.gnome.desktop.wm.keybindings', shell + '.keybindings',
        'org.gnome.mutter.keybindings', 'org.gnome.mutter.wayland.keybindings', dock]) {
        const schema = source.lookup(id, true);
        if (!schema) continue;
        const settings = new Gio.Settings({settings_schema: schema});
        for (const name of schema.list_keys()) {
            if (id === media && name === 'home') continue;
            const v = settings.get_value(name);
            if (v.get_type_string() === 'as' && v.deepUnpack().some(matches)) return id + ' ' + name;
        }
    }
    return null;
}
function shortcuts() {
    const current = readKey(media, 'home');
    if (!current) return print('缺少 GNOME 主文件夹快捷键设置');
    if (records.some(r => r.id === media && r.key === 'home')) return;
    const next = current.filter(Boolean);
    for (const key of ['<Super>e', '<Control><Alt>e']) {
        const [, code, mods] = Gtk.accelerator_parse(key);
        if (next.some(value => {
            const [ok, c, m] = Gtk.accelerator_parse(value);
            return ok && code === c && mods === m;
        })) continue;
        const owner = conflicts(key);
        if (owner) { printerr(key + ' 已由 ' + owner + ' 使用，保留原绑定。'); continue; }
        next.push(key);
    }
    if (next.length) apply(media, 'home', next);
}
function appearance() {
    const iface = 'org.gnome.desktop.interface';
    const bg = 'org.gnome.desktop.background';
    const dark = readKey(iface, 'color-scheme') === 'prefer-dark';
    apply(iface, 'accent-color', 'purple');
    const theme = dark ? 'Yaru-purple-dark' : 'Yaru-purple';
    if (exists('/usr/share/themes/' + theme)) apply(iface, 'gtk-theme', theme);
    if (exists('/usr/share/icons/Yaru-purple')) apply(iface, 'icon-theme', 'Yaru-purple');
    const wall = name => GLib.filename_to_uri(root + '/wallpapers/Lake-' + name + '.png', null);
    apply(bg, 'picture-uri', wall('Dawn'));
    apply(bg, 'picture-uri-dark', wall('Night'));
    apply(bg, 'picture-options', 'zoom');
}
function styleDock() {
    if (!get(dock, 'dock-position')) return;
    if (exists('/usr/share/gnome-shell/extensions/ubuntu-dock@ubuntu.com/metadata.json') &&
        !(readKey(shell, 'enabled-extensions') ?? []).includes('dash-to-dock@micxgx.gmail.com'))
        extension('ubuntu-dock@ubuntu.com', true);
    const favorites = readKey(shell, 'favorite-apps');
    if (favorites) apply(shell, 'favorite-apps', favorites.includes(app) ? favorites : [app, ...favorites]);
    for (const [key, value] of Object.entries({
        'dock-position': 'BOTTOM', 'extend-height': false, 'custom-theme-shrink': false,
        'custom-background-color': true, 'background-color': '#302D4D',
        'transparency-mode': 'FIXED', 'background-opacity': 0.76,
        'custom-theme-customize-running-dots': true, 'custom-theme-running-dots-color': '#FFBC80',
        'show-show-apps-button': false,
    })) apply(dock, key, value);
}
function winKey() {
    if (readKey(shell, 'disable-user-extensions')) {
        printerr('用户扩展已全局停用，保留此设置，未接管 Win。');
        return;
    }
    for (const id of ['arcmenu@arcmenu.com', 'super-key@tommimon.github.com']) {
        if (readKey(shell, 'enabled-extensions')?.includes(id)) extension(id, false);
    }
    // Allow the previous provider to release its overlay handler and settings.
    GLib.usleep(350000);
    const overlay = readKey('org.gnome.mutter', 'overlay-key');
    if (overlay !== undefined && !exists(GLib.get_user_state_dir() + '/ubuntu-lake-desktop/bridge-active'))
        apply('org.gnome.mutter', 'overlay-key', 'Super_L');
    extension(superId, true);
}
if (action === 'restore') restore();
else {
    if (groups.includes('appearance')) appearance();
    if (groups.includes('dock')) styleDock();
    if (groups.includes('shortcuts')) shortcuts();
    if (groups.includes('super')) winKey();
}
