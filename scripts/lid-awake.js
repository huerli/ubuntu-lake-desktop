import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import GLibUnix from 'gi://GLibUnix';
import System from 'system';

const loginName = 'org.freedesktop.login1';
const loginPath = '/org/freedesktop/login1';
const loginInterface = loginName + '.Manager';
const upowerName = 'org.freedesktop.UPower';
const sessionName = 'org.gnome.SessionManager';
const timeout = 3000;
const flags = Gio.DBusCallFlags.NO_AUTO_START;
const loop = new GLib.MainLoop(null, false);

function proxy(bus, name, path, iface = name) {
    return Gio.DBusProxy.new_for_bus_sync(bus, Gio.DBusProxyFlags.DO_NOT_AUTO_START |
        Gio.DBusProxyFlags.GET_INVALIDATED_PROPERTIES, null, name, path, iface, null);
}

function property(proxy, key) {
    return proxy.get_cached_property(key)?.unpack();
}

function takeInhibitor(login, what, why) {
    const [result, handles] = login.call_with_unix_fd_list_sync('Inhibit',
        new GLib.Variant('(ssss)', [what, 'Lid Awake', why, 'block']),
        flags, timeout, null, null);
    const fds = handles?.steal_fds() ?? [];
    if (fds.length === 1 && result.deepUnpack()[0] === 0)
        return fds[0];
    for (const fd of fds) GLib.close(fd);
    throw new Error('logind did not return an inhibitor FD for ' + what);
}

function notify(message) {
    const path = GLib.getenv('NOTIFY_SOCKET');
    if (!path) return;
    const address = path.startsWith('@')
        ? Gio.UnixSocketAddress.new_with_type(path.slice(1), Gio.UnixSocketAddressType.ABSTRACT)
        : Gio.UnixSocketAddress.new(path);
    const socket = Gio.Socket.new(Gio.SocketFamily.UNIX, Gio.SocketType.DATAGRAM,
        Gio.SocketProtocol.DEFAULT);
    try {
        socket.send_to(address, new TextEncoder().encode(message), null);
    } finally {
        socket.close();
    }
}

const login = proxy(Gio.BusType.SYSTEM, loginName, loginPath, loginInterface);
const upower = proxy(Gio.BusType.SYSTEM, upowerName, '/org/freedesktop/UPower');
const session = proxy(Gio.BusType.SESSION, sessionName, '/org/gnome/SessionManager');
const sessionOwner = session.get_name_owner();
if (!login.get_name_owner() || !sessionOwner)
    throw new Error('Waiting for logind and the GNOME session');

function lidFromUPower() {
    return property(upower, 'LidIsPresent') === true ? property(upower, 'LidIsClosed') : undefined;
}

function isClosed() {
    const observed = lidFromUPower();
    if (typeof observed === 'boolean')
        return observed;
    // systemd 255 does not emit property changes for LidClosed.
    const reply = Gio.DBus.system.call_sync(loginName, loginPath, 'org.freedesktop.DBus.Properties',
        'Get', new GLib.Variant('(ss)', [loginInterface, 'LidClosed']),
        new GLib.VariantType('(v)'), flags, timeout, null);
    return reply.get_child_value(0).get_variant().get_boolean();
}

function sessionCall(method, args) {
    // A cookie belongs to this particular session manager's D-Bus connection.
    return Gio.DBus.session.call_sync(sessionOwner, '/org/gnome/SessionManager', sessionName,
        method, args, null, flags, timeout, null);
}

let lidFd = null;
let idleFd = null;
let cookie = null;
let exitCode = 0;

function releaseIdle() {
    if (idleFd !== null) {
        GLib.close(idleFd);
        idleFd = null;
    }
    if (cookie !== null) {
        const previous = cookie;
        cookie = null;
        if (session.get_name_owner() === sessionOwner)
            sessionCall('Uninhibit', new GLib.Variant('(u)', [previous]));
    }
}

function update(closed) {
    if (closed && cookie === null) {
        // A system-wide IdleAction=lock can still lock independently of GNOME.
        if (property(login, 'IdleAction') !== 'lock')
            idleFd = takeInhibitor(login, 'idle', 'Keep running with lid closed');
        // Flag 4 covers GNOME idle suspend and hibernate. The screen can still lock.
        [cookie] = sessionCall('Inhibit', new GLib.Variant('(susu)',
            ['Lid Awake', 0, 'Keep running with lid closed', 4])).deepUnpack();
    } else if (!closed && cookie !== null) {
        releaseIdle();
    }
}

function refresh() {
    try {
        update(isClosed());
    } catch (error) {
        printerr(error.message);
        exitCode = 1;
        loop.quit();
    }
}

function watchProperties(proxy, keys, callback) {
    proxy.connect('g-properties-changed', (_proxy, changed, invalidated) => {
        if (keys.some(key => changed.lookup_value(key, null) !== null || invalidated.includes(key)))
            callback();
    });
}

let fallback = 0;
function watchLidSource() {
    if (typeof lidFromUPower() === 'boolean') {
        if (fallback) GLib.Source.remove(fallback);
        fallback = 0;
    } else if (!fallback) {
        fallback = GLib.timeout_add_seconds(GLib.PRIORITY_DEFAULT, 1, () => {
            refresh();
            return GLib.SOURCE_CONTINUE;
        });
    }
}

function powerChanged() {
    watchLidSource();
    refresh();
}

try {
    lidFd = takeInhibitor(login, 'handle-lid-switch', 'Keep running on AC and battery');
    update(isClosed());
    for (const busProxy of [login, session])
        busProxy.connect('notify::g-name-owner', () => {
            exitCode = 1;
            loop.quit();
        });
    watchProperties(login, ['LidClosed'], refresh);
    watchProperties(upower, ['LidIsClosed', 'LidIsPresent'], powerChanged);
    upower.connect('notify::g-name-owner', powerChanged);
    watchLidSource();
    const term = GLibUnix.signal_add_full(GLib.PRIORITY_DEFAULT, 15, () => {
        loop.quit();
        return GLib.SOURCE_CONTINUE;
    });
    notify('READY=1');
    loop.run();
    if (fallback) GLib.Source.remove(fallback);
    GLib.Source.remove(term);
} finally {
    try {
        releaseIdle();
    } finally {
        if (lidFd !== null) GLib.close(lidFd);
    }
}
System.exit(exitCode);
