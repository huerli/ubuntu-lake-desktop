# Ubuntu Lake Desktop · 湖畔桌面

为 Ubuntu 26.04 GNOME 准备的桌面配置和 Rust / GTK 3 应用启动台。可以只运行启动台，也可以套用日夜壁纸、紫色主题和底部居中的 Dock。

<p align="center"><img src="preview/launcher.png" width="680" alt="湖畔启动台的搜索框、应用网格和分类文件夹"></p>

| 晨景 | 夜景 |
| --- | --- |
| ![湖畔晨景](wallpapers/Lake-Dawn.png) | ![湖畔夜景](wallpapers/Lake-Night.png) |

## 使用启动台

- 输入应用名称或内置的中文、拼音别名。方向键选择，回车打开，Esc 返回或收起。
- 用滚轮、翻页按钮或 Page Up / Page Down 浏览。常用应用和分类文件夹排在前面，其余应用依次补位。
- 点右上角「编辑」调整常用应用、每页行列数和图标大小。图标支持 48–96 像素，空间不足时会限制上限。
- 桌面预设为 5 行 × 6 列、48 像素。启动台根据可用空间适配，小屏上可能显示更少的行列。
- 启动台使用会话 D-Bus 维持单实例。再次运行可切换显示状态，登录时预加载能减少首次打开的等待。

## 从源码运行

目标环境为 Ubuntu 26.04、GNOME 50。构建需要 Rust、Cargo、GTK 3 开发包和 C 工具链。首次构建会下载 Cargo.lock 中的依赖。

```bash
sudo apt install build-essential pkg-config libgtk-3-dev rustc cargo
./start.sh
```

## 构建并安装

在仓库根目录运行。下例适用于 amd64，其他架构请使用实际生成的文件名。

```bash
./scripts/build-deb.sh
sudo apt install ./dist/ubuntu-lake-desktop_1.2.1_amd64.deb
lake-launchpad
```

安装包提供程序、应用菜单入口、图标、壁纸和配置脚本。安装时不会写入用户配置。若当前会话已有同名启动台，先运行 `gapplication action local.raccoon.LakeMenu quit` 退出原进程，再启动新版本。同名的用户级桌面入口会优先于系统入口。

## 可选桌面配置

在已登录的 GNOME 会话中以普通用户运行。需要 Yaru 紫色主题，Dock 样式依赖 Ubuntu Dock。脚本会保留现有 Dock 收藏，把尚未固定的启动台放在首位，并隐藏原来的应用网格按钮。日夜壁纸随系统亮暗偏好切换。

```bash
/usr/share/ubuntu-lake-desktop/scripts/desktop.sh apply
```

如需自定义预设，在首次执行上面的命令时追加对应参数，可同时使用。

