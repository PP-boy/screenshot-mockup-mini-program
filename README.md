# 截图出片（微信小程序）

为截图添加手机样机外框，支持逐图调整方向、适配方式、成片裁切，并导出透明 PNG。

当前协作分支：[`codex/iphone17-standard-release-readiness`](https://github.com/PP-boy/screenshot-mockup-mini-program/tree/codex/iphone17-standard-release-readiness)。请先切换到该分支查看本次工作；`main` 保持原样。

## 当前版本与待修问题

- 包含 iPhone 17 标准版五色、横竖官方机壳及屏幕遮罩，以及原有 iPhone 17 Pro。
- 包含逐图成片裁切、方向切换映射、裁切预览与 PNG 导出，以及后台图片安全检测。所选保存范围内每张图片都必须检测通过后才能导出。
- **当前是协作开发快照，不能当成已通过发布验收的版本。** 2026-11-30 用户在同一台 iPhone 16 确认旧路由版标准版可以切入，但换色仍明显等待。
- 当前工作区已尝试把标准版切色改为跨分包异步读取官方资源、固定本地素材缓存、在同一页保留旧机壳直到新机壳加载。**模拟器实测出现 `resource-failed`（8–9ms），具体原因尚未取得，最终显示层版本未复测，真机流畅度未通过验收。** 请从这一问题继续定位，不能用本地桩测试通过代替微信运行时结论。
- 检测生成的本地临时副本曾在 iOS 返回 `permission-denied`，主动删除与重试失败；具体路径类别和系统清理时机待确认。用户原图预览、编辑和 PNG 保存曾通过。云端副本删除与本地副本清理是不同环节。

## 从哪里开始检查切色

- `pages/editor/index.js`：`prepareFrameSwitch`、`prepareIphone17FrameSwitch`、`stagePendingFrame`、`prewarmIphone17Colors`。
- `pages/editor/index.wxml`：以素材路径为 key 的 `frameLayers`，等待新层 `bindload` 后切换显示。
- `utils/iphone17-frame-cache.js`：跨分包异步 `require`、原字节读取与固定文件缓存。调试时查看 `[frame-switch]` 的 `resource-error` 以及 `[frame-cache]` 的脱敏原因；不要打印完整路径或用户信息。
- `utils/frame-resource-paths.js`、`utils/device-frames.js`：预览和导出共用已准备资源的路径登记。
- `packages/iphone17-*/frame-resources.js`：每个颜色分包中的官方文件清单。当前素材缓存最多 12 个固定文件，包含十张机壳和两个共用遮罩；不会删除用户图片。

## 本地运行

1. 克隆仓库并切换到上述协作分支，用微信开发者工具导入项目根目录。
2. 使用自己的小程序账号和本地配置。`project.private.config.json` 不在当前提交中，由工具按本机环境生成；不要提交 App Secret、Token 或其他凭据。
3. `utils/cloud-config.js` 中已有项目云环境标识，标识本身不是访问凭据。外部协作者请使用自己的测试云环境；未经项目负责人同意不要部署或修改现有云函数，也不要把个人图片送去测试。
4. 官方标准版运行素材在 `packages/iphone17-*/assets/`。请保留原字节，不生成、自绘、改色或使用 Pro 素材替代标准版。

## 本地测试与实际验收

需要 Node.js。测试依赖已在 `package.json` 中声明，可使用 `npm install` 安装；运行测试前先生成合成样例：

```sh
node tests/generate-iphone17-frames.js
node tests/v0.2.0-regression.test.js
node tests/crop-settings.test.js
node tests/editor-footer-actions.test.js
node tests/home-safety-status.test.js
node tests/app-startup-guard.test.js
node tests/image-safety-cleanup.test.js
node tests/iphone17-frame-cache.test.js
node tests/static-import-check.test.js
node --expose-gc tests/iphone17-render.test.js
node tests/iphone17-flow.test.js
```

截至 2026-12-01，本地回归 449 项、裁切 183 项、页面流转 172 项、素材缓存 38 项，以及 144 组合 Canvas 合成检查已通过。还包括底部按钮 31 项、首页 58 项、启动 8 项、清理 45 项和静态检查。以上是本地测试结果；同页切色的模拟器运行失败和真机待验收状态仍然保留。

测试生成文件位于被忽略的 `_review/current-results/`，不提交用户图片或临时输出。完整本地审阅包也不上传 GitHub；如需在自己的机器生成，`_review/build_review_package.sh` 为本机交付入口，需要另行配置本机 Node/Python 路径及原始核查资料。

## 协作边界与素材说明

请先读 `AGENTS.md`，只修改可复现问题，保留逐图裁切、方向、安全检测及保存行为。提交到工作分支，通过 Pull Request 审阅，不强推或直接覆盖 `main`。

仓库公开是项目负责人为代码协作作出的决定。Apple Design Resources 素材许可对本项目用途及再分发的适用性尚未确认，公开仓库不代表已取得 Apple 授权，也不代表向第三方授予素材权利。本仓库未另行授予通用开源许可证。不要将测试通过、代码同步或仓库公开等同于微信审核通过或正式版发布。
