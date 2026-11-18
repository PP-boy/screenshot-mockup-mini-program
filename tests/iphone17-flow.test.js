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
  const app = { globalData: { selectedImages: [], editorSession: null } }
  let saved = []
  let savedPaths = []
  let failure = null
  let sequence = 0
  let saveScope = 1
  let home = ''
  let redirected = ''
  const wxApi = {
    env: { USER_DATA_PATH: out },
    requirePrivacyAuthorize(options) { options.success({}) },
    createOffscreenCanvas(options) { return canvasAdapter(options.width, options.height) },
    showLoading() {}, hideLoading() {}, showToast() {}, setStorageSync() {},
    getStorageSync() { return true }, getSystemInfoSync() { return {} },
    showActionSheet(options) { options.success({ tapIndex: saveScope }) },
    showModal(options) { failure = options.content },
    navigateBack(options) { options.fail({}) }, reLaunch(options) { home = options.url },
    redirectTo(options) { redirected = options.url; if (options.success) options.success({}) },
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
      savedPaths.push(options.filePath)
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
    editor.switchModel({ currentTarget: { dataset: { index } } })
    check(editor.data.currentModel.id === model.id, '切换机型')
    check(editor.data.colorOptions.length === model.colors.length, '颜色跟随机型')
    for (const color of model.colors) {
      redirected = ''
      editor.switchColor({ currentTarget: { dataset: { color: color.id } } })
      if (model.id === 'iphone-17' && color.id !== 'black') {
        check(
          redirected === `/packages/iphone17-${color.id}/pages/editor/index`,
          'iPhone 17 非当前颜色切换到对应官方素材分包'
        )
        check(app.globalData.editorSession.colorId === color.id, '颜色分包切换保留编辑会话')
      } else {
        check(editor.data.activeColorId === color.id, '切换颜色')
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
  wxApi.requirePrivacyAuthorize = options => options.success({})
  wxApi.showModal = options => { failure = options.content }

  // 追加图片先立即进入编辑列表，在后台逐张检测；等待期间不得使用阻塞加载框。
  let releaseAddedSafety = null
  let addSafetyOptions = null
  let addLoadingCalls = 0
  let addHideLoadingCalls = 0
  const addWxApi = {
    getWindowInfo() { return { statusBarHeight: 20 } },
    getStorageSync() { return true },
    getImageInfo(options) { options.success({ width: 1206, height: 2622 }) },
    requirePrivacyAuthorize(options) { options.success({}) },
    chooseMedia(options) {
      options.success({ tempFiles: [{ tempFilePath: 'local-added-image.png', size: 512 }] })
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
        addSafetyOptions = options
        options.onProgress({ completed: 0, total: imagesToCheck.length, stage: 'preparing' })
        return new Promise((resolve) => {
          releaseAddedSafety = () => {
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
          }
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
  const pendingModelIndex = getAvailableModels().findIndex((model) => model.id === 'iphone-17-pro')
  addEditor.switchModel({ currentTarget: { dataset: { index: pendingModelIndex } } })
  addEditor.switchOrientation({ currentTarget: { dataset: { orientation: 'landscape' } } })
  check(addEditor.data.currentModel.id === 'iphone-17-pro' && addEditor.data.orientation === 'landscape', '安全检测期间仍可切换机型与方向')
  releaseAddedSafety()
  await addImagesPromise
  await new Promise(resolve => setTimeout(resolve, 0))
  await new Promise(resolve => setTimeout(resolve, 0))
  check(!addEditor.data.isCheckingSafety, '所有追加图片检测通过后才解除等待状态')
  check(addEditor.data.images.length === 2, '检测完成后保留已立即加入的图片和编辑状态')
  check(addEditor.data.safetyProgressText === '', '追加检测结束后应清理临时进度文字')
  check(addEditor.data.safetyStageText === '', '追加检测结束后应清理临时阶段文字')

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
  editor.switchModel({ currentTarget: { dataset: { index: proModelIndex } } })
  await new Promise(resolve => setTimeout(resolve, 0))
  check(editor.data.images[0].cropActive && editor.data.hasCurrentCrop, '切换 Pro 后缩略图和底部仍保留裁切状态')
  check(editor.data.currentCropPreviewStyle.includes('clip-path: inset('), '切换 Pro 后预览保留映射后的裁切边界')
  editor.switchModel({ currentTarget: { dataset: { index: standardModelIndex } } })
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
