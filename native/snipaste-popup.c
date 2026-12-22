// Supplement GNOME's Snipaste binding on X11 when a popup holds the keyboard.
#include <X11/Xatom.h>
#include <X11/XKBlib.h>
#include <X11/Xlib-xcb.h>
#include <X11/Xutil.h>
#include <X11/extensions/XTest.h>
#include <gio/gio.h>
#include <poll.h>
#include <stdio.h>
#include <string.h>

#define MEDIA_KEYS "org.gnome.settings-daemon.plugins.media-keys"
#define BINDING "/org/gnome/settings-daemon/plugins/media-keys/custom-keybindings/snipaste-snip/"
#define LAKE_BINDING "/org/gnome/settings-daemon/plugins/media-keys/custom-keybindings/ubuntu-lake-snipaste-snip/"
#define MODS (ShiftMask | ControlMask | Mod1Mask | Mod3Mask | Mod4Mask | Mod5Mask)

static Display *d;
static Window root;
static Atom wm_type, wm_name, active, pid, menu_types[4];
static KeyCode a_key, print_key, esc_key;
static char *launcher, *lake;
typedef enum { NO_POPUP, MENU, SHELL, OTHER } Kind;
typedef struct { Kind kind; Window id, focus; } Popup;

static int x_error(Display *display, XErrorEvent *e) {
    // Menus can disappear between enumeration and inspection.
    if (e->error_code != BadWindow && e->error_code != BadDrawable)
        fprintf(stderr, "X error %d, request %d\n", e->error_code, e->request_code);
    (void)display;
    return 0;
}

static Window focus_window(void) {
    Window w;
    int revert;
    XGetInputFocus(d, &w, &revert);
    return w;
}

static unsigned long property(Window w, Atom key) {
    Atom type;
    int format;
    unsigned long n, left, result = 0;
    unsigned char *data = NULL;
    if (w > PointerRoot && XGetWindowProperty(d, w, key, 0, 1, False, AnyPropertyType,
            &type, &format, &n, &left, &data) == Success && format == 32 && n)
        result = *(unsigned long *)data;
    if (data) XFree(data);
    return result;
}

static gboolean is_shell(Window w) {
    XTextProperty name = {0};
    if (w <= PointerRoot || !XGetTextProperty(d, w, &name, wm_name)) return FALSE;
    gboolean found = name.value && name.format == 8 && !strcmp((char *)name.value, "gnome-shell");
    if (name.value) XFree(name.value);
    return found;
}

static gboolean is_snipper(Window w) {
    XClassHint hint = {0};
    char *title = NULL;
    if (w <= PointerRoot || !XGetClassHint(d, w, &hint)) return FALSE;
    gboolean found = !g_strcmp0(hint.res_class, "Snipaste") &&
        XFetchName(d, w, &title) && title && !strcmp(title, "Snipper - Snipaste");
    if (title) XFree(title);
    if (hint.res_name) XFree(hint.res_name);
    if (hint.res_class) XFree(hint.res_class);
    return found;
}

static gboolean visible_popup(Window w) {
    XWindowAttributes a;
    return XGetWindowAttributes(d, w, &a) && a.map_state == IsViewable &&
        a.class == InputOutput && a.override_redirect && a.width > 12 && a.height > 8;
}

static gboolean is_menu(Window w) {
    Atom type;
    int format;
    unsigned long n, left;
    unsigned char *data = NULL;
    gboolean found = FALSE;
    if (XGetWindowProperty(d, w, wm_type, 0, 12, False, XA_ATOM, &type, &format,
            &n, &left, &data) == Success && format == 32) {
        for (unsigned long i = 0; i < n; i++)
            for (size_t j = 0; j < G_N_ELEMENTS(menu_types); j++)
                if (((Atom *)data)[i] == menu_types[j]) found = TRUE;
    }
    if (data) XFree(data);
    return found;
}

