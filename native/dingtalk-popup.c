// Keep DingTalk's fixed-size read-receipt window on its chat monitor (GNOME X11).
#define _POSIX_C_SOURCE 200809L
#include <X11/Xatom.h>
#include <X11/Xlib.h>
#include <X11/Xutil.h>
#include <X11/extensions/Xrandr.h>
#include <stdbool.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <time.h>

#define DING "com.alibabainc.dingtalk"
#define LIST_W 400
#define MAX_AREAS 32

typedef struct { int x, y, w, h; } Rect;
typedef struct { int x, y; bool valid; } Point;

static int min_i(int a, int b) { return a < b ? a : b; }
static int max_i(int a, int b) { return a > b ? a : b; }
static int clamp(int v, int lo, int hi) { return max_i(lo, min_i(hi, v)); }
static int right(Rect r) { return r.x + r.w; }
static int bottom(Rect r) { return r.y + r.h; }
static Rect intersect(Rect a, Rect b) {
    int x = max_i(a.x, b.x), y = max_i(a.y, b.y);
    return (Rect){x, y, max_i(0, min_i(right(a), right(b)) - x),
                         max_i(0, min_i(bottom(a), bottom(b)) - y)};
}
static bool inside(Rect a, Point p) {
    return p.valid && p.x >= a.x && p.x < right(a) && p.y >= a.y && p.y < bottom(a);
}

// In a spanning chat, use the screen on which the user opened the list.
// If the pointer has left the chat, use its largest on-screen portion.
static int choose_area(const Rect *areas, int n, Rect parent, Point cursor) {
    int best = -1;
    long largest = 0;
    for (int i = 0; i < n; ++i) {
        Rect part = intersect(areas[i], parent);
        if (inside(part, cursor)) return i;
        long size = (long)part.w * part.h;
        if (size > largest) { largest = size; best = i; }
    }
    return best;
}

static int locate_axis(int pos, int length, int start, int space,
                       int chat, int visible, int anchor) {
    // Preserve a correctly positioned axis, including the app's left/right choice.
    if (pos >= start && pos + length <= start + space &&
        pos < chat + visible + 24 && pos + length > chat - 24) return pos;
    int margin = min_i(8, (space - length) / 2);
    int lo = start + margin, hi = start + space - margin - length;
    if (visible >= length && chat <= hi && chat + visible - length >= lo) {
        lo = max_i(lo, chat);
        hi = min_i(hi, chat + visible - length);
    }
    return clamp(anchor - length / 2, lo, hi);
}

static Rect place(Rect popup, Rect parent, Rect work, Point cursor) {
    Rect chat = intersect(parent, work);
    if (!chat.w || !chat.h || popup.w > work.w || popup.h > work.h) return popup;
    bool near = inside(chat, cursor);
    int anchor_y = near ? cursor.y : chat.y + chat.h / 2;
    int anchor_x = near ? cursor.x : chat.x + chat.w / 2;
    if (near) {
        int offset = popup.w / 2 + 8;
        int left_space = cursor.x - chat.x, right_space = right(chat) - cursor.x;
        anchor_x += left_space >= popup.w + 8 || left_space >= right_space ? -offset : offset;
    }
    popup.x = locate_axis(popup.x, popup.w, work.x, work.w, chat.x, chat.w, anchor_x);
    popup.y = locate_axis(popup.y, popup.h, work.y, work.h, chat.y, chat.h, anchor_y);
    return popup;
}

static Display *d;
static Window root;
static Atom pid_atom, desktop_atom, type_atom, normal_atom, override_atom;

static int x_error(Display *display, XErrorEvent *event) {
    (void)display;
    // Windows can be destroyed between MapNotify and inspection.
    if (event->error_code != BadWindow && event->error_code != BadDrawable)
        fprintf(stderr, "X11 error %d on request %d\n", event->error_code, event->request_code);
    return 0;
}

static unsigned long cardinals(Window window, Atom name, unsigned long *out, long limit) {
    if (!name) return 0;
    Atom actual;
    int format;
    unsigned long count = 0, remaining;
    unsigned char *value = NULL;
    if (XGetWindowProperty(d, window, name, 0, limit, False, XA_CARDINAL, &actual,
            &format, &count, &remaining, &value) == Success && actual == XA_CARDINAL &&
            format == 32 && value && !remaining) {
        memcpy(out, value, count * sizeof(*out));
    } else count = 0;
    if (value) XFree(value);
    return count;
}

