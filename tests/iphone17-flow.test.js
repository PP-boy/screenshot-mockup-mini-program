// 本地微信接口模拟：执行真实 Page 方法；不联网、不上传、不写系统相册。
const assert = require('assert/strict')
const fs = require('fs')
const path = require('path')
const vm = require('vm')
const { createRequire } = require('module')
const { createCanvas } = require('@napi-rs/canvas')
const { canvasAdapter } = require('./iphone17-render.test')
const { inspectPngData } = require('../utils/png-export')
const { createCropSetting, createCropSignature } = require('../utils/crop-settings')
const { normalizeSafetyResult } = require('../utils/image-safety')
const { getAvailableModels, getFrameConfig } = require('../utils/device-frames')
const { getCompositionLayout } = require('../utils/image-layout')
const { createFrameCache } = require('../utils/iphone17-frame-cache')
const { registerFrameResourcePaths } = require('../utils/frame-resource-paths')
const root = path.resolve(__dirname, '..')
const out = path.join(root, '_review/current-results/flow')
fs.mkdirSync(out, { recursive: true })
const fixtures = path.join(root, '_review/current-results/rendered')

function loadPage(relative, wxApi, app, overrides = {}) {
  let page
  const filename = path.join(root, relative)
  const module = { exports: {} }
  const requireFromPage = createRequire(filename)
  const sandbox = {
    require(request) {
      if (Object.prototype.hasOwnProperty.call(overrides, request)) {
        return overrides[request]
      }
      if (request === '../../utils/iphone17-frame-cache') {
        return { prepareIphone17Color: (color) => wxApi.prepareFrameColor(color) }
      }
      return requireFromPage(request)
    }, getApp: () => app,
    Page: (definition) => { page = definition }, wx: wxApi, module, exports: module.exports,
    console: { log() {}, error() {} }, setTimeout, clearTimeout
  }
  vm.runInNewContext(fs.readFileSync(filename, 'utf8'), sandbox, { filename })
  if (typeof module.exports.createEditorPage === 'function') {
    module.exports.createEditorPage({ iphone17ColorId: 'black' })
  }
  page.data = JSON.parse(JSON.stringify(page.data))
  page.setData = function(data, callback) {
    Object.assign(this.data, data)
    if (callback) callback()
    if (data.pendingFrameAsset && this.autoFrameLoad !== false) {
      const requestId = data.pendingFrameRequestId
      setTimeout(() => this.onPendingFrameLoad({ currentTarget: { dataset: { requestId } } }), 0)
    }
  }
  return page
}

function record(name, id, width, height, orientation, fitMode) {
  return {
    id, tempFilePath: path.join(fixtures, name), width, height,
    rawWidth: width, rawHeight: height, imageInfoResolved: true,
    orientation, orientationManuallySet: true, fitMode, exifOrientation: 'up', contentSafetyStatus: 'pass'
  }
}

function persistentImageSnapshot(images) {
  return JSON.stringify(images, (key, value) => (
    key === 'cropActive' ? undefined : value
  ))
}

