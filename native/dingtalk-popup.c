// Follow DingTalk read receipts across chat moves and monitor changes (GNOME X11).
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

// When the list fits, keep it inside the visible part of the chat. When it
// does not, keep it on the monitor. A list larger than the entire work area
// keeps its leading edge accessible without resizing an application window.
static int fit_axis(int pos, int length, int start, int space, int chat, int visible) {
    if (visible >= length) return clamp(pos, chat, chat + visible - length);
    if (space >= length) return clamp(pos, start, start + space - length);
    return start;
}

static int initial_axis(int pos, int length, int start, int space,
                        int chat, int visible, int anchor) {
    if (pos < start || pos + length > start + space ||
        pos >= chat + visible || pos + length <= chat)
        pos = anchor - length / 2;
    return fit_axis(pos, length, start, space, chat, visible);
}

static Rect place(Rect popup, Rect parent, Rect work, Point cursor) {
    Rect chat = intersect(parent, work);
    bool near = inside(chat, cursor);
    int anchor_y = near ? cursor.y : chat.y + chat.h / 2;
    int anchor_x = near ? cursor.x : chat.x + chat.w / 2;
    if (near) {
        int offset = popup.w / 2 + 8;
        int left_space = cursor.x - chat.x, right_space = right(chat) - cursor.x;
        anchor_x += left_space >= popup.w + 8 || left_space >= right_space ? -offset : offset;
    }
    popup.x = initial_axis(popup.x, popup.w, work.x, work.w, chat.x, chat.w, anchor_x);
    popup.y = initial_axis(popup.y, popup.h, work.y, work.h, chat.y, chat.h, anchor_y);
    return popup;
}

// Store a fraction of the travel available inside the original chat. Never
// feed a clamped position back into the anchor when crossing monitor edges.
static double fraction(int delta, int travel) {
    return travel > 0 ? (double)clamp(delta, 0, travel) / travel : 0.5;
}

static int offset(double ratio, int travel) {
    return travel > 0 ? (int)(ratio * travel + 0.5) : travel / 2;
}

static Display *d;
static Window root;
static Atom pid_atom, desktop_atom, type_atom, normal_atom, override_atom, work_atom;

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
    work_atom = XInternAtom(d, name, False);
    unsigned long n = cardinals(root, work_atom, values, MAX_AREAS * 4);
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
// tooltip and dialog roles independently of their geometry.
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

