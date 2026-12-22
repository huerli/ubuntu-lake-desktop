// One X11 session only. GNOME discovers newly installed local extensions at login.
// Observe modifier transitions and cancel a pending tap on any intervening input.
// Never grab a key, read character data or replace GNOME's keyboard shortcuts.
#include <X11/XKBlib.h>
#include <X11/keysym.h>
#include <X11/extensions/XInput2.h>
#include <gio/gio.h>
#include <glib-unix.h>
#include <stdio.h>

static Display *display;
static int base, xi;
static GMainLoop *loop;
static char *command;
static KeyCode super;
static Time start;
static gboolean armed;

static void arm(gboolean pending) {
    if (armed == pending) return;
    unsigned char bits[XIMaskLen(XI_LASTEVENT)] = {0};
    if (pending) {
        XISetMask(bits, XI_RawKeyPress);
        XISetMask(bits, XI_RawButtonPress);
    }
    XIEventMask event = {XIAllMasterDevices, sizeof(bits), bits};
    XISelectEvents(display, DefaultRootWindow(display), &event, 1);
    XFlush(display);
    armed = pending;
}

static gboolean unlocked(void) {
    g_autoptr(GDBusConnection) bus = g_bus_get_sync(G_BUS_TYPE_SESSION, NULL, NULL);
    if (!bus) return FALSE;
    g_autoptr(GVariant) reply = g_dbus_connection_call_sync(bus, "org.gnome.ScreenSaver",
        "/org/gnome/ScreenSaver", "org.gnome.ScreenSaver", "GetActive", NULL,
        G_VARIANT_TYPE("(b)"), G_DBUS_CALL_FLAGS_NONE, 500, NULL, NULL);
    gboolean locked = TRUE;
    if (reply) g_variant_get(reply, "(b)", &locked);
    return !locked;
}

static gboolean events(int fd, GIOCondition status, gpointer data) {
    (void)fd; (void)data;
    if (status & (G_IO_ERR | G_IO_HUP)) {
        g_main_loop_quit(loop);
        return G_SOURCE_REMOVE;
    }
    while (XPending(display)) {
        XkbEvent event;
        XNextEvent(display, &event.core);
        if (event.type == GenericEvent && event.core.xcookie.extension == xi) {
            // Only the occurrence matters. Ignore the event's detail/payload.
            arm(FALSE);
            if (XGetEventData(display, &event.core.xcookie))
                XFreeEventData(display, &event.core.xcookie);
            continue;
        }
        if (event.type != base || event.any.xkb_type != XkbStateNotify) continue;
        XkbStateNotifyEvent *e = &event.state;
        if (e->keycode != super) {
            arm(FALSE);
        } else if (e->event_type == KeyPress && !e->ptr_buttons &&
                   (e->mods & ~(LockMask | Mod2Mask)) == Mod4Mask) {
            start = e->time;
            arm(TRUE);
        } else {
            gboolean tap = armed && e->event_type == KeyRelease &&
                (guint32)(e->time - start) < 750 && !e->ptr_buttons;
            arm(FALSE);
            if (tap && unlocked()) {
                char *args[] = {command, NULL};
                g_spawn_async(NULL, args, NULL, G_SPAWN_DEFAULT, NULL, NULL, NULL, NULL);
            }
        }
    }
    return G_SOURCE_CONTINUE;
}

static gboolean stop(gpointer data) {
    (void)data;
    g_main_loop_quit(loop);
    return G_SOURCE_REMOVE;
}

static void changed(GSettings *settings, const char *key, gpointer data) {
    (void)data;
    g_autofree char *current = g_settings_get_string(settings, key);
    if (*current) g_main_loop_quit(loop);
}

int main(int argc, char **argv) {
    if (argc != 2 || g_strcmp0(g_getenv("XDG_SESSION_TYPE"), "x11")) return 2;
    command = argv[1];
    if (!g_file_test(command, G_FILE_TEST_IS_EXECUTABLE)) return 1;
    display = XOpenDisplay(NULL);
    int op, err, major = XkbMajorVersion, minor = XkbMinorVersion;
    if (!display || !XkbQueryExtension(display, &op, &base, &err, &major, &minor) ||
        !XQueryExtension(display, "XInputExtension", &xi, &op, &err)) return 1;
    major = 2; minor = 1;
    if (XIQueryVersion(display, &major, &minor) != Success ||
        !XkbSelectEventDetails(display, XkbUseCoreKbd, XkbStateNotify,
            XkbModifierStateMask, XkbModifierStateMask)) return 1;
    super = XKeysymToKeycode(display, XK_Super_L);
    if (!super) return 1;
    XFlush(display);
    g_autoptr(GSettingsSchema) schema = g_settings_schema_source_lookup(
        g_settings_schema_source_get_default(), "org.gnome.mutter", TRUE);
    if (!schema || !g_settings_schema_has_key(schema, "overlay-key")) return 1;
    g_autoptr(GSettings) mutter = g_settings_new_full(schema, NULL, NULL);
    g_autoptr(GVariant) original = g_settings_get_user_value(mutter, "overlay-key");
    g_autofree char *marker = g_build_filename(g_get_user_state_dir(), "ubuntu-lake-desktop", "bridge-active", NULL);
    if (!g_file_set_contents(marker, "x11\n", -1, NULL) ||
        !g_settings_set_string(mutter, "overlay-key", "")) return 1;
    g_settings_sync();
    loop = g_main_loop_new(NULL, FALSE);
    g_signal_connect(mutter, "changed::overlay-key", G_CALLBACK(changed), NULL);
    g_unix_signal_add(SIGTERM, stop, NULL);
    g_unix_signal_add(SIGINT, stop, NULL);
    g_unix_fd_add(ConnectionNumber(display), G_IO_IN | G_IO_ERR | G_IO_HUP, events, NULL);
    g_main_loop_run(loop);
    g_autofree char *current = g_settings_get_string(mutter, "overlay-key");
    if (!*current) {
        if (original) g_settings_set_value(mutter, "overlay-key", original);
        else g_settings_reset(mutter, "overlay-key");
        g_settings_sync();
    }
    g_autofree char *restored = g_settings_get_string(mutter, "overlay-key");
    if (*restored) unlink(marker);
    g_main_loop_unref(loop);
    XCloseDisplay(display);
    return 0;
}
