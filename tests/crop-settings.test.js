const assert = require('assert/strict')
const fs = require('fs')
const path = require('path')
const vm = require('vm')
const { createRequire } = require('module')
const {
  createCropSetting,
  createCropSignature,
  isCropSettingActive,
  isFullCropRect,
  normalizeCropRect,
  resolveCropExportRect
} = require('../utils/crop-settings')

let assertions = 0
function equal(actual, expected, message) {
  assert.equal(actual, expected, message)
  assertions += 1
}
function deepEqual(actual, expected, message) {
  assert.deepEqual(actual, expected, message)
  assertions += 1
}
function check(value, message) {
  assert.ok(value, message)
  assertions += 1
}

const signature = createCropSignature({
  modelId: 'iphone-17',
  colorId: 'black',
  orientation: 'portrait',
  fitMode: 'cover'
})
equal(signature, 'iphone-17:black:portrait:cover', '输出配置签名稳定')

deepEqual(normalizeCropRect({ x: 0.1, y: 0.2, width: 0.6, height: 0.5 }), {
  x: 0.1,
  y: 0.2,
  width: 0.6,
  height: 0.5
}, '有效裁切框保持不变')
equal(normalizeCropRect({ x: 0, y: 0, width: 0, height: 1 }), null, '空裁切框拒绝')
equal(normalizeCropRect({ x: 'x', y: 0, width: 1, height: 1 }), null, '非法坐标拒绝')
check(isFullCropRect({ x: 0, y: 0, width: 1, height: 1 }), '完整画布识别')

const cropSetting = createCropSetting(
  { x: 0.1, y: 0.2, width: 0.6, height: 0.5 },
  signature,
  '4:5'
)
equal(cropSetting.ratioId, '4:5', '比例设置保留')
check(isCropSettingActive(cropSetting, signature), '同一输出配置启用裁切')
check(!isCropSettingActive(cropSetting, 'iphone-17:white:portrait:cover'), '切换输出配置不误用旧裁切')
equal(createCropSetting({ x: 0, y: 0, width: 1, height: 1 }, signature), null, '恢复原图会清除裁切设置')

deepEqual(resolveCropExportRect(
  { x: 0, y: 0, width: 1350, height: 2760 },
  cropSetting,
  signature
), {
  x: 135,
  y: 552,
  width: 810,
  height: 1380
}, '竖版最终成片按逐图参数裁切')

deepEqual(resolveCropExportRect(
  { x: 0, y: 0, width: 2760, height: 1350 },
  cropSetting,
  'iphone-17:black:landscape:cover'
), {
  x: 0,
  y: 0,
  width: 2760,
  height: 1350
}, '签名不一致时保持原图尺寸')

const clamped = normalizeCropRect({ x: 0.98, y: 0.98, width: 0.5, height: 0.5 })
check(clamped.x + clamped.width <= 1, '横向不越界')
check(clamped.y + clamped.height <= 1, '纵向不越界')
check(clamped.width > 0 && clamped.height > 0, '越界修正后仍有效')

const editorMarkup = fs.readFileSync(
  path.join(__dirname, '../pages/editor/index.wxml'),
  'utf8'
)
const editorSource = fs.readFileSync(
  path.join(__dirname, '../pages/editor/index.js'),
  'utf8'
)
check(editorMarkup.includes('bindtap="openCropEditor"'), '裁切为用户主动点击的可选入口')
check(editorMarkup.includes("hasCurrentCrop ? '调整裁切' : '裁切成片'"), '已裁切图片可再次调整')
check(editorSource.includes('resolveCropExportRect('), '导出时按逐图裁切设置生成')
check(editorSource.includes('image.cropSetting'), '每张图片独立保存裁切设置')
check(editorSource.includes('!result.cancelled'), '取消裁切不改变图片设置')

function loadCropPage(app, wxApi) {
  let page = null
  const filename = path.join(__dirname, '../pages/crop/index.js')
  vm.runInNewContext(fs.readFileSync(filename, 'utf8'), {
    require: createRequire(filename),
    getApp: () => app,
    Page(definition) { page = definition },
    wx: wxApi,
    console
  }, { filename })
  page.data = JSON.parse(JSON.stringify(page.data))
  page.setData = function(data) { Object.assign(this.data, data) }
  return page
}

let navigateBackCount = 0
const cropApp = {
  globalData: {
    cropDraft: {
      imageId: 'image-1',
      imageIndex: 0,
      totalCount: 2,
      sourcePath: 'generated.png',
      width: 1350,
      height: 2760,
      signature,
      cropSetting: null
    },
    cropResult: null
  }
}
const cropPage = loadCropPage(cropApp, {
  getWindowInfo() {
    return { windowWidth: 390, windowHeight: 844, statusBarHeight: 47 }
  },
  navigateBack() { navigateBackCount += 1 },
  showToast() {}
})
cropPage.onLoad()
equal(cropPage.data.imageNumberLabel, '第 1/2 张', '多图裁切显示当前位置')
check(cropPage.cropRect.width > 0 && cropPage.cropRect.height > 0, '裁切页按屏幕计算初始范围')
cropPage.selectRatio({ currentTarget: { dataset: { ratio: '1:1' } } })
check(Math.abs(cropPage.cropRect.width - cropPage.cropRect.height) < 0.01, '比例按钮更新裁切框')
cropPage.confirmCrop()
equal(navigateBackCount, 1, '完成裁切后返回编辑器')
check(cropApp.globalData.cropResult && !cropApp.globalData.cropResult.cancelled, '完成裁切写回当前图片')
equal(cropApp.globalData.cropResult.cropSetting.ratioId, '1:1', '裁切比例逐图保存')

const resetApp = {
  globalData: {
    cropDraft: {
      imageId: 'image-2',
      imageIndex: 1,
      totalCount: 2,
      sourcePath: 'generated-2.png',
      width: 2760,
      height: 1350,
      signature: 'iphone-17:black:landscape:cover',
      cropSetting
    },
    cropResult: null
  }
}
const resetPage = loadCropPage(resetApp, {
  getWindowInfo() {
    return { windowWidth: 390, windowHeight: 844, statusBarHeight: 47 }
  },
  navigateBack() {},
  showToast() {}
})
resetPage.onLoad()
resetPage.resetCrop()
resetPage.confirmCrop()
equal(resetApp.globalData.cropResult.cropSetting, null, '恢复原图后清除该图片裁切设置')

const appConfig = JSON.parse(fs.readFileSync(path.join(__dirname, '../app.json'), 'utf8'))
check(appConfig.pages.includes('pages/crop/index'), '裁切页已注册到小程序')

console.log(`Optional per-image crop PASS: ${assertions} assertions.`)
