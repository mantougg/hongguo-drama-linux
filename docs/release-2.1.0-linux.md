# 红果短剧 Linux v2.1.0

- 修复「获取分集失败：官网数据源（官网分集数据异常）」：官网播放页的 `vid_list` 已改为 `v1_` 混淆编号且仅返回少量预览集，网页目录不再能提供完整数字分集列表。分集目录改为 App 详情接口优先，官网目录与 preload 备用接口依次兜底。
- 播放取源接入 App preload 与 video-tab 多入口，入口间自动切换；空响应等可重试失败会更新匿名会话后重试。
- 移植上游 yxt02/hongguo-drama-linux 1.74.15–1.75.3 的分集目录与路由修复（e553bb3、0231921），保留本分支 ByteVC2 转码与补充加密信息校验。

已有 Linux x64 安装可从「设置 → 检测更新」升级。发行页提供安装包、应用源码、Librempeg 对应源码和 SHA256 校验文件。

## 验收记录

- `npm run test:playback`：62/62 通过（含新增 `check-episode-directory.cjs`、`check-modern-app-playback.cjs`）。
- 实网冒烟 `scripts/check-live-app-playback.cjs`：source-health（App 1080×1920 HEVC）、prepared-media（Range 206、解码 3 秒）、manual-download 全部通过。
- 实网探针：官网目录对两个样本剧集仍返回「官网分集数据异常」；App 详情目录返回完整分集（68 集）。
