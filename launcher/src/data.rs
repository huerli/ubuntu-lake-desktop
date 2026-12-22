// App labels, initial favorites and category order.
pub const GROUPS: &[&str] = &[
    "效率工具",
    "网络与开发",
    "系统工具",
    "语言与输入",
    "常用位置",
];
pub const DEFAULT: &[&str] = &[
    "org.gnome.Nautilus",
    "google-chrome",
    "firefox_firefox",
    "chatgpt",
    "org.gnome.Ptyxis",
    "org.gnome.TextEditor",
    "org.gnome.Calculator",
    "net.nokyan.Resources",
    "snap-store_snap-store",
    "org.gnome.Settings",
];
pub const KNOWN: &[&[&str]] = &[
    &[
        "org.gnome.Papers",
        "org.gnome.Evince",
        "org.gnome.Loupe",
        "org.gnome.eog",
        "org.gnome.clocks",
        "org.gnome.Characters",
        "org.gnome.font-viewer",
        "org.gnome.Yelp",
        "yelp",
        "org.gnome.TextEditor",
        "org.gnome.Calculator",
        "org.gnome.Nautilus",
    ],
    &[
        "rustdesk",
        "piulink",
        "Clash Verge",
        "orca-ide",
        "org.gnome.Sysprof",
        "nm-connection-editor",
        "org.gnome.Ptyxis",
        "org.gnome.Terminal",
        "chatgpt",
        "firefox_firefox",
        "firefox",
        "google-chrome",
    ],
    &[
        "org.gnome.DiskUtility",
        "org.gnome.baobab",
        "org.gnome.Logs",
        "desktop-security-center_desktop-security-center",
        "org.gnome.seahorse.Application",
        "org.gnome.Settings",
        "snap-store_snap-store",
        "net.nokyan.Resources",
        "org.gnome.SystemMonitor",
    ],
    &[
        "io.github.Gloridust.WowType.Config",
        "fcitx5-configtool",
        "gnome-language-selector",
        "kbd-layout-viewer5",
        "org.fcitx.Fcitx5",
        "org.fcitx.fcitx5-migrator",
    ],
];
pub fn alias(key: &str) -> &'static str {
    match key {
        "org.gnome.Nautilus" => "文件 文件管理器 资源管理器 wj wenjian explorer",
        "google-chrome" => "Chrome 谷歌 浏览器 liulanqi guge",
        "firefox_firefox" | "firefox" => "Firefox 火狐 浏览器 liulanqi huohu",
        "chatgpt" => "ChatGPT codex openai 聊天",
        "org.gnome.Ptyxis" | "org.gnome.Terminal" => {
            "终端 命令行 控制台 zhongduan zd shell console cmd"
        }
        "org.gnome.TextEditor" => "文本编辑器 记事本 wenben jishiben notepad",
        "org.gnome.Calculator" => "计算器 jisuanqi jsq calc",
        "net.nokyan.Resources" | "org.gnome.SystemMonitor" => {
            "系统资源 任务管理器 系统监视器 进程 内存 renwu renwuguanliqi task manager monitor cpu"
        }
        "snap-store_snap-store" => {
            "应用中心 商店 软件 安装 卸载 yingyong shangdian appcenter store"
        }
        "org.gnome.Settings" => "设置 系统设置 控制面板 shezhi sz control panel",
        "org.gnome.Yelp" | "yelp" => "帮助 bangzhu",
        "org.gnome.Loupe" | "org.gnome.eog" => "图像查看器 照片 图片 tupian",
        "org.gnome.Papers" | "org.gnome.Evince" => "文档查看器 pdf wendang",
        "org.gnome.clocks" => "时钟 闹钟 shizhong",
        "org.gnome.baobab" => "磁盘使用情况 空间",
        "org.gnome.DiskUtility" => "磁盘 cipan",
        "org.gnome.Logs" => "日志 rizhi",
        "org.gnome.Characters" => "字符 表情 emoji",
        "gnome-language-selector" => "语言支持 yuyan",
        "org.gnome.font-viewer" => "字体 ziti",
        "org.gnome.seahorse.Application" => "密码和密钥 mima",
        "update-manager" => "软件更新器 更新",
        "firmware-updater_firmware-updater" => "固件更新器",
        "desktop-security-center_desktop-security-center" => "安全中心",
        "nm-connection-editor" => "高级网络配置 网络 wangluo",
        "kbd-layout-viewer5" => "键盘布局",
        "org.fcitx.fcitx5-migrator" => "输入法迁移 fcitx shurufa",
        "nvidia-settings" => "NVIDIA显卡设置 nvidia xserver gpu",
        "Clash Verge" => "Clash 网络 verge",
        "orca-ide" => "Orca开发环境 IDE",
        "rustdesk" => "RustDesk 远程桌面 yuancheng",
        "org.fcitx.Fcitx5" => "Fcitx 输入法 shurufa",
        "fcitx5-configtool" => "输入法设置 shurufa fcitx",
        "io.github.Gloridust.WowType.Config" => "WowType 语音 设置",
        _ => "",
    }
}
pub fn color(key: &str) -> &'static str {
    match key {
        "org.gnome.Nautilus" => "azure",
        "google-chrome" => "paper",
        "firefox_firefox" | "firefox" => "blue",
        "chatgpt" => "paper",
        "org.gnome.Ptyxis" | "org.gnome.Terminal" => "plum",
        "org.gnome.TextEditor" => "pearl",
        "org.gnome.Calculator" => "graphite",
        "net.nokyan.Resources" | "org.gnome.SystemMonitor" => "ink",
        "snap-store_snap-store" => "orange",
        "org.gnome.Settings" => "silver",
        _ => "neutral",
    }
}
