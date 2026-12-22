mod catalog;
mod data;
mod grid;
mod material;
mod size;
use catalog::{norm, read_pins, write_pins, Catalog, Tile, View};
use data::{color, GROUPS};
use glib::Propagation::{self, Proceed, Stop};
use gtk::{
    cairo, gdk, gio, glib, pango, prelude::*, Align, Orientation, StackTransitionType as Transition,
};
use std::{
    cell::{Cell, RefCell},
    collections::HashMap,
    env,
    rc::Rc,
    time::{Duration, Instant},
};
const ID: &str = "local.raccoon.LakeMenu";
type Row = gtk::Box;
fn row(n: i32) -> Row {
    Row::new(Orientation::Horizontal, n)
}
fn col(n: i32) -> Row {
    Row::new(Orientation::Vertical, n)
}
fn add(p: &Row, c: &impl IsA<gtk::Widget>, expand: bool) {
    p.pack_start(c, expand, true, 0)
}
fn css(w: &impl IsA<gtk::Widget>, cl: &str) {
    w.style_context().add_class(cl)
}
fn clear(c: &impl IsA<gtk::Container>) {
    for w in c.children() {
        c.remove(&w)
    }
}
fn label(s: &str) -> gtk::Label {
    gtk::Label::new(Some(s))
}
fn glyph(name: &str, px: i32) -> gtk::Image {
    let image = gtk::Image::from_icon_name(Some(&format!("{name}-symbolic")), gtk::IconSize::Menu);
    image.set_pixel_size(px);
    image
}
fn button(
    widget: &impl IsA<gtk::Widget>,
    cl: &str,
    tip: &str,
    f: impl Fn() + 'static,
) -> gtk::Button {
    let b = gtk::Button::new();
    css(&b, cl);
    gtk::prelude::WidgetExt::set_focus_on_click(&b, false);
    b.add(widget);
    b.set_tooltip_text(Some(tip));
    if let Some(accessible) = b.accessible() {
        accessible.set_name(tip);
    }
    b.connect_clicked(move |_| f());
    b
}
fn monitor() -> gdk::Monitor {
    let d = gdk::Display::default().unwrap();
    d.default_seat()
        .and_then(|x| x.pointer())
        .and_then(|p| {
            let (_, x, y) = p.position();
            d.monitor_at_point(x, y)
        })
        .or_else(|| d.primary_monitor())
        .or_else(|| d.monitor(0))
        .expect("No monitor")
}
fn server_time(window: &gtk::Window) -> u32 {
    let Some(w) = window.window() else { return 0 };
    if w.display().type_().name().contains("X11") {
        use glib::translate::ToGlibPtr;
        extern "C" {
            fn gdk_x11_get_server_time(window: *mut gdk::ffi::GdkWindow) -> u32;
        }
        // This API requires a realized GdkWindow owned by an X11 display.
        return unsafe { gdk_x11_get_server_time(w.to_glib_none().0) };
    }
    gtk::current_event_time()
}
struct Pad {
    win: gtk::Window,
    entry: gtk::SearchEntry,
    left: Row,
    right: Row,
    stack: gtk::Stack,
    pager: Row,
    status: gtk::Label,
    apps: RefCell<Catalog>,
    pins: RefCell<Vec<String>>,
    tiles: RefCell<Vec<Tile>>,
    buttons: RefCell<Vec<gtk::Button>>,
    page: Cell<usize>,
    total: Cell<usize>,
    view: Cell<View>,
    editing: Cell<bool>,
    selected: Cell<Option<usize>>,
    navigating: Cell<bool>,
    compact: bool,
    grid: grid::Controls,
    footer: Row,
    sizes: size::SizeControls,
    icons: RefCell<HashMap<(String, i32), gtk::gdk_pixbuf::Pixbuf>>,
    dark: Cell<bool>,
    glass: RefCell<cairo::ImageSurface>,
    generation: Cell<u64>,
    notice: Cell<u64>,
    scroll_at: Cell<Instant>,
    delta: Cell<f64>,
    refresh: Cell<bool>,
    settings: gio::Settings,
    watch: gio::AppInfoMonitor,
}
impl Pad {
    fn new(app: &gtk::Application) -> Rc<Self> {
        gdk::set_program_class(ID);
        let provider = gtk::CssProvider::new();
        provider
            .load_from_data(include_bytes!("style.css"))
            .unwrap();
        let screen = gdk::Screen::default().unwrap();
        gtk::StyleContext::add_provider_for_screen(
            &screen,
            &provider,
            gtk::STYLE_PROVIDER_PRIORITY_APPLICATION,
        );
        let settings = gio::Settings::new("org.gnome.desktop.interface");
        let dark = settings.string("color-scheme") == "prefer-dark";
        let win = gtk::Window::new(gtk::WindowType::Toplevel);
        win.set_application(Some(app));
        win.set_title("启动台");
        win.set_decorated(false);
        win.set_resizable(false);
        win.set_type_hint(gdk::WindowTypeHint::Utility);
        win.set_skip_taskbar_hint(true);
        win.set_skip_pager_hint(true);
        win.set_keep_above(true);
        win.set_visual(screen.rgba_visual().as_ref());
        css(&win, "lake");
        css(&win, if dark { "night" } else { "day" });
        let area = monitor().workarea();
        let w = 794.min(area.width() - 52);
        let h = 550.min(area.height() - 48);
        let compact = h < 522 || w < 685;
        if compact {
            css(&win, "compact")
        }
        let bounds = grid::Bounds::new(w, h, compact);
        let grid = grid::Controls::new(bounds);
        win.set_default_size(w + 40, h + 40);
        let panel = col(0);
        panel.set_widget_name("panel");
        panel.set_margin(20);
        panel.set_size_request(w, h);
        win.add(&panel);
        let contents = col(0);
        add(&panel, &contents, true);
        let side = if compact { 19 } else { 34 };
        contents.set_margin_start(side);
        contents.set_margin_end(side);
        contents.set_margin_top(if compact { 18 } else { 28 });
        contents.set_margin_bottom(if compact { 9 } else { 15 });
        let head = row(0);
        add(&contents, &head, false);
        let left = row(0);
        let right = row(0);
        add(&head, &left, true);
        head.pack_end(&right, true, true, 0);
        let entry = gtk::SearchEntry::new();
        entry.set_widget_name("search");
        entry.set_size_request(if compact { 228 } else { 280 }, -1);
        entry.set_placeholder_text(Some("搜索应用"));
        entry.set_width_chars(4);
        entry.set_max_width_chars(4);
        let center = row(if w >= 685 { 14 } else { 7 });
        add(&center, &entry, false);
        add(&center, &grid.bar, false);
        head.set_center_widget(Some(&center));
        let stack = gtk::Stack::new();
        stack.set_transition_duration(150);
        stack.set_homogeneous(true);
        stack.set_margin_top(if compact { 13 } else { 22 });
        stack.set_margin_bottom(4);
        add(&contents, &stack, true);
        let foot = row(0);
        foot.set_halign(Align::Center);
        foot.set_size_request(-1, 31);
        add(&contents, &foot, false);
        let pager = row(1);
        add(&foot, &pager, false);
        let status = label("");
        status.set_widget_name("status");
        add(&foot, &status, false);
        let sizes = size::SizeControls::new(compact, w, bounds.limit(grid.shape.get()));
        foot.pack_end(&sizes.bar, false, false, 0);
        let scale = win.scale_factor().max(1);
        let apps = Catalog::load();
        let pins = read_pins(&apps);
        let pad = Rc::new(Self {
            win,
            entry,
            left,
            right,
            stack,
            pager,
            status,
            apps: RefCell::new(apps),
            pins: RefCell::new(pins),
            tiles: Default::default(),
            buttons: Default::default(),
            page: Cell::new(0),
            total: Cell::new(1),
            view: Cell::new(View::Home),
            editing: Cell::new(false),
            selected: Cell::new(None),
            navigating: Cell::new(false),
            compact,
            grid,
            footer: foot,
            sizes,
            icons: Default::default(),
            dark: Cell::new(dark),
            glass: RefCell::new(material::background(w, h, dark, scale)),
            generation: Cell::new(0),
            notice: Cell::new(0),
            scroll_at: Cell::new(Instant::now() - Duration::from_secs(1)),
            delta: Cell::new(0.0),
            refresh: Cell::new(false),
            settings,
            watch: gio::AppInfoMonitor::get(),
        });
        let weak = Rc::downgrade(&pad);
        panel.connect_draw(move |area, cr| {
            if let Some(p) = weak.upgrade() {
                let (w, h, scale) = (
                    area.allocated_width(),
                    area.allocated_height(),
                    area.scale_factor().max(1),
                );
                let mut f = p.glass.borrow_mut();
                if f.width() != w * scale || f.height() != h * scale {
                    *f = material::background(w, h, p.dark.get(), scale)
                }
                let _ = cr.set_source_surface(&*f, 0., 0.);
                let _ = cr.paint();
            }
            Proceed
        });
        pad.wire();
        pad.wire_sizes();
        pad.wire_grid();
        panel.show_all();
        pad.render(Transition::None);
        pad.win.realize();
        let _ = pad.win.preferred_size();
        pad.entry.grab_focus();
        pad
    }
    // Resolve first-page symbolic SVGs while hidden. Use the actual widget
    // styles and scale without mapping another toplevel on X11 or Wayland.
    fn warm_up(&self) {
        let Some(theme) = gtk::IconTheme::default() else {
            return;
        };
        fn warm_widget(theme: &gtk::IconTheme, widget: &gtk::Widget) {
            if let Some(image) = widget.downcast_ref::<gtk::Image>() {
                if let Some(name) = image.icon_name() {
                    let px = image.pixel_size();
                    let size = if px > 0 { px } else { 16 };
                    if let Some(info) = theme.lookup_icon_for_scale(
                        &name,
                        size,
                        widget.scale_factor().max(1),
                        gtk::IconLookupFlags::FORCE_SIZE | gtk::IconLookupFlags::DIR_LTR,
                    ) {
                        let _ = info.load_symbolic_for_context(&image.style_context());
                    }
                }
            } else if let Some(group) = widget.downcast_ref::<gtk::Container>() {
                for child in group.children() {
                    warm_widget(theme, &child);
                }
            }
        }
        warm_widget(&theme, self.win.upcast_ref());
        if let Some(info) = theme.lookup_icon_for_scale(
            "system-search-symbolic",
            16,
            self.win.scale_factor().max(1),
            gtk::IconLookupFlags::DIR_LTR,
        ) {
            let _ = info.load_symbolic_for_context(&self.entry.style_context());
        }
    }
    fn wire(self: &Rc<Self>) {
        let weak = Rc::downgrade(self);
        self.entry.connect_changed(move |_| {
            if let Some(p) = weak.upgrade() {
                p.page.set(0);
                p.view.set(View::Home);
                p.render(Transition::None)
            }
        });
        let weak = Rc::downgrade(self);
        self.entry.connect_activate(move |_| {
            if let Some(p) = weak.upgrade() {
                let key = p.tiles.borrow().get(p.selected.get().unwrap_or(0)).copied();
                if let Some(k) = key {
                    p.activate(k)
                }
            }
        });
        let weak = Rc::downgrade(self);
        self.entry.connect_stop_search(move |_| {
            if let Some(p) = weak.upgrade() {
                p.escape()
            }
        });
        let weak = Rc::downgrade(self);
        self.win.connect_key_press_event(move |_, ev| {
            // GNOME handles global shortcuts. Do not turn modified arrows or
            // Page Up/Down into launcher navigation or dispatch a shortcut twice.
            use gdk::ModifierType as M;
            if ev.state().intersects(
                M::CONTROL_MASK | M::MOD1_MASK | M::MOD4_MASK | M::SUPER_MASK | M::META_MASK,
            ) {
                return Proceed;
            }
            weak.upgrade().map_or(Proceed, |p| p.key(ev.keyval()))
        });
        let weak = Rc::downgrade(self);
        self.win.connect_delete_event(move |_, _| {
            if let Some(p) = weak.upgrade() {
                p.hide()
            }
            Stop
        });
        let weak = Rc::downgrade(self);
        self.win.connect_focus_out_event(move |_, _| {
            if let Some(p) = weak.upgrade() {
                let n = p.generation.get();
                glib::timeout_add_local_once(Duration::from_millis(55), move || {
                    if n == p.generation.get() && !p.win.is_active() && p.win.is_visible() {
                        p.hide()
                    }
                });
            }
            Proceed
        });
        self.win.add_events(
            gdk::EventMask::SCROLL_MASK
                | gdk::EventMask::SMOOTH_SCROLL_MASK
                | gdk::EventMask::PROPERTY_CHANGE_MASK,
        );
        let weak = Rc::downgrade(self);
        self.win.connect_scroll_event(move |_, e| {
            if let Some(p) = weak.upgrade() {
                use gdk::ScrollDirection::*;
                let dt = p.scroll_at.get().elapsed().as_millis();
                let step = match e.direction() {
                    Smooth => {
                        if dt < 300 {
                            return Stop;
                        }
                        let (dx, dy) = e.delta();
                        let d = p.delta.get() + if dx.abs() > dy.abs() { dx } else { dy };
                        p.delta.set(d);
                        if d.abs() < 0.65 {
                            return Stop;
                        }
                        if d > 0. {
                            1
                        } else {
                            -1
                        }
                    }
                    _ if dt < 115 => return Stop,
                    Down | Right => 1,
                    _ => -1,
                };
                p.scroll_at.set(Instant::now());
                p.delta.set(0.);
                p.change(step);
            }
            Stop
        });
        let weak = Rc::downgrade(self);
        self.settings
            .connect_changed(Some("color-scheme"), move |settings, _| {
                if let Some(p) = weak.upgrade() {
                    let dark = settings.string("color-scheme") == "prefer-dark";
                    if p.dark.replace(dark) != dark {
                        p.win
                            .style_context()
                            .remove_class(if dark { "day" } else { "night" });
                        css(&p.win, if dark { "night" } else { "day" });
                        let mut f = p.glass.borrow_mut();
                        let scale = p.win.scale_factor().max(1);
                        *f = material::background(
                            f.width() / scale,
                            f.height() / scale,
                            dark,
                            scale,
                        );
                        p.win.queue_draw();
                    }
                }
            });
        let weak = Rc::downgrade(self);
        self.watch.connect_changed(move |_| {
            if let Some(p) = weak.upgrade() {
                p.refresh_later()
            }
        });
        let weak = Rc::downgrade(self);
        if let Some(icons) = gtk::IconTheme::default() {
            icons.connect_changed(move |_| {
                if let Some(p) = weak.upgrade() {
                    p.refresh_later()
                }
            });
        }
    }
    fn refresh_later(self: &Rc<Self>) {
        if self.refresh.replace(true) {
            return;
        }
        let p = self.clone();
        glib::timeout_add_local_once(Duration::from_millis(450), move || {
            p.refresh.set(false);
            p.apps.replace(Catalog::load());
            p.icons.borrow_mut().clear();
            p.render(Transition::None);
        });
    }
    fn toggle(self: &Rc<Self>) {
        if self.win.is_visible() {
            self.hide();
            return;
        }
        self.generation.set(self.generation.get() + 1);
        let mon = monitor();
        let a = mon.workarea();
        let g = mon.geometry();
        let (w, h) = self.win.size();
        let edge = if g.y() + g.height() - a.y() - a.height() < 20 {
            g.y() + g.height() - 78
        } else {
            a.y() + a.height()
        };
        self.win
            .move_(a.x() + (a.width() - w) / 2, a.y().max(edge - h + 6));
        self.entry.grab_focus();
        let stamp = server_time(&self.win);
        self.win.show();
        self.win.present_with_time(stamp);
    }
    fn hide(self: &Rc<Self>) {
        self.generation.set(self.generation.get() + 1);
        self.win.hide();
        self.notice.set(self.notice.get() + 1);
        self.status.hide();
        self.pager.show();
        self.delta.set(0.);
        self.scroll_at.set(Instant::now() - Duration::from_secs(1));
        self.entry.reset_im_context();
        self.flush_size();
        let editing = self.editing.replace(false);
        if editing
            || self.page.get() != 0
            || self.view.get() != View::Home
            || self.selected.get().is_some()
            || !self.entry.text().is_empty()
        {
            self.home()
        }
    }
    fn open_view(self: &Rc<Self>, view: View) {
        self.view.set(view);
        self.page.set(0);
        self.render(Transition::Crossfade);
        self.entry.grab_focus();
    }
    fn home(self: &Rc<Self>) {
        self.page.set(0);
        self.view.set(View::Home);
        if self.entry.text().is_empty() {
            self.render(Transition::Crossfade)
        } else {
            self.entry.set_text("")
        }
        self.entry.grab_focus();
    }
    fn escape(self: &Rc<Self>) {
        if !self.entry.text().is_empty() {
            self.entry.set_text("")
        } else if self.editing.get() {
            self.edit()
        } else if self.view.get() != View::Home || self.page.get() > 0 {
            self.home()
        } else {
            self.hide()
        }
    }
    fn message(self: &Rc<Self>, s: &str) {
        self.status.set_text(s);
        self.status.show();
        self.pager.hide();
        let serial = self.notice.get() + 1;
        self.notice.set(serial);
        let p = self.clone();
        glib::timeout_add_local_once(Duration::from_millis(1250), move || {
            if p.notice.get() == serial {
                p.status.hide();
                p.pager.show()
            }
        });
    }
    fn edit(self: &Rc<Self>) {
        if self.editing.get() {
            self.flush_size();
        }
        self.editing.set(!self.editing.get());
        self.render(Transition::None);
        self.entry.grab_focus();
        if self.editing.get() {
            self.message("点击图标可添加或移除常用应用")
        }
    }
    fn pin(self: &Rc<Self>, i: usize) {
        let key = self.apps.borrow().apps[i].id.clone();
        let mut next = self.pins.borrow().clone();
        let removing = next.contains(&key);
        if removing {
            next.retain(|s| s != &key)
        } else {
            next.insert(0, key)
        }
        if write_pins(&next).is_err() {
            self.message("无法保存收藏");
            return;
        }
        self.pins.replace(next);
        self.render(Transition::None);
        self.message(if removing {
            "已从常用应用移除"
        } else {
            "已添加到常用应用"
        });
    }
    fn activate(self: &Rc<Self>, tile: Tile) {
        let ctx = gdk::Display::default().and_then(|d| d.app_launch_context());
        if let Some(c) = &ctx {
            c.set_timestamp(gtk::current_event_time())
        }
        let result = match tile {
            Tile::Group(i) => {
                self.open_view(View::Group(i));
                return;
            }
            Tile::App(i) if self.editing.get() => {
                self.pin(i);
                return;
            }
            Tile::App(i) => self.apps.borrow().apps[i].info.launch(&[], ctx.as_ref()),
            Tile::Place(i) => {
                let uri = gio::File::for_path(&self.apps.borrow().places[i].path).uri();
                gio::AppInfo::launch_default_for_uri(&uri, ctx.as_ref())
            }
        };
        if let Err(e) = result {
            eprintln!("{e}");
            self.message("无法打开，请确认应用仍然可用")
        } else {
            self.hide()
        }
    }
    fn icon(&self, item: &catalog::App, size: i32) -> gtk::Image {
        let scale = self.win.scale_factor().max(1);
        // Keep one high-resolution source per application and display scale.
        // Slider movement only resamples these pixels and never decodes SVGs again.
        let key = (item.id.clone(), scale);
        if let Some(icon) = item.info.icon() {
            let cached = self.icons.borrow().get(&key).cloned();
            let source = cached.or_else(|| {
                let theme = gtk::IconTheme::default()?;
                let info = theme.lookup_by_gicon_for_scale(
                    &icon,
                    size::MAX,
                    scale,
                    gtk::IconLookupFlags::FORCE_SIZE,
                )?;
                let pix = info.load_icon().ok()?;
                let mut icons = self.icons.borrow_mut();
                if icons.len() >= 144 {
                    icons.clear();
                }
                icons.insert(key, pix.clone());
                Some(pix)
            });
            if let Some(pix) = source {
                let edge = pix.width().max(pix.height());
                let scaled = |n: i32| ((n * size * scale + edge / 2) / edge).max(1);
                if let Some(surface) = pix
                    .scale_simple(
                        scaled(pix.width()),
                        scaled(pix.height()),
                        gtk::gdk_pixbuf::InterpType::Bilinear,
                    )
                    .and_then(|p| p.create_surface(scale, None::<&gdk::Window>))
                {
                    return gtk::Image::from_surface(Some(&surface));
                }
            }
            let im = gtk::Image::from_gicon(&icon, gtk::IconSize::Dialog);
            im.set_pixel_size(size);
            return im;
        }
        glyph("application-x-executable", size)
    }
    fn folder(&self, cat: &Catalog, i: usize) -> Row {
        let item = row(0);
        css(&item, "folder");
        if i == 4 {
            css(&item, "special")
        }
        let grid = gtk::Grid::new();
        grid.set_column_spacing(4);
        grid.set_row_spacing(4);
        grid.set_halign(Align::Center);
        grid.set_valign(Align::Center);
        add(&item, &grid, true);
        let px = (self.sizes.pixels() * 13 + 18) / 36;
        for (n, t) in cat.groups[i].iter().take(4).enumerate() {
            let image = match *t {
                Tile::Place(j) => {
                    let im = glyph(cat.places[j].icon, px - 3);
                    im.set_size_request(px, px);
                    css(&im, "place-mini");
                    im
                }
                Tile::App(j) => self.icon(&cat.apps[j], px),
                _ => continue,
            };
            grid.attach(&image, (n % 2) as i32, (n / 2) as i32, 1, 1)
        }
        item
    }
    fn tile(self: &Rc<Self>, t: Tile) -> gtk::Button {
        let cat = self.apps.borrow();
        let sz = self.sizes.pixels();
        let (item, title, tip) = match t {
            Tile::App(i) => {
                let a = &cat.apps[i];
                let item = row(0);
                css(&item, "badge");
                css(&item, color(&a.id));
                let f = match a.id.as_str() {
                    "chatgpt" => 0.97,
                    "org.gnome.Settings" => 0.94,
                    "org.gnome.Ptyxis" | "org.gnome.Terminal" => 0.87,
                    "snap-store_snap-store" => 0.89,
                    _ => 0.79,
                };
                add(&item, &self.icon(a, (f * sz as f64).round() as i32), true);
                (item, a.title.as_str(), a.display.clone())
            }
            Tile::Group(i) => (self.folder(&cat, i), GROUPS[i], GROUPS[i].to_string()),
            Tile::Place(i) => {
                let place = &cat.places[i];
                let item = row(0);
                css(&item, "badge");
                css(&item, "directory");
                add(&item, &glyph(place.icon, (sz as f64 * 0.58) as i32), true);
                (item, place.title, place.path.display().to_string())
            }
        };
        item.set_size_request(sz, sz);
        item.set_halign(Align::Center);
        item.set_valign(Align::Center);
        let overlay = gtk::Overlay::new();
        overlay.add(&item);
        if let Tile::App(i) = t {
            if self.editing.get() {
                let on = self.pins.borrow().contains(&cat.apps[i].id);
                let star = glyph(if on { "starred" } else { "non-starred" }, 15);
                css(&star, "mark");
                if on {
                    css(&star, "filled")
                }
                star.set_halign(Align::Center);
                star.set_valign(Align::Start);
                star.set_margin_start(sz - 12);
                overlay.add_overlay(&star);
                overlay.set_overlay_pass_through(&star, true);
            }
        }
        let body = col(if self.grid.shape.get().rows >= 4 {
            5
        } else if self.compact {
            7
        } else {
            10
        });
        body.set_valign(Align::Center);
        add(&body, &overlay, false);
        let name = label(title);
        name.set_ellipsize(pango::EllipsizeMode::End);
        // Let the homogeneous cell choose the available width. The natural
        // width of a long name must not expand a dense grid's toplevel.
        name.set_max_width_chars(1);
        name.set_halign(Align::Fill);
        name.set_xalign(0.5);
        add(&body, &name, false);
        if self.grid.shape.get().rows >= 4 || self.cols() >= 8 {
            css(&body, "dense");
        }
        let weak = Rc::downgrade(self);
        let b = button(&body, "tile", &tip, move || {
            if let Some(p) = weak.upgrade() {
                p.activate(t)
            }
        });
        if let Tile::App(i) = t {
            let weak = Rc::downgrade(self);
            b.connect_button_press_event(move |_, ev| {
                if ev.button() == 3 && ev.event_type() == gdk::EventType::ButtonPress {
                    if let Some(p) = weak.upgrade() {
                        p.pin(i)
                    }
                    Stop
                } else {
                    Proceed
                }
            });
        }
        b
    }
    fn tool(
        self: &Rc<Self>,
        left: bool,
        caption: &str,
        icon: &str,
        tip: &str,
        call: impl Fn(&Rc<Self>) + 'static,
    ) {
        let body = row(5);
        if left {
            add(&body, &glyph(icon, 14), false)
        }
        if !(self.editing.get() && self.grid.bounds.width < 565) {
            add(&body, &label(caption), false);
        }
        if !left {
            add(&body, &glyph(icon, 14), false)
        }
        let weak = Rc::downgrade(self);
        let b = button(&body, "tool", tip, move || {
            if let Some(p) = weak.upgrade() {
                call(&p)
            }
        });
        b.set_halign(if left { Align::Start } else { Align::End });
        b.set_valign(Align::Center);
        if !left && self.editing.get() {
            css(&b, "active")
        }
        add(if left { &self.left } else { &self.right }, &b, true);
    }
    fn header(self: &Rc<Self>, search: bool) {
        clear(&self.left);
        clear(&self.right);
        clear(&self.pager);
        self.status.hide();
        self.footer.set_halign(if self.editing.get() {
            Align::Fill
        } else {
            Align::Center
        });
        self.sizes.bar.set_visible(self.editing.get());
        self.grid.bar.set_visible(self.editing.get());
        self.entry
            .set_size_request(self.grid.search_width(self.editing.get()), -1);
        let back = if search {
            Some("搜索结果")
        } else {
            match self.view.get() {
                View::Home => None,
                View::All => Some("全部应用"),
                View::Group(i) => Some(GROUPS[i]),
            }
        };
        if let Some(title) = back {
            self.tool(true, title, "go-previous", "返回首页", Self::home);
        } else {
            self.tool(
                true,
                "全部应用",
                "view-grid",
                "按名称浏览全部应用",
                |p| p.open_view(View::All),
            );
        }
        if self.editing.get() {
            self.tool(false, "完成", "object-select", "完成编辑", Self::edit)
        } else {
            self.tool(
                false,
                "编辑",
                "document-edit",
                "调整行数、列数、图标大小和常用应用",
                Self::edit,
            )
        }
        self.left.show_all();
        self.right.show_all();
        let n = self.total.get();
        let page = self.page.get();
        if n > 1 {
            let weak = Rc::downgrade(self);
            let prev = button(&glyph("go-previous", 13), "arrow", "上一页", move || {
                if let Some(p) = weak.upgrade() {
                    p.change(-1);
                }
            });
            prev.set_sensitive(page > 0);
            add(&self.pager, &prev, false);
            for i in 0..n {
                if self.compact && self.editing.get() && page.abs_diff(i) > 1 {
                    continue;
                }
                if n > 9 && i != 0 && i != n - 1 && page.abs_diff(i) > 2 {
                    continue;
                }
                let dot = row(0);
                css(&dot, "bead");
                dot.set_halign(Align::Center);
                dot.set_valign(Align::Center);
                let weak = Rc::downgrade(self);
                let b = button(&dot, "page", &format!("第 {} 页", i + 1), move || {
                    if let Some(p) = weak.upgrade() {
                        p.go(i);
                    }
                });
                if page == i {
                    css(&b, "current")
                }
                add(&self.pager, &b, false);
            }
            let weak = Rc::downgrade(self);
            let next = button(&glyph("go-next", 13), "arrow", "下一页", move || {
                if let Some(p) = weak.upgrade() {
                    p.change(1);
                }
            });
            next.set_sensitive(page + 1 < n);
            add(&self.pager, &next, false);
        } else if self.view.get() != View::Home {
            let weak = Rc::downgrade(self);
            add(
                &self.pager,
                &button(
                    &label("返回首页"),
                    "return",
                    "返回首页",
                    move || {
                        if let Some(p) = weak.upgrade() {
                            p.home()
                        }
                    },
                ),
                false,
            );
        }
        self.pager.show_all()
    }
    fn render(self: &Rc<Self>, transition: Transition) {
        self.navigating.set(false);
        self.selected.set(None);
        let q = norm(&self.entry.text());
        let pages =
            self.apps
                .borrow()
                .pages(&self.pins.borrow(), self.capacity(), &q, self.view.get());
        self.total.set(pages.len());
        let page = self.page.get().min(pages.len() - 1);
        self.page.set(page);
        self.header(!q.is_empty());
        self.draw_tiles(pages[page].clone(), transition);
        if !q.is_empty() {
            self.select(0)
        }
    }
    fn draw_tiles(self: &Rc<Self>, results: Vec<Tile>, transition: Transition) {
        let mut btns = vec![];
        let body = gtk::Grid::new();
        body.set_column_homogeneous(true);
        body.set_row_homogeneous(true);
        body.set_column_spacing(4);
        body.set_row_spacing(3);
        if results.is_empty() {
            let blank = col(14);
            blank.set_valign(Align::Center);
            blank.set_hexpand(true);
            blank.set_vexpand(true);
            add(&blank, &glyph("system-search", 39), false);
            let msg = label("没有找到匹配的应用");
            msg.set_widget_name("empty");
            add(&blank, &msg, false);
            body.attach(&blank, 0, 0, 1, 1);
        } else {
            for i in 0..self.capacity() {
                let x = (i % self.cols()) as i32;
                let y = (i / self.cols()) as i32;
                if let Some(&t) = results.get(i) {
                    let b = self.tile(t);
                    body.attach(&b, x, y, 1, 1);
                    btns.push(b)
                } else {
                    body.attach(&row(0), x, y, 1, 1)
                }
            }
        }
        self.buttons.replace(btns);
        self.tiles.replace(results);
        let old = self.stack.visible_child();
        for child in self.stack.children() {
            if Some(&child) != old.as_ref() {
                self.stack.remove(&child)
            }
        }
        self.stack.set_transition_type(transition);
        self.stack.add(&body);
        body.show_all();
        self.stack.set_visible_child(&body);
    }
    fn go(self: &Rc<Self>, page: usize) -> bool {
        if page == self.page.get() || page >= self.total.get() {
            return false;
        }
        let old = self.page.replace(page);
        self.render(if page > old {
            Transition::SlideLeft
        } else {
            Transition::SlideRight
        });
        self.entry.grab_focus();
        true
    }
    fn change(self: &Rc<Self>, step: isize) -> bool {
        self.go(self.page.get().saturating_add_signed(step))
    }
    fn select(&self, index: usize) {
        let buttons = self.buttons.borrow();
        if buttons.is_empty() {
            return;
        }
        let index = index.min(buttons.len() - 1);
        if let Some(old) = self.selected.replace(Some(index)) {
            buttons[old].style_context().remove_class("selected")
        }
        css(&buttons[index], "selected");
    }
    fn key(self: &Rc<Self>, key: gdk::keys::Key) -> Propagation {
        use gdk::keys::constants as k;
        match key {
            k::Escape => {
                self.escape();
                return Stop;
            }
            k::Page_Up => {
                self.change(-1);
                return Stop;
            }
            k::Page_Down => {
                self.change(1);
                return Stop;
            }
            _ => (),
        }
        // The top-level already received this key. Check its logical focus
        // so the first arrow after a remap is handled even before seat focus settles.
        if !self.entry.is_focus() {
            return Proceed;
        }
        if (key == k::Left || key == k::Right)
            && !self.entry.text().is_empty()
            && !self.navigating.get()
        {
            return Proceed;
        }
        let step = match key {
            k::Right => 1,
            k::Left => -1,
            k::Up => -(self.cols() as isize),
            k::Down => self.cols() as isize,
            _ => return Proceed,
        };
        let mut idx = self.selected.get().map_or(0, |v| v as isize + step);
        let length = self.tiles.borrow().len() as isize;
        if idx >= length && self.change(1) {
            idx = 0
        }
        if idx < 0 && self.change(-1) {
            idx = self.tiles.borrow().len() as isize - 1
        }
        self.navigating.set(true);
        self.select(idx.max(0) as usize);
        Stop
    }
}
// Only send an activation message if a primary instance already exists.
// Do not load GTK or enumerate apps in the short-lived secondary process.
fn signal_running(preload: bool) -> bool {
    let Ok(bus) = gio::bus_get_sync(gio::BusType::Session, None::<&gio::Cancellable>) else {
        return false;
    };
    if preload {
        // An autostart may run after a manual launch. Do not toggle it,
        // or try to claim its D-Bus name as a second service.
        return bus
            .call_sync(
                Some("org.freedesktop.DBus"),
                "/org/freedesktop/DBus",
                "org.freedesktop.DBus",
                "NameHasOwner",
                Some(&(ID,).to_variant()),
                None,
                gio::DBusCallFlags::NO_AUTO_START,
                1500,
                None::<&gio::Cancellable>,
            )
            .ok()
            .and_then(|v| v.get::<(bool,)>())
            == Some((true,));
    }
    let args = glib::Variant::tuple_from_iter([glib::VariantDict::new(None).end()]);
    match bus.call_sync(
        Some(ID),
        "/local/raccoon/LakeMenu",
        "org.freedesktop.Application",
        "Activate",
        Some(&args),
        None,
        gio::DBusCallFlags::NO_AUTO_START,
        1500,
        None::<&gio::Cancellable>,
    ) {
        Ok(_) => true,
        Err(e) => e.matches(gio::IOErrorEnum::TimedOut),
    }
}

