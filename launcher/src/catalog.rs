use crate::data::*;
use gtk::{gio, glib, prelude::*};
use pinyin::ToPinyin;
use std::{collections::HashSet, fs, io, path::PathBuf};
use unicode_normalization::UnicodeNormalization;

#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum Tile {
    App(usize),
    Group(usize),
    Place(usize),
}
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum View {
    Home,
    All,
    Group(usize),
}
pub struct App {
    pub id: String,
    pub info: gio::DesktopAppInfo,
    pub title: String,
    pub display: String,
    pub key: String,
    search: String,
    extra: String,
    pub section: usize,
}
pub struct Place {
    pub title: &'static str,
    pub icon: &'static str,
    pub path: PathBuf,
}
pub struct Catalog {
    pub apps: Vec<App>,
    pub places: Vec<Place>,
    pub groups: [Vec<Tile>; 5],
}
pub fn norm(s: &str) -> String {
    s.trim().nfkc().collect::<String>().to_lowercase()
}
// Build both forms once per catalog refresh, including third-party names.
// Keep non-Han characters so mixed names like "WPS文档" match "wpswd".
fn add_pinyin(index: &mut String, names: &str) {
    for word in names.split_whitespace().filter(|w| !w.is_ascii()) {
        let mut full = String::new();
        let mut initials = String::new();
        for ch in word.chars() {
            if let Some(py) = ch.to_pinyin() {
                full.push_str(py.plain());
                initials.push_str(py.first_letter());
            } else {
                full.push(ch);
                initials.push(ch);
            }
        }
        if full != word {
            index.push(' ');
            index.push_str(&full);
            index.push(' ');
            index.push_str(&initials);
        }
    }
}
// GDesktopAppInfo drops translations outside the current locale. Read the
// Chinese label from the original file when building the search index.
fn chinese_name(info: &gio::DesktopAppInfo) -> Option<glib::GString> {
    let file = glib::KeyFile::new();
    file.load_from_file(info.filename()?, glib::KeyFileFlags::KEEP_TRANSLATIONS)
        .ok()?;
    file.string("Desktop Entry", "Name[zh_CN]")
        .or_else(|_| file.string("Desktop Entry", "Name[zh]"))
        .ok()
}
fn section(id: &str, cats: &str) -> usize {
    if let Some(i) = KNOWN.iter().position(|group| group.contains(&id)) {
        return i;
    }
    if cats
        .split(';')
        .any(|x| matches!(x, "Network" | "Development" | "WebBrowser"))
    {
        1
    } else if cats.split(';').any(|x| {
        matches!(
            x,
            "System" | "Settings" | "HardwareSettings" | "Security" | "Monitor"
        )
    }) {
        2
    } else {
        0
    }
}
fn prefs() -> PathBuf {
    glib::user_config_dir().join("raccoon-lake-menu/favorites.json")
}
pub fn read_pins(catalog: &Catalog) -> Vec<String> {
    let mut seen = HashSet::new();
    fs::read(prefs())
        .ok()
        .and_then(|s| serde_json::from_slice::<Vec<String>>(&s).ok())
        .unwrap_or_else(|| {
            DEFAULT
                .iter()
                .map(|&id| {
                    // Choose the installed Ubuntu equivalent only for fresh profiles.
                    let fallback = match id {
                        "org.gnome.Ptyxis" => "org.gnome.Terminal",
                        "net.nokyan.Resources" => "org.gnome.SystemMonitor",
                        "firefox_firefox" => "firefox",
                        _ => return id.to_string(),
                    };
                    let installed = |key: &str| catalog.apps.iter().any(|a| a.id == key);
                    if !installed(id) && installed(fallback) {
                        fallback
                    } else {
                        id
                    }
                    .to_string()
                })
                .collect()
        })
        .into_iter()
        .filter(|x| seen.insert(x.clone()))
        .collect()
}
pub fn write_pins(pins: &[String]) -> io::Result<()> {
    let p = prefs();
    fs::create_dir_all(p.parent().unwrap())?;
    glib::file_set_contents(p, &serde_json::to_vec(pins)?).map_err(io::Error::other)
}
fn places() -> Vec<Place> {
    use glib::UserDirectory::*;
    [
        ("主目录", "user-home", Some(glib::home_dir())),
        (
            "文档",
            "folder-documents",
            glib::user_special_dir(Documents),
        ),
        ("下载", "folder-download", glib::user_special_dir(Downloads)),
        ("图片", "folder-pictures", glib::user_special_dir(Pictures)),
        ("音乐", "folder-music", glib::user_special_dir(Music)),
        ("视频", "folder-videos", glib::user_special_dir(Videos)),
    ]
    .into_iter()
    .filter_map(|(title, icon, path)| {
        Some(Place {
            title,
            icon,
            path: path.filter(|p| p.is_dir())?,
        })
    })
    .collect()
}
impl Catalog {
    pub fn load() -> Self {
        let mut apps = vec![];
        for info in gio::AppInfo::all() {
            if !info.should_show() {
                continue;
            }
            let Some(uid) = info.id() else { continue };
            if uid == crate::ID.to_owned() + ".desktop" {
                continue;
            }
            let id = uid.trim_end_matches(".desktop").to_string();
            let Ok(info) = info.downcast::<gio::DesktopAppInfo>() else {
                continue;
            };
            let display = info.display_name().to_string();
            let names = alias(&id);
            let title = names
                .split_whitespace()
                .next()
                .unwrap_or(&display)
                .to_string();
            let key = norm(&info.name());
            // The base Name is often English even on a Chinese desktop.
            let base = info.string("Name").unwrap_or_default();
            let chinese = chinese_name(&info).unwrap_or_default();
            let labels = norm(&format!("{title} {display} {key} {names} {base} {chinese}"));
            let mut search = format!("{labels} {}", norm(&id));
            add_pinyin(&mut search, &labels);
            let extra = norm(&format!(
                "{} {}",
                info.keywords().join(" "),
                info.generic_name().unwrap_or_default()
            ));
            let section = section(&id, &info.categories().unwrap_or_default());
            apps.push(App {
                id,
                info,
                title,
                display,
                key,
                search,
                extra,
                section,
            });
        }
        apps.sort_by_cached_key(|a| (norm(&a.display), a.id.clone()));
        let places = places();
        let mut groups: [Vec<Tile>; 5] = Default::default();
        for (i, app) in apps.iter().enumerate() {
            groups[app.section].push(Tile::App(i));
        }
        for (n, group) in groups.iter_mut().enumerate().take(4) {
            group.sort_by_key(|tile| {
                if let Tile::App(i) = tile {
                    KNOWN[n]
                        .iter()
                        .position(|k| *k == apps[*i].id)
                        .unwrap_or(usize::MAX)
                } else {
                    0
                }
            });
        }
        groups[4] = (0..places.len()).map(Tile::Place).collect();
        Self {
            apps,
            places,
            groups,
        }
    }
    pub fn find(&self, query: &str) -> Vec<Tile> {
        let words: Vec<_> = query.split_whitespace().collect();
        let mut hits = vec![];
        for (i, a) in self.apps.iter().enumerate() {
            if !words
                .iter()
                .all(|w| a.search.contains(w) || a.extra.contains(w))
            {
                continue;
            }
            let rank = if a.key == query || norm(&a.title) == query {
                0
            } else if a.search.starts_with(query) || a.key.starts_with(query) {
                1
            } else if a.search.contains(&format!(" {query}")) {
                2
            } else if a.search.contains(query) {
                3
            } else {
                4
            };
            hits.push((rank, Tile::App(i)));
        }
        hits.sort_by_key(|pair| pair.0);
        hits.into_iter().map(|(_, t)| t).collect()
    }
    // A single sequence for the whole launchpad. Chunk only after the
    // unpinned apps have filled the space after favourites and folders.
    fn home_tiles(&self, pins: &[String]) -> Vec<Tile> {
        let mut tiles = Vec::with_capacity(self.apps.len() + self.groups.len());
        let mut pinned = vec![false; self.apps.len()];
        for key in pins {
            if let Some(i) = self.apps.iter().position(|app| &app.id == key) {
                if !pinned[i] {
                    tiles.push(Tile::App(i));
                    pinned[i] = true;
                }
            }
        }
        for (i, group) in self.groups.iter().enumerate() {
            if !group.is_empty() {
                tiles.push(Tile::Group(i));
            }
        }
        for (i, present) in pinned.into_iter().enumerate() {
            if !present {
                tiles.push(Tile::App(i));
            }
        }
        tiles
    }
    pub fn pages(
        &self,
        pins: &[String],
        capacity: usize,
        query: &str,
        view: View,
    ) -> Vec<Vec<Tile>> {
        let tiles = if !query.is_empty() {
            self.find(query)
        } else {
            match view {
                View::Home => self.home_tiles(pins),
                View::All => (0..self.apps.len()).map(Tile::App).collect(),
                View::Group(i) => self.groups[i].clone(),
            }
        };
        if tiles.is_empty() {
            return vec![vec![]];
        }
        tiles.chunks(capacity).map(<[Tile]>::to_vec).collect()
    }
}