async function main() {
  let assertions = 0
  const check = (value, message) => { assert.ok(value, message); assertions += 1 }
  const appConfig = JSON.parse(fs.readFileSync(path.join(root, 'app.json'), 'utf8'))
  check(
    appConfig.preloadRule &&
      appConfig.preloadRule['pages/index/index'] &&
      appConfig.preloadRule['pages/index/index'].packages.includes('iphone17-black'),
    '首页预加载默认黑色 iPhone 17 分包'
  )
  const app = { globalData: { selectedImages: [], editorSession: null } }
  let saved = []
  let savedPaths = []
  let failure = null
  let sequence = 0
  let saveScope = 1
  let home = ''
  let redirected = ''
  let lastToast = null
  let deferRedirects = false
  let failRedirects = false
  const pendingRedirects = []
  const wxApi = {
    prepareFrameColor() { return Promise.resolve() },
    env: { USER_DATA_PATH: out },
    requirePrivacyAuthorize(options) { options.success({}) },
    createOffscreenCanvas(options) { return canvasAdapter(options.width, options.height) },
    showLoading() {}, hideLoading() {}, showToast(options) { lastToast = options }, setStorageSync() {},
    getStorageSync() { return true }, getSystemInfoSync() { return {} },
    showActionSheet(options) { options.success({ tapIndex: saveScope }) },
    showModal(options) { failure = options.content },
    navigateBack(options) { options.fail({}) }, reLaunch(options) { home = options.url },
    redirectTo(options) {
      redirected = options.url
      if (failRedirects) {
        options.fail({ errMsg: 'redirectTo:fail simulated' })
        return
      }
      // 路由桩模拟目标编辑页恢复会话；真实跳转另由开发者工具/真机验收。
      const session = app.globalData.editorSession
      const complete = () => {
        if (session && session.modelId === 'iphone-17') {
          editor.commitModelSelection(
            getAvailableModels().findIndex(model => model.id === 'iphone-17'),
            getAvailableModels().find(model => model.id === 'iphone-17'), session.colorId
          )
        }
        if (options.success) options.success({})
      }
      if (deferRedirects) pendingRedirects.push({ complete, fail: options.fail })
      else complete()
    },
    canvasToTempFilePath(options) {
      const c = createCanvas(options.destWidth, options.destHeight)
      c.getContext('2d').drawImage(options.canvas, options.x, options.y, options.width, options.height, 0, 0, c.width, c.height)
      const tempFilePath = path.join(out, `canvas-${++sequence}.png`)
      fs.writeFileSync(tempFilePath, c.toBuffer('image/png'))
      options.success({ tempFilePath })
    },
    getFileSystemManager() {
      return {
        readFile(options) {
          const file = options.filePath.startsWith('/packages/') ? path.join(root, options.filePath) : options.filePath
          options.success({ data: fs.readFileSync(file) })
        },
        writeFile(options) {
          fs.writeFileSync(options.filePath, Buffer.from(options.data))
          options.success({})
        }
      }
    },
    saveImageToPhotosAlbum(options) {
      saved.push(inspectPngData(fs.readFileSync(options.filePath)))
      savedPaths.push(options.filePath)
      options.success({})
    }
  }
  const cachedPrepare = createFrameCache(wxApi,
    color => require(`../packages/iphone17-${color}/frame-resources`), registerFrameResourcePaths)
  wxApi.prepareFrameColor = cachedPrepare
  const editor = loadPage('pages/editor/index.js', wxApi, app)
  editor.waitForCanvasFlush = () => Promise.resolve()
  editor.hasShownSaveSuccessModal = true
  const realUpdate = editor.updateCurrentPreview
  editor.updateCurrentPreview = () => {}
  const images = [
    record('text-screenshot.png', 'portrait', 1206, 2622, 'portrait', 'cover'),
    record('landscape-screenshot.png', 'landscape', 2622, 1206, 'landscape', 'contain')
  ]
  editor.data.images = images
  editor.data.currentImage = images[0]
  app.globalData.selectedImages = images
  const before = persistentImageSnapshot(images)

  const proLandscapeFrame = getFrameConfig('iphone-17-pro', 'silver', 'landscape')
  const standardLandscapeFrame = getFrameConfig('iphone-17', 'black', 'landscape')
  const portraitSourceForLandscape = { sourceWidth: 1206, sourceHeight: 2622, orientation: 'landscape', fitMode: 'cover' }
  const proLandscapeLayout = getCompositionLayout(Object.assign({}, portraitSourceForLandscape, { frameConfig: proLandscapeFrame }))
  const standardLandscapeLayout = getCompositionLayout(Object.assign({}, portraitSourceForLandscape, { frameConfig: standardLandscapeFrame }))
  check(proLandscapeFrame.sourceRotation === 'counterclockwise', '17 Pro 横屏机壳与内容统一为逆时针方向')
  check(standardLandscapeFrame.sourceRotation === 'counterclockwise', 'iPhone 17 官方横屏素材保持逆时针方向')
  check(proLandscapeLayout.source.rotation === standardLandscapeLayout.source.rotation, '两机型的竖图横屏内容方向一致')
  check(proLandscapeLayout.screenRect.x < proLandscapeLayout.canvas.width / 2, '17 Pro 横屏灵动岛旋转到左侧方向')
  check(standardLandscapeLayout.obstructionRect.x < standardLandscapeLayout.canvas.width / 2, 'iPhone 17 官方横屏灵动岛位于左侧')
  app.globalData.cropResult = {
    imageId: images[0].id,
    cancelled: true
  }
  editor.consumeCropResult()
  check(persistentImageSnapshot(app.globalData.selectedImages) === before, '取消裁切不覆盖当前图片或原图路径')
  check(app.globalData.cropResult === null, '编辑器消费取消结果后清理临时状态')
  for (const [index, model] of getAvailableModels().entries()) {
    await editor.switchModel({ currentTarget: { dataset: { index } } })
    check(editor.data.currentModel.id === model.id, '切换机型')
    check(editor.data.colorOptions.length === model.colors.length, '颜色跟随机型')
    for (const color of model.colors) {
      redirected = ''
      await editor.switchColor({ currentTarget: { dataset: { color: color.id } } })
      check(editor.data.activeColorId === color.id, '切换颜色')
      if (model.id === 'iphone-17') {
        check(typeof wxApi.loadSubpackage === 'undefined' && typeof wxApi.loadSubPackage === 'undefined', '小程序未提供手动分包 API 仍可切换标准版')
        check(redirected === '', '标准版切色留在当前编辑页，不发起路由跳转')
        check(editor.data.currentFrameAsset.startsWith(out), '页面真实使用官方字节缓存的机壳')
        check(getFrameConfig(model.id, color.id).screenMask.startsWith(out), '导出使用同一资源缓存中的屏幕遮罩')
      }
    }
    check(persistentImageSnapshot(editor.data.images) === before, '切换机型/颜色保留逐图状态')
    saved = []; failure = null; saveScope = 1
    await editor.saveCurrentImage()
    check(!failure, `批量导出不报错: ${failure}`)
    check(saved.length === 2, '保存全部：两张混合方向')
    const portraitFrame = getFrameConfig(model.id, editor.data.activeColorId, 'portrait')
    const landscapeFrame = getFrameConfig(model.id, editor.data.activeColorId, 'landscape')
    check(saved[0].width === portraitFrame.layouts.portrait.exportWidth && saved[0].height === portraitFrame.layouts.portrait.exportHeight, '竖版尺寸')
    check(saved[1].width === landscapeFrame.layouts.landscape.exportWidth && saved[1].height === landscapeFrame.layouts.landscape.exportHeight, '横版尺寸')
    check(saved.every(file => file.isPng && file.hasAlphaChannel), '保存调用收到真实 PNG')
    saved = []; saveScope = 0; editor.data.currentIndex = 1
    await editor.saveCurrentImage()
    check(saved.length === 1 && saved[0].width > saved[0].height, '保存当前：只保存选中的横图')
    editor.data.currentIndex = 0
  }

  // 冷下载和失败由资源桩控制；不把本地等待写作真机速度。
  const standardModelIndexForFrame = getAvailableModels().findIndex((model) => model.id === 'iphone-17')
  const proModelIndexForFrame = getAvailableModels().findIndex((model) => model.id === 'iphone-17-pro')
  await editor.switchModel({ currentTarget: { dataset: { index: standardModelIndexForFrame } } })
  await editor.switchColor({ currentTarget: { dataset: { color: 'black' } } })
  const waitingResources = []
  wxApi.prepareFrameColor = color => new Promise((resolve, reject) => waitingResources.push({ color, resolve, reject }))
  redirected = ''
  const coldSwitch = editor.switchColor({ currentTarget: { dataset: { color: 'mist-blue' } } })
  check(editor.data.activeColorId === 'black', '素材准备完成前保留原颜色与预览')
  check(editor.data.isFrameSwitching && !editor.data.showFrameSwitchProgress, '短暂加载不闪现进度，保存仍受切换状态保护')
  await new Promise(resolve => setTimeout(resolve, 170))
  check(editor.data.showFrameSwitchProgress, '冷下载超过150ms如实显示轻量提示')
  check(redirected === '', '冷加载不导航到其他编辑页')
  check(persistentImageSnapshot(editor.data.images) === before, '冷加载等待不改写逐图状态')
  waitingResources.shift().resolve()
  await coldSwitch
  check(editor.data.activeColorId === 'mist-blue' && !editor.data.isFrameSwitching, '资源及图片准备后同页提交颜色')

  const whiteSwitch = editor.switchColor({ currentTarget: { dataset: { color: 'white' } } })
  const sageSwitch = editor.switchColor({ currentTarget: { dataset: { color: 'sage' } } })
  waitingResources[1].resolve()
  await sageSwitch
  waitingResources[0].resolve()
  await whiteSwitch
  waitingResources.length = 0
  check(editor.data.activeColorId === 'sage', '乱序资源回调不能覆盖最后一次选择')
  check(redirected === '' && persistentImageSnapshot(editor.data.images) === before, '快速切色不跳页、不串图')

  lastToast = null
  const failedSwitch = editor.switchColor({ currentTarget: { dataset: { color: 'lavender' } } })
  waitingResources.shift().reject(new Error('simulated-network-error'))
  await failedSwitch
  check(editor.data.activeColorId === 'sage' && !editor.data.isFrameSwitching, '资源失败保留原颜色并解锁')
  check(lastToast && lastToast.title === '切换颜色失败，请重试', '资源失败有明确重试提示')
  wxApi.prepareFrameColor = () => Promise.resolve()
  await editor.switchColor({ currentTarget: { dataset: { color: 'lavender' } } })
  check(editor.data.activeColorId === 'lavender', '资源失败后可重试')

  wxApi.prepareFrameColor = color => new Promise(resolve => waitingResources.push({ color, resolve }))
  const staleSwitch = editor.switchColor({ currentTarget: { dataset: { color: 'white' } } })
  await editor.switchModel({ currentTarget: { dataset: { index: proModelIndexForFrame } } })
  waitingResources.shift().resolve()
  await staleSwitch
  check(editor.data.currentModel.id === 'iphone-17-pro', '切回Pro后旧分包下载不能回写标准版')
  wxApi.prepareFrameColor = () => Promise.resolve()
  await editor.switchModel({ currentTarget: { dataset: { index: standardModelIndexForFrame } } })
  editor.autoFrameLoad = false
  const proSwitch = editor.switchModel({ currentTarget: { dataset: { index: proModelIndexForFrame } } })
  const pendingProId = editor.data.pendingFrameRequestId
  check(editor.data.currentModel.id === 'iphone-17', 'Pro 图片解码前保留上一机型画面')
  editor.onPendingFrameLoad({ currentTarget: { dataset: { requestId: pendingProId } } })
  await proSwitch
  const originalProColor = editor.data.activeColorId
  const blueSwitch = editor.switchColor({ currentTarget: { dataset: { color: 'blue' } } })
  const blueId = editor.data.pendingFrameRequestId
  const orangeSwitch = editor.switchColor({ currentTarget: { dataset: { color: 'silver' } } })
  const orangeId = editor.data.pendingFrameRequestId
  editor.onPendingFrameLoad({ currentTarget: { dataset: { requestId: blueId } } })
  check(editor.data.activeColorId === originalProColor, 'Pro 旧图片回调不覆盖最新选择')
  editor.onPendingFrameError({ currentTarget: { dataset: { requestId: orangeId } } })
  await Promise.all([blueSwitch, orangeSwitch])
  check(editor.data.activeColorId === originalProColor && !editor.data.isFrameSwitching, 'Pro 加载失败保留原颜色且可重试')
  editor.autoFrameLoad = true
  await editor.switchModel({ currentTarget: { dataset: { index: standardModelIndexForFrame } } })
  await editor.switchColor({ currentTarget: { dataset: { color: 'black' } } })

  // 切换过程中真实显示层保留旧图；新图是同一个 keyed 节点，提交时无需重新设置 src。
  editor.autoFrameLoad = false
  const retainedSwitch = editor.switchColor({ currentTarget: { dataset: { color: 'white' } } })
  await new Promise(resolve => setTimeout(resolve, 0))
  const retainedId = editor.data.pendingFrameRequestId
  const loadedLayer = editor.data.frameLayers.find(layer => layer.id === retainedId)
  check(editor.data.frameLayers.length === 2 && editor.data.activeColorId === 'black', '新机壳未加载时保留原显示层')
  editor.onPendingFrameLoad({ currentTarget: { dataset: { requestId: retainedId } } })
  await retainedSwitch
  check(editor.data.frameLayers.length === 1 && editor.data.frameLayers[0].asset === loadedLayer.asset, '提交时保留已加载节点的素材key，避免重新换src')
  const rotationWhileLoading = editor.switchColor({ currentTarget: { dataset: { color: 'sage' } } })
  await new Promise(resolve => setTimeout(resolve, 0))
  const rotatingId = editor.data.pendingFrameRequestId
  const portraitAsset = editor.data.pendingFrameAsset
  editor.switchOrientation({ currentTarget: { dataset: { orientation: 'landscape' } } })
  editor.onPendingFrameLoad({ currentTarget: { dataset: { requestId: rotatingId, frameAsset: portraitAsset } } })
  const landscapeAsset = editor.data.pendingFrameAsset
  check(landscapeAsset !== portraitAsset && editor.data.activeColorId === 'white', '等待中切方向会重新准备横屏机壳，不提前提交')
  editor.onPendingFrameLoad({ currentTarget: { dataset: { requestId: rotatingId, frameAsset: portraitAsset } } })
  check(editor.data.activeColorId === 'white', '旧方向延迟回调不能冒充当前机壳已就绪')
  editor.onPendingFrameLoad({ currentTarget: { dataset: { requestId: rotatingId, frameAsset: landscapeAsset } } })
  await rotationWhileLoading
  check(editor.data.activeColorId === 'sage' && editor.data.orientation === 'landscape', '当前方向机壳加载后才提交颜色')
  editor.switchOrientation({ currentTarget: { dataset: { orientation: 'portrait' } } })
  editor.autoFrameLoad = true
  await editor.switchColor({ currentTarget: { dataset: { color: 'black' } } })

  // 裁切是逐图、可选设置；只影响设置过的当前图片。
  const cropSignature = createCropSignature({
    modelId: editor.data.currentModel.id,
    colorId: editor.data.activeColorId,
    orientation: 'portrait',
    fitMode: 'cover'
  })
  const originalFirstPath = editor.data.images[0].tempFilePath
  const secondBeforeCrop = persistentImageSnapshot([editor.data.images[1]])
  const confirmedCropSetting = createCropSetting(
    { x: 0.25, y: 0.25, width: 0.5, height: 0.5 },
    cropSignature,
    'free'
  )
  app.globalData.cropResult = {
    imageId: editor.data.images[0].id,
    cropSetting: confirmedCropSetting,
    cancelled: false
  }
  editor.consumeCropResult()
  const croppedImages = app.globalData.selectedImages
  check(croppedImages[0].cropSetting.signature === cropSignature, '确认裁切只写回当前图片')
  check(croppedImages[0].tempFilePath === originalFirstPath, '确认裁切保留原图路径')
  check(persistentImageSnapshot([croppedImages[1]]) === secondBeforeCrop, '确认裁切不修改其他图片')
  editor.data.images = croppedImages
  editor.data.currentImage = croppedImages[0]
  editor.data.currentIndex = 0
  app.globalData.selectedImages = croppedImages
  saved = []; savedPaths = []; failure = null; saveScope = 0
  await editor.saveCurrentImage()
  check(!failure, `裁切导出不报错: ${failure}`)
  check(saved.length === 1, '裁切只保存当前图片')
  check(saved[0].width === 675 && saved[0].height === 1380, 'iPhone 17 竖版按逐图裁切范围导出')
  const cropEvidence = path.join(
    root,
    '_review/current-results/rendered/actual-crop-iphone17-portrait-50pct.png'
  )
  fs.mkdirSync(path.dirname(cropEvidence), { recursive: true })
  fs.copyFileSync(savedPaths[0], cropEvidence)

  saved = []; savedPaths = []; failure = null; saveScope = 1
  await editor.saveCurrentImage()
  check(!failure, `混合裁切批量导出不报错: ${failure}`)
  check(saved.length === 2, '裁切与未裁切图片可一起批量保存')
  check(saved[0].width === 675 && saved[0].height === 1380, '批量保存保留第一张裁切设置')
  check(saved[1].width === 2760 && saved[1].height === 1350, '未裁切的第二张保持完整样机尺寸')

  // 发布前关键回归：三张混合方向图片批量导出时，只裁切的目标图受影响。
  // long 使用同一非私人测试夹具模拟超长截图的布局尺寸，验证不与其他图串状态。
  const longImage = record('text-screenshot.png', 'long-portrait', 1206, 12000, 'portrait', 'cover')
  const secondAndLongBefore = persistentImageSnapshot([croppedImages[1], longImage])
  const threeImages = editor.decorateCropStates([croppedImages[0], croppedImages[1], longImage])
  editor.data.images = threeImages
  editor.data.currentImage = threeImages[0]
  editor.data.currentIndex = 0
  app.globalData.selectedImages = threeImages
  saved = []; savedPaths = []; failure = null; saveScope = 1
  await editor.saveCurrentImage()
  check(!failure && saved.length === 3, '三张混合方向图片能够批量保存')
  check(saved[0].width === 675 && saved[0].height === 1380, '批量保存仅第一张应用已确认裁切')
  check(saved[1].width === 2760 && saved[1].height === 1350, '未裁切横图保持完整横向导出')
  check(saved[2].width === 1350 && saved[2].height === 2760, '未裁切长截图保持完整竖向导出')
  check(saved.every((file) => file.isPng && file.hasAlphaChannel), '三张批量导出均为透明 PNG')
  check(
    persistentImageSnapshot([editor.data.images[1], editor.data.images[2]]) === secondAndLongBefore,
    '裁切第一张后批量保存不得改动其他图片的方向或裁切设置'
  )

  // 长截图也必须可裁切、切换方向并导出；其选区不能回退到完整图。
  const longCropSetting = createCropSetting(
    { x: 0.15, y: 0.55, width: 0.5, height: 0.25 },
    cropSignature,
    'free'
  )
  const longCroppedImage = Object.assign({}, longImage, { cropSetting: longCropSetting })
  editor.data.images = editor.decorateCropStates([croppedImages[0], croppedImages[1], longCroppedImage])
  editor.data.currentIndex = 2
  editor.data.currentImage = editor.data.images[2]
  app.globalData.selectedImages = editor.data.images
  saved = []; savedPaths = []; failure = null; saveScope = 0
  await editor.saveCurrentImage()
  check(!failure && saved.length === 1, '长截图裁切后可保存')
  check(saved[0].width === 675 && saved[0].height === 690, '长截图竖向导出应用当前选区')
  editor.switchOrientation({ currentTarget: { dataset: { orientation: 'landscape' } } })
  await new Promise(resolve => setTimeout(resolve, 0))
  check(editor.data.hasCurrentCrop && editor.data.images[2].cropActive, '长截图切横屏后仍保留裁切状态')
  saved = []; savedPaths = []; failure = null; saveScope = 0
  await editor.saveCurrentImage()
  check(!failure && saved.length === 1, '长截图切横屏后仍可保存')
  check(saved[0].width === 690 && saved[0].height === 675, '长截图横向导出映射同一裁切范围')
  editor.switchOrientation({ currentTarget: { dataset: { orientation: 'portrait' } } })
  await new Promise(resolve => setTimeout(resolve, 0))
  check(editor.data.hasCurrentCrop, '长截图切回竖屏后裁切状态不丢失')

  // 后续既有回归继续使用最初的两张图片，避免扩大测试状态影响范围。
  editor.data.images = editor.decorateCropStates(croppedImages)
  editor.data.currentImage = editor.data.images[0]
  editor.data.currentIndex = 0
  app.globalData.selectedImages = editor.data.images

  editor.goBack()
  check(home === '/pages/index/index', '独立进入编辑页能返回首页')

  // 已有权限拒绝引导仍可工作，隐私拒绝不会被误导到相册设置。
  check(!editor.isPermissionError({ errMsg: 'saveImageToPhotosAlbum:fail privacy permission denied' }), '区分隐私拒绝')
  let settingCalls = 0
  let albumCalls = 0
  const normalSaveImageToPhotosAlbum = wxApi.saveImageToPhotosAlbum
  wxApi.saveImageToPhotosAlbum = options => {
    albumCalls += 1
    if (albumCalls === 1) options.fail({ errMsg: 'saveImageToPhotosAlbum:fail auth deny' })
    else options.success({})
  }
  wxApi.showModal = options => options.success({ confirm: true })
  wxApi.openSetting = options => { settingCalls += 1; options.success({ authSetting: { 'scope.writePhotosAlbum': true } }) }
  await editor.savePngToAlbum(path.join(out, 'canvas-1.png'))
  check(settingCalls === 1 && albumCalls === 2, '用户主动开启相册权限后只重试一次')
  wxApi.saveImageToPhotosAlbum = normalSaveImageToPhotosAlbum

  // 真实编码文件必须与目标尺寸一致，RGBA 全不透明也不准保存。
  const opaque = createCanvas(20, 30)
  opaque.getContext('2d').fillRect(0, 0, 20, 30)
  const opaquePath = path.join(out, 'opaque.png')
  fs.writeFileSync(opaquePath, opaque.toBuffer('image/png'))
  await assert.rejects(editor.validateEncodedPng(opaquePath, { width: 20, height: 30 }))
  await assert.rejects(editor.validateEncodedPng(path.join(out, 'canvas-1.png'), { width: 1, height: 2 }))
  assertions += 2

  let authRequest
  let chooseCount = 0
  wxApi.requirePrivacyAuthorize = options => { authRequest = options }
  wxApi.chooseImage = options => { chooseCount += 1; check(options.sizeType[0] === 'original' && options.sizeType.length === 1, '仅选原图'); options.fail({ errMsg: 'cancel' }) }
  const indexPage = loadPage('pages/index/index.js', wxApi, app)
  const denied = indexPage.chooseScreenshots()
  check(chooseCount === 0, '同意前不调用选图')
  authRequest.fail({ errCode: 104 })
  await denied
  check(chooseCount === 0 && !indexPage.data.isChoosing, '拒绝后恢复入口且不选图')
  const agreed = indexPage.chooseScreenshots()
  authRequest.success({})
  await agreed
  check(chooseCount === 1 && !indexPage.data.isChoosing, '同意后可选图，取消不锁死')
  const addDenied = editor.addImages()
  authRequest.fail({ errCode: 104 })
  await addDenied
  check(chooseCount === 1 && !editor.data.isChoosingMore, '编辑页追加也受隐私授权保护')
  wxApi.requirePrivacyAuthorize = options => options.success({})
  wxApi.showModal = options => { failure = options.content }

  // 追加图片先立即进入编辑列表，在后台逐张检测；等待期间不得使用阻塞加载框。
  const releaseAddedSafety = []
  let addSafetyCallCount = 0
  let addSafetyOptions = null
  let addLoadingCalls = 0
  let addHideLoadingCalls = 0
  const addWxApi = {
    getWindowInfo() { return { statusBarHeight: 20 } },
    getStorageSync() { return true },
    getImageInfo(options) { options.success({ width: 1206, height: 2622 }) },
    requirePrivacyAuthorize(options) { options.success({}) },
    chooseImage(options) {
      const suffix = chooseCount + 1
      chooseCount += 1
      options.success({
        tempFilePaths: [`local-added-image-${suffix}.png`],
        tempFiles: [{ path: `local-added-image-${suffix}.png`, size: 512 }]
      })
    },
    showLoading() { addLoadingCalls += 1 },
    hideLoading() { addHideLoadingCalls += 1 },
    showActionSheet(options) { options.success({ tapIndex: 0 }) },
    showToast() {},
    setStorageSync() {}
  }
  const addApp = { globalData: { selectedImages: [], editorSession: null } }
  const addEditor = loadPage('pages/editor/index.js', addWxApi, addApp, {
    '../../utils/image-safety': {
      checkImagesSafetyIndividually(imagesToCheck, options) {
        addSafetyCallCount += 1
        addSafetyOptions = options
        options.onProgress({ completed: 0, total: imagesToCheck.length, stage: 'preparing' })
        return new Promise((resolve) => {
          releaseAddedSafety.push(() => {
            options.onProgress({
              completed: 0,
              total: imagesToCheck.length,
              stage: 'uploading',
              partIndex: 1,
              totalParts: 3
            })
            options.onProgress({
              completed: 0,
              total: imagesToCheck.length,
              stage: 'checking',
              partIndex: 1,
              totalParts: 3
            })
            options.onProgress({
              completed: imagesToCheck.length,
              total: imagesToCheck.length,
              stage: 'image-complete'
            })
            const passedImages = imagesToCheck.map((image) => Object.assign({}, image, {
              contentSafetyStatus: 'pass'
            }))
            passedImages.forEach((image, index) => {
              options.onImageResult({ imageIndex: index + 1, image, error: null })
            })
            resolve(passedImages)
          })
        })
      },
      getSafetyFailureMessage() { return '安全检测失败，请重试' },
      getImageSafetyState(image) { return image && image.contentSafetyStatus ? image.contentSafetyStatus : 'pending' },
      isImageSafetyPassed(image) { return image && image.contentSafetyStatus === 'pass' }
    }
  })
  addEditor.updateCurrentPreview = () => {}
  addEditor.data.images = [record('text-screenshot.png', 'existing', 1206, 2622, 'portrait', 'cover')]
  addEditor.data.currentImage = addEditor.data.images[0]
  addApp.globalData.selectedImages = addEditor.data.images
  // 追加检测在后台执行：先让选图调用进入待检测状态，再释放本地检测桩。
  // 不能在这里直接 await，否则未释放的检测 Promise 会让 Node 在没有事件时提前退出，
  // 后面的即时预览、保存排队与裁切方向回归都不会实际执行。
  const addImagesPromise = addEditor.addImages()
  await new Promise(resolve => setTimeout(resolve, 0))
  check(addEditor.data.isCheckingSafety, '追加图片检测期间必须维持等待状态')
  check(addEditor.data.images.length === 2, '追加图片必须立即进入编辑列表供用户继续编辑')
  check(addEditor.data.images[1].contentSafetyStatus === 'pending', '追加图片进入编辑器时必须保持待检测状态')
  check(addEditor.data.safetyProgressText === '已通过 1/2 张', '追加检测必须显示全部图片的通过进度')
  check(addEditor.data.safetyStageText === '正在准备检测', '追加检测必须先显示准备阶段')
  check(addSafetyOptions && typeof addSafetyOptions.onProgress === 'function', '追加检测必须接收分片阶段进度')
  check(addLoadingCalls === 0 && addHideLoadingCalls === 0, '追加检测不得使用阻塞式系统加载框')
  const secondAddPromise = addEditor.addImages()
  await new Promise(resolve => setTimeout(resolve, 0))
  check(addEditor.data.images.length === 3, '首张图片检测中时仍可继续添加下一张图片')
  check(addEditor.data.images[2].contentSafetyStatus === 'pending', '后续新增图片必须立即进入待检测编辑列表')
  check(addSafetyCallCount === 1, '后台检测队列不得因连续添加而扩大云端并发')
  const pendingModelIndex = getAvailableModels().findIndex((model) => model.id === 'iphone-17-pro')
  addEditor.switchModel({ currentTarget: { dataset: { index: pendingModelIndex } } })
  addEditor.switchOrientation({ currentTarget: { dataset: { orientation: 'landscape' } } })
  check(addEditor.data.currentModel.id === 'iphone-17-pro' && addEditor.data.orientation === 'landscape', '安全检测期间仍可切换机型与方向')
  releaseAddedSafety.shift()()
  await addImagesPromise
  await secondAddPromise
  await new Promise(resolve => setTimeout(resolve, 0))
  await new Promise(resolve => setTimeout(resolve, 0))
  check(addSafetyCallCount === 2, '前一批检测完成后必须自动开始排队中的下一批')
  releaseAddedSafety.shift()()
  await new Promise(resolve => setTimeout(resolve, 0))
  await new Promise(resolve => setTimeout(resolve, 0))
  check(!addEditor.data.isCheckingSafety, '所有追加图片检测通过后才解除等待状态')
  check(addEditor.data.images.length === 3, '检测完成后保留全部立即加入的图片和编辑状态')
  check(addEditor.data.safetyProgressText === '', '追加检测结束后应清理临时进度文字')
  check(addEditor.data.safetyStageText === '', '追加检测结束后应清理临时阶段文字')

  // 保存全部必须只等待本次保存范围内尚未通过的图片，不能提前导出。
  const allPendingFirst = Object.assign({}, addEditor.data.images[0], {
    id: 'all-pending-first', contentSafetyStatus: 'pending'
  })
  const allPassedMiddle = Object.assign({}, addEditor.data.images[1], {
    id: 'all-passed-middle', contentSafetyStatus: 'pass'
  })
  const allPendingLast = Object.assign({}, addEditor.data.images[2], {
    id: 'all-pending-last', contentSafetyStatus: 'pending'
  })
  let allQueuedExport = null
  addEditor.data.images = [allPendingFirst, allPassedMiddle, allPendingLast]
  addEditor.data.currentImage = allPendingFirst
  addEditor.data.currentIndex = 0
  addApp.globalData.selectedImages = addEditor.data.images
  addEditor.performSaveRequest = async (imagesToExport) => {
    allQueuedExport = imagesToExport.map((image) => image.id)
  }
  addEditor.startSaveRequest({
    imageIds: addEditor.data.images.map((image) => image.id),
    successTitle: '已保存 3 张图片'
  })
  check(addEditor.data.saveSafetyText === '安全检测中 · 已通过 1/3 张', '保存全部必须显示本次三张图片的检测进度')
  check(allQueuedExport === null, '保存全部不得在任一待检测图片完成前导出')
  const allPassedFirst = Object.assign({}, allPendingFirst, { contentSafetyStatus: 'pass' })
  addApp.globalData.selectedImages = [allPassedFirst, allPassedMiddle, allPendingLast]
  addEditor.handleSafetyUpdate({
    type: 'image-result',
    images: addApp.globalData.selectedImages,
    result: { image: allPassedFirst, error: null },
    progress: { completed: 1, total: 2, pending: 1 }
  })
  await new Promise(resolve => setTimeout(resolve, 0))
  check(addEditor.data.saveSafetyText === '安全检测中 · 已通过 2/3 张', '保存全部继续等待范围内最后一张待检测图片')
  check(allQueuedExport === null, '保存全部在最后一张待检时不得提前导出')
  const allPassedLast = Object.assign({}, allPendingLast, { contentSafetyStatus: 'pass' })
  addApp.globalData.selectedImages = [allPassedFirst, allPassedMiddle, allPassedLast]
  addEditor.handleSafetyUpdate({
    type: 'image-result',
    images: addApp.globalData.selectedImages,
    result: { image: allPassedLast, error: null },
    progress: { completed: 2, total: 2, pending: 0 }
  })
  await new Promise(resolve => setTimeout(resolve, 0))
  check(JSON.stringify(allQueuedExport) === JSON.stringify([
    'all-pending-first', 'all-passed-middle', 'all-pending-last'
  ]), '保存全部仅在三张均通过后才开始导出')

  // 保存请求会在当前图片通过前停在轻量提示，失败图片不会触发导出或清空其他图片。
  const pendingSaveImage = Object.assign({}, addEditor.data.images[0], {
    id: 'pending-save', contentSafetyStatus: 'pending'
  })
  const retainedPassImage = Object.assign({}, addEditor.data.images[1], {
    id: 'retained-pass', contentSafetyStatus: 'pass'
  })
  let queuedExport = null
  addEditor.data.images = [pendingSaveImage, retainedPassImage]
  addEditor.data.currentImage = pendingSaveImage
  addEditor.data.currentIndex = 0
  addApp.globalData.selectedImages = addEditor.data.images
  addEditor.performSaveRequest = async (imagesToExport) => { queuedExport = imagesToExport.map((image) => image.id) }
  await addEditor.saveCurrentImage()
  check(addEditor.data.saveSafetyText === '安全检测中 · 已通过 0/1 张', '点击保存时只应在保存区显示轻量检测进度')
  check(queuedExport === null, '待检测图片不能开始导出')
  const passedPendingImage = Object.assign({}, pendingSaveImage, { contentSafetyStatus: 'pass' })
  addApp.globalData.selectedImages = [passedPendingImage, retainedPassImage]
  addEditor.handleSafetyUpdate({
    type: 'image-result',
    images: addApp.globalData.selectedImages,
    result: { image: passedPendingImage, error: null },
    progress: { completed: 1, total: 1, pending: 0 }
  })
  await new Promise(resolve => setTimeout(resolve, 0))
  check(JSON.stringify(queuedExport) === JSON.stringify(['pending-save']), '当前图片通过后必须自动继续此前保存请求')
  const failedImage = Object.assign({}, passedPendingImage, { contentSafetyStatus: 'error' })
  addEditor.data.images = [failedImage, retainedPassImage]
  addEditor.data.currentImage = failedImage
  addApp.globalData.selectedImages = addEditor.data.images
  queuedExport = null
  await addEditor.saveCurrentImage()
  check(queuedExport === null, '检测失败图片绝不能导出')
  check(addEditor.data.images.length === 2 && addEditor.data.images[1].id === 'retained-pass', '一张失败时必须保留其他图片和编辑状态')

  // 晚返回的旧图片信息不覆盖新机型的预览。
  editor.updateCurrentPreview = realUpdate
  editor.ensureImageDimensions = image => Promise.resolve(image)
  editor.getPreviewAdaptiveBackgroundColor = async () => '#FFFFFF'
  await editor.updateCurrentPreview()
  check(editor.data.currentCropPreviewStyle.includes('clip-path: inset('), '裁切确认后主预览必须显示实际导出边界')
  const croppedPreviewStyle = editor.data.currentCropPreviewStyle
  editor.switchImage({ currentTarget: { dataset: { index: 1 } } })
  await new Promise(resolve => setTimeout(resolve, 0))
  check(editor.data.currentCropPreviewStyle === '', '切换到未裁切缩略图不能沿用另一张的裁切预览')
  editor.switchImage({ currentTarget: { dataset: { index: 0 } } })
  await new Promise(resolve => setTimeout(resolve, 0))
  check(editor.data.currentCropPreviewStyle === croppedPreviewStyle, '返回已裁切缩略图必须恢复对应预览边界')
  const standardModelIndex = getAvailableModels().findIndex((model) => model.id === 'iphone-17')
  const proModelIndex = getAvailableModels().findIndex((model) => model.id === 'iphone-17-pro')
  await editor.switchModel({ currentTarget: { dataset: { index: proModelIndex } } })
  await new Promise(resolve => setTimeout(resolve, 0))
  check(editor.data.images[0].cropActive && editor.data.hasCurrentCrop, '切换 Pro 后缩略图和底部仍保留裁切状态')
  check(editor.data.currentCropPreviewStyle.includes('clip-path: inset('), '切换 Pro 后预览保留映射后的裁切边界')
  await editor.switchModel({ currentTarget: { dataset: { index: standardModelIndex } } })
  await new Promise(resolve => setTimeout(resolve, 0))
  check(editor.data.currentCropPreviewStyle.includes('clip-path: inset('), '切回原机型后有效裁切预览必须恢复')
  const originalPortraitCropStyle = editor.data.currentCropPreviewStyle
  editor.switchOrientation({ currentTarget: { dataset: { orientation: 'landscape' } } })
  await new Promise(resolve => setTimeout(resolve, 0))
  check(editor.data.images[0].cropActive && editor.data.hasCurrentCrop, '横向裁切切竖向后缩略图仍显示裁切状态，底部仍为调整裁切')
  check(editor.data.currentCropPreviewStyle.includes('clip-path: inset('), '切换方向后预览仍显示映射后的裁切边界')
  check(!editor.data.isSaving && !editor.data.isPreparingCrop, '切换方向后不得残留保存或生成锁定状态')
  check(editor.validateExport([editor.data.images[0]]), '切换方向后当前图片仍满足导出前置条件')
  saved = []; savedPaths = []; failure = null; saveScope = 0
  await editor.saveCurrentImage()
  check(
    !failure && saved.length === 1,
    '切换方向后仍可导出当前已裁切图片'
  )
  check(saved[0].width === 1380 && saved[0].height === 675, '横屏导出保留原裁切范围，而不是恢复完整样机')
  const otherImageBeforeDirectionChanges = persistentImageSnapshot([editor.data.images[1]])
  editor.switchImage({ currentTarget: { dataset: { index: 1 } } })
  await new Promise(resolve => setTimeout(resolve, 0))
  check(!editor.data.hasCurrentCrop && editor.data.currentCropPreviewStyle === '', '切换到未裁切图片不会串用另一张的裁切范围')
  check(persistentImageSnapshot([editor.data.images[1]]) === otherImageBeforeDirectionChanges, '第一张切换方向不修改其他图片设置')
  editor.switchImage({ currentTarget: { dataset: { index: 0 } } })
  await new Promise(resolve => setTimeout(resolve, 0))
  check(editor.data.currentCropPreviewStyle.includes('clip-path: inset('), '返回已裁切图片仍显示当前方向的裁切范围')
  for (let index = 0; index < 3; index += 1) {
    editor.switchOrientation({ currentTarget: { dataset: { orientation: 'portrait' } } })
    await new Promise(resolve => setTimeout(resolve, 0))
    check(editor.data.currentCropPreviewStyle === originalPortraitCropStyle, '多次横竖切换回初始方向时裁切范围精确恢复')
    editor.switchOrientation({ currentTarget: { dataset: { orientation: 'landscape' } } })
    await new Promise(resolve => setTimeout(resolve, 0))
    check(editor.data.currentCropPreviewStyle.includes('clip-path: inset('), '多次横竖切换期间裁切范围持续有效')
  }
  editor.switchOrientation({ currentTarget: { dataset: { orientation: 'portrait' } } })
  await new Promise(resolve => setTimeout(resolve, 0))
  check(editor.data.currentCropPreviewStyle === originalPortraitCropStyle, '最终回到初始方向无漂移')
  app.globalData.cropResult = {
    imageId: editor.data.images[0].id,
    cropSetting: null,
    cancelled: false
  }
  editor.consumeCropResult()
  editor.data.images = editor.decorateCropStates(app.globalData.selectedImages)
  editor.data.currentImage = editor.data.images[0]
  await editor.updateCurrentPreview()
  check(!editor.data.hasCurrentCrop && editor.data.currentCropPreviewStyle === '', '恢复原图后预览恢复完整范围')
  saved = []; savedPaths = []; failure = null; saveScope = 0
  await editor.saveCurrentImage()
  check(!failure && saved.length === 1, '恢复原图后仍可导出当前图片')
  check(saved[0].width === 1350 && saved[0].height === 2760, '恢复原图后导出完整样机')

  // 重新打开裁切页时，异步样机生成返回的旧图片快照不得覆盖已经确认的裁切。
  // 这覆盖“编辑页仍显示裁切、进入裁切页却回到完整选区”的真实回归路径。
  const staleOpenCropImage = Object.assign(
    {},
    record('text-screenshot.png', 'stale-open-crop', 1206, 2622, 'portrait', 'cover'),
    {
      cropSetting: createCropSetting(
        { x: 0.12, y: 0.08, width: 0.34, height: 0.7 },
        createCropSignature({
          modelId: 'iphone-17-pro',
          colorId: 'silver',
          orientation: 'portrait',
          fitMode: 'cover'
        }),
        'free'
      )
    }
  )
  const staleOpenCropApp = { globalData: { selectedImages: [staleOpenCropImage] } }
  const staleOpenCropEditor = loadPage('pages/editor/index.js', wxApi, staleOpenCropApp)
  staleOpenCropEditor.updateCurrentPreview = () => {}
  staleOpenCropEditor.data.images = [staleOpenCropImage]
  staleOpenCropEditor.data.currentImage = staleOpenCropImage
  staleOpenCropEditor.data.currentIndex = 0
  await staleOpenCropEditor.switchModel({
    currentTarget: { dataset: { index: standardModelIndex } }
  })
  staleOpenCropEditor.prepareExportCanvas = async () => ({})
  staleOpenCropEditor.composeImageForOutput = async () => ({
    // 模拟异步流程返回的旧快照：它有尺寸信息，但没有后续确认的 cropSetting。
    image: Object.assign({}, staleOpenCropImage, { cropSetting: null }),
    compositionResult: { exportRect: { x: 0, y: 0, width: 1350, height: 2760 } },
    signature: createCropSignature({
      modelId: 'iphone-17', colorId: 'black', orientation: 'portrait', fitMode: 'cover'
    })
  })
  staleOpenCropEditor.exportCanvasToPng = async () => path.join(out, 'stale-open-crop.png')
  const originalNavigateTo = wxApi.navigateTo
  wxApi.navigateTo = options => options.success({})
  await staleOpenCropEditor.openCropEditor()
  wxApi.navigateTo = originalNavigateTo
  check(
    Boolean(staleOpenCropApp.globalData.cropDraft && staleOpenCropApp.globalData.cropDraft.cropSetting),
    '切换机型后重新打开裁切页必须保留已确认的裁切选区'
  )
  check(
    staleOpenCropApp.globalData.cropDraft.cropSetting.canonicalRect.width === 0.34,
    '重新打开裁切页使用原裁切基准，不回退为完整范围'
  )

  const pending = []
  editor.ensureImageDimensions = image => new Promise(resolve => pending.push(() => resolve(image)))
  editor.getPreviewAdaptiveBackgroundColor = async () => '#FFFFFF'
  const oldUpdate = editor.updateCurrentPreview()
  await editor.switchModel({ currentTarget: { dataset: { index: 0 } } })
  pending[1]()
  await new Promise(resolve => setTimeout(resolve, 0))
  const newStyle = editor.data.currentPreviewImageStyle
  pending[0]()
  await oldUpdate
  check(editor.data.currentPreviewImageStyle === newStyle, '快速切换时旧异步结果失效')

  for (const result of [{ errCode: null }, { errCode: '' }, {}, { decision: 'error', errCode: 0 }]) {
    check(normalizeSafetyResult(result).status === 'error', '不完整检测结果不能放行')
  }
  check(normalizeSafetyResult({ decision: 'blocked', errCode: 0 }).status === 'blocked', '拒绝结果优先')
  check(normalizeSafetyResult({ errCode: 0 }).status === 'pass', '有效检测结果可通过')

  // 验证云函数真实入口；SDK 为本地桩，不调用微信服务器。
  let cloudResult = null
  let cloudDeletes = 0
  const sdk = { init() {}, DYNAMIC_CURRENT_ENV: 'test',
    downloadFile: async () => ({ fileContent: Buffer.from([1]) }),
    deleteFile: async () => { cloudDeletes += 1 },
    openapi: { security: { imgSecCheck: async () => cloudResult } }
  }
  const server = { exports: {}, require: () => sdk }
  vm.runInNewContext(fs.readFileSync(path.join(root, 'cloudfunctions/checkImageSafety/index.js'), 'utf8'), server)
  const event = { fileID: 'test-only', source: 'detection-copy', contentType: 'image/jpeg' }
  for (const [input, expected] of [[null, 'error'], [{ errCode: null }, 'error'], [{ errCode: 0 }, 'pass'], [{ errCode: 87014 }, 'blocked'], [{ errCode: 0, errMsg: 'risky' }, 'blocked']]) {
    cloudResult = input
    check((await server.exports.main(event)).decision === expected, '云函数空结果/冲突/通过/拒绝')
  }
  check(cloudDeletes === 5, '每条检测路径均请求清理临时副本')
  console.log(`Page/permission/export/safety flow PASS: ${assertions} assertions (local API mocks).`)
}

main().catch(error => { console.error(error); process.exitCode = 1 })