fn main() -> glib::ExitCode {
    let preload = env::args().any(|s| s == "--preload");
    if signal_running(preload) {
        return glib::ExitCode::SUCCESS;
    }
    // Let GTK choose the session backend and respect explicit GDK_BACKEND.
    // A Wayland session with XWayland also exports DISPLAY.
    let render = env::var_os("GDK_RENDERING");
    if render.is_none() {
        env::set_var("GDK_RENDERING", "image")
    }
    glib::set_prgname(Some(ID));
    glib::set_application_name("启动台");
    let app = gtk::Application::new(
        Some(ID),
        if preload {
            gio::ApplicationFlags::IS_SERVICE
        } else {
            gio::ApplicationFlags::empty()
        },
    );
    app.connect_startup(move |a| {
        if render.is_none() {
            env::remove_var("GDK_RENDERING")
        }
        let quit = gio::SimpleAction::new("quit", None);
        let weak = a.downgrade();
        quit.connect_activate(move |_, _| {
            if let Some(a) = weak.upgrade() {
                a.quit()
            }
        });
        a.add_action(&quit);
        let ui = Pad::new(a);
        if preload {
            ui.warm_up();
        }
        let weak = Rc::downgrade(&ui);
        a.connect_shutdown(move |_| {
            if let Some(p) = weak.upgrade() {
                p.flush_size();
            }
        });
        a.connect_activate(move |_| ui.toggle());
    });
    app.run_with_args(&[ID])
}
