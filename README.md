# 截图出片微信小程序

用于截图排版和手机样机合成的微信小程序源码。目前包含 iPhone 17 Pro 样机、iPhone 17 标准版五色适配代码，以及用户按需触发的逐张裁切功能。

## 当前功能

- 导入多张截图并进行版式编辑
- iPhone 17 标准版竖版、横版及五种官方配色适配
- 用户需要时才进入裁切，可对所选图片逐张调整
- 单张保存、批量保存与 PNG 透明度处理
- 图片安全检查及相册权限处理

## 在微信开发者工具中打开

1. 克隆本仓库。
2. 在微信开发者工具中选择“导入项目”。
3. 项目目录选择仓库根目录。
4. 使用 `project.config.json` 中已有的项目配置。
5. 如需云端图片安全检查，请确认 `utils/cloud-config.js` 中的云环境 ID 对当前账号有效，并部署 `cloudfunctions/checkImageSafety`。

## iPhone 17 官方素材说明

运行代码引用 `assets/device-frames/v1.2/official/iphone-17/` 下的 Apple Design Resources 官方 PNG。仓库现已包含五色竖版、横版共 10 张样机图，以及两张精确屏幕遮罩。

该仓库目前为私有仓库，素材仅用于当前内部测试。私有托管不等于获得 Apple 授权；在公开仓库、对外分发或推广前，需重新确认相应许可。素材路径、尺寸和约束可在 `utils/iphone17-model.js`、`utils/device-frames.js` 与测试文件中核对。

## 测试

```bash
node tests/crop-settings.test.js
node tests/iphone17-flow.test.js
node tests/iphone17-render.test.js
node tests/v0.2.0-regression.test.js
```

`iphone17-render.test.js` 使用仓库中的官方样机素材。

## AI 工具协作

让 AI 工具读取仓库后，先阅读根目录的 `AGENTS.md`，再修改代码。建议每次变更新建分支并提交 Pull Request，避免直接覆盖 `main`。
