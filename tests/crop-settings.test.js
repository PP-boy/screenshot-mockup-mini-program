const assert = require('assert/strict')
const fs = require('fs')
const path = require('path')
const vm = require('vm')
const { createRequire } = require('module')
const {
  createCropSetting,
  createCropSignature,
  getCropSettingForSignature,
  isCropSettingActive,
  isFullCropRect,
  getPreviewCropStyle,
  normalizeCropRect,
  resolvePreviewCropRect,
  resolveCropSettingRect,
  resolveCropExportRect
} = require('../utils/crop-settings')
const { getFrameConfig } = require('../utils/device-frames')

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
check(isCropSettingActive(cropSetting, 'iphone-17:white:portrait:cover'), '切换仅改变机壳颜色时保留裁切')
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

const landscapeSignature = createCropSignature({
  modelId: 'iphone-17',
  colorId: 'black',
  orientation: 'landscape',
  fitMode: 'cover'
})
check(isCropSettingActive(cropSetting, landscapeSignature), '切换方向后仍启用同一图片的裁切')
deepEqual(resolveCropSettingRect(cropSetting, landscapeSignature), {
  x: 0.2,
  y: 0.3,
  width: 0.5,
  height: 0.6
}, '竖屏裁切按逆时针横屏方向映射')
deepEqual(resolveCropExportRect(
  { x: 0, y: 0, width: 2760, height: 1350 },
  cropSetting,
  landscapeSignature
), {
  x: 552,
  y: 405,
  width: 1380,
  height: 810
}, '横屏最终成片保留同一裁切内容')

const landscapeCropSetting = getCropSettingForSignature(
  cropSetting,
  landscapeSignature,
  { sourceRotation: 'counterclockwise' }
)
deepEqual(landscapeCropSetting.rect, {
  x: 0.2,
  y: 0.3,
  width: 0.5,
  height: 0.6
}, '重新打开横屏裁切页使用映射后的选区')
const roundTripCropSetting = createCropSetting(
  landscapeCropSetting.rect,
  landscapeSignature,
  '4:5',
  { sourceRotation: 'counterclockwise' }
)
deepEqual(roundTripCropSetting.canonicalRect, cropSetting.canonicalRect, '横竖多次切换回原方向使用同一基准，无累积误差')
check(!isCropSettingActive(cropSetting, 'iphone-17:black:landscape:contain'), '切换适配模式仍不误用旧裁切')

const proPortraitSignature = createCropSignature({
  modelId: 'iphone-17-pro',
  colorId: 'silver',
  orientation: 'portrait',
  fitMode: 'cover'
})
check(isCropSettingActive(cropSetting, proPortraitSignature), 'Pro 与标准版切换后仍启用同一图片裁切')
deepEqual(resolveCropSettingRect(cropSetting, proPortraitSignature), {
  x: 0.1,
  y: 0.2,
  width: 0.6,
  height: 0.5
}, '切换机型时按规范化画布坐标保留同一裁切范围')
deepEqual(resolveCropExportRect(
  { x: 0, y: 0, width: 853, height: 1844 },
  cropSetting,
  proPortraitSignature
), {
  x: 85,
  y: 369,
  width: 512,
  height: 922
}, 'Pro 导出使用映射后的同一裁切内容')

const croppedInLandscape = createCropSetting(
  { x: 0.18, y: 0.27, width: 0.5, height: 0.4 },
  landscapeSignature,
  'free',
  { sourceRotation: 'counterclockwise' }
)
deepEqual(resolveCropSettingRect(croppedInLandscape, signature), {
  x: 0.33,
  y: 0.18,
  width: 0.4,
  height: 0.5
}, '横向确认裁切后切竖向保留同一画面内容')

