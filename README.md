# Ubuntu Lake Desktop · 湖畔桌面

## 快速开始

在 Ubuntu 24.04 LTS 或 26.04 LTS 的 GNOME 桌面中，以日常登录账号打开终端。首次获取源码需要 Git。

```bash
git clone https://github.com/huerli/ubuntu-lake-desktop.git
cd ubuntu-lake-desktop
./install.sh
```

已有源码时在仓库根目录运行 `./install.sh` 即可。脚本检测系统、架构、GNOME、会话及已有扩展。仅在缺少依赖时通过 sudo 调用 APT。首次编译需要访问 Cargo 仓库，首次获取 Snipaste 需要访问官网。**请勿用 sudo 运行整个脚本。**

安装会从源码构建 Rust 启动台和 X11 助手，生成并核对本机 DEB，然后解包到当前用户目录，应用日夜壁纸、Dock、快捷键、预加载、Snipaste 与合盖保护，并显示实际状态。不会重启、注销或重载 GNOME Shell。首次添加的扩展可能在下次正常登录后才生效。X11 可在本次登录期间使用临时单键助手。

```bash
./install.sh check           # 只查看环境、现有扩展和缺少的依赖
./install.sh build           # 安装缺少的依赖，生成 dist/ 下的本机 DEB
./install.sh status          # 查看当前功能状态
./install.sh apply           # 用已部署的版本重新应用配置，不重新编译
./install.sh dock size 36    # 单独指定 Dock 图标大小
./install.sh dock previews on  # 单独启用 Dock 窗口缩略图
./install.sh lid off         # 开盖后停用合盖保护
./install.sh restore         # 还原本次部署的配置和用户入口
```

可在首次安装时组合使用 `--no-super`、`--no-snipaste`、`--no-popups`、`--no-lid` 跳过相应功能。再次执行时这些选项只跳过配置，已启用的功能可按下文单独关闭。`--dock-size 36` 指定首次应用的尺寸。`--snipaste-file 文件路径` 可使用已下载的同版本官方 AppImage。

## 使用启动台

<p align="center"><img src="preview/launcher.png" width="680" alt="湖畔启动台的搜索框、应用网格和分类文件夹"></p>

| 快捷键 | 操作 |
| --- | --- |
| 单按左 Win | 切换 Rust 启动台。位于 GNOME 概览时先退出概览。 |
| Win + E、Ctrl + Alt + E | 打开主文件夹，启动台显示时也可使用。 |
| 方向键、Enter、Esc | 选择、打开、返回上一级或收起。 |
| Page Up、Page Down、滚轮 | 翻页。 |
| Ctrl + Alt + A、Ctrl + Alt + S | 分别调用 Snipaste 截图、贴图。 |
| Print Screen | 保留 GNOME 系统截图入口。 |

- 在搜索框输入中文、拼音全拼、首字母或英文。常用应用和分类文件夹在前，其余应用排序后自动补位。右键可调整常用项。
- 点「编辑」设置图标大小和每页行列数，首次预设为 5 行 × 6 列、48 像素。图标可选 48–96 像素，可用空间较小时上限随屏幕调整。已有布局保留在 `~/.config/raccoon-lake-menu/`。
- 启动台使用会话 D-Bus 单实例，登录时预加载。运行 `lake-launchpad` 可直接切换，运行 `gapplication action local.raccoon.LakeMenu quit` 退出后台进程。下次启动或登录时会再次运行。
- 内置扩展接收 Mutter 的单键事件，组合键交给 GNOME。默认停用可能争用 Win 的 ArcMenu 和旧 Super Key 扩展，保留原配置供还原。全局关闭用户扩展时尊重该设置。Wayland 首次登录前可先点 Dock 中的启动台图标。
- 文件快捷键合并到 GNOME 的「主文件夹」。安装程序检查系统和自定义按键，遇到其他绑定会提示并保留原用途。Snipaste 的两条绑定冲突时该组件停止安装，其他组件仍可使用。

## 外观和单项设置

| 晨景 | 夜景 |
| --- | --- |
| ![湖畔晨景](wallpapers/Lake-Dawn.png) | ![湖畔夜景](wallpapers/Lake-Night.png) |

保留 GNOME 浅色或深色偏好，按当前偏好选择 Yaru 紫色主题。系统切换亮暗时使用相应湖畔壁纸。Ubuntu Dock 使用底部居中、悬浮圆角和半透明背景。启动台固定在收藏前端，原有收藏顺序保持。Dock 图标默认 36 像素，优先保留已有手动尺寸。

**Dock 窗口切换**　左键点击只有一个窗口的应用会直接切到该窗口。同一应用有多个窗口时，图标上方会弹出缩略图，点击即可切换，桌面保持原大小。安装、应用预设和 `dock-style` 默认启用这项设置，保留已自定义的左键行为。Win 键、Alt+Tab 和右键菜单不受这项设置影响。

已有旧版部署时，拉取最新源码后可直接运行 `./scripts/desktop.sh dock previews on`，无需重新安装桌面。将 `on` 换为 `status` 或 `restore` 可以查看或还原。若此前已经启用缩略图，命令会保留该选择。

用户安装后，在仓库根目录执行下列命令，或将 `./install.sh` 换为 `lake-desktop`。若新建的 `~/.local/bin` 尚未进入 PATH，可使用完整路径 `~/.local/bin/lake-desktop`。