static bool matches(Window w, Window *parent, int width, int height) {
    unsigned long client = 0, owner = 0;
    XSizeHints hints = {0};
    long used = 0;
    return normal_role(w) && XGetTransientForHint(d, w, parent) && *parent &&
        *parent != root && *parent != w && dingtalk(*parent) &&
        cardinals(w, pid_atom, &client, 1) == 1 && client &&
        cardinals(*parent, pid_atom, &owner, 1) == 1 && owner == client &&
        XGetWMNormalHints(d, w, &hints, &used) &&
        (hints.flags & PMinSize) && (hints.flags & PMaxSize) &&
        hints.min_width == width && hints.max_width == width &&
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

typedef struct List {
    Window id, parent, frame;
    bool attached, dirty;
    Rect last_chat, last_popup;
    double x_ratio, y_ratio;
    int last_x, last_y, attempts;
    long long since;
    struct List *next;
} List;

static List *lists;
static Atom net_work_atom;
static int randr_event = -1;

// When a popup maps and the chat moves in the same event batch, querying the
// server already sees the new position. Capture the chat geometry at MapNotify
// from the ordered root events, then project the popup into the live position.
typedef struct Chat {
    Window id;
    Rect rect;
    struct Chat *next;
} Chat;
static Chat *chats;

static Chat *lookup_chat(Window w) {
    for (Chat *c = chats; c; c = c->next)
        if (c->id == w) return c;
    return NULL;
}

static void remember_chat(Window w, Rect rect) {
    if (lookup_chat(w) || !dingtalk(w)) return;
    Chat *chat = malloc(sizeof(*chat));
    if (!chat) return;
    *chat = (Chat){w, rect, chats};
    chats = chat;
}

static void forget_chat(Window w) {
    Chat **link = &chats;
    while (*link) {
        Chat *c = *link;
        if (c->id == w) {
            *link = c->next;
            free(c);
            return;
        }
        link = &c->next;
    }
}

static bool contains(Rect box, Rect item) {
    return item.x >= box.x && item.y >= box.y &&
           right(item) <= right(box) && bottom(item) <= bottom(box);
}

static void set_anchor(List *list, Rect popup, Rect chat) {
    list->x_ratio = fraction(popup.x - chat.x, chat.w - popup.w);
    list->y_ratio = fraction(popup.y - chat.y, chat.h - popup.h);
    list->attached = true;
}

static void detach_frame(List *list) {
    if (!list->frame || list->frame == list->parent) return;
    for (List *l = lists; l; l = l->next)
        if (l != list && l->parent == list->parent) return;
    XSelectInput(d, list->parent, NoEventMask);
}

// A window manager may move a frame instead of the client. The root receives
// frame changes, while StructureNotify on the client covers internal resizes.
static Window outer_frame(Window w) {
    Window r, parent, *children;
    unsigned count;
    for (;;) {
        if (!XQueryTree(d, w, &r, &parent, &children, &count)) return None;
        if (children) XFree(children);
        if (!parent || parent == root) return w;
        w = parent;
    }
}

// Only suppress a loop where the app repeatedly undoes the same correction.
// A drag may legitimately require hundreds of distinct moves per second.
static bool permit_move(List *list, Rect target) {
    struct timespec t;
    clock_gettime(CLOCK_MONOTONIC, &t);
    long long now = (long long)t.tv_sec * 1000 + t.tv_nsec / 1000000;
    if (list->last_x != target.x || list->last_y != target.y || now - list->since > 1000) {
        list->last_x = target.x;
        list->last_y = target.y;
        list->since = now;
        list->attempts = 0;
    }
    if (list->attempts >= 3) return false;
    list->attempts++;
    return true;
}

static bool update(List *list, bool check) {
    Window w = list->id, parent = None, child;
    XWindowAttributes a, owner;
    if (!XGetWindowAttributes(d, w, &a) || !a.override_redirect ||
        a.class != InputOutput || (!check && a.map_state != IsViewable) ||
        !dingtalk(w) || !matches(w, &parent, a.width, a.height)) return false;
    if (parent != list->parent) {
        detach_frame(list);
        list->parent = parent;
        list->last_chat = (Rect){0};
        list->frame = None;
        list->attached = false;
        list->attempts = 0;
    }
    if (!check && !list->frame) {
        list->frame = outer_frame(parent);
        if (list->frame && list->frame != parent)
            XSelectInput(d, parent, StructureNotifyMask);
    }
    if (!XGetWindowAttributes(d, parent, &owner) ||
        (!check && owner.map_state != IsViewable)) return false;
    Rect chat = {0, 0, owner.width, owner.height};
    if (!XTranslateCoordinates(d, parent, root, 0, 0, &chat.x, &chat.y, &child)) return false;
    Rect popup = {a.x, a.y, a.width, a.height}, areas[MAX_AREAS], next = popup;
    int n = workareas(areas);
    // Honor a legitimate Qt move/resize inside the previous chat, including
    // geometry published before the matching WM_NORMAL_HINTS. Our own moves
    // already equal last_popup and must never change the saved fraction.
    Rect last = list->last_popup, previous = list->last_chat;
    bool resized = popup.w != last.w || popup.h != last.h;
    bool moved = popup.x != last.x || popup.y != last.y;
    // Qt can translate both windows in one batch. Applying that displacement
    // to a position already translated by Qt would move the popup twice.
    bool together = list->attached && moved &&
        popup.x - last.x == chat.x - previous.x &&
        popup.y - last.y == chat.y - previous.y;
    if ((!list->attached || resized || moved) && !together && contains(previous, popup))
        set_anchor(list, popup, previous);
    Point anchor = {0};
    if (list->attached) {
        next.x = chat.x + offset(list->x_ratio, chat.w - popup.w);
        next.y = chat.y + offset(list->y_ratio, chat.h - popup.h);
        anchor = (Point){next.x + popup.w / 2, next.y + popup.h / 2, true};
    } else if (!check) {
        anchor = cursor_position();
    }
    int screen = choose_area(areas, n, chat, anchor);
    if (screen < 0) return false;
    Rect work = areas[screen];
    if (!list->attached) {
        next = place(popup, chat, work, anchor);
        set_anchor(list, next, chat);
    } else {
        Rect visible = intersect(chat, work);
        next.x = fit_axis(next.x, next.w, work.x, work.w, visible.x, visible.w);
        next.y = fit_axis(next.y, next.h, work.y, work.h, visible.y, visible.h);
    }
    list->last_chat = chat;
    list->last_popup = next;
    if (check) {
        printf("Matched DingTalk list (%s), size %dx%d, position %d,%d; work area %dx%d%+d%+d; "
               "preview without cursor %d,%d.\n",
               a.map_state == IsViewable ? "shown" : "hidden", popup.w, popup.h, popup.x, popup.y,
               work.w, work.h, work.x, work.y, next.x, next.y);
    } else if (next.x != popup.x || next.y != popup.y) {
        XWindowAttributes current;
        if (XGetWindowAttributes(d, w, &current) && current.map_state == IsViewable &&
            current.x == popup.x && current.y == popup.y &&
            current.width == popup.w && current.height == popup.h && permit_move(list, next)) {
            XMoveWindow(d, w, next.x, next.y);
            XFlush(d);
        }
    }
    return true;
}

static void watch(Window w) {
    for (List *l = lists; l; l = l->next)
        if (l->id == w) return;
    XWindowAttributes a;
    if (!XGetWindowAttributes(d, w, &a) || a.class != InputOutput || a.map_state != IsViewable)
        return;
    if (!a.override_redirect) {
        remember_chat(w, (Rect){a.x, a.y, a.width, a.height});
        return;
    }
    if (!dingtalk(w)) return;
    // Qt may update the transient owner, role and fixed size hints after map.
    List *list = calloc(1, sizeof(*list));
    if (!list) return;
    XSelectInput(d, w, PropertyChangeMask);
    list->id = w;
    if (XGetTransientForHint(d, w, &list->parent)) {
        Chat *chat = lookup_chat(list->parent);
        if (chat) list->last_chat = chat->rect;
    }
    list->dirty = true;
    list->next = lists;
    lists = list;
}

static void forget(Window w, bool destroyed) {
    List **link = &lists;
    while (*link) {
        List *l = *link;
        if (l->id == w || (destroyed && l->parent == w)) {
            *link = l->next;
            detach_frame(l);
            if (!destroyed || l->id != w) XSelectInput(d, l->id, NoEventMask);
            free(l);
        } else {
            link = &l->next;
        }
    }
}

static void changed(Window w, bool reparented) {
    for (List *l = lists; l; l = l->next) {
        if (w == root || l->id == w || l->parent == w || l->frame == w) {
            l->dirty = true;
            if (reparented) {
                detach_frame(l);
                l->frame = None;
            }
        }
    }
}

static void dispatch(XEvent *e) {
    if (randr_event >= 0 && (e->type == randr_event + RRScreenChangeNotify ||
                             e->type == randr_event + RRNotify)) {
        if (e->type == randr_event + RRScreenChangeNotify) XRRUpdateConfiguration(e);
        changed(root, false);
        return;
    }
    switch (e->type) {
    case CreateNotify: {
        XCreateWindowEvent *c = &e->xcreatewindow;
        if (!c->override_redirect)
            remember_chat(c->window, (Rect){c->x, c->y, c->width, c->height});
        break;
    }
    case MapNotify:
        watch(e->xmap.window);
        changed(e->xmap.window, false);
        break;
    case UnmapNotify:
        forget(e->xunmap.window, false);
        break;
    case DestroyNotify:
        forget_chat(e->xdestroywindow.window);
        forget(e->xdestroywindow.window, true);
        break;
    case ReparentNotify:
        forget_chat(e->xreparent.window);
        changed(e->xreparent.window, true);
        break;
    case ConfigureNotify: {
        XConfigureEvent *c = &e->xconfigure;
        Chat *chat = lookup_chat(c->window);
        if (chat) chat->rect = (Rect){c->x, c->y, c->width, c->height};
        changed(c->window, false);
        break;
    }
    case PropertyNotify: {
        Atom name = e->xproperty.atom;
        if (e->xproperty.window == root) {
            if (name == desktop_atom || name == net_work_atom || name == work_atom)
                changed(root, false);
        } else if (name == XA_WM_NORMAL_HINTS || name == XA_WM_TRANSIENT_FOR ||
                   name == pid_atom || name == type_atom || name == XA_WM_CLASS) {
            changed(e->xproperty.window, false);
        }
        break;
    }
    }
}

static void refresh(void) {
    for (List *l = lists; l; l = l->next) {
        if (!l->dirty) continue;
        l->dirty = false;
        update(l, false);
    }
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
    net_work_atom = XInternAtom(d, "_NET_WORKAREA", False);
    if (!check) {
        XSelectInput(d, root, SubstructureNotifyMask | PropertyChangeMask);
        int err;
        if (XRRQueryExtension(d, &randr_event, &err))
            XRRSelectInput(d, root, RRScreenChangeNotifyMask | RRCrtcChangeNotifyMask |
                                   RROutputChangeNotifyMask);
    }
    Window r, p, *children = NULL;
    unsigned int count = 0;
    int found = 0;
    if (XQueryTree(d, root, &r, &p, &children, &count)) {
        for (unsigned i = 0; i < count; i++) {
            if (check) found += update(&(List){.id = children[i]}, true);
            else watch(children[i]);
        }
    }
    if (children) XFree(children);
    if (check) {
        Rect areas[MAX_AREAS];
        int n = workareas(areas);
        printf("X11 ready. %d work area(s), %d matching list window(s).\n", n, found);
        XCloseDisplay(d);
        return n > 0 ? 0 : 1;
    }
    refresh();
    for (;;) {
        // Coalesce queued drag events, then use live geometry once per list.
        XEvent e;
        int budget = 128;
        do {
            XNextEvent(d, &e);
            dispatch(&e);
        } while (--budget && XPending(d));
        refresh();
    }
}