const iphone17PortraitFrame = getFrameConfig('iphone-17', 'black', 'portrait')
deepEqual(resolvePreviewCropRect(cropSetting, signature, iphone17PortraitFrame), cropSetting.rect, '官方横竖原生机壳预览直接使用导出裁切范围')
check(getPreviewCropStyle(cropSetting, signature, iphone17PortraitFrame).includes('clip-path: inset('), '编辑预览必须应用裁切边界')
equal(getPreviewCropStyle(cropSetting, 'other-signature', iphone17PortraitFrame), '', '签名失效时编辑预览恢复完整机壳')
deepEqual(
  resolvePreviewCropRect(
    cropSetting,
    landscapeSignature,
    getFrameConfig('iphone-17', 'black', 'landscape')
  ),
  landscapeCropSetting.rect,
  '横屏预览和横屏导出使用同一映射范围'
)

const proLandscapeSignature = createCropSignature({
  modelId: 'iphone-17-pro',
  colorId: 'silver',
  orientation: 'landscape',
  fitMode: 'cover'
})
const proLandscapeSetting = createCropSetting(
  { x: 0.2, y: 0.1, width: 0.5, height: 0.6 },
  proLandscapeSignature
)
deepEqual(
  resolvePreviewCropRect(
    proLandscapeSetting,
    proLandscapeSignature,
    getFrameConfig('iphone-17-pro', 'silver', 'landscape')
  ),
  { x: 0.30000000000000004, y: 0.2, width: 0.6, height: 0.5 },
  '旧款横屏逆时针预览需把导出范围映射回旋转前机壳'
)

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
check(editorMarkup.includes('tool-button--crop'), '裁切入口归入编辑工具栏')
check(editorMarkup.includes("hasCurrentCrop ? '调整当前图片裁切' : '裁切当前图片'"), '已裁切图片的裁切入口提供调整语义')
check(editorSource.includes('resolveCropExportRect('), '导出时按逐图裁切设置生成')
check(editorSource.includes('getPreviewCropStyle('), '编辑页预览也必须按逐图裁切设置裁剪')
check(editorSource.includes('image.cropSetting'), '每张图片独立保存裁切设置')
check(editorSource.includes('!result.cancelled'), '取消裁切不改变图片设置')
check(editorSource.includes('getCropSettingForSignature('), '重新打开裁切页会传入当前方向映射后的选区')

const cropMarkup = fs.readFileSync(
  path.join(__dirname, '../pages/crop/index.wxml'),
  'utf8'
)
const cropStyles = fs.readFileSync(
  path.join(__dirname, '../pages/crop/index.wxss'),
  'utf8'
)
const cropSource = fs.readFileSync(
  path.join(__dirname, '../pages/crop/index.js'),
  'utf8'
)
check(cropMarkup.includes('catchtouchstart="onStageTouchStart"'), '裁切舞台统一接收触控事件')
equal((cropMarkup.match(/crop-corner crop-corner--/g) || []).length, 4, '裁切框提供四个完整角标')
equal((cropMarkup.match(/crop-edge-hint crop-edge-hint--/g) || []).length, 4, '裁切框提供四条边中点提示')
check(!cropMarkup.includes('crop-handle'), '旧的独立角点事件不再与选区移动抢占触控')
check(!cropStyles.includes('left: -14px'), '角标不再使用会被舞台裁切的负偏移')
check(cropStyles.includes('.crop-corner--nw') && cropStyles.includes('.crop-corner--se'), '四角使用对称 L 形样式')
check(cropStyles.includes('.crop-edge-hint--n') && cropStyles.includes('.crop-edge-hint--w'), '边缘提示样式完整')
check(cropStyles.includes('flex: 1 1 0'), '底部两个按钮使用相同弹性宽度')
check(!cropStyles.includes('flex: 0 0 34%'), '恢复按钮不再占用固定不等宽比例')
check(cropStyles.includes('align-items: center') && cropStyles.includes('justify-content: center'), '按钮文字使用显式双轴居中')
check(cropSource.includes('GESTURE_UPDATE_INTERVAL') && cropSource.includes('scheduleCropViewUpdate'), '连续拖动使用合帧更新')
check(cropSource.includes('measureStageOrigin') && cropSource.includes('getStagePoint'), '触控命中按裁切舞台坐标计算')
check(cropSource.includes('CENTER_MOVE_REGION_RATIO') && cropSource.includes('getAxisEdgeTouchTarget'), '小裁切框按实际尺寸保留中心移动区')

