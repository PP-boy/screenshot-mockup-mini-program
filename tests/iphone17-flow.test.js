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
const root = path.resolve(__dirname, '..')
const out = path.join(root, '_review/current-results/flow')
fs.mkdirSync(out, { recursive: true })
const fixtures = path.join(root, '_review/current-results/rendered')

function loadPage(relative, wxApi, app) {
  let page
  const filename = path.join(root, relative)
  const sandbox = {
    require: createRequire(filename), getApp: () => app,
    Page: (definition) => { page = definition }, wx: wxApi,
    console: { log() {}, error() {} }, setTimeout, clearTimeout
  }
  vm.runInNewContext(fs.readFileSync(filename, 'utf8'), sandbox, { filename })
  page.data = JSON.parse(JSON.stringify(page.data))
  page.setData = function(data, callback) { Object.assign(this.data, data); if (callback) callback() }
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
  const app = { globalData: { selectedImages: [] } }
  let saved = []
  let failure = null
  let sequence = 0
  let saveScope = 1
  let home = ''
  const wxApi = {
    env: { USER_DATA_PATH: out },
    requirePrivacyAuthorize(options) { options.success({}) },
    createOffscreenCanvas(options) { return canvasAdapter(options.width, options.height) },
    showLoading() {}, hideLoading() {}, showToast() {}, setStorageSync() {},
    getStorageSync() { return true }, getSystemInfoSync() { return {} },
    showActionSheet(options) { options.success({ tapIndex: saveScope }) },
    showModal(options) { failure = options.content },
    navigateBack(options) { options.fail({}) }, reLaunch(options) { home = options.url },
    canvasToTempFilePath(options) {
      const c = createCanvas(options.destWidth, options.destHeight)
      c.getContext('2d').drawImage(options.canvas, options.x, options.y, options.width, options.height, 0, 0, c.width, c.height)
      const tempFilePath = path.join(out, `canvas-${++sequence}.png`)
      fs.writeFileSync(tempFilePath, c.toBuffer('image/png'))
      options.success({ tempFilePath })
    },
    getFileSystemManager() {
      return { readFile(options) { options.success({ data: fs.readFileSync(options.filePath) }) } }
    },
    saveImageToPhotosAlbum(options) {
      saved.push(inspectPngData(fs.readFileSync(options.filePath)))
      options.success({})
    }
  }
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
  for (const [index, model] of getAvailableModels().entries()) {
    editor.switchModel({ currentTarget: { dataset: { index } } })
    check(editor.data.currentModel.id === model.id, '切换机型')
    check(editor.data.colorOptions.length === model.colors.length, '颜色跟随机型')
    for (const color of model.colors) {
      editor.switchColor({ currentTarget: { dataset: { color: color.id } } })
      check(editor.data.activeColorId === color.id, '切换颜色')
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

  // 裁切是逐图、可选设置；只影响设置过的当前图片。
  const cropSignature = createCropSignature({
    modelId: editor.data.currentModel.id,
    colorId: editor.data.activeColorId,
    orientation: 'portrait',
    fitMode: 'cover'
  })
  const croppedImages = editor.data.images.map((image, index) => (
    index === 0
      ? Object.assign({}, image, {
        cropSetting: createCropSetting(
          { x: 0.25, y: 0.25, width: 0.5, height: 0.5 },
          cropSignature,
          'free'
        )
      })
      : image
  ))
  editor.data.images = croppedImages
  editor.data.currentImage = croppedImages[0]
  editor.data.currentIndex = 0
  app.globalData.selectedImages = croppedImages
  saved = []; failure = null; saveScope = 0
  await editor.saveCurrentImage()
  check(!failure, `裁切导出不报错: ${failure}`)
  check(saved.length === 1, '裁切只保存当前图片')
  check(saved[0].width === 675 && saved[0].height === 1380, 'iPhone 17 竖版按逐图裁切范围导出')

  saved = []; failure = null; saveScope = 1
  await editor.saveCurrentImage()
  check(!failure, `混合裁切批量导出不报错: ${failure}`)
  check(saved.length === 2, '裁切与未裁切图片可一起批量保存')
  check(saved[0].width === 675 && saved[0].height === 1380, '批量保存保留第一张裁切设置')
  check(saved[1].width === 2760 && saved[1].height === 1350, '未裁切的第二张保持完整样机尺寸')

  editor.goBack()
  check(home === '/pages/index/index', '独立进入编辑页能返回首页')

  // 已有权限拒绝引导仍可工作，隐私拒绝不会被误导到相册设置。
  check(!editor.isPermissionError({ errMsg: 'saveImageToPhotosAlbum:fail privacy permission denied' }), '区分隐私拒绝')
  let settingCalls = 0
  let albumCalls = 0
  wxApi.saveImageToPhotosAlbum = options => {
    albumCalls += 1
    if (albumCalls === 1) options.fail({ errMsg: 'saveImageToPhotosAlbum:fail auth deny' })
    else options.success({})
  }
  wxApi.showModal = options => options.success({ confirm: true })
  wxApi.openSetting = options => { settingCalls += 1; options.success({ authSetting: { 'scope.writePhotosAlbum': true } }) }
  await editor.savePngToAlbum(path.join(out, 'canvas-1.png'))
  check(settingCalls === 1 && albumCalls === 2, '用户主动开启相册权限后只重试一次')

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
  wxApi.chooseMedia = options => { chooseCount += 1; check(options.sizeType[0] === 'original' && options.sizeType.length === 1, '仅选原图'); options.fail({ errMsg: 'cancel' }) }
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

  // 晚返回的旧图片信息不覆盖新机型的预览。
  editor.updateCurrentPreview = realUpdate
  const pending = []
  editor.ensureImageDimensions = image => new Promise(resolve => pending.push(() => resolve(image)))
  editor.getPreviewAdaptiveBackgroundColor = async () => '#FFFFFF'
  const oldUpdate = editor.updateCurrentPreview()
  editor.switchModel({ currentTarget: { dataset: { index: 0 } } })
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