static Popup find_popup(void) {
    Window focus = focus_window();
    Popup p = {NO_POPUP, None, focus};
    if (is_snipper(focus)) return p;
    if (is_shell(focus)) return (Popup){SHELL, focus, focus};
    Window r, parent, *children = NULL;
    unsigned count;
    if (!XQueryTree(d, root, &r, &parent, &children, &count)) return p;
    unsigned long owner = property(property(root, active), pid);
    // Ask the server for map states in one batch, even with many open apps.
    xcb_connection_t *conn = XGetXCBConnection(d);
    g_autofree xcb_get_window_attributes_cookie_t *cookies =
        g_new(xcb_get_window_attributes_cookie_t, count);
    for (unsigned i = 0; i < count; i++)
        cookies[i] = xcb_get_window_attributes(conn, children[i]);
    while (count) {
        Window w = children[--count];
        g_autofree xcb_get_window_attributes_reply_t *a =
            xcb_get_window_attributes_reply(conn, cookies[count], NULL);
        if (p.kind == MENU || !a || a->map_state != XCB_MAP_STATE_VIEWABLE ||
            a->_class != XCB_WINDOW_CLASS_INPUT_OUTPUT || !a->override_redirect ||
            !visible_popup(w)) continue;
        if (is_menu(w)) {
            p = (Popup){MENU, w, focus};
            continue;
        }
        // Untyped popups may still block a shortcut. Never dismiss those automatically.
        if (p.kind == NO_POPUP && owner && property(w, pid) == owner)
            p = (Popup){OTHER, w, focus};
    }
    if (children) XFree(children);
    return p;
}

// Only dispatch known launchers. Never execute arbitrary shortcut strings.
static gboolean configured(unsigned modifier, char **argv) {
    GSettingsSchemaSource *source = g_settings_schema_source_get_default();
    if (!source) return FALSE;
    g_autoptr(GSettingsSchema) media = g_settings_schema_source_lookup(source, MEDIA_KEYS, TRUE);
    g_autoptr(GSettingsSchema) custom = g_settings_schema_source_lookup(source, MEDIA_KEYS ".custom-keybinding", TRUE);
    if (!media || !custom || !g_settings_schema_has_key(media, "custom-keybindings") ||
        !g_settings_schema_has_key(custom, "binding") || !g_settings_schema_has_key(custom, "command"))
        return FALSE;
    g_autoptr(GSettings) settings = g_settings_new_full(media, NULL, NULL);
    g_auto(GStrv) paths = g_settings_get_strv(settings, "custom-keybindings");
    if (modifier != Mod1Mask && g_strv_contains((const char *const *)paths, LAKE_BINDING)) {
        g_autoptr(GSettings) item = g_settings_new_full(custom, NULL, LAKE_BINDING);
        g_autofree char *keys = g_settings_get_string(item, "binding");
        g_autofree char *cmd = g_settings_get_string(item, "command");
        g_auto(GStrv) parts = NULL;
        int count;
        if ((!g_ascii_strcasecmp(keys, "<Control><Alt>a") ||
             !g_ascii_strcasecmp(keys, "<Primary><Alt>a") ||
             !g_ascii_strcasecmp(keys, "<Alt><Control>a")) &&
            g_shell_parse_argv(cmd, &count, &parts, NULL) && count == 2 &&
            !strcmp(parts[0], lake) && !strcmp(parts[1], "snip") &&
            g_file_test(lake, G_FILE_TEST_IS_EXECUTABLE)) {
            argv[0] = lake;
            argv[1] = "snip";
            return TRUE;
        }
    }
    if (modifier == (ControlMask | Mod1Mask) ||
        !g_strv_contains((const char *const *)paths, BINDING)) return FALSE;
    g_autoptr(GSettings) item = g_settings_new_full(custom, NULL, BINDING);
    g_autofree char *keys = g_settings_get_string(item, "binding");
    g_autofree char *cmd = g_settings_get_string(item, "command");
    argv[0] = launcher;
    return !g_ascii_strcasecmp(keys, "<Alt>a") && !strcmp(cmd, launcher)
        && g_file_test(launcher, G_FILE_TEST_IS_EXECUTABLE);
}

