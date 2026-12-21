# Ubuntu Lake Desktop

此仓库归档 Ubuntu GNOME 桌面配置和现有的 Rust / GTK 3 启动台。保留独立构建能力，使用相对路径与 XDG 用户目录。只收录通用配置和可分发素材，不导入个人主目录、密钥、登录记录或整份 dconf 数据。

行为变化写入 docs/releases/UNRELEASED.md。交付前从干净目录执行锁定依赖的 release 构建和 DEB 打包，在独立的 GNOME 会话验证启动、收起、退出和配置恢复。测试脚本、依赖缓存及二进制文件放在仓库以外。不要在日常桌面上运行配置测试。
