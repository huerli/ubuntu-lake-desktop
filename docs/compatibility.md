# Ubuntu LTS 兼容性清单

## 1.3.0 的目标平台

两版使用同一份 Rust 源码、Cargo.lock、桌面脚本和扩展。请在目标系统运行 `./install.sh`，避免把在较新 glibc 上链接的程序直接复制到旧系统。下表的 24.04 数据来自本机，26.04 数据来自 Ubuntu 已签名的 Resolute 发布仓库及其软件包。组件版本用于说明本次检查范围，不锁定安全更新。

| 检查项 | Ubuntu 24.04 LTS | Ubuntu 26.04 LTS |
| --- | --- | --- |
| 系统及架构 | 24.04.5，amd64 本机 | 26.04，amd64 软件包索引 |
| GNOME / Mutter | 46.0 / 46.2，X11 和嵌套 Wayland 实测 | 50.1 / 50.1，检查配置和源码接口，完整会话待测 |
| X11、Wayland | 按会话选用，GTK 尊重 GDK_BACKEND | 原生 GNOME Wayland，兼容 XWayland 应用 |
| GTK 3 / GLib | 3.24.41 / 2.80.0 | 3.24.52 / 2.88.0 |
| GJS | 1.80.2 | 1.88.0 |
| Rust / Cargo | 1.75.0 与 1.99.1 通过构建 | 仓库工具链 1.93.1，待本版实机构建 |
| Ubuntu Dock | 90，gnome-shell-extension-ubuntu-dock | 105，gnome-shell-ubuntu-extensions |
| 壁纸、主题、Dock、快捷键 | 独立会话安装、重复应用和还原 | 已提取实际 schema，验证可用键、类型与取值 |
| 单按 Win、截图反馈扩展 | 内置扩展加载和卸载已测 | 使用同一 ESM 扩展，声明支持 50，待实测 |
| Snipaste | x86_64 全新安装及复用，X11 选区测试通过 | 相同 x86_64 安装逻辑，Wayland 授权和取图待测 |
| 合盖保护 | 检查 systemd 用户服务，模拟 AC、电池和开合 | 已检验设置兼容，真实设备及用户会话待测 |

[Ubuntu 官方发行说明](https://documentation.ubuntu.com/release-notes/26.04/summary-for-lts-users/#wayland-session)说明 26.04 的 GNOME 桌面只提供 Wayland 会话。出现 DISPLAY 并不意味着当前桌面为 X11。安装器优先读取 XDG_SESSION_TYPE，缺失时优先判断 WAYLAND_DISPLAY。钉钉名单定位、菜单占用键盘时的截图补救和首次登录的临时 Win 助手仅在 X11 会话工作。Wayland 使用 GNOME 扩展、媒体键服务和系统截图授权。

## 兼容逻辑

- `dpkg --print-architecture` 决定本机 DEB 的架构。官方 Snipaste 集成只面向 amd64，其他架构仅跳过该项。未验证其他硬件架构。
- 入口按发行版选择缺失的 Dock 软件包。GTK 3.24 用于启动台，GTK 4 的 GObject Introspection 接口用于解析快捷键。Cargo 使用 Rust 1.75 可读的锁文件。安装依赖前检查 dpkg 和 pkg-config，按缺项安装。
- 配置按 GSettings schema 与键检测，写入前检查键能否写入及支持的值域。没有 accent-color 的环境使用可用的 Yaru 主题。合盖保护不依赖已移除的旧 lid-close 键。
- Dock 左键切换使用 Ubuntu Dock 的 `click-action`，仅在支持 `previews` 且允许写入时应用。该项与图标尺寸分别保存和还原。可打开同一应用的两个窗口，点击 Dock 图标检查缩略图，再关闭其中一个窗口，检查单窗口直接切换。
- 扩展见[GNOME 50 迁移指南](https://gjs.guide/extensions/upgrading/gnome-shell-50.html)。单按 Win 使用 Mutter overlay-key，截图扩展沿用 [GNOME 50 截图服务](https://github.com/GNOME/gnome-shell/blob/50.0/js/ui/screenshot.js) 的权限检查。设置登记和扩展实际加载分别报告。
- `./install.sh status` 列出桌面会话、启动台总线、扩展、关键设置、快捷键、合盖抑制锁及 X11 助手状态。已在 GNOME 中全局停用用户扩展、手动修改过的预设以及无法识别的同名服务不会被强行覆盖。

## 实机验收

1. 在测试账号记录收藏、原壁纸、按键和电源设置，执行 `./install.sh check`、`./install.sh`、`./install.sh status`。全新扩展在下一次正常登录后再次查看加载状态。
2. 切换亮暗，检查壁纸和 Dock。单按 Win 切换启动台，在展开与收起时分别测试文件快捷键、搜索、翻页、常用项、图标大小和行列数。
3. 在获准截图的窗口测试截图、贴图、Print Screen 和其他提示音。X11 增测菜单和双屏钉钉名单。Wayland 验证桌面门户授权和截图反馈。
4. 在有本地恢复途径的笔记本上，分别在接电和电池状态下检查合盖超过空闲超时后的连接，以及合盖中切换电源的行为。开盖后检查锁屏、空闲省电和 `lid status`。
5. 手调尺寸和收藏，再次安装并还原。确认手调项保留、项目新增项撤销。记录启动台循环开合后的 RSS、线程、文件描述符及退出后的总线状态。已有结果见[验证记录](verification.md)。