| 命令 | 用途 |
| --- | --- |
| `./install.sh appearance`、`./install.sh dock-style` | 单独应用外观或 Dock 样式。 |
| `./install.sh dock status`、`./install.sh dock settings` | 查看图标大小和左键切换方式，或打开 Ubuntu 设置中的尺寸滑块。 |
| `./install.sh dock previews on`、`./install.sh dock previews restore` | 单独启用窗口缩略图或恢复原来的左键行为。保留之后手动选择的其他模式。 |
| `./install.sh dock size 42`、`./install.sh dock restore` | 设置 16–64 像素或还原尺寸。 |
| `./install.sh launcher`、`./install.sh super`、`./install.sh shortcuts` | 单独配置启动台预设、Win 键、文件管理器快捷键。 |
| `./install.sh popups apply`、`./install.sh popups status`、`./install.sh popups restore` | 安装、检查或还原 X11 弹窗助手。 |
| `./install.sh lid on`、`./install.sh lid status` | 开启或检查合盖保护及 logind 抑制锁。 |
| `./install.sh lid off`、`./install.sh lid restore` | 开盖后停用服务和登录自启，或还原并归档服务文件。 |

## Snipaste 和弹窗

amd64 优先复用 `~/.local/opt/snipaste/squashfs-root` 中的现有安装及原登录项，保留已有 Alt+A。全新安装从[官网](https://www.snipaste.com/download.html)下载 2.11.3 x86_64，校验固定 SHA-256 后解包运行，无需 FUSE。仓库和 DEB 不含第三方应用。其他架构跳过该组件。

```bash
./install.sh snipaste install      # 也可在后面指定同版本 AppImage
./install.sh snipaste shortcuts    # 打开 GNOME 键盘设置
./install.sh snipaste menu         # 打开托盘菜单
./install.sh snipaste status
./install.sh snipaste quiet on     # 可换成 off 或 restore
./install.sh snipaste restore
```

- GNOME「设置 → 键盘 → 自定义快捷键」可修改截图、贴图。安装后保留手动调整。Wayland 可能要求截图授权。
- 自动匹配 GNOME 46 或 50，优先复用已生效的旧静音扩展，否则使用内置扩展。扩展关闭第三方全屏截图接口的快门声和白闪，其他使用该接口的程序也受影响。保留 Print Screen、截图授权和其他提示音。Snipaste 自身的复制、保存提示由其首选项管理。
- X11 应用菜单占用键盘时，助手为默认截图按键及已配置的旧 Alt+A 补发一次请求。遇到按 Alt 就收起的菜单，可在菜单打开时使用 Ctrl+Print Screen。只对能确认的菜单在截图界面就绪后释放抓取。关闭对应的快捷键也会停用其补救路径。
- 钉钉助手按实际宽高识别和定位已读、未读名单，核对窗口类型、当前尺寸提示和同进程聊天父窗口。名单打开期间，移动、缩放聊天窗口或跨屏时会保持相对位置。优先放在聊天窗口可见部分，放不下时以所在屏幕的工作区为准。若名单本身大于工作区，优先保留左上角可见。助手不改动名单大小和焦点，关闭后停止跟随。Wayland 下自动跳过两项 X11 助手。

## 合盖保护和还原

`lid-awake.service` 通过用户级 systemd 工作。登录期间同时覆盖接电和电池，合盖时额外阻止因空闲而挂起，开盖后释放临时限制。保留正常空闲计时、锁屏、电源键和系统级 logind 配置。网络、远程桌面服务及锁屏策略仍可能影响连接。合盖运行会耗电、发热，装包携带前请手动挂起或关机。

- 修改前按项目记录原值。默认快照目录为 `~/.local/state/ubuntu-lake-desktop/`，程序和组件备份位于 `~/.local/share/ubuntu-lake-desktop/`，配置、数据和状态目录遵循 XDG。重跑不会重置后来改过的值。还原仅处理可识别的受管项，保留其他收藏、快捷键及扩展。
- `./install.sh restore` 会一并归档用户部署及入口。`lake-desktop restore` 只还原配套配置。合盖保护、图标大小和窗口缩略图如由单项命令启用，分别用 `lid restore`、`dock restore` 和 `dock previews restore` 还原。不会卸载系统依赖。
- 正在运行的 Snipaste 会保留个人配置、历史和必要运行文件。若提示等待退出，可从托盘退出后再执行还原归档。已有外部安装保持原样。

## 独立构建及系统级 DEB

`./start.sh` 仅从源码运行启动台，需要 Cargo、Rust 1.75 及以上、GTK 3.24 开发包和 C 工具链。单独打包可用 `./install.sh build`。若选择系统级安装，请在目标版本重新构建，使用实际生成的文件名，避免与用户级安装混用。

```bash
./install.sh build
sudo apt install ./dist/ubuntu-lake-desktop_1.3.0_amd64.deb
lake-desktop apply
# 卸载前执行 lake-desktop restore，再执行 sudo apt remove ubuntu-lake-desktop
```

详见[兼容清单](docs/compatibility.md)、[验证记录](docs/verification.md)和[变更记录](docs/releases/UNRELEASED.md)。