static int workareas(Rect *out) {
    // GNOME publishes a separate usable rectangle for each monitor and desktop.
    // A single _NET_WORKAREA can include the empty space above a shorter monitor.
    unsigned long index = 0, values[MAX_AREAS * 4];
    cardinals(root, desktop_atom, &index, 1);
    char name[64];
    snprintf(name, sizeof(name), "_GTK_WORKAREAS_D%lu", index);
    unsigned long n = cardinals(root, XInternAtom(d, name, True), values, MAX_AREAS * 4);
    int count = 0;
    if (n && n % 4 == 0) {
        for (unsigned long i = 0; i < n; i += 4) {
            if (!values[i+2] || !values[i+3] || values[i+2] > 65535 || values[i+3] > 65535)
                continue;
            out[count++] = (Rect){(int)values[i], (int)values[i+1],
                                  (int)values[i+2], (int)values[i+3]};
        }
    }
    if (count) return count;
    int monitors = 0;
    XRRMonitorInfo *list = XRRGetMonitors(d, root, True, &monitors);
    for (int i = 0; list && i < monitors && count < MAX_AREAS; ++i)
        out[count++] = (Rect){list[i].x, list[i].y, list[i].width, list[i].height};
    if (list) XRRFreeMonitors(list);
    return count;
}

static bool dingtalk(Window w) {
    XClassHint h = {0};
    if (!XGetClassHint(d, w, &h)) return false;
    bool yes = h.res_class && !strcmp(h.res_class, DING);
    if (h.res_name) XFree(h.res_name);
    if (h.res_class) XFree(h.res_class);
    return yes;
}

// Qt tags the list as a normal, undecorated transient. Reject menu,
// tooltip and dialog roles even when they happen to have the same width.
static bool normal_role(Window w) {
    Atom type;
    int format;
    unsigned long count, left;
    unsigned char *data = NULL;
    if (XGetWindowProperty(d, w, type_atom, 0, 2, False, XA_ATOM, &type,
            &format, &count, &left, &data) != Success) return false;
    Atom *roles = (Atom *)data;
    bool ok = type == None || (type == XA_ATOM && format == 32 && !left &&
        ((count == 1 && roles[0] == normal_atom) ||
         (count == 2 && roles[0] == override_atom && roles[1] == normal_atom)));
    if (data) XFree(data);
    return ok;
}

static bool matches(Window w, Window *parent, int height) {
    unsigned long client = 0, owner = 0;
    XSizeHints hints = {0};
    long used = 0;
    return normal_role(w) && XGetTransientForHint(d, w, parent) && *parent &&
        *parent != root && *parent != w && dingtalk(*parent) &&
        cardinals(w, pid_atom, &client, 1) == 1 && client &&
        cardinals(*parent, pid_atom, &owner, 1) == 1 && owner == client &&
        XGetWMNormalHints(d, w, &hints, &used) &&
        (hints.flags & PMinSize) && (hints.flags & PMaxSize) &&
        hints.min_width == LIST_W && hints.max_width == LIST_W &&
        // Each list is fixed-size, but its height varies with the contents.
        hints.min_height == height && hints.max_height == height;
}

static Point cursor_position(void) {
    Window r, child;
    int wx, wy;
    unsigned mask;
    Point p = {0};
    p.valid = XQueryPointer(d, root, &r, &child, &p.x, &p.y, &wx, &wy, &mask);
    return p;
}

static bool permit_move(Window w, bool reopened) {
    static Window last;
    static long long since;
    static int attempts;
    struct timespec t;
    clock_gettime(CLOCK_MONOTONIC, &t);
    long long now = (long long)t.tv_sec * 1000 + t.tv_nsec / 1000000;
    if (reopened || last != w || now - since > 1000) {
        last = w; since = now; attempts = 0;
    }
    return ++attempts <= 3;
}