| 参数 | 作用 |
| --- | --- |
| `--dock-size 36` | 指定底部 Dock 的图标大小。 |
| `--lid-awake` | 为当前账号开启合盖保持运行。 |
| `--shortcuts` | 将打开主文件夹的快捷键设为 Win + E 和 Ctrl + Alt + E。 |
| `--super` | 单按 Win 切换启动台。先为当前用户安装并启用 [Super Key](https://extensions.gnome.org/extension/5188/super-key/) 扩展，组合键继续由 GNOME 处理。 |

脚本只在缺少对应文件时写入布局预设和登录预加载入口。重新登录可启用预加载。启动台设置保存在 `~/.config/raccoon-lake-menu/`，快照保存在 `~/.local/state/ubuntu-lake-desktop/`，均遵循 XDG 目录设置。

### 合盖保持运行与 Dock 图标大小

若只想调整这两项，在仓库根目录运行以下命令即可。它们不要求安装启动台，也不改动壁纸、收藏或 Snipaste。使用 DEB 时把 `./scripts/desktop.sh` 换成 `/usr/share/ubuntu-lake-desktop/scripts/desktop.sh`。请在当前用户的 GNOME 会话中操作，勿用 sudo。

```bash
./scripts/desktop.sh lid on
./scripts/desktop.sh dock size 36
./scripts/desktop.sh lid status
./scripts/desktop.sh dock status
```

| 目的 | 命令 |
| --- | --- |
| 在系统界面手动调整 | `./scripts/desktop.sh dock settings`，找到 Dock 下的 Icon Size 滑块 |
| 精确设置 Dock 图标大小 | `./scripts/desktop.sh dock size 36`，可选 16 至 64 的整数 |
| 还原之前的 Dock 图标大小 | `./scripts/desktop.sh dock restore` |
| 还原合盖策略和移除保护服务 | 打开笔记本盖，运行 `./scripts/desktop.sh lid off` 或 `./scripts/desktop.sh lid restore` |

**Dock** 的大小由 Ubuntu Dock 管理。初次应用桌面配置时默认使用 36 像素，已经手动设置过的尺寸会保留。传入 `--dock-size` 可以指定尺寸。还原会保留后来通过滑块改动的值。启动台网格的图标大小仍在启动台「编辑」中调整。

**合盖保护** 按需启用，需要 systemd 用户服务、GNOME 会话和 GJS。接电和电池模式下都阻止合盖触发自动挂起，合盖期间也暂时抑制 GNOME 的空闲挂起。开盖后释放临时限制。脚本不更改空闲计时、锁屏、电源键、手动挂起设置或系统级 logind 配置。保护仅在登录会话中生效，合盖后仍会消耗电量。装包携带前请手动挂起或关机。

启用时安装用户服务 `lid-awake.service`。状态命令会检查服务进程是否持有合盖抑制锁。已有的原版合盖服务可以继续使用，脚本只识别文件完全匹配的旧版，遇到其他同名文件会停止。还原后会把服务文件备份到 XDG 状态目录，保留后来手动改动的电源选项。

也可在首次应用整套桌面时选用两项设置。

```bash
./scripts/desktop.sh apply --lid-awake --dock-size 36
```

整体 `restore` 会撤销这次桌面预设新启用的保护及尺寸设置。单独启用的保护和单独设置的尺寸由上表命令还原。相关记录保存在 `$XDG_STATE_HOME/ubuntu-lake-desktop/`，默认位于 `~/.local/state/ubuntu-lake-desktop/`。如需彻底移除，请在卸载 DEB 前按需还原这些独立设置。

## Snipaste 截图与贴图（可选）

在 Ubuntu 26.04 的 GNOME 桌面中，以普通用户安装 [Snipaste 2.11.3 官方 Linux 版](https://www.snipaste.com/download.html)。仅支持 x86_64。应用在用户目录运行，无需 FUSE。安装会为当前账号添加应用菜单、登录自启和两条快捷键，默认关闭第三方截图的快门声和白闪。此功能独立于壁纸和 Dock 预设，可以单独安装和移除。

```bash
sudo apt install curl gjs gir1.2-gtk-4.0 desktop-file-utils squashfs-tools procps
./scripts/desktop.sh snipaste install
```

也可以使用已下载的同版本官方 AppImage，安装脚本会先校验 SHA-256。使用 DEB 时，把下方命令中的 `./scripts/desktop.sh` 换成 `/usr/share/ubuntu-lake-desktop/scripts/desktop.sh`。

```bash
./scripts/desktop.sh snipaste install ~/Downloads/Snipaste-2.11.3-x86_64.AppImage
```

| 默认按键 | 操作 |
| --- | --- |
| Ctrl + Alt + A | 框选截图。Wayland 首次使用时，请在 GNOME 提示中决定是否允许截图。 |
| Ctrl + Alt + S | 把剪贴板中的图片或文字贴到屏幕上。 |
| Print Screen | 保留 GNOME 自带截图。 |

- 按 Win 搜索 Snipaste、截图、贴图、jietu 或 tietu。点图标打开 Snipaste 菜单，可进入首选项。快捷键在后台程序退出后也能自动启动它。
- 在「设置 → 键盘 → 查看及自定义快捷键 → 自定义快捷键」修改两条 Snipaste 绑定。安装前检查常用系统键位和已有自定义快捷键，如有冲突会停止。重复安装保留手动调整。
- 可执行 `./scripts/desktop.sh snipaste status` 检查绑定，`snipaste shortcuts` 打开系统键盘设置，`snipaste menu` 打开托盘菜单。后两项同样使用 `./scripts/desktop.sh` 前缀。
- 移除前从系统托盘退出 Snipaste，再运行 `./scripts/desktop.sh snipaste remove`。只撤下本集成管理的快捷键和入口，安装文件备份到 XDG 数据目录的 `ubuntu-lake-desktop/snipaste-removed.*`。个人配置和历史记录保留在 `~/.snipaste/`。卸载 DEB 前可以先移除此集成。

仓库和 DEB 只提供集成脚本。第三方软件按需从官方站点获取，使用前请查看其[许可说明](https://www.snipaste.com/)。命令行为参考 [Snipaste 官方文档](https://github.com/Snipaste/feedback/wiki/Command-Line-Options)。

### 关闭截图快门声和白闪

安装 Snipaste 时，脚本会检查 GNOME 扩展 [Disable Screenshot Flash and Sound](https://extensions.gnome.org/extension/10009/disable-screenshot-flash-and-sound/)。首次安装扩展时，请在 GNOME 对话框中确认。已经安装的扩展直接复用。取消安装或暂时无法连接扩展站时，截图与贴图仍可使用。

旧版用户可以在仓库根目录单独补上此设置，无需重装 Snipaste。

```bash
./scripts/desktop.sh snipaste quiet on
./scripts/desktop.sh snipaste status
```

| 命令（接在 `./scripts/desktop.sh snipaste` 后） | 作用 |
| --- | --- |
| `quiet on` | 关闭快门声与白闪。确认扩展处于活动状态后才报告已生效。 |
| `quiet off` | 停用扩展，恢复 GNOME 默认截图反馈。 |
| `quiet restore` | 还原首次接管前的启用状态，清除该项记录。 |

扩展针对 GNOME 的全屏截图接口，其他使用同一接口的工具也会受影响。系统提示音、原生 Print Screen 快捷键和截图授权提示不变。Snipaste 自己在复制或保存时发出的声音由其首选项管理。

脚本把原有启用状态和最近一次设置保存在 `$XDG_DATA_HOME/ubuntu-lake-desktop/snipaste/quiet.json`（数据目录默认为 `~/.local/share`）。重新安装时保留已记录的选择。移除 Snipaste 集成时自动执行 `quiet restore`，保留后来在 GNOME 中手动改动的状态。新下载的扩展在还原时只停用，文件仍留在用户目录中。扩展代码由 GNOME 管理，不打入 DEB 或仓库。

## 还原与卸载

切换参数前先还原。使用过 Super Key 时，先还原再卸载扩展。脚本逐项检查当前值，保留应用预设后又改过的项目。Dock 收藏按整张列表比较，若后来改过列表，卸载后可手动取消固定启动台。

```bash
/usr/share/ubuntu-lake-desktop/scripts/desktop.sh restore
gapplication action local.raccoon.LakeMenu quit  # 仅在启动台运行时执行
sudo apt remove ubuntu-lake-desktop
```

## 仓库内容

`launcher/` 是原生启动台源码，`profiles/` 包含通用布局、预加载入口和合盖保护服务模板。仓库不包含个人收藏清单、完整系统配置或第三方 GNOME 扩展。壁纸为生成式图像，截图中的应用图标归各自权利人所有。

查看[验证记录](docs/verification.md)和[变更记录](docs/releases/UNRELEASED.md)。
