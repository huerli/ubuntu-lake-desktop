import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import GObject from 'gi://GObject';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import {Extension} from 'resource:///org/gnome/shell/extensions/extension.js';

export default class LakeSuper extends Extension {
    enable() {
        const display = global.display;
        this._original = GObject.signal_handler_find(display, {signalId: 'overlay-key'});
        if (!this._original)
            throw new Error('Missing GNOME overlay-key handler');
        this._handler = display.connect('overlay-key', () => {
            if (Main.sessionMode.isLocked || Main.sessionMode.isGreeter)
                return;
            if (Main.overview.visible) {
                Main.overview.hide();
                return;
            }
            const desktop = Gio.DesktopAppInfo.new('local.raccoon.LakeMenu.desktop');
            if (desktop)
                desktop.launch([], global.create_app_launch_context(0, -1));
            else
                GLib.spawn_async(null, ['lake-launchpad'], null, GLib.SpawnFlags.SEARCH_PATH, null);
        });
        GObject.signal_handler_block(display, this._original);
        // Recover only the temporary X11 first-login override after a session exit.
        const path = GLib.build_filenamev([GLib.get_user_state_dir(), 'ubuntu-lake-desktop', 'bridge-active']);
        const marker = Gio.File.new_for_path(path);
        if (marker.query_exists(null)) {
            const settings = new Gio.Settings({schema_id: 'org.gnome.mutter'});
            if (settings.settings_schema.has_key('overlay-key') && !settings.get_string('overlay-key'))
                settings.set_string('overlay-key', 'Super_L');
            marker.delete(null);
        }
    }

    disable() {
        if (this._handler) {
            global.display.disconnect(this._handler);
            if (GObject.signal_handler_is_connected(global.display, this._original))
                GObject.signal_handler_unblock(global.display, this._original);
        }
        this._original = this._handler = 0;
    }
}