static gboolean unlocked(void) {
    g_autoptr(GDBusConnection) bus = g_bus_get_sync(G_BUS_TYPE_SESSION, NULL, NULL);
    if (!bus) return FALSE;
    g_autoptr(GVariant) result = g_dbus_connection_call_sync(bus, "org.gnome.ScreenSaver",
        "/org/gnome/ScreenSaver", "org.gnome.ScreenSaver", "GetActive", NULL,
        G_VARIANT_TYPE("(b)"), G_DBUS_CALL_FLAGS_NONE, 500, NULL, NULL);
    gboolean locked = TRUE;
    if (result) g_variant_get(result, "(b)", &locked);
    return !locked;
}

static gboolean held_by_other(gboolean keyboard) {
    int status = keyboard
        ? XGrabKeyboard(d, root, False, GrabModeAsync, GrabModeAsync, CurrentTime)
        : XGrabPointer(d, root, False, 0, GrabModeAsync, GrabModeAsync, None, None, CurrentTime);
    if (status == GrabSuccess) {
        if (keyboard) XUngrabKeyboard(d, CurrentTime);
        else XUngrabPointer(d, CurrentTime);
        XFlush(d);
    }
    return status == AlreadyGrabbed;
}

// The X11 query returns a bit mask. Only check the shortcut bit, never save or log input.
static gboolean key_down(KeyCode key) {
    char mask[32];
    XQueryKeymap(d, mask);
    return (mask[key / 8] & (1 << (key % 8))) != 0;
}

static gboolean can_dismiss(Popup p) {
    if (p.kind == MENU) return visible_popup(p.id) && is_menu(p.id);
    return p.kind == SHELL && is_shell(p.id);
}

static void dismiss_after_capture(Popup p, KeyCode key) {
    if (p.kind == OTHER || !esc_key) return;
    // Snipaste captures the desktop before mapping the interactive snipper.
    // Wait for the actual window and released modifiers, not a fixed delay.
    for (int i = 0; i < 130; ++i) {
        g_usleep(12000);
        Window focus = focus_window();
        if (focus == p.focus) continue;
        if (!is_snipper(focus)) return;
        XkbStateRec state;
        if (XkbGetState(d, XkbUseCoreKbd, &state) != Success) return;
        if ((state.mods & MODS) || state.ptr_buttons || key_down(key)) continue;
        if (!unlocked()) return;
        // Keep the final X-only checks and the single Escape atomic. No sleeps,
        // D-Bus calls or process launches while the server is held.
        gboolean sent = FALSE;
        XGrabServer(d);
        if (focus_window() == focus && is_snipper(focus) && can_dismiss(p) &&
            held_by_other(TRUE) && held_by_other(FALSE)) {
            XTestFakeKeyEvent(d, esc_key, True, CurrentTime);
            XTestFakeKeyEvent(d, esc_key, False, CurrentTime);
            sent = TRUE;
        }
        XUngrabServer(d);
        XFlush(d);
        // A Qt combo can give focus back to its parent as it closes. Restore
        // Enter/Esc only if that exact parent reclaimed the visible snipper.
        if (sent && p.kind == MENU) {
            for (int j = 0; j < 15; ++j) {
                g_usleep(16000);
                Window now = focus_window();
                if (now == focus) continue;
                if (now == p.focus && !visible_popup(p.id) &&
                    visible_popup(focus) && is_snipper(focus) && focus_window() == now) {
                    XSetInputFocus(d, focus, RevertToPointerRoot, CurrentTime);
                    XFlush(d);
                }
                break;
            }
        }
        return;
    }
}

static void capture(Popup p, KeyCode key, unsigned modifier) {
    // Give GNOME priority. It receives normal Alt+A as a passive key grab,
    // which ends on A release. An open application menu keeps its grab.
    for (int i = 0; i < 32 && key_down(key); ++i) g_usleep(5000);
    g_usleep(25000);
    char *argv[3] = {NULL};
    if (!configured(modifier, argv) || !unlocked() || focus_window() != p.focus) return;
    if (p.kind != SHELL && !visible_popup(p.id)) return;
    if (!held_by_other(TRUE)) return;
    g_autoptr(GError) error = NULL;
    if (!g_spawn_async(NULL, argv, NULL, G_SPAWN_DEFAULT, NULL, NULL, NULL, &error)) {
        fprintf(stderr, "Cannot start Snipaste: %s\n", error->message);
        return;
    }
    dismiss_after_capture(p, key);
}

