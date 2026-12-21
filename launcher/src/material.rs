use gtk::cairo::{Context, Format, ImageSurface, LinearGradient, RadialGradient};
fn rgb(c: u32) -> (f64, f64, f64) {
    (
        ((c >> 16) & 255) as f64 / 255.,
        ((c >> 8) & 255) as f64 / 255.,
        (c & 255) as f64 / 255.,
    )
}
pub fn background(w: i32, h: i32, dark: bool, scale: i32) -> ImageSurface {
    let surface = ImageSurface::create(Format::ARgb32, w * scale, h * scale).unwrap();
    surface.set_device_scale(scale.into(), scale.into());
    let c = Context::new(&surface).unwrap();
    let (w, h) = (w as f64, h as f64);
    let r = 31.;
    for (i, (x, y)) in [
        (w - r - 1., r + 1.),
        (w - r - 1., h - r - 1.),
        (r + 1., h - r - 1.),
        (r + 1., r + 1.),
    ]
    .into_iter()
    .enumerate()
    {
        let a = i as f64 * std::f64::consts::FRAC_PI_2;
        c.arc(x, y, r, a - std::f64::consts::FRAC_PI_2, a);
    }
    c.close_path();
    c.clip_preserve();
    c.save().unwrap();
    c.scale(w, h);
    let (base, flares) = if dark {
        (
            0x252542,
            [
                (0.20, 0.15, 0.77, 0x7169aa, 0.79),
                (-0.02, 0.58, 0.57, 0xbe7597, 0.48),
                (0.92, -0.10, 0.86, 0x4964b1, 0.80),
                (0.82, 0.94, 0.67, 0x141629, 0.85),
                (0.22, 1.12, 0.56, 0x4d61ac, 0.53),
            ],
        )
    } else {
        (
            0xdee4f7,
            [
                (0.00, 0.22, 0.79, 0xffddd3, 0.99),
                (0.46, 0.24, 0.42, 0xfff6e1, 0.74),
                (0.96, 0.06, 0.77, 0xa5caff, 0.88),
                (0.87, 1.02, 0.64, 0xd7cafa, 0.84),
                (0.03, 1.0, 0.65, 0xabd2f6, 0.91),
            ],
        )
    };
    let (r, g, b) = rgb(base);
    c.set_source_rgba(r, g, b, 0.92);
    c.paint().unwrap();
    for (x, y, size, color, a) in flares {
        let (r, g, b) = rgb(color);
        let grad = RadialGradient::new(x, y, 0., x, y, size);
        grad.add_color_stop_rgba(0., r, g, b, a);
        grad.add_color_stop_rgba(1., r, g, b, 0.);
        c.set_source(&grad).unwrap();
        c.paint().unwrap();
    }
    c.restore().unwrap();
    let shine = LinearGradient::new(0., 0., 0., h);
    shine.add_color_stop_rgba(0., 1., 1., 1., if dark { 0.52 } else { 0.95 });
    shine.add_color_stop_rgba(1., 1., 1., 1., if dark { 0.20 } else { 0.4 });
    c.set_source(&shine).unwrap();
    c.set_line_width(2.5);
    c.stroke().unwrap();
    surface
}
