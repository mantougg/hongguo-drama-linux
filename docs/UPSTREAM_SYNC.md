# 原上游同步记录

本项目独立维护 Linux 分支；原上游为 [jackotom/hongguo-drama](https://github.com/jackotom/hongguo-drama)。

## 2026-10-28：取源、目录、搜索与媒体处理

- 核对的上游版本：4.2，`main` 提交 [`a61f9575cd9b67e1278db9151010a97225f7646e`](https://github.com/jackotom/hongguo-drama/commit/a61f9575cd9b67e1278db9151010a97225f7646e)。
- 与共同祖先相比，上游新增 90 个提交，涉及 251 个文件。此次按问题相关模块移植，下列记录定义本次同步范围；独立 Linux 版本号为 1.74.10。
- 上游播放恢复依据见其 `docs/release-3.9-signature-recovery.md`；本项目重新完成实网验证。

| 模块 | 同步内容与 Linux 适配 |
|---|---|
| `playback-device` | 懒建立匿名播放身份；同进程取源、下载和搜索共享一次注册。失败结果也共享，避免重试不断注册；不落盘身份或令牌 |
| `app-source` | 注册身份用于播放请求；解析当前直接 `video_list`，兼容旧备用模型；保留精确分集匹配、密钥与 HTTPS 校验 |
| `hongguo` | 当前路由结构、剧集身份检查、双详情入口、限时重试及分享 ID 解析；添加空响应/匿名会话错误分类 |
| `hongguo-search` / `hongguo-app-search` / `hongguo-app-new` | 官网搜索 API、App 搜索与近期上新补搜；主进程共用 15 秒预算，不再为正常搜索启动隐藏网页 |
| `hongguo-app-catalog` / `catalog` | App 分类和热播目录、游标缓存及官网备用；保留漫画官网入口和第三方源隔离 |
| `web-media-guard` | 官网安全 DNS 双线路、连接池与跳转校验；安全 DNS 仅在用户选择直连时启用，遵守代理设置 |
| `hema` / `xifan` | 搜索剩余时间预算和已核实的西饭标题冲突修正；旧任务仅修正显示，不改文件或记录 |
| `hls-media` | 暂存在输出所在文件系统，空间预留/并发检查、UTF-8 清单边界及取消后清理 |

继续保留 Linux 专属行为：默认 App 最高实际分辨率、指定清晰度严格校验、默认 H.264、前后各 5 集缓存、后续未完成集下载、自动季按钮、托盘、品牌图标与 GitHub 原位更新。上游其他界面、公告、平台发行和合并功能未包含在此次模块同步中。

## 验证

- 正式离线入口：`npm run test:playback`，扩展为 57 项脚本；覆盖新会话、直接/旧模型、安全边界、目录与搜索集成，以及既有 Linux 功能。
- 实网抽查：同进程共享匿名身份，最近观看三部剧均取得 1920×1080 HEVC；另用隔离临时资料运行真实主进程，红果 1920×1080 HEVC、河马 720×1280 H.264、西饭 1080×1920 H.264 完成原始准备、前三秒解码、H.264 输出、206 分段读取和手动下载。
- 媒体样本、密钥和匿名身份不提交仓库。实网检查不自动进入 CI，不以离线模拟代替实网回执；没有把这些检查当作桌面听音、窗口或长期播放的验收。
- 上游一个连接池测试依赖宿主全局 Agent 的 DNS 覆盖行为，本地超时。已将其暖连接固定到本地测试服务，保留真实防护查询及复用隔离断言，18/18 检查通过。

本地 `upstream` 远程仅跟踪 `main`。后续可先 `git fetch upstream main`，以本记录的固定提交对比新增变化，再逐项移植；本次没有把未移植功能标记为已合并。

## 1.74.11 · 播放会话恢复

按原上游 `4aa23b0e620b51a9cc146ccf11e84e95149eb79b`（4.7）的会话恢复实现同步 `playback-device.js`、对应测试及空响应单次恢复逻辑。保留本分支 App 高清优先、完整尺寸诊断、App CDN 省略 Referer、对象/数组视频列表兼容和严格清晰度规则。未引入上游网页优先或账号登录功能。另加入发布前实网播放门禁。

另定向参考上游修复 PR #87 及 5.4 开发分支 `93e694e3f4ab71b83b58846f70258191112a6ca3`：恢复播放签名，注册预算与模型预算分离，空响应时备用官方主机重签、新连接、最多两次模型请求。上游 PR #88 尚为 Draft，只移植相关播放逻辑，没有合入投屏、账号或 NAS 等无关功能。


## 2026-12-06：播放恢复与 Linux 稳定性定向同步

在本地 `2.1.1`（`65c86de`）基础上，定向移植下列修复。Linux 上游核对到 `yxt02/hongguo-drama-linux` 的 `0231921e9b7bb4388b7853b7c8348efb7806c525`（1.75.3）；原始桌面上游核对到 `jackotom/hongguo-drama` 的 `fd8785844b39bd1553c77d7145279b7cde9d9169`，其 v8.6 发行提交为 `49afb546db2a15e7e8c347cb97be89349f5fc9a1`。

与 Linux 上游整分支合并的预演有 15 个冲突文件，因此此次按模块适配，未整分支合并。移植以本地 2.1.1 为基础，测试打包时将独立 Linux 版本升为 2.1.2；发布配置、品牌和 Linux 更新地址保持原有设置。

| 范围 | 本项目中的行为 | 参考提交 |
|---|---|---|
| App 媒体恢复 | 记录取源入口；同一入口最多尝试两个不同媒体候选后优先换入口，跨轮次跳过已失败的相同地址；补齐备用 preload 与 player。三个恢复轮次合计最多六次媒体传输 | Linux [`0231921`](https://github.com/yxt02/hongguo-drama-linux/commit/0231921e9b7bb4388b7853b7c8348efb7806c525) |
| 空刷新容错 | 仅当取源结果全部为空或缺模型、且至少一次为空时，允许复用同剧集、分集、清晰度和内容类型的最近地址；成功缓存 30 秒后最多再保留两分钟，不刷新旧地址年龄。拒绝、限流、安全或补充模型失败、取消及媒体已失败的地址不能触发此回退 | Linux [`8b4ce32`](https://github.com/yxt02/hongguo-drama-linux/commit/8b4ce32efe36ee78295f95f859f01ee73edeff7f) |
| Wayland 小窗 | Wayland 会话跳过基于全局光标坐标的自动透明，保留小窗置顶、播放和恢复 | 原上游 [`42183cb`](https://github.com/jackotom/hongguo-drama/commit/42183cb7fbf36e5eef99f29d28edcdc3bcd5745a) |
| 封面兼容 | 搜索、分类、详情、剧集档案和观看历史共用 URL 规范化；已知封面域名的 HEIC/签名图转换为公开 JPEG，未知 HEIC 丢弃。详情加载失败隐藏图片，历史记录显示占位 | 原上游 [`49afb54`](https://github.com/jackotom/hongguo-drama/commit/49afb546db2a15e7e8c347cb97be89349f5fc9a1) |
| IPv6 Fake-IP | 将 `fc00::/18` 及映射的 IPv4 Fake-IP 纳入官网可信 DNS 兼容判断；仍仅允许精确官网 HTTPS origin 触发回退，混入真实私网地址或其他域名不能触发 | 原上游 [`de9e22b`](https://github.com/jackotom/hongguo-drama/commit/de9e22bfeecbd5e83638268a391b0a11797acd2c) |
| Anime4K 生命周期 | 切源、尺寸变化和卸载时等待 GPU 队列排空，再释放 uploader、画布和设备；新渲染器等待旧清理。队列超时或设备丢失后停止继续初始化，恢复原画 | 原上游 [`0b00fae`](https://github.com/jackotom/hongguo-drama/commit/0b00faee969966003f7216800f4eeec6c5367ae0) |
| HLS 容量检查 | 下载期间按 250ms 或新增 1MiB 节流 `statfs`；逐块硬配额、并发任务预留、转封装前及期间的空间检查继续执行 | 原上游 [`731640c`](https://github.com/jackotom/hongguo-drama/commit/731640cd16cf58a518686ba2108439b64391fb79) |

入口切换继续使用本地请求签名、总预算、共享请求及取消语义。内容类型写入剧集/分集档案并在重载后使用，后续官网目录缺少该字段时保留已知值。保留 ByteVC2、指定清晰度严格校验、默认 App 最高实际分辨率、补充模型的身份/密钥/尺寸检查、补充阶段失败终止语义和前台/预取角色。Anime4K 保留本地每帧等待队列完成的实现，未同步异步双帧优化或 macOS 专属策略。

SDK 备用取源、策略热更新、多语言、账号、投屏、NAS、Android/TV 和上游发行流程不在本次范围内。

验证：

- `npm run test:playback`：70/70 项回归脚本通过，无跳过；媒体检查使用本机 FFmpeg 生成的 3 秒 H.264 样本及项目配套 FFmpeg/FFprobe。
- 新增封面、GPU 释放/切源顺序、App 路由与旧地址边界检查；扩展 Wayland、双栈 DNS、HLS 节流和主进程媒体恢复检查。主进程恢复检查包含内容类型保存、重载、再次登记后的传递。
- `npm run build:react` 成功；Vite 仍提示 CJS Node API 弃用和部分产物超过 500kB。
- `git diff --check` 通过。
- 实网通过真实主进程检查 App 1080×1920 HEVC 原片准备、前三秒解码、同尺寸 H.264 兼容转码、HTTP 206 分段读取及手动下载；不保留媒体直链、密钥或匿名身份。
- 2.1.2 便携包在真实 Wayland 桌面通过本地视频与音轨解码、跳转、切集、小窗开启/恢复，未出现渲染器未捕获异常。Anime4K 将 360×640 本地测试片段输出为 720×1280，切集后继续工作；AppImage 解压运行复验通过，WebGPU 适配器为 Intel gen-12lp，非回退适配器。
- `node scripts/check-linux-update-bundle.cjs` 通过：真实 tar.gz 解压与更新、完整 ByteVC2 组件、独立更新器、旧版备份、观看记录/启动链接保留、首次更新及降级拦截。
- 已生成 Linux x64 tar.gz 和 AppImage，并核对两种包的 ASAR 与四个媒体工具哈希一致。本机 FUSE 挂载被系统权限拒绝，因此 AppImage 以解压后的原始 AppRun 完成桌面验收；便携 tar.gz 可直接使用。以上实网检查只覆盖所列样本及短时解码，桌面测试使用本地样本，未做长时间播放或其他显卡兼容性验收。

审计日志位于忽略目录 `work/upstream-review-20261206/`；2.1.2 完整回归、实网、打包、桌面及升级日志位于 `work/package-2.1.2-20261206/`。媒体样本与临时日志不提交仓库。发行内容与验收记录见 [2.1.2 说明](release-2.1.2-linux.md)。审计时 `upstream/main` 指向上述 Linux 上游，`original-audit/main` 保存原始桌面上游的固定快照；后续应分别与这两项固定提交对比，不以两个项目的版本号大小判断同步关系。
