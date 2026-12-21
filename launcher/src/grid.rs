// The grid is a separate preference. Dense layouts may constrain the displayed
// icon size, but do not change the user's chosen size for roomier layouts.
use super::*;
use std::{fs, path::PathBuf};

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Shape {
    pub rows: usize,
    pub cols: usize,
}
impl Shape {
    pub fn capacity(self) -> usize {
        self.rows * self.cols
    }
}
#[derive(Clone, Copy, Debug)]
pub struct Bounds {
    pub default: Shape,
    pub max: Shape,
    pub width: i32,
    pub compact: bool,
    available_w: i32,
    available_h: i32,
}
impl Bounds {
    pub fn new(width: i32, height: i32, compact: bool) -> Self {
        let available_w = width - if compact { 38 } else { 68 };
        let available_h = height - if compact { 124 } else { 150 };
        let default = Shape {
            rows: if height >= 454 { 3 } else { 2 },
            cols: if width >= 570 { 5 } else { 4 },
        };
        let max = Shape {
            rows: (available_h / 78).clamp(default.rows as i32, 5) as usize,
            cols: ((available_w + 4) / 72).clamp(default.cols as i32, 10) as usize,
        };
        Self {
            default,
            max,
            width,
            compact,
            available_w,
            available_h,
        }
    }
    pub fn fit(&self, shape: Shape) -> Shape {
        Shape {
            rows: shape.rows.clamp(2, self.max.rows),
            cols: shape.cols.clamp(2, self.max.cols),
        }
    }
    pub fn limit(&self, shape: Shape) -> i32 {
        // Keep space for the caption, the favourite star and the row gutters.
        let caption = if shape.rows >= 4 {
            30
        } else if self.compact {
            32
        } else {
            36
        };
        let horizontal = (self.available_w + 4) / shape.cols as i32 - 18;
        let vertical = self.available_h / shape.rows as i32 - caption;
        horizontal.min(vertical).clamp(size::MIN, size::MAX)
    }
}
fn path() -> PathBuf {
    glib::user_config_dir().join("raccoon-lake-menu/grid.json")
}
fn decode(data: &[u8]) -> Option<Shape> {
    let v: serde_json::Value = serde_json::from_slice(data).ok()?;
    let rows = v.get("rows")?.as_u64()?;
    let cols = v.get("columns")?.as_u64()?;
    if !(2..=5).contains(&rows) || !(2..=10).contains(&cols) {
        return None;
    }
    Some(Shape {
        rows: rows as usize,
        cols: cols as usize,
    })
}
pub fn read(bounds: Bounds) -> Shape {
    fs::read(path())
        .ok()
        .and_then(|b| decode(&b))
        .map(|s| bounds.fit(s))
        .unwrap_or(bounds.default)
}
fn save(value: Option<Shape>) -> std::io::Result<()> {
    let file = path();
    fs::create_dir_all(file.parent().unwrap())?;
    let data = value.map(|v| serde_json::json!({"rows":v.rows,"columns":v.cols}));
    glib::file_set_contents(file, &serde_json::to_vec(&data)?).map_err(std::io::Error::other)
}
pub struct Stepper {
    value: gtk::Label,
    pub minus: gtk::Button,
    pub plus: gtk::Button,
}
impl Stepper {
    fn new(bar: &Row, caption: &str, short: bool) -> Self {
        let minus = button(&label("−"), "step", &format!("减少{caption}"), || {});
        let plus = button(&label("+"), "step", &format!("增加{caption}"), || {});
        let value = label("");
        css(&value, "grid-value");
        value.set_width_chars(2);
        add(
            bar,
            &label(if short {
                caption.trim_end_matches('数')
            } else {
                caption
            }),
            false,
        );
        add(bar, &minus, false);
        add(bar, &value, false);
        add(bar, &plus, false);
        Self { value, minus, plus }
    }
    fn show(&self, value: usize, max: usize) {
        self.value.set_text(&value.to_string());
        self.minus.set_sensitive(value > 2);
        self.plus.set_sensitive(value < max);
    }
}
pub struct Controls {
    pub bar: Row,
    pub shape: Cell<Shape>,
    pub bounds: Bounds,
    pub rows: Stepper,
    pub cols: Stepper,
    pub reset: gtk::Button,
}
impl Controls {
    pub fn new(bounds: Bounds) -> Self {
        let shape = Cell::new(read(bounds));
        let short = bounds.width < 685;
        let bar = row(if short { 1 } else { 3 });
        css(&bar, "size-controls");
        css(&bar, "grid-controls");
        if short {
            css(&bar, "narrow");
        }
        bar.set_valign(Align::Center);
        let rows = Stepper::new(&bar, "行数", short);
        let separator = row(0);
        css(&separator, "separator");
        separator.set_valign(Align::Center);
        add(&bar, &separator, false);
        let cols = Stepper::new(&bar, "列数", short);
        let reset = if short {
            button(
                &glyph("edit-undo", 14),
                "reset-size",
                "恢复默认行列数",
                || {},
            )
        } else {
            button(&label("还原"), "reset-size", "恢复默认行列数", || {})
        };
        add(&bar, &reset, false);
        bar.show_all();
        bar.hide();
        bar.set_no_show_all(true);
        let controls = Self {
            bar,
            shape,
            bounds,
            rows,
            cols,
            reset,
        };
        controls.update();
        controls
    }
    fn update(&self) {
        let shape = self.shape.get();
        self.rows.show(shape.rows, self.bounds.max.rows);
        self.cols.show(shape.cols, self.bounds.max.cols);
        self.reset.set_sensitive(shape != self.bounds.default);
        self.bar
            .set_tooltip_text(Some(&format!("每页最多 {} 个图标", shape.capacity())));
    }
    pub fn search_width(&self, editing: bool) -> i32 {
        let width = self.bounds.width;
        if !editing {
            return if self.bounds.compact { 228 } else { 280 };
        }
        if width >= 685 {
            (width - 560).clamp(130, 212)
        } else {
            (width - 452).clamp(94, 182)
        }
    }
}
impl Pad {
    pub fn capacity(&self) -> usize {
        self.grid.shape.get().capacity()
    }
    pub fn cols(&self) -> usize {
        self.grid.shape.get().cols
    }
    pub fn wire_grid(self: &Rc<Self>) {
        for (btn, r, c) in [
            (&self.grid.rows.minus, -1, 0),
            (&self.grid.rows.plus, 1, 0),
            (&self.grid.cols.minus, 0, -1),
            (&self.grid.cols.plus, 0, 1),
            (&self.grid.reset, 0, 0),
        ] {
            let weak = Rc::downgrade(self);
            btn.connect_clicked(move |_| {
                let Some(ui) = weak.upgrade() else { return };
                let shape = ui.grid.shape.get();
                let next = if r == 0 && c == 0 {
                    None
                } else {
                    Some(Shape {
                        rows: shape.rows.saturating_add_signed(r),
                        cols: shape.cols.saturating_add_signed(c),
                    })
                };
                ui.reflow(next);
            });
        }
    }
    fn reflow(self: &Rc<Self>, requested: Option<Shape>) {
        let bounds = self.grid.bounds;
        let next = requested.map(|s| bounds.fit(s)).unwrap_or(bounds.default);
        if next == self.grid.shape.get() {
            return;
        }
        // The selection (or first visible item) keeps its index in the
        // current view. Only the number of items per page changes.
        let index = self.selected.get();
        let anchor = self.page.get() * self.capacity() + index.unwrap_or(0);
        self.grid.shape.set(next);
        self.grid.update();
        self.sizes.refit(bounds.limit(next));
        self.page.set(anchor / next.capacity());
        self.render(Transition::None);
        if index.is_some() {
            self.select(anchor % next.capacity());
        }
        if let Err(error) = save(requested.map(|_| next)) {
            eprintln!("无法保存行列数: {error}");
            self.message("无法保存行列数");
        }
    }
}
