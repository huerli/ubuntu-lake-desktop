// Keep the lid switch separate from ordinary sleep and screen lock actions.
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import System from 'system';

const loop = new GLib.MainLoop(null, false);
const login = Gio.DBusProxy.new_for_bus_sync(Gio.BusType.SYSTEM,
    Gio.DBusProxyFlags.DO_NOT_AUTO_START, null, 'org.freedesktop.login1',
    '/org/freedesktop/login1', 'org.freedesktop.login1.Manager', null);
const session = Gio.DBusProxy.new_for_bus_sync(Gio.BusType.SESSION,
    Gio.DBusProxyFlags.DO_NOT_AUTO_START, null, 'org.gnome.SessionManager',
    '/org/gnome/SessionManager', 'org.gnome.SessionManager', null);
if (!login.get_name_owner() || !session.get_name_owner())
    throw new Error('Waiting for logind and the GNOME session');

const title = 'Lid Awake';
const why = 'Keep running with lid closed';
const flags = Gio.DBusCallFlags.NONE;
const timeout = 5000;
// The inhibitor is tied to the FD, released automatically when the process exits.
const [, handles] = login.call_with_unix_fd_list_sync('Inhibit',
    new GLib.Variant('(ssss)', ['handle-lid-switch', title, why, 'block']),
    flags, timeout, null, null);
if (handles?.get_length() !== 1) throw new Error('Missing lid inhibitor FD');

// GNOME can also suspend after an idle timeout. Inhibit only suspend (flag 4)
// while closed. Don't change either timeout, the idle flag or screen locking.
let cookie = null;
function update() {
    const closed = login.get_cached_property('LidClosed')?.unpack();
    if (typeof closed !== 'boolean') throw new Error('Lid state unavailable');
    if (closed && cookie === null) {
        const args = new GLib.Variant('(susu)', [title, 0, why, 4]);
        [cookie] = session.call_sync('Inhibit', args, flags, timeout, null).deepUnpack();
    } else if (!closed && cookie !== null) {
        session.call_sync('Uninhibit', new GLib.Variant('(u)', [cookie]), flags, timeout, null);
        cookie = null;
    }
}

// On a bus owner change, restart under systemd to acquire fresh inhibitors.
for (const proxy of [login, session])
    proxy.connect('notify::g-name-owner', () => loop.quit());
login.connect('g-properties-changed', () => {
    try {
        update();
    } catch (error) {
        printerr(error.message);
        loop.quit();
    }
});
update();
loop.run();
for (const fd of handles.steal_fds()) GLib.close(fd);
System.exit(1);
