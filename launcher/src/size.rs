// Size controls stay outside the page stack so dragging never recreates the slider.
use super::*;
use std::{fs, path::PathBuf};

pub const MIN: i32 = 48;
pub const MAX: i32 = 96;

fn path() -> PathBuf {
    glib::user_config_dir().join("raccoon-lake-menu/icon-size.json")
}

fn read(default: i32) -> i32 {
    fs::read(path())
        .ok()
        .and_then(|data| serde_json::from_slice::<i32>(&data).ok())
        .filter(|value| (MIN..=MAX).contains(value))
        .unwrap_or(default)
}

pub struct SizeControls {
    pub bar: Row,
    pub slider: gtk::Scale,
    pub max: Cell<i32>,
    preferred: Cell<i32>,
    syncing: Cell<bool>,
    pub default: i32,
    pub smaller: gtk::Button,
    pub larger: gtk::Button,
    pub reset: gtk::Button,
    value: gtk::Label,
    pending: RefCell<Option<glib::SourceId>>,
    queued: Cell<bool>,
}

impl SizeControls {
    pub fn new(compact: bool, width: i32, max: i32) -> Self {
        let default = if compact { 58 } else { 72 };
        let preferred = read(default);
        let slider = gtk::Scale::with_range(
            Orientation::Horizontal,
            MIN.into(),
            max.max(MIN + 1).into(),
            1.,
        );
        slider.set_draw_value(false);
        slider.set_round_digits(0);
        slider.set_increments(1., 4.);
        slider.set_value(preferred.min(max).into());
        slider.set_sensitive(max > MIN);
        slider.set_size_request(
            if width < 570 {
                78
            } else if compact {
                105
            } else {
                152
            },
            -1,
        );
        slider.set_tooltip_text(Some("拖动调整图标大小"));
        if let Some(a) = slider.accessible() {
            a.set_name("图标大小（像素）");
        }
        let bar = row(if compact { 3 } else { 6 });
        css(&bar, "size-controls");
        bar.set_valign(Align::Center);
        let adjust = |symbol: &str, tip: &str, step: f64| {
            let control = slider.clone();
            button(&label(symbol), "step", tip, move || {
                control.set_value(control.value() + step)
            })
        };
        let smaller = adjust("−", "缩小图标", -4.);
        let larger = adjust("+", "放大图标", 4.);
        let reset = button(&label("默认"), "reset-size", "恢复默认图标大小", || {});
        let value = label("");
        value.set_width_chars(5);
        if width >= 540 {
            add(&bar, &label("图标大小"), false);
        }
        add(&bar, &smaller, false);
        add(&bar, &slider, false);
        add(&bar, &larger, false);
        add(&bar, &value, false);
        add(&bar, &reset, false);
        bar.show_all();
        bar.hide();
        bar.set_no_show_all(true);
        let controls = Self {
            bar,
            slider,
            default,
            max: Cell::new(max),
            preferred: Cell::new(preferred),
            syncing: Cell::new(false),
            smaller,
            larger,
            reset,
            value,
            pending: Default::default(),
            queued: Cell::new(false),
        };
        controls.update_label();
        controls
    }
    pub fn pixels(&self) -> i32 {
        self.slider.value().round() as i32
    }
    pub fn refit(&self, max: i32) {
        self.syncing.set(true);
        self.max.set(max);
        self.slider.set_range(MIN.into(), max.max(MIN + 1).into());
        self.slider.set_sensitive(max > MIN);
        self.slider.set_value(self.preferred.get().min(max).into());
        self.update_label();
        self.syncing.set(false);
    }
    fn update_label(&self) {
        let px = self.pixels();
        self.value.set_text(&format!("{px} px"));
        self.smaller.set_sensitive(px > MIN);
        self.larger.set_sensitive(px < self.max.get());
        self.reset
            .set_sensitive(self.preferred.get() != self.default);
        let tip = if self.max.get() < MAX {
            format!(
                "当前布局最大 {} 像素，减少行数或列数可放大图标",
                self.max.get()
            )
        } else {
            "拖动调整图标大小".to_string()
        };
        self.slider.set_tooltip_text(Some(&tip));
    }
    fn save(&self) -> std::io::Result<()> {
        let target = path();
        fs::create_dir_all(target.parent().unwrap())?;
        // A reset follows the default of the current screen, including compact layouts.
        let px = self.preferred.get();
        let saved = (px != self.default).then_some(px);
        glib::file_set_contents(target, &serde_json::to_vec(&saved)?).map_err(std::io::Error::other)
    }
}

impl Pad {
    pub fn wire_sizes(self: &Rc<Self>) {
        let weak = Rc::downgrade(self);
        self.sizes.slider.connect_value_changed(move |_| {
            let Some(p) = weak.upgrade() else { return };
            if p.sizes.syncing.get() {
                return;
            }
            p.sizes.preferred.set(p.sizes.pixels());
            p.size_changed();
        });
        let weak = Rc::downgrade(self);
        self.sizes.reset.connect_clicked(move |_| {
            if let Some(p) = weak.upgrade() {
                p.sizes.preferred.set(p.sizes.default);
                p.sizes.refit(p.sizes.max.get());
                p.size_changed();
            }
        });
    }
    fn size_changed(self: &Rc<Self>) {
        let p = self;
        p.sizes.update_label();
        // Coalesce pointer samples, using the most recent size for the next frame.
        if !p.sizes.queued.replace(true) {
            let ui = p.clone();
            glib::timeout_add_local_once(Duration::from_millis(16), move || {
                ui.sizes.queued.set(false);
                if ui.editing.get() {
                    let tiles = ui.tiles.borrow().clone();
                    let previous = ui.selected.get();
                    ui.draw_tiles(tiles, Transition::None);
                    if let Some(index) = previous {
                        ui.select(index)
                    }
                }
            });
        }
        if let Some(id) = p.sizes.pending.take() {
            id.remove();
        }
        let ui = p.clone();
        let id = glib::timeout_add_local_once(Duration::from_millis(200), move || {
            ui.sizes.pending.take();
            ui.save_size();
        });
        p.sizes.pending.replace(Some(id));
    }
    fn save_size(self: &Rc<Self>) {
        if let Err(error) = self.sizes.save() {
            eprintln!("无法保存图标大小: {error}");
            self.message("无法保存图标大小");
        }
    }
    pub fn flush_size(self: &Rc<Self>) {
        if let Some(id) = self.sizes.pending.take() {
            id.remove();
            self.save_size();
        }
    }
}