int main(int argc, char **argv) {
    if (g_strcmp0(g_getenv("XDG_SESSION_TYPE"), "x11")) return 0;
    launcher = g_build_filename(g_get_home_dir(), ".local", "bin", "snipaste-snip", NULL);
    lake = g_build_filename(g_get_user_data_dir(), "ubuntu-lake-desktop", "snipaste", "launch", NULL);
    d = XOpenDisplay(NULL);
    if (!d) return 1;
    root = DefaultRootWindow(d);
    XSetErrorHandler(x_error);
    int opcode, base, err, major = XkbMajorVersion, minor = XkbMinorVersion;
    if (!XkbQueryExtension(d, &opcode, &base, &err, &major, &minor)) return 1;
    a_key = XKeysymToKeycode(d, XK_a);
    print_key = XKeysymToKeycode(d, XK_Print);
    esc_key = XKeysymToKeycode(d, XK_Escape);
    wm_type = XInternAtom(d, "_NET_WM_WINDOW_TYPE", False);
    wm_name = XInternAtom(d, "_NET_WM_NAME", False);
    active = XInternAtom(d, "_NET_ACTIVE_WINDOW", False);
    pid = XInternAtom(d, "_NET_WM_PID", False);
    const char *names[] = {"POPUP_MENU", "DROPDOWN_MENU", "MENU", "COMBO"};
    for (size_t i = 0; i < G_N_ELEMENTS(names); ++i) {
        g_autofree char *name = g_strconcat("_NET_WM_WINDOW_TYPE_", names[i], NULL);
        menu_types[i] = XInternAtom(d, name, False);
    }
    if (!a_key || !XkbSelectEventDetails(d, XkbUseCoreKbd, XkbStateNotify,
            XkbModifierStateMask, XkbModifierStateMask)) return 1;
    if (argc == 2 && !strcmp(argv[1], "--check")) {
        char *args[3] = {NULL};
        gboolean ok = configured(ControlMask, args) && unlocked();
        printf("X11 + XKB ready, Snipaste binding and unlocked GNOME session: %s\n", ok ? "OK" : "unavailable");
        return ok ? 0 : 1;
    }
    // Subscribe to modifier changes only. No raw keyboard listener, no passive
    // grabs. Ctrl+Print is a popup-only alternative for Qt menus that close
    // as soon as Alt goes down. No GNOME shortcut is changed.
    struct pollfd fd = {ConnectionNumber(d), POLLIN, 0};
    Popup p = {0};
    unsigned modifier = 0;
    KeyCode key = 0;
    for (;;) {
        while (XPending(d)) {
            XkbEvent e;
            XNextEvent(d, &e.core);
            if (e.type == MappingNotify) XRefreshKeyboardMapping(&e.core.xmapping);
            if (e.type != base || e.any.xkb_type != XkbStateNotify) continue;
            p.kind = NO_POPUP;
            if (e.state.event_type != KeyPress) continue;
            modifier = e.state.mods & MODS;
            if (modifier == (Mod1Mask | ControlMask))
                key = a_key;
            else if (modifier == Mod1Mask &&
                (e.state.keycode == XKeysymToKeycode(d, XK_Alt_L) ||
                 e.state.keycode == XKeysymToKeycode(d, XK_Alt_R)))
                key = a_key;
            else if (modifier == ControlMask &&
                    (e.state.keycode == XKeysymToKeycode(d, XK_Control_L) ||
                     e.state.keycode == XKeysymToKeycode(d, XK_Control_R)))
                key = print_key;
            else continue;
            p = find_popup();
            if (p.kind != NO_POPUP && (!key || key_down(key))) p.kind = NO_POPUP;
        }
        if (p.kind != NO_POPUP && key_down(key)) {
            XkbStateRec state;
            if (XkbGetState(d, XkbUseCoreKbd, &state) == Success &&
                (state.mods & MODS) == modifier && !state.ptr_buttons)
                capture(p, key, modifier);
            p.kind = NO_POPUP;
        }
        if (!XEventsQueued(d, QueuedAlready)) poll(&fd, 1, p.kind == NO_POPUP ? -1 : 2);
    }
}