static bool inspect(Window w, bool check, bool reopened) {
    XWindowAttributes a, owner;
    Window parent = None, child;
    if (!XGetWindowAttributes(d, w, &a) || !a.override_redirect ||
        a.class != InputOutput || a.width != LIST_W ||
        (!check && a.map_state != IsViewable) || !dingtalk(w)) return false;
    // A reused list can receive its new size hints after the resize event.
    // Watch only these candidates, without timers or polling.
    if (!check && !(a.your_event_mask & PropertyChangeMask))
        XSelectInput(d, w, PropertyChangeMask);
    if (!matches(w, &parent, a.height) || !XGetWindowAttributes(d, parent, &owner) ||
        (!check && owner.map_state != IsViewable)) return false;
    Rect chat = {0, 0, owner.width, owner.height};
    if (!XTranslateCoordinates(d, parent, root, 0, 0, &chat.x, &chat.y, &child)) return false;
    Rect popup = {a.x, a.y, a.width, a.height}, areas[MAX_AREAS];
    int n = workareas(areas);
    Point cursor = check ? (Point){0} : cursor_position();
    int screen = choose_area(areas, n, chat, cursor);
    if (screen < 0) return false;
    Rect work = areas[screen];
    Rect next = place(popup, chat, work, cursor);
    if (check) {
        printf("Matched DingTalk list (%s), size %dx%d, position %d,%d; work area %dx%d%+d%+d; "
               "preview without cursor %d,%d.\n",
               a.map_state == IsViewable ? "shown" : "hidden", popup.w, popup.h, popup.x, popup.y,
               work.w, work.h, work.x, work.y, next.x, next.y);
    } else if ((next.x != popup.x || next.y != popup.y) && permit_move(w, reopened)) {
        // Never map a hidden window, change focus, raise it or change its size.
        XWindowAttributes current;
        if (XGetWindowAttributes(d, w, &current) && current.map_state == IsViewable &&
            current.x == popup.x && current.y == popup.y &&
            current.width == popup.w && current.height == popup.h) {
            XMoveWindow(d, w, next.x, next.y);
            XFlush(d);
        }
    }
    return true;
}

int main(int argc, char **argv) {
    bool check = argc == 2 && !strcmp(argv[1], "--check");
    if (argc != 1 && !check) return 2;
    d = XOpenDisplay(NULL);
    if (!d) return 1;
    root = DefaultRootWindow(d);
    XSetErrorHandler(x_error);
    pid_atom = XInternAtom(d, "_NET_WM_PID", False);
    desktop_atom = XInternAtom(d, "_NET_CURRENT_DESKTOP", False);
    type_atom = XInternAtom(d, "_NET_WM_WINDOW_TYPE", False);
    normal_atom = XInternAtom(d, "_NET_WM_WINDOW_TYPE_NORMAL", False);
    override_atom = XInternAtom(d, "_KDE_NET_WM_WINDOW_TYPE_OVERRIDE", False);
    if (!check) XSelectInput(d, root, SubstructureNotifyMask);
    Window r, p, *children = NULL;
    unsigned int count = 0;
    int found = 0;
    if (XQueryTree(d, root, &r, &p, &children, &count))
        for (unsigned i = 0; i < count; i++) found += inspect(children[i], check, false);
    if (children) XFree(children);
    if (check) {
        Rect areas[MAX_AREAS];
        int n = workareas(areas);
        printf("X11 ready. %d work area(s), %d matching list window(s).\n", n, found);
        XCloseDisplay(d);
        return n > 0 ? 0 : 1;
    }
    for (;;) {
        XEvent e;
        XNextEvent(d, &e);
        if (e.type == MapNotify && e.xmap.override_redirect)
            inspect(e.xmap.window, false, true);
        else if (e.type == ConfigureNotify && e.xconfigure.override_redirect &&
                 e.xconfigure.width == LIST_W)
            inspect(e.xconfigure.window, false, false);
        else if (e.type == PropertyNotify && e.xproperty.state == PropertyNewValue &&
                 (e.xproperty.atom == XA_WM_NORMAL_HINTS || e.xproperty.atom == XA_WM_TRANSIENT_FOR ||
                  e.xproperty.atom == pid_atom || e.xproperty.atom == type_atom))
            inspect(e.xproperty.window, false, false);
    }
}