function loadCropPage(app, wxApi) {
  let page = null
  const filename = path.join(__dirname, '../pages/crop/index.js')
  const module = { exports: {} }
  vm.runInNewContext(fs.readFileSync(filename, 'utf8'), {
    require: createRequire(filename),
    getApp: () => app,
    Page(definition) { page = definition },
    wx: wxApi, module, exports: module.exports,
    console, setTimeout, clearTimeout
  }, { filename })
  module.exports.createCropPage()
  page.data = JSON.parse(JSON.stringify(page.data))
  page.setDataCalls = 0
  page.setData = function(data) {
    this.setDataCalls += 1
    Object.assign(this.data, data)
  }
  return page
}

function touchAt(x, y) {
  return { touches: [{ clientX: x, clientY: y }] }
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

const reopenLandscapeApp = {
  globalData: {
    cropDraft: {
      imageId: 'image-reopen-landscape',
      imageIndex: 0,
      totalCount: 1,
      sourcePath: 'generated-landscape.png',
      width: 2760,
      height: 1350,
      signature: landscapeSignature,
      sourceRotation: 'counterclockwise',
      cropSetting: landscapeCropSetting
    }
  }
}
const reopenLandscapePage = loadCropPage(reopenLandscapeApp, {
  getWindowInfo() { return { windowWidth: 375, windowHeight: 667, statusBarHeight: 20 } },
  navigateBack() {},
  showToast() {}
})
reopenLandscapePage.onLoad()
deepEqual(
  reopenLandscapePage.normalizeCurrentCropRect(),
  landscapeCropSetting.rect,
  '重新打开裁切页显示当前横屏映射后的选区，而不是完整图片'
)

let cancelNavigateBackCount = 0
const cancelDraft = {
  imageId: 'image-cancel',
  imageIndex: 0,
  totalCount: 1,
  sourcePath: 'generated-cancel.png',
  width: 1350,
  height: 2760,
  signature,
  cropSetting
}
const cancelApp = {
  globalData: {
    cropDraft: cancelDraft,
    cropResult: null
  }
}
const cancelPage = loadCropPage(cancelApp, {
  getWindowInfo() {
    return { windowWidth: 390, windowHeight: 844, statusBarHeight: 47 }
  },
  navigateBack() { cancelNavigateBackCount += 1 },
  showToast() {}
})
cancelPage.onLoad()
cancelPage.selectRatio({ currentTarget: { dataset: { ratio: '1:1' } } })
cancelPage.goBack()
equal(cancelNavigateBackCount, 1, '取消裁切后返回编辑器')
check(cancelApp.globalData.cropResult.cancelled, '取消裁切只返回取消标记')
equal(cancelApp.globalData.cropResult.cropSetting, undefined, '取消裁切不写入新范围')
deepEqual(cancelDraft.cropSetting, cropSetting, '取消裁切不覆盖进入页面前的设置')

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

const longScreenshotApp = {
  globalData: {
    cropDraft: {
      imageId: 'image-long',
      imageIndex: 0,
      totalCount: 1,
      sourcePath: 'generated-long.png',
      width: 1350,
      height: 30000,
      signature,
      cropSetting: null
    },
    cropResult: null
  }
}
const longScreenshotPage = loadCropPage(longScreenshotApp, {
  getWindowInfo() {
    return { windowWidth: 390, windowHeight: 844, statusBarHeight: 47 }
  },
  navigateBack() {},
  showToast() {}
})
longScreenshotPage.onLoad()
check(longScreenshotPage.imageRect.width < 54, '超长截图会形成窄于默认最小值的预览')
const longStartRect = Object.assign({}, longScreenshotPage.cropRect)
longScreenshotPage.resizeCropRect(longStartRect, 'se', -100, -200)
check(longScreenshotPage.cropRect.x >= longScreenshotPage.imageRect.x, '超长截图裁切框左边界不越界')
check(longScreenshotPage.cropRect.y >= longScreenshotPage.imageRect.y, '超长截图裁切框上边界不越界')
check(
  longScreenshotPage.cropRect.x + longScreenshotPage.cropRect.width <=
    longScreenshotPage.imageRect.x + longScreenshotPage.imageRect.width + 0.01,
  '超长截图裁切框右边界不越界'
)
check(
  longScreenshotPage.cropRect.y + longScreenshotPage.cropRect.height <=
    longScreenshotPage.imageRect.y + longScreenshotPage.imageRect.height + 0.01,
  '超长截图裁切框下边界不越界'
)

const interactionApp = {
  globalData: {
    cropDraft: {
      imageId: 'image-interaction',
      imageIndex: 0,
      totalCount: 1,
      sourcePath: 'transparent-fixture.png',
      width: 1350,
      height: 2760,
      signature,
      cropSetting: null
    },
    cropResult: null
  }
}
const interactionPage = loadCropPage(interactionApp, {
  getWindowInfo() {
    return { windowWidth: 390, windowHeight: 844, statusBarHeight: 47 }
  },
  navigateBack() {},
  showToast() {}
})
interactionPage.onLoad()
interactionPage.stageOrigin = { x: 12, y: 91 }
interactionPage.selectRatio({ currentTarget: { dataset: { ratio: '4:5' } } })
const initialRect = Object.assign({}, interactionPage.cropRect)
const left = initialRect.x
const right = initialRect.x + initialRect.width
const top = initialRect.y
const bottom = initialRect.y + initialRect.height
const centerX = initialRect.x + initialRect.width / 2
const centerY = initialRect.y + initialRect.height / 2

const cornerTarget = interactionPage.getGestureTarget({ x: left + 2, y: top + 2 })
equal(cornerTarget.type, 'resize', '角落热区优先识别为缩放')
equal(cornerTarget.handle, 'nw', '角落热区识别为左上角缩放')
const rightTarget = interactionPage.getGestureTarget({ x: right + 12, y: centerY })
equal(rightTarget.type, 'resize', '右边中点附近识别为缩放')
equal(rightTarget.handle, 'e', '右边中点附近识别为单边缩放')
const topTarget = interactionPage.getGestureTarget({ x: centerX, y: top + 10 })
equal(topTarget.type, 'resize', '上边中点附近识别为缩放')
equal(topTarget.handle, 'n', '上边中点附近识别为单边缩放')
const moveTarget = interactionPage.getGestureTarget({ x: centerX, y: centerY })
equal(moveTarget.type, 'move', '选区内部识别为移动')
equal(moveTarget.handle, '', '选区内部不与边缘热区冲突')
equal(interactionPage.getGestureTarget({ x: left - 40, y: top - 40 }), null, '热区外不启动裁切手势')

interactionPage.onStageTouchStart(touchAt(12 + centerX, 91 + centerY))
interactionPage.onCropTouchMove(touchAt(12 + centerX + 18, 91 + centerY + 24))
interactionPage.onCropTouchMove(touchAt(12 + centerX + 22, 91 + centerY + 30))
check(interactionPage.cropRect.x > initialRect.x, '内部拖动会移动选区')
check(interactionPage.cropRect.y > initialRect.y, '内部拖动会移动选区的纵向位置')
check(interactionPage.cropViewUpdateTimer, '连续触控期间只安排一次视图更新')
const updateCallsBeforeFlush = interactionPage.setDataCalls
interactionPage.flushScheduledCropViewUpdate()
equal(interactionPage.setDataCalls, updateCallsBeforeFlush + 1, '手势结束前合并为一次裁切视图更新')
interactionPage.onGestureEnd()

interactionPage.resetCrop()
const freeStart = Object.assign({}, interactionPage.cropRect)
interactionPage.resizeCropRect(freeStart, 'e', -70, 0)
equal(interactionPage.cropRect.height, freeStart.height, '自由比例右边拖动不改变高度')
check(interactionPage.cropRect.width < freeStart.width, '自由比例右边拖动单独改变宽度')
interactionPage.resizeCropRect(freeStart, 's', 0, -90)
equal(interactionPage.cropRect.width, freeStart.width, '自由比例下边拖动不改变宽度')
check(interactionPage.cropRect.height < freeStart.height, '自由比例下边拖动单独改变高度')
interactionPage.resizeCropRect(freeStart, 'w', -9999, 0)
check(interactionPage.cropRect.x >= interactionPage.imageRect.x, '自由比例左边拖动平滑停在图片边界')
interactionPage.resizeCropRect(freeStart, 'n', 0, -9999)
check(interactionPage.cropRect.y >= interactionPage.imageRect.y, '自由比例上边拖动平滑停在图片边界')

interactionPage.selectRatio({ currentTarget: { dataset: { ratio: '4:5' } } })
const fixedStart = Object.assign({}, interactionPage.cropRect)
interactionPage.resizeCropRect(fixedStart, 'e', -30, 0)
check(Math.abs(interactionPage.cropRect.width / interactionPage.cropRect.height - 4 / 5) < 0.0001, '固定比例单边缩放保持比例')
check(Math.abs(
  interactionPage.cropRect.y + interactionPage.cropRect.height / 2 -
  (fixedStart.y + fixedStart.height / 2)
) < 0.001, '固定比例左右边缩放保持纵向中心')
interactionPage.resizeCropRect(fixedStart, 'nw', -9999, -9999)
check(
  interactionPage.cropRect.x >= interactionPage.imageRect.x - 0.01,
  '固定比例四角缩放不越过左边界'
)
check(
  interactionPage.cropRect.y >= interactionPage.imageRect.y - 0.01,
  '固定比例四角缩放不越过上边界'
)
check(
  interactionPage.cropRect.x + interactionPage.cropRect.width <=
    interactionPage.imageRect.x + interactionPage.imageRect.width + 0.01 &&
  interactionPage.cropRect.y + interactionPage.cropRect.height <=
    interactionPage.imageRect.y + interactionPage.imageRect.height + 0.01,
  '固定比例四角缩放不越出图片范围'
)

function verifySmallCropGesture(size) {
  const label = `${size}×${size}`
  const baseRect = { x: 70, y: 75, width: size, height: size }
  const edgePoints = {
    nw: { x: baseRect.x + 1, y: baseRect.y + 1 },
    ne: { x: baseRect.x + baseRect.width - 1, y: baseRect.y + 1 },
    sw: { x: baseRect.x + 1, y: baseRect.y + baseRect.height - 1 },
    se: { x: baseRect.x + baseRect.width - 1, y: baseRect.y + baseRect.height - 1 },
    w: { x: baseRect.x + 1, y: baseRect.y + baseRect.height / 2 },
    e: { x: baseRect.x + baseRect.width - 1, y: baseRect.y + baseRect.height / 2 },
    n: { x: baseRect.x + baseRect.width / 2, y: baseRect.y + 1 },
    s: { x: baseRect.x + baseRect.width / 2, y: baseRect.y + baseRect.height - 1 }
  }
  const resizeDeltas = {
    nw: { x: -8, y: -8 }, ne: { x: 8, y: -8 },
    sw: { x: -8, y: 8 }, se: { x: 8, y: 8 },
    w: { x: -8, y: 0 }, e: { x: 8, y: 0 },
    n: { x: 0, y: -8 }, s: { x: 0, y: 8 }
  }

  interactionPage.imageRect = { x: 0, y: 0, width: 220, height: 220 }
  interactionPage.data.activeRatioId = 'free'
  interactionPage.stageOrigin = { x: 0, y: 0 }
  interactionPage.cropRect = Object.assign({}, baseRect)
  const center = {
    x: baseRect.x + baseRect.width / 2,
    y: baseRect.y + baseRect.height / 2
  }
  const centerTarget = interactionPage.getGestureTarget(center)
  equal(centerTarget.type, 'move', `${label} 小选区中心优先移动`)
  equal(centerTarget.handle, '', `${label} 小选区中心不被边缘热区覆盖`)

  interactionPage.onStageTouchStart(touchAt(center.x, center.y))
  interactionPage.onCropTouchMove(touchAt(center.x + 6, center.y + 8))
  check(interactionPage.cropRect.x > baseRect.x, `${label} 小选区中心拖动会移动横向位置`)
  check(interactionPage.cropRect.y > baseRect.y, `${label} 小选区中心拖动会移动纵向位置`)
  interactionPage.onGestureEnd()

  for (const [handle, point] of Object.entries(edgePoints)) {
    interactionPage.cropRect = Object.assign({}, baseRect)
    const target = interactionPage.getGestureTarget(point)
    equal(target.type, 'resize', `${label} ${handle} 热区识别为缩放`)
    equal(target.handle, handle, `${label} ${handle} 热区对应正确拖拽方向`)
    interactionPage.onStageTouchStart(touchAt(point.x, point.y))
    const delta = resizeDeltas[handle]
    interactionPage.onCropTouchMove(touchAt(point.x + delta.x, point.y + delta.y))
    const resized = interactionPage.cropRect
    if (handle === 'w' || handle === 'e') {
      check(resized.width > baseRect.width, `${label} ${handle} 拖动会调整宽度`)
    } else if (handle === 'n' || handle === 's') {
      check(resized.height > baseRect.height, `${label} ${handle} 拖动会调整高度`)
    } else {
      check(
        resized.width > baseRect.width && resized.height > baseRect.height,
        `${label} ${handle} 拖动会调整宽度和高度`
      )
    }
    check(resized.width >= 54 && resized.height >= 54, `${label} ${handle} 拖动不突破最小裁切尺寸`)
    check(
      resized.x >= interactionPage.imageRect.x &&
      resized.y >= interactionPage.imageRect.y &&
      resized.x + resized.width <= interactionPage.imageRect.x + interactionPage.imageRect.width &&
      resized.y + resized.height <= interactionPage.imageRect.y + interactionPage.imageRect.height,
      `${label} ${handle} 拖动不越出图片边界`
    )
    interactionPage.onGestureEnd()
  }
}

verifySmallCropGesture(54)
verifySmallCropGesture(60)

longScreenshotPage.cropRect = {
  x: longScreenshotPage.imageRect.x,
  y: longScreenshotPage.imageRect.y + 100,
  width: longScreenshotPage.imageRect.width,
  height: 120
}
longScreenshotPage.data.activeRatioId = 'free'
longScreenshotPage.stageOrigin = { x: 0, y: 0 }
const longNarrowCenter = {
  x: longScreenshotPage.cropRect.x + longScreenshotPage.cropRect.width / 2,
  y: longScreenshotPage.cropRect.y + longScreenshotPage.cropRect.height / 2
}
const longNarrowTarget = longScreenshotPage.getGestureTarget(longNarrowCenter)
equal(longNarrowTarget.type, 'move', '窄长截图的选区中心优先移动')
equal(longNarrowTarget.handle, '', '窄长截图的选区中心不被窄边缘热区吞没')
const longNarrowStart = Object.assign({}, longScreenshotPage.cropRect)
longScreenshotPage.onStageTouchStart(touchAt(longNarrowCenter.x, longNarrowCenter.y))
longScreenshotPage.onCropTouchMove(touchAt(longNarrowCenter.x, longNarrowCenter.y + 20))
check(longScreenshotPage.cropRect.y > longNarrowStart.y, '窄长截图中心拖动可顺畅移动选区')
check(
  longScreenshotPage.cropRect.y + longScreenshotPage.cropRect.height <=
    longScreenshotPage.imageRect.y + longScreenshotPage.imageRect.height,
  '窄长截图中心拖动仍遵守图片边界'
)
longScreenshotPage.onGestureEnd()

const appConfig = JSON.parse(fs.readFileSync(path.join(__dirname, '../app.json'), 'utf8'))
check(
  appConfig.subPackages.some((item) => (
    item.root === 'packages/studio-tools' && item.pages.includes('pages/crop/index')
  )),
  '裁切页已注册到独立功能分包'
)

console.log(`Optional per-image crop PASS: ${assertions} assertions.`)
