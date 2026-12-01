const app = getApp()
const {
  getAvailableModels,
  getDefaultColorByModel,
  getFrameConfig,
  getPreviewDeviceStyle,
  getPreviewFrameStyle,
  getPreviewScreenStyle
} = require('../../utils/device-frames')
const {
  composeTransparentPng,
  resolveAdaptiveBackgroundColor
} = require('../../utils/canvas-composer')
const {
  getFileExtension,
  getDataType,
  inspectPngData,
  shouldCopyPngFile
} = require('../../utils/png-export')
const {
  FIT_MODE_CONTAIN,
  FIT_MODE_COVER,
  FIT_MODE_SAFE,
  getCompositionLayout,
  getImagePreviewStyle,
  getNormalizedImageSize
} = require('../../utils/image-layout')
const {
  applyOrientationToAll,
  createImageRecord,
  getImageExportSettings,
  mergeResolvedImageRecord,
  mergeSafetyResultImage,
  normalizeImageList,
  normalizeImageRecord,
  replaceImageById,
  updateImageAtIndex
} = require('../../utils/image-settings')
const { chooseImages } = require('../../utils/image-picker')
const {
  createCropSignature,
  getCropSettingForSignature,
  getPreviewCropStyle,
  isCropSettingActive,
  resolveCropExportRect
} = require('../../utils/crop-settings')
const {
  enablePageShare,
  getEditorShareAppMessage
} = require('../../utils/share')
const {
  checkImagesSafetyIndividually,
  getImageSafetyState,
  getSafetyFailureMessage,
  isImageSafetyPassed
} = require('../../utils/image-safety')
const { requirePrivacyConsent, isPrivacyError, showPrivacyError } = require('../../utils/privacy')
const { COLORS: IPHONE17_COLORS } = require('../../utils/iphone17-editor-routes')
const { prepareIphone17Color } = require('../../utils/iphone17-frame-cache')

const SAVE_SUCCESS_NOTICE_STORAGE_KEY = 'screenshot_shell.save_success_original_read_v1'
const MODELS = getAvailableModels()
const DEFAULT_MODEL = MODELS[0]
const DEFAULT_COLOR_BY_MODEL = getDefaultColorByModel()
const DEFAULT_COLOR_ID = DEFAULT_COLOR_BY_MODEL[DEFAULT_MODEL.id]
const DEFAULT_COLOR = DEFAULT_MODEL.colors.find((color) => (
  color.id === DEFAULT_COLOR_ID
)) || DEFAULT_MODEL.colors[0]
const DEFAULT_FRAME_CONFIG = getFrameConfig(
  DEFAULT_MODEL.id,
  DEFAULT_COLOR.id,
  'portrait'
)

function getFrameViewState(modelId, colorId, orientation) {
  const frameConfig = getFrameConfig(modelId, colorId, orientation)
  const currentFrameAsset = frameConfig ? frameConfig.asset : ''
  return {
    frameConfig,
    viewData: {
      showRealFrame: Boolean(frameConfig && currentFrameAsset),
      currentFrameAsset,
      frameLayers: [{ asset: currentFrameAsset, id: 0 }],
      usesNativeOrientationAsset: Boolean(
        frameConfig && frameConfig.orientationNative
      ),
      landscapeFrameRotation: frameConfig && !frameConfig.orientationNative &&
        frameConfig.orientation === 'landscape'
        ? frameConfig.sourceRotation
        : 'none',
      currentDeviceStyle: getPreviewDeviceStyle(frameConfig),
      currentFrameStyle: getPreviewFrameStyle(frameConfig),
      currentScreenStyle: getPreviewScreenStyle(frameConfig)
    }
  }
}

function isDevelopmentEnvironment() {
  try {
    const account = wx.getAccountInfoSync && wx.getAccountInfoSync()
    return Boolean(account && account.miniProgram && account.miniProgram.envVersion === 'develop')
  } catch (error) {
    return false
  }
}

function createEditorPage(options = {}) {
  const fixedIphone17ColorId = options.iphone17ColorId || 'black'
  const initialColorByModel = Object.assign({}, DEFAULT_COLOR_BY_MODEL, {
    'iphone-17': fixedIphone17ColorId
  })

  Page({
  data: {
    statusBarHeight: 20,
    images: [],
    currentIndex: 0,
    currentImage: null,
    models: MODELS,
    currentModel: DEFAULT_MODEL,
    currentModelIndex: 0,
    colorOptions: DEFAULT_MODEL.colors,
    activeColorId: DEFAULT_COLOR.id,
    selectedColorByModel: initialColorByModel,
    orientation: 'portrait',
    fitMode: 'cover',
    activeTool: 'model',
    showRealFrame: true,
    currentFrameAsset: DEFAULT_FRAME_CONFIG.asset,
    frameLayers: [{ asset: DEFAULT_FRAME_CONFIG.asset, id: 0 }],
    usesNativeOrientationAsset: Boolean(DEFAULT_FRAME_CONFIG.orientationNative),
    currentFrameStyle: getPreviewFrameStyle(DEFAULT_FRAME_CONFIG),
    currentDeviceStyle: getPreviewDeviceStyle(DEFAULT_FRAME_CONFIG),
    currentScreenStyle: getPreviewScreenStyle(DEFAULT_FRAME_CONFIG),
    currentPreviewImageStyle: '',
    currentCropPreviewStyle: '',
    currentScreenBackgroundColor: 'transparent',
    isLongScreenshot: false,
    isChoosingMore: false,
    isCheckingSafety: false,
    safetyProgressText: '',
    safetyStageText: '',
    currentSafetyState: 'pending',
    currentSafetyText: '',
    saveSafetyText: '',
    isPreparingCrop: false,
    isSaving: false,
    isFrameSwitching: false,
    showFrameSwitchProgress: false,
    frameSwitchText: '',
    pendingFrameAsset: '',
    pendingFrames: [],
    pendingFrameRequestId: 0,
    hasCurrentCrop: false,
    showSaveSuccessModal: false
  },

  onLoad() {
    enablePageShare()
    this.loadSaveSuccessNoticeState()

    try {
      const windowInfo = wx.getWindowInfo()
      this.setData({
        statusBarHeight: windowInfo.statusBarHeight || 20
      })
    } catch (error) {
      // Older base libraries use the safe default height above.
    }

    this.subscribeSafetyUpdates()
    this.refreshImages(this.restoreEditorSession())
    this.updateSafetyPresentation(
      app.globalData.selectedImages || [],
      app.globalData.imageSafetyProgress
    )
    this.prewarmIphone17Colors()
  },

  loadSaveSuccessNoticeState() {
    this.hasReadSaveSuccessNotice = false
    try {
      this.hasReadSaveSuccessNotice = (
        wx.getStorageSync(SAVE_SUCCESS_NOTICE_STORAGE_KEY) === true
      )
    } catch (error) {
      // Storage is optional for the current session; the modal still works if unavailable.
    }
    this.hasShownSaveSuccessModal = this.hasReadSaveSuccessNotice
  },

  onUnload() {
    this.frameWarmupStopped = true
    if (typeof this.unsubscribeSafetyUpdates === 'function') {
      this.unsubscribeSafetyUpdates()
      this.unsubscribeSafetyUpdates = null
    }
    this.previewRequestId = (this.previewRequestId || 0) + 1
    // 防止尚未完成的分包加载在页面销毁后回写一个已经不可见的编辑页。
    this.cancelFrameSwitch()
    this.exportCanvas = null
    this.landscapeExportCanvas = null
    this.previewSampleCanvas = null
    this.adaptiveBackgroundCache = null
  },

  onShow() {
    this.consumeCropResult()
    if (this.data.images.length) {
      this.refreshImages(this.data.currentIndex)
    }
  },

  onShareAppMessage() {
    return getEditorShareAppMessage()
  },

  restoreEditorSession() {
    const session = app.globalData.editorSession
    if (
      !session ||
      session.modelId !== 'iphone-17' ||
      session.colorId !== fixedIphone17ColorId
    ) {
      return 0
    }

    app.globalData.editorSession = null
    const currentModelIndex = MODELS.findIndex((model) => model.id === 'iphone-17')
    const currentModel = MODELS[currentModelIndex]
    if (!currentModel) return 0
    const selectedColorByModel = Object.assign({}, initialColorByModel, session.selectedColorByModel || {}, {
      'iphone-17': fixedIphone17ColorId
    })
    const frameView = getFrameViewState(
      currentModel.id,
      fixedIphone17ColorId,
      session.orientation === 'landscape' ? 'landscape' : 'portrait'
    )
    this.setData(Object.assign({
      currentModel,
      currentModelIndex,
      colorOptions: currentModel.colors,
      activeColorId: fixedIphone17ColorId,
      selectedColorByModel,
      activeTool: session.activeTool || 'color'
    }, frameView.viewData))
    return Number.isInteger(session.currentIndex) ? session.currentIndex : 0
  },

  refreshImages(preferredIndex = 0) {
    const images = normalizeImageList(app.globalData.selectedImages || [])
    app.globalData.selectedImages = images
    this.setCurrentImageState(images, preferredIndex)
    this.updateSafetyPresentation(images, app.globalData.imageSafetyProgress)
  },

  subscribeSafetyUpdates() {
    if (typeof app.subscribeImageSafetyUpdates !== 'function') return
    this.unsubscribeSafetyUpdates = app.subscribeImageSafetyUpdates((update) => {
      this.handleSafetyUpdate(update)
    })
  },

  handleSafetyUpdate(update = {}) {
    const currentImageId = this.data.currentImage && this.data.currentImage.id
    const images = normalizeImageList(update.images || app.globalData.selectedImages || [])
    const currentIndex = Math.max(0, images.findIndex((image) => image.id === currentImageId))
    if (images.length) {
      this.setCurrentImageState(images, currentIndex)
    }
    this.updateSafetyPresentation(images, update.progress || app.globalData.imageSafetyProgress)
    if (update.type === 'image-result' && update.result && update.result.error) {
      wx.showToast({
        title: getSafetyFailureMessage(update.result.error),
        icon: 'none',
        duration: 2600
      })
    }
    this.resumePendingSaveIfReady()
  },

  updateSafetyPresentation(images = this.data.images, progress = null) {
    const normalizedImages = images || []
    const pendingCount = normalizedImages.filter((image) => (
      getImageSafetyState(image) === 'pending'
    )).length
    const passedCount = normalizedImages.filter(isImageSafetyPassed).length
    const hasCurrentImage = Boolean(this.data.currentImage)
    const currentState = hasCurrentImage
      ? getImageSafetyState(this.data.currentImage)
      : 'pending'
    const currentSafetyText = hasCurrentImage && currentState === 'pending'
      ? '安全检测中，可继续编辑'
      : hasCurrentImage && currentState === 'blocked'
        ? '该图片未通过安全检测，不能导出'
        : hasCurrentImage && currentState === 'error'
          ? '该图片检测失败，不能导出；可删除后重选'
          : ''
    const stageText = this.getAddSafetyStageText(progress || {})
    this.setData({
      isCheckingSafety: pendingCount > 0,
      safetyProgressText: pendingCount > 0
        ? `已通过 ${passedCount}/${normalizedImages.length} 张`
        : '',
      safetyStageText: pendingCount > 0 ? stageText : '',
      currentSafetyState: currentState,
      currentSafetyText
    })
  },

  publishSafetyUpdate(update) {
    if (typeof app.publishImageSafetyUpdate === 'function') {
      app.publishImageSafetyUpdate(update)
    }
  },

  updateGlobalSafetyImage(image) {
    const currentImages = app.globalData.selectedImages || []
    const latestImage = currentImages.find((item) => item && item.id === image.id)
    const images = replaceImageById(
      currentImages,
      mergeSafetyResultImage(latestImage, image)
    )
    app.globalData.selectedImages = images
    return images
  },

  getCropSignature(image, modelId, colorId) {
    const settings = getImageExportSettings(image || {})
    return createCropSignature({
      modelId: modelId || this.data.currentModel.id,
      colorId: colorId || this.data.activeColorId,
      orientation: settings.orientation,
      fitMode: settings.fitMode
    })
  },

  getCropSettingOptions(image, modelId, colorId) {
    const settings = getImageExportSettings(image || {})
    const frameConfig = getFrameConfig(
      modelId || this.data.currentModel.id,
      colorId || this.data.activeColorId,
      settings.orientation
    )
    return {
      sourceRotation: frameConfig && frameConfig.sourceRotation
    }
  },

  decorateCropStates(images, modelId, colorId) {
    return (images || []).map((image) => Object.assign({}, image, {
      cropActive: isCropSettingActive(
        image && image.cropSetting,
        this.getCropSignature(image, modelId, colorId),
        this.getCropSettingOptions(image, modelId, colorId)
      )
    }))
  },

  consumeCropResult() {
    const result = app.globalData.cropResult
    if (!result) return
    app.globalData.cropResult = null

    if (!result.cancelled && result.imageId) {
      const images = normalizeImageList(app.globalData.selectedImages || [])
      const index = images.findIndex((image) => image.id === result.imageId)
      if (index !== -1) {
        const nextImages = updateImageAtIndex(images, index, {
          cropSetting: result.cropSetting || null
        })
        app.globalData.selectedImages = nextImages
      }
    }

    this.removeTemporaryFile(result.sourcePath)
  },

  removeTemporaryFile(filePath) {
    if (!filePath || !wx.getFileSystemManager) return
    if (Array.isArray(this.exportTempFiles)) {
      this.exportTempFiles = this.exportTempFiles.filter((path) => path !== filePath)
    }
    try {
      wx.getFileSystemManager().unlink({
        filePath,
        fail: () => {}
      })
    } catch (error) {
      // Temporary files are also reclaimed by WeChat; cleanup failure is non-blocking.
    }
  },

  setCurrentImageState(images, preferredIndex = 0) {
    if (!images.length) {
      this.setData({
        images: [],
        currentIndex: 0,
        currentImage: null,
        currentPreviewImageStyle: '',
        currentCropPreviewStyle: '',
        currentScreenBackgroundColor: 'transparent',
        isLongScreenshot: false,
        hasCurrentCrop: false
      })
      return
    }

    const currentIndex = Math.min(preferredIndex, images.length - 1)
    const decoratedImages = this.decorateCropStates(
      normalizeImageList(images),
      this.data.currentModel.id,
      this.data.activeColorId
    )
    const currentImage = normalizeImageRecord(decoratedImages[currentIndex])
    const orientation = currentImage.orientation || 'portrait'
    const frameView = getFrameViewState(
      this.data.currentModel.id,
      this.data.activeColorId,
      orientation
    )
    this.setData(Object.assign({
      images: decoratedImages,
      currentIndex,
      currentImage,
      orientation,
      fitMode: currentImage.fitMode || FIT_MODE_COVER,
      hasCurrentCrop: Boolean(currentImage.cropActive)
    }, frameView.viewData), () => {
      this.updateCurrentPreview()
      this.resolvePendingImageSettings(decoratedImages, currentImage.id)
    })
  },

  async resolvePendingImageSettings(images, excludedImageId) {
    const pendingImages = images.filter((image) => (
      image &&
      image.id !== excludedImageId &&
      (!image.imageInfoResolved || !image.width || !image.height)
    ))
    if (!pendingImages.length) {
      return
    }

    const resolvedImages = await Promise.all(
      pendingImages.map((image) => this.ensureImageDimensions(image))
    )
    let nextImages = this.data.images
    resolvedImages.forEach((resolvedImage) => {
      const latestImage = nextImages.find((image) => (
        image && image.id === resolvedImage.id
      ))
      if (!latestImage) {
        return
      }

      const mergedImage = mergeResolvedImageRecord(latestImage, resolvedImage)
      nextImages = replaceImageById(nextImages, mergedImage)
    })

    nextImages = this.decorateCropStates(nextImages)
    const currentImage = nextImages[this.data.currentIndex]
    if (!currentImage) {
      return
    }

    const currentSettings = getImageExportSettings(currentImage)
    const currentWasResolved = resolvedImages.some((image) => (
      image.id === currentImage.id
    ))
    app.globalData.selectedImages = nextImages
    this.setData({
      images: nextImages,
      currentImage,
      orientation: currentSettings.orientation,
      fitMode: currentSettings.fitMode,
      hasCurrentCrop: Boolean(currentImage.cropActive)
    }, () => {
      if (currentWasResolved) {
        this.updateCurrentPreview()
      }
    })
  },

  ensureImageDimensions(image) {
    if (image && image.imageInfoResolved && image.width && image.height) {
      return Promise.resolve(image)
    }

    return new Promise((resolve) => {
      wx.getImageInfo({
        src: image.tempFilePath,
        success: (result) => {
          const rawWidth = result.width || image.width || 0
          const rawHeight = result.height || image.height || 0
          const exifOrientation = result.orientation || 'up'
          let normalizedSize = null
          try {
            normalizedSize = getNormalizedImageSize(
              rawWidth,
              rawHeight,
              exifOrientation
            )
          } catch (error) {
            normalizedSize = {
              width: rawWidth,
              height: rawHeight
            }
          }

          resolve(normalizeImageRecord(Object.assign({}, image, {
            width: normalizedSize.width,
            height: normalizedSize.height,
            rawWidth,
            rawHeight,
            exifOrientation,
            imageInfoResolved: true
          })))
        },
        fail: () => resolve(normalizeImageRecord(Object.assign({}, image, {
          exifOrientation: image.exifOrientation || 'up',
          imageInfoResolved: true
        })))
      })
    })
  },

  async updateCurrentPreview() {
    const requestId = (this.previewRequestId || 0) + 1
    this.previewRequestId = requestId
    const currentImage = this.data.currentImage
    const currentImageId = currentImage && currentImage.id
    const currentModelId = this.data.currentModel.id
    const activeColorId = this.data.activeColorId
    // 切图或切换机型时，不能让上一张图的裁切边界短暂套在当前预览上。
    this.setData({ currentCropPreviewStyle: '' })
    if (!currentImage) {
      this.setData({
        currentPreviewImageStyle: '',
        currentCropPreviewStyle: '',
        currentScreenBackgroundColor: 'transparent',
        isLongScreenshot: false
      })
      return
    }

    const resolvedImage = await this.ensureImageDimensions(currentImage)
    if (
      this.previewRequestId !== requestId ||
      !this.data.currentImage ||
      this.data.currentImage.id !== currentImageId
    ) {
      return
    }

    const image = mergeResolvedImageRecord(
      this.data.currentImage,
      resolvedImage
    )
    const images = this.decorateCropStates(
      replaceImageById(this.data.images, image)
    )
    const currentIndex = images.findIndex((item) => item.id === image.id)
    const imageSettings = getImageExportSettings(image)
    const orientation = imageSettings.orientation
    const fitMode = imageSettings.fitMode
    const frameView = getFrameViewState(
      currentModelId,
      activeColorId,
      orientation
    )
    const frameConfig = frameView.frameConfig
    app.globalData.selectedImages = images
    this.setData(Object.assign({
      images,
      currentIndex,
      currentImage: image,
      orientation,
      fitMode,
      hasCurrentCrop: Boolean(images[currentIndex] && images[currentIndex].cropActive)
    }, frameView.viewData))

    if (!image.width || !image.height || !frameConfig) {
      this.setData({
        currentPreviewImageStyle: '',
        currentCropPreviewStyle: '',
        currentScreenBackgroundColor: 'transparent',
        isLongScreenshot: false
      })
      return
    }

    const compositionLayout = getCompositionLayout({
      sourceWidth: image.width,
      sourceHeight: image.height,
      frameConfig,
      orientation,
      fitMode
    })
    let backgroundColor = 'transparent'

    try {
      backgroundColor = await this.getPreviewAdaptiveBackgroundColor(
        image,
        compositionLayout.backgroundSampling
      )
    } catch (error) {
      if (!this.hasShownAdaptiveColorError) {
        this.hasShownAdaptiveColorError = true
        wx.showToast({
          title: '无法读取截图背景色',
          icon: 'none'
        })
      }
      return
    }

    if (
      this.previewRequestId !== requestId ||
      !this.data.currentImage ||
      this.data.currentImage.id !== image.id ||
      this.data.currentModel.id !== currentModelId ||
      this.data.activeColorId !== activeColorId ||
      this.data.fitMode !== fitMode ||
      this.data.orientation !== orientation
    ) {
      return
    }

    this.setData({
      currentPreviewImageStyle: getImagePreviewStyle(
        compositionLayout.previewImageLayout,
        compositionLayout.portraitScreenRect,
        {
          rotation: compositionLayout.previewRotation
        }
      ),
      currentCropPreviewStyle: getPreviewCropStyle(
        image.cropSetting,
        this.getCropSignature(image, currentModelId, activeColorId),
        frameConfig
      ),
      currentScreenBackgroundColor: backgroundColor,
      isLongScreenshot: compositionLayout.isLongScreenshot
    })

    if (
      (fitMode === FIT_MODE_COVER || fitMode === FIT_MODE_SAFE) &&
      compositionLayout.isLongScreenshot &&
      !this.hasShownLongScreenshotHint
    ) {
      this.hasShownLongScreenshotHint = true
      wx.showToast({
        title: '长截图将按手机屏幕比例裁切展示',
        icon: 'none',
        duration: 2600
      })
    }
  },

  markPreviewShown() {
    const startedAt = app.globalData.imageFlowStartedAt
    if (!startedAt || app.globalData.imageFlowPreviewRecorded) return
    app.globalData.imageFlowPreviewRecorded = true
    if (typeof app.recordImageFlowTiming === 'function') {
      app.recordImageFlowTiming('preview-appeared', startedAt, {
        imageCount: this.data.images.length
      })
    }
  },

  preparePreviewSampleCanvas() {
    if (this.previewSampleCanvas) {
      return Promise.resolve(this.previewSampleCanvas)
    }

    const canvas = wx.createOffscreenCanvas({
      type: '2d',
      width: 8,
      height: 2
    })
    if (!canvas) {
      return Promise.reject(new Error('canvas-not-ready'))
    }

    this.previewSampleCanvas = canvas
    return Promise.resolve(canvas)
  },

  async getPreviewAdaptiveBackgroundColor(image, samplingMode = 'edges') {
    if (!this.adaptiveBackgroundCache) {
      this.adaptiveBackgroundCache = Object.create(null)
    }

    const cacheKey = `${image.tempFilePath}:${samplingMode}`
    const cachedColor = this.adaptiveBackgroundCache[cacheKey]
    if (cachedColor) {
      return cachedColor
    }

    // 快速切换时串行采样，避免两个异步任务同时擦写同一个 Canvas。
    const previous = this.previewSamplingQueue || Promise.resolve()
    const task = previous.catch(() => {}).then(async () => {
      const canvas = await this.preparePreviewSampleCanvas()
      return resolveAdaptiveBackgroundColor(canvas, image.tempFilePath, samplingMode)
    })
    this.previewSamplingQueue = task.catch(() => {})
    const result = await task
    if (!result || !result.color) {
      throw new Error('adaptive-color-sampling-failed')
    }

    this.adaptiveBackgroundCache[cacheKey] = result.color
    return result.color
  },

  goBack() {
    wx.navigateBack({
      fail: () => wx.reLaunch({ url: '/pages/index/index' })
    })
  },

  prepareExportCanvas() {
    if (this.exportCanvas) {
      return Promise.resolve(this.exportCanvas)
    }

    const canvas = wx.createOffscreenCanvas({
      type: '2d',
      width: 853,
      height: 1844
    })
    if (!canvas) {
      return Promise.reject(new Error('canvas-not-ready'))
    }

    this.exportCanvas = canvas
    return Promise.resolve(canvas)
  },

  validateExport(images = this.data.images, options = {}) {
    if (!images.length) {
      wx.showToast({
        title: '请先选择截图',
        icon: 'none'
      })
      return false
    }

    const hasUnreadableImage = images.some((image) => (
      !image || !image.tempFilePath
    ))
    if (hasUnreadableImage) {
      wx.showToast({
        title: '部分图片无法读取',
        icon: 'none'
      })
      return false
    }

    if (options.requireSafety === false) {
      return true
    }

    const blocked = images.some((image) => getImageSafetyState(image) === 'blocked')
    const failed = images.some((image) => getImageSafetyState(image) === 'error')
    if (blocked || failed) {
      wx.showToast({
        title: blocked ? '有图片未通过安全检测，请删除或重选' : '有图片检测失败，请删除或重选',
        icon: 'none'
      })
      return false
    }

    if (images.some((image) => !isImageSafetyPassed(image))) {
      return false
    }

    return true
  },

  async composeImageForOutput(image, canvas) {
    const resolvedImage = await this.ensureImageDimensions(image)
    const imageSettings = getImageExportSettings(resolvedImage)
    const orientation = imageSettings.orientation
    const fitMode = imageSettings.fitMode
    const frameConfig = getFrameConfig(
      this.data.currentModel.id,
      this.data.activeColorId,
      orientation
    )
    if (!frameConfig) {
      throw new Error('frame-config-not-found')
    }

    const samplingMode = fitMode === FIT_MODE_SAFE ? 'top' : 'edges'
    const adaptiveBackgroundCache = this.adaptiveBackgroundCache || {}
    const adaptiveBackgroundColor = adaptiveBackgroundCache[
      `${resolvedImage.tempFilePath}:${samplingMode}`
    ] || null

    const compositionResult = await composeTransparentPng({
      canvas,
      screenshotPath: resolvedImage.tempFilePath,
      sourceWidth: resolvedImage.width,
      sourceHeight: resolvedImage.height,
      sourceRawWidth: resolvedImage.rawWidth,
      sourceRawHeight: resolvedImage.rawHeight,
      sourceExifOrientation: resolvedImage.exifOrientation,
      frameConfig,
      orientation,
      fitMode,
      adaptiveBackgroundColor
    })
    await this.waitForCanvasFlush()

    return {
      image: resolvedImage,
      compositionResult,
      signature: createCropSignature({
        modelId: this.data.currentModel.id,
        colorId: this.data.activeColorId,
        orientation,
        fitMode
      })
    }
  },

  async openCropEditor() {
    if (
      this.data.isSaving ||
      this.data.isPreparingCrop ||
      !this.validateExport([
        this.data.images[this.data.currentIndex]
      ].filter(Boolean), { requireSafety: false })
    ) {
      return
    }

    const currentImage = this.data.images[this.data.currentIndex]
    if (!currentImage) return
    this.setData({ isPreparingCrop: true })
    wx.showLoading({ title: '正在生成样机…', mask: true })

    try {
      const canvas = await this.prepareExportCanvas()
      const output = await this.composeImageForOutput(currentImage, canvas)
      // 样机生成包含异步的图片尺寸读取与 Canvas 绘制。返回的 image 可能是
      // 操作开始前的快照，不能直接覆盖用户已经确认的逐图裁切设置。
      const latestCurrentImage = this.data.images.find((image) => (
        image && image.id === currentImage.id
      ))
      const resolvedCurrentImage = mergeResolvedImageRecord(
        latestCurrentImage,
        output.image
      )
      const allImages = this.decorateCropStates(
        replaceImageById(this.data.images, resolvedCurrentImage)
      )
      app.globalData.selectedImages = allImages
      this.setData({
        images: allImages,
        currentImage: allImages[this.data.currentIndex],
        hasCurrentCrop: Boolean(
          allImages[this.data.currentIndex] &&
          allImages[this.data.currentIndex].cropActive
        )
      })

      const fullExportRect = output.compositionResult.exportRect
      const sourcePath = await this.exportCanvasToPng(
        canvas,
        fullExportRect,
        this.data.currentIndex
      )
      const latestImage = allImages[this.data.currentIndex]
      app.globalData.cropDraft = {
        imageId: latestImage.id,
        imageIndex: this.data.currentIndex,
        totalCount: allImages.length,
        sourcePath,
        width: fullExportRect.width,
        height: fullExportRect.height,
        signature: output.signature,
        sourceRotation: this.getCropSettingOptions(latestImage).sourceRotation,
        cropSetting: isCropSettingActive(
          latestImage.cropSetting,
          output.signature,
          this.getCropSettingOptions(latestImage)
        ) ? getCropSettingForSignature(
          latestImage.cropSetting,
          output.signature,
          this.getCropSettingOptions(latestImage)
        ) : null
      }

      await new Promise((resolve, reject) => {
        wx.navigateTo({
          url: '/packages/studio-tools/pages/crop/index',
          success: resolve,
          fail: reject
        })
      })
    } catch (error) {
      const draft = app.globalData.cropDraft
      if (draft && draft.sourcePath) {
        this.removeTemporaryFile(draft.sourcePath)
      }
      app.globalData.cropDraft = null
      this.recordExportError(error)
      wx.showToast({
        title: '样机生成失败，请重试',
        icon: 'none'
      })
    } finally {
      wx.hideLoading()
      this.setData({ isPreparingCrop: false })
    }
  },

  async saveCurrentImage() {
    if (
      this.data.isSaving ||
      this.data.isPreparingCrop
    ) {
      return
    }

    const request = await this.createSaveRequest()
    if (!request) return
    return this.startSaveRequest(request)
  },

  async createSaveRequest() {
    let images = this.data.images.slice()
    if (!this.validateExport(images, { requireSafety: false })) {
      return null
    }

    let successTitle = images.length === 1
      ? '已保存到相册'
      : `已保存 ${images.length} 张图片`
    if (images.length > 1) {
      const saveScope = await this.chooseSaveScope(images.length)
      if (!saveScope) return null
      if (saveScope === 'current') {
        const currentImage = images[this.data.currentIndex]
        if (!currentImage) return null
        images = [currentImage]
        successTitle = '已保存当前图片'
      }
    }
    return {
      imageIds: images.map((image) => image.id),
      successTitle
    }
  },

  startSaveRequest(request) {
    const images = request.imageIds.map((id) => (
      this.data.images.find((image) => image.id === id)
    )).filter(Boolean)
    if (images.length !== request.imageIds.length) {
      this.pendingSaveRequest = null
      this.setData({ saveSafetyText: '' })
      return
    }
    const pending = images.filter((image) => getImageSafetyState(image) === 'pending')
    if (pending.length) {
      this.pendingSaveRequest = request
      const passed = images.filter(isImageSafetyPassed).length
      this.setData({
        saveSafetyText: `安全检测中 · 已通过 ${passed}/${images.length} 张`
      })
      return Promise.resolve()
    }
    if (!this.validateExport(images)) {
      this.pendingSaveRequest = null
      this.setData({ saveSafetyText: '检测未通过，请删除或重新选择该图片' })
      return Promise.resolve()
    }
    this.pendingSaveRequest = null
    this.setData({ saveSafetyText: '' })
    return this.performSaveRequest(images, request.successTitle)
  },

  resumePendingSaveIfReady() {
    if (!this.pendingSaveRequest || this.data.isSaving || this.data.isPreparingCrop) return
    this.startSaveRequest(this.pendingSaveRequest)
  },

  async performSaveRequest(images, successTitle) {
    if (this.data.isSaving || !this.validateExport(images)) return

    this.setData({ isSaving: true })
    let isLoading = false
    const startedAt = Date.now()

    try {
      await requirePrivacyConsent(wx)
      let savedCount = 0

      const imageCount = images.length
      const canvas = await this.prepareExportCanvas()

      for (let index = 0; index < images.length; index += 1) {
        wx.showLoading({
          title: `正在保存 ${index + 1}/${imageCount}`,
          mask: true
        })
        isLoading = true
        let currentStage = 'read'
        this.currentExportMetadata = {
          tempFilePath: images[index] && images[index].tempFilePath,
          fileExtension: getFileExtension(
            images[index] && images[index].tempFilePath
          )
        }

        try {
          currentStage = 'generate'
          const output = await this.composeImageForOutput(images[index], canvas)
          const image = output.image
          images[index] = image

          const allImages = this.decorateCropStates(
            replaceImageById(this.data.images, image)
          )
          app.globalData.selectedImages = allImages
          this.setData({
            images: allImages,
            currentImage: allImages[this.data.currentIndex],
            hasCurrentCrop: Boolean(
              allImages[this.data.currentIndex] &&
              allImages[this.data.currentIndex].cropActive
            )
          })

          const exportRect = resolveCropExportRect(
            output.compositionResult.exportRect,
            image.cropSetting,
            output.signature,
            this.getCropSettingOptions(image)
          )
          const cropApplied = isCropSettingActive(
            image.cropSetting,
            output.signature,
            this.getCropSettingOptions(image)
          )
          currentStage = 'validate'
          const tempFilePath = await this.exportCanvasToPng(
            canvas,
            exportRect,
            index,
            { requireTransparentCorners: !cropApplied }
          )
          currentStage = 'save'
          await this.savePngToAlbum(tempFilePath)
          savedCount += 1
        } catch (error) {
          const batchError = this.createBatchSaveError(
            error,
            index,
            error && error.stage ? error.stage : currentStage,
            index,
            imageCount
          )
          this.recordExportError(batchError)
          throw batchError
        }
      }

      if (savedCount !== imageCount) {
        throw new Error('save-count-mismatch')
      }

      wx.hideLoading()
      isLoading = false
      if (typeof app.recordImageFlowTiming === 'function') {
        app.recordImageFlowTiming('save-complete', startedAt, { imageCount })
      }
      this.markSaveSuccessNoticeRead()
      if (!this.hasShownSaveSuccessModal) {
        this.hasShownSaveSuccessModal = true
        this.setData({ showSaveSuccessModal: true })
      } else {
        wx.showToast({
          title: successTitle,
          icon: 'success'
        })
      }
    } catch (error) {
      if (isLoading) {
        wx.hideLoading()
      }

      if (isPrivacyError(error)) {
        showPrivacyError(wx)
      } else if (!error || error.code !== 'permission-guided') {
        this.recordExportError(error)
        this.showSaveError(error)
      }
    } finally {
      await this.cleanupGeneratedExportFiles()
      this.currentExportMetadata = null
      this.setData({ isSaving: false })
    }
  },

  markSaveSuccessNoticeRead() {
    this.hasReadSaveSuccessNotice = true
    try {
      wx.setStorageSync(SAVE_SUCCESS_NOTICE_STORAGE_KEY, true)
    } catch (error) {
      if (typeof wx.setStorage === 'function') {
        wx.setStorage({
          key: SAVE_SUCCESS_NOTICE_STORAGE_KEY,
          data: true
        })
      }
    }
  },

  closeSaveSuccessModal() {
    this.setData({ showSaveSuccessModal: false })
  },

  noop() {},

  chooseSaveScope(imageCount) {
    return new Promise((resolve) => {
      wx.showActionSheet({
        itemList: [
          '保存当前图片',
          `保存全部 ${imageCount} 张`
        ],
        success: (result) => {
          resolve(result.tapIndex === 0 ? 'current' : 'all')
        },
        fail: () => {
          resolve(null)
        }
      })
    })
  },

  createBatchSaveError(error, index, stage, savedCount, totalCount) {
    const batchError = error instanceof Error
      ? error
      : new Error(error && error.errMsg ? error.errMsg : 'unknown-save-error')
    if (error && error.errMsg) {
      batchError.errMsg = error.errMsg
    }
    batchError.imageIndex = index
    batchError.stage = error && error.stage ? error.stage : stage
    batchError.savedCount = savedCount
    batchError.totalCount = totalCount || this.data.images.length
    const metadata = Object.assign(
      {},
      this.currentExportMetadata || {},
      error && error.exportMetadata ? error.exportMetadata : {},
      error && error.tempFilePath
        ? {
          tempFilePath: error.tempFilePath,
          fileExtension: error.fileExtension,
          fileHeader: error.fileHeader,
          dataType: error.dataType,
          fileSize: error.fileSize,
          normalizedPath: error.normalizedPath
        }
        : {}
    )
    batchError.tempFilePath = metadata.tempFilePath || ''
    batchError.fileExtension = metadata.fileExtension || ''
    batchError.fileHeader = metadata.fileHeader || ''
    batchError.dataType = metadata.dataType || ''
    batchError.fileSize = Number(metadata.fileSize) || 0
    batchError.normalizedPath = metadata.normalizedPath || ''
    batchError.runtime = error && error.runtime
      ? error.runtime
      : this.getRuntimeInfo()
    return batchError
  },

  getRuntimeInfo() {
    try {
      const systemInfo = typeof wx.getSystemInfoSync === 'function'
        ? wx.getSystemInfoSync()
        : {}
      const platform = systemInfo.platform || ''
      return {
        wechatVersion: systemInfo.version || systemInfo.clientVersion || '',
        baseLibraryVersion: systemInfo.SDKVersion || '',
        platform,
        system: systemInfo.system || '',
        androidVersion: /^android$/i.test(platform)
          ? systemInfo.system || ''
          : ''
      }
    } catch (error) {
      return {
        wechatVersion: '',
        baseLibraryVersion: '',
        platform: '',
        system: '',
        androidVersion: ''
      }
    }
  },

  getExportMetadata(filePath, inspection, normalizedPath = '') {
    return {
      tempFilePath: filePath || '',
      normalizedPath: normalizedPath || '',
      fileExtension: getFileExtension(filePath),
      fileHeader: inspection && inspection.header ? inspection.header : '',
      dataType: inspection && inspection.dataType ? inspection.dataType : '',
      fileSize: inspection && inspection.byteLength
        ? inspection.byteLength
        : 0
    }
  },

  createExportStageError(error, stage, metadata = {}) {
    const exportError = error instanceof Error
      ? error
      : new Error(error && error.errMsg ? error.errMsg : 'export-failed')
    if (error && error.errMsg) {
      exportError.errMsg = error.errMsg
    }
    exportError.stage = stage
    exportError.exportMetadata = Object.assign(
      {},
      exportError.exportMetadata || {},
      metadata
    )
    exportError.runtime = this.getRuntimeInfo()
    Object.keys(exportError.exportMetadata).forEach((key) => {
      exportError[key] = exportError.exportMetadata[key]
    })
    return exportError
  },

  recordExportError(error) {
    if (!error) {
      return
    }

    const metadata = error.exportMetadata || {}
    console.error('[export] failure', {
      errMsg: error.errMsg || '',
      message: error.message || '',
      stage: error.stage || '',
      tempFilePath: error.tempFilePath || metadata.tempFilePath || '',
      fileExtension: error.fileExtension || metadata.fileExtension || '',
      fileHeader: error.fileHeader || metadata.fileHeader || '',
      dataType: error.dataType || metadata.dataType || '',
      fileSize: Number(error.fileSize || metadata.fileSize) || 0,
      runtime: error.runtime || this.getRuntimeInfo()
    })
  },

  showSaveError(error) {
    const imageNumber = Number.isInteger(error && error.imageIndex)
      ? error.imageIndex + 1
      : 1
    const savedCount = error && error.savedCount ? error.savedCount : 0
    const totalCount = error && error.totalCount
      ? error.totalCount
      : this.data.images.length
    const errorMessage = error && error.message ? error.message : ''
    let reason = '处理失败，请重试'

    if (error && error.stage === 'permission') {
      wx.showModal({
        title: '保存失败',
        content: '无法检查相册权限，请稍后重试。',
        showCancel: false,
        confirmText: '知道了'
      })
      return
    }

    if (errorMessage === 'image-load-failed' || error.stage === 'read') {
      reason = '图片读取失败'
    } else if (errorMessage === 'invalid-image-size') {
      reason = '图片尺寸异常'
    } else if (
      errorMessage === 'empty-export-path' ||
      errorMessage === 'invalid-png-data' ||
      errorMessage === 'opaque-export-corners' ||
      errorMessage === 'canvas-alpha-validation-not-supported' ||
      errorMessage === 'jpeg-export' ||
      error.stage === 'validate' ||
      error.stage === 'normalizePath' ||
      error.stage === 'copy'
    ) {
      reason = 'PNG 文件生成失败'
    } else if (errorMessage === 'offscreen-export-not-supported') {
      reason = '当前设备不支持离屏导出'
    } else if (errorMessage === 'adaptive-color-sampling-failed') {
      reason = '无法读取截图背景色'
    } else if (this.isPermissionError(error)) {
      reason = '相册权限未开启'
    } else if (error && error.stage === 'save') {
      reason = '写入相册失败，请检查权限或存储空间'
    }

    const content = `已保存 ${savedCount}/${totalCount}，第 ${imageNumber} 张保存失败：${reason}。`

    wx.showModal({
      title: '保存失败',
      content,
      showCancel: false,
      confirmText: '知道了'
    })
  },

  isPermissionError(error) {
    if (isPrivacyError(error)) return false
    const nativeMessage = String(error && error.errMsg ? error.errMsg : '')
      .toLowerCase()
    return [
      'auth deny',
      'authorize',
      'permission denied',
      'access denied'
    ].some((keyword) => nativeMessage.indexOf(keyword) !== -1)
  },

  showAlbumPermissionGuide() {
    return new Promise((resolve, reject) => {
      wx.showModal({
        title: '保存失败，请检查权限',
        content: '需要相册权限才能保存图片。请点击“前往设置”，开启“添加到相册”权限。',
        confirmText: '前往设置',
        cancelText: '暂不设置',
        success: (modalResult) => {
          if (!modalResult.confirm) {
            reject({
              code: 'permission-guided'
            })
            return
          }

          wx.openSetting({
            success: (settingResult) => {
              if (settingResult.authSetting['scope.writePhotosAlbum']) {
                resolve()
                return
              }

              reject({
                code: 'permission-guided'
              })
            },
            fail: () => {
              reject({
                code: 'permission-guided'
              })
            }
          })
        },
        fail: () => {
          reject({
            code: 'permission-guided'
          })
        }
      })
    })
  },

  prepareLandscapeExportCanvas(sourceCanvas, exportRect) {
    if (!this.landscapeExportCanvas) {
      this.landscapeExportCanvas = wx.createOffscreenCanvas({
        type: '2d',
        width: exportRect.width,
        height: exportRect.height
      })
    }

    const exportCanvas = this.landscapeExportCanvas
    if (!exportCanvas) {
      throw new Error('canvas-not-ready')
    }
    if (exportCanvas.width !== exportRect.width) {
      exportCanvas.width = exportRect.width
    }
    if (exportCanvas.height !== exportRect.height) {
      exportCanvas.height = exportRect.height
    }

    const context = exportCanvas.getContext('2d')
    if (typeof context.setTransform === 'function') {
      context.setTransform(1, 0, 0, 1, 0, 0)
    }
    context.globalAlpha = 1
    context.globalCompositeOperation = 'source-over'
    context.clearRect(0, 0, exportRect.width, exportRect.height)
    context.drawImage(
      sourceCanvas,
      exportRect.x,
      exportRect.y,
      exportRect.width,
      exportRect.height,
      0,
      0,
      exportRect.width,
      exportRect.height
    )

    return exportCanvas
  },

  async exportCanvasToPng(canvas, exportRect, exportIndex = 0, options = {}) {
    const requireTransparentCorners = options.requireTransparentCorners !== false
    const isLandscapeExport = exportRect.width > exportRect.height
    const targetCanvas = isLandscapeExport
      ? this.prepareLandscapeExportCanvas(canvas, exportRect)
      : canvas
    const targetRect = isLandscapeExport
      ? {
        x: 0,
        y: 0,
        width: exportRect.width,
        height: exportRect.height
      }
      : exportRect

    if (isLandscapeExport) {
      await this.waitForCanvasFlush()
    }

    if (requireTransparentCorners) {
      this.validateTransparentCorners(targetCanvas, targetRect)
    }

    const filePath = await new Promise((resolve, reject) => {
      wx.canvasToTempFilePath({
        canvas: targetCanvas,
        x: targetRect.x,
        y: targetRect.y,
        width: targetRect.width,
        height: targetRect.height,
        destWidth: targetRect.width,
        destHeight: targetRect.height,
        fileType: 'png',
        quality: 1,
        success: (result) => {
          if (!result.tempFilePath) {
            reject(this.createExportStageError(
              new Error('empty-export-path'),
              'normalizePath'
            ))
            return
          }

          this.normalizePngTempFile(result.tempFilePath, exportIndex)
            .then(resolve)
            .catch((error) => {
              // 只有 canvasToTempFilePath 生成的文件无法读取或校验时，才走最后的离屏兜底。
              this.recordExportError(error)
              this.writeOffscreenCanvasPng(
                targetCanvas,
                targetRect,
                exportIndex
              ).then((filePath) => (
                this.normalizePngTempFile(filePath, exportIndex)
              )).then(resolve).catch(reject)
            })
        },
        fail: (error) => {
          const exportError = this.createExportStageError(
            error,
            'generate'
          )
          this.recordExportError(exportError)
          this.writeOffscreenCanvasPng(
            targetCanvas,
            targetRect,
            exportIndex
          ).then((filePath) => (
            this.normalizePngTempFile(filePath, exportIndex)
          )).then(resolve).catch(reject)
        }
      }, this)
    })
    await this.validateEncodedPng(filePath, targetRect, {
      requireTransparentCorners
    })
    return filePath
  },

  async validateEncodedPng(filePath, expectedRect, options = {}) {
    // 文件头有 Alpha 通道不代表实际像素透明，重新解码最终文件再检查。
    const { inspection } = await this.readPngFile(filePath)
    if (inspection.width !== expectedRect.width || inspection.height !== expectedRect.height) {
      throw this.createExportStageError(new Error('png-size-mismatch'), 'validate')
    }
    if (options.requireTransparentCorners === false) {
      return
    }
    const sample = wx.createOffscreenCanvas({ type: '2d', width: 4, height: 1 })
    const image = await new Promise((resolve, reject) => {
      const drawable = sample.createImage()
      drawable.onload = () => resolve(drawable)
      drawable.onerror = () => reject(this.createExportStageError(new Error('png-decode-failed'), 'validate'))
      drawable.src = filePath
    })
    const ctx = sample.getContext('2d')
    ctx.clearRect(0, 0, 4, 1)
    const w = inspection.width
    const h = inspection.height
    ;[[0, 0], [w - 1, 0], [0, h - 1], [w - 1, h - 1]].forEach(([x, y], index) => {
      ctx.drawImage(image, x, y, 1, 1, index, 0, 1, 1)
    })
    const pixels = ctx.getImageData(0, 0, 4, 1).data
    if ([3, 7, 11, 15].some((index) => pixels[index] !== 0)) {
      throw this.createExportStageError(new Error('opaque-export-corners'), 'validate')
    }
  },

  validateTransparentCorners(canvas, rect) {
    const context = canvas && canvas.getContext ? canvas.getContext('2d') : null
    if (!context || typeof context.getImageData !== 'function') {
      throw new Error('canvas-alpha-validation-not-supported')
    }

    const points = [
      [rect.x, rect.y],
      [rect.x + rect.width - 1, rect.y],
      [rect.x, rect.y + rect.height - 1],
      [rect.x + rect.width - 1, rect.y + rect.height - 1]
    ]
    const alphaValues = points.map(([x, y]) => (
      context.getImageData(x, y, 1, 1).data[3]
    ))
    if (alphaValues.some((alpha) => alpha !== 0)) {
      throw new Error('opaque-export-corners')
    }
  },

  readPngFile(filePath) {
    return new Promise((resolve, reject) => {
      wx.getFileSystemManager().readFile({
        filePath,
        success: (result) => {
          const sourceDataType = getDataType(result.data)
          const data = this.decodeReadFileData(result.data)
          const inspection = inspectPngData(data)
          const metadata = this.getExportMetadata(filePath, inspection)
          console.log('[export] read file', {
            filePath,
            sourceDataType,
            dataType: inspection.dataType,
            fileSize: inspection.byteLength,
            header: inspection.header
          })
          if (inspection.isJpeg) {
            reject(this.createExportStageError(
              new Error('jpeg-export'),
              'validate',
              metadata
            ))
            return
          }
          if (!inspection.isPng || !inspection.hasAlphaChannel) {
            reject(this.createExportStageError(
              new Error('invalid-png-data'),
              'validate',
              metadata
            ))
            return
          }

          resolve({
            inspection,
            metadata
          })
        },
        fail: (error) => reject(this.createExportStageError(
          error,
          'read',
          this.getExportMetadata(filePath)
        ))
      })
    })
  },

  decodeReadFileData(data) {
    if (typeof data !== 'string') {
      return data
    }

    const candidate = data
      .trim()
      .replace(/^data:image\/(?:png|jpeg);base64,/i, '')
      .replace(/\s+/g, '')
    const isBase64 = (
      candidate.length > 0 &&
      candidate.length % 4 === 0 &&
      /^[A-Za-z0-9+/]*={0,2}$/.test(candidate)
    )
    if (isBase64 && typeof wx.base64ToArrayBuffer === 'function') {
      try {
        const decoded = wx.base64ToArrayBuffer(candidate)
        const inspection = inspectPngData(decoded)
        if (inspection.isPng || inspection.isJpeg) {
          return decoded
        }
      } catch (error) {
        // Keep the original binary string for the strict header check below.
      }
    }
    return data
  },

  getNextExportFilePath(exportIndex = 0) {
    this.exportFileSequence = (this.exportFileSequence || 0) + 1
    return `${wx.env.USER_DATA_PATH}/ai-screenshot-export-${Date.now()}-${exportIndex}-${this.exportFileSequence}.png`
  },

  trackGeneratedExportFile(filePath) {
    if (!filePath || typeof filePath !== 'string') {
      return
    }

    const userDataPath = wx.env && wx.env.USER_DATA_PATH
    if (
      userDataPath &&
      filePath.indexOf(`${userDataPath}/ai-screenshot-export-`) === 0
    ) {
      this.exportTempFiles = this.exportTempFiles || []
      if (this.exportTempFiles.indexOf(filePath) === -1) {
        this.exportTempFiles.push(filePath)
      }
    }
  },

  copyPngFile(filePath, inspection, exportIndex = 0) {
    return new Promise((resolve, reject) => {
      const destinationPath = this.getNextExportFilePath(exportIndex)
      wx.getFileSystemManager().copyFile({
        filePath,
        destPath: destinationPath,
        success: () => {
          this.trackGeneratedExportFile(destinationPath)
          this.readPngFile(destinationPath).then((result) => {
            this.currentExportMetadata = Object.assign(
              {},
              this.currentExportMetadata || {},
              this.getExportMetadata(
                filePath,
                inspection,
                destinationPath
              ),
              {
                fileHeader: result.inspection.header,
                fileSize: result.inspection.byteLength
              }
            )
            resolve(destinationPath)
          }).catch((error) => {
            reject(this.createExportStageError(
              error,
              'copy',
              this.getExportMetadata(filePath, inspection, destinationPath)
            ))
          })
        },
        fail: (error) => reject(this.createExportStageError(
          error,
          'copy',
          this.getExportMetadata(filePath, inspection, destinationPath)
        ))
      })
    })
  },

  normalizePngTempFile(filePath, exportIndex = 0) {
    if (!filePath) {
      return Promise.reject(this.createExportStageError(
        new Error('empty-export-path'),
        'normalizePath'
      ))
    }

    return this.readPngFile(filePath).then(({ inspection, metadata }) => {
      this.currentExportMetadata = Object.assign(
        {},
        this.currentExportMetadata || {},
        metadata
      )
      console.log('[export] validated PNG', {
        filePath,
        extension: metadata.fileExtension,
        header: metadata.fileHeader,
        fileSize: metadata.fileSize,
        width: inspection.width,
        height: inspection.height,
        colorType: inspection.colorType,
        hasAlphaChannel: inspection.hasAlphaChannel
      })

      if (!shouldCopyPngFile(filePath, inspection)) {
        return filePath
      }

      return this.copyPngFile(filePath, inspection, exportIndex)
    })
  },

  writeOffscreenCanvasPng(canvas, exportRect, exportIndex = 0) {
    return new Promise((resolve, reject) => {
      try {
        const cropCanvas = wx.createOffscreenCanvas({
          type: '2d',
          width: exportRect.width,
          height: exportRect.height
        })
        if (!cropCanvas) {
          reject(this.createExportStageError(
            new Error('offscreen-export-not-supported'),
            'generate'
          ))
          return
        }

        const cropContext = cropCanvas.getContext('2d')
        cropContext.clearRect(0, 0, exportRect.width, exportRect.height)
        cropContext.drawImage(
          canvas,
          exportRect.x,
          exportRect.y,
          exportRect.width,
          exportRect.height,
          0,
          0,
          exportRect.width,
          exportRect.height
        )
        const dataUrlCanvas = typeof cropCanvas.toDataURL === 'function'
          ? cropCanvas
          : cropContext.canvas
        if (!dataUrlCanvas || typeof dataUrlCanvas.toDataURL !== 'function') {
          reject(this.createExportStageError(
            new Error('offscreen-export-not-supported'),
            'generate'
          ))
          return
        }

        const dataUrl = dataUrlCanvas.toDataURL('image/png')
        const base64Data = dataUrl.replace(/^data:image\/png;base64,/, '')
        if (!base64Data || base64Data === dataUrl) {
          reject(this.createExportStageError(
            new Error('invalid-png-data'),
            'validate'
          ))
          return
        }

        const filePath = this.getNextExportFilePath(exportIndex)
        let fileData = base64Data
        let fileEncoding = 'base64'
        if (typeof wx.base64ToArrayBuffer === 'function') {
          try {
            fileData = wx.base64ToArrayBuffer(base64Data)
            fileEncoding = ''
          } catch (error) {
            fileData = base64Data
          }
        }
        const writeOptions = {
          filePath,
          data: fileData,
          success: () => {
            this.trackGeneratedExportFile(filePath)
            resolve(filePath)
          },
          fail: (error) => reject(this.createExportStageError(
            error,
            'copy',
            this.getExportMetadata(filePath)
          ))
        }
        if (fileEncoding) {
          writeOptions.encoding = fileEncoding
        }
        wx.getFileSystemManager().writeFile(writeOptions)
      } catch (error) {
        reject(this.createExportStageError(error, 'generate'))
      }
    })
  },

  waitForCanvasFlush() {
    return new Promise((resolve) => {
      setTimeout(resolve, 50)
    })
  },

  cleanupGeneratedExportFiles() {
    const paths = this.exportTempFiles || []
    this.exportTempFiles = []
    if (!paths.length || typeof wx.getFileSystemManager !== 'function') {
      return Promise.resolve()
    }

    let fileSystemManager
    try {
      fileSystemManager = wx.getFileSystemManager()
    } catch (error) {
      return Promise.resolve()
    }
    return Promise.all(paths.map((filePath) => new Promise((resolve) => {
      if (typeof fileSystemManager.unlink !== 'function') {
        resolve()
        return
      }
      fileSystemManager.unlink({
        filePath,
        success: resolve,
        fail: resolve
      })
    }))).then(() => undefined)
  },

  savePngToAlbum(filePath) {
    return new Promise((resolve, reject) => {
      const attemptSave = (retryCount) => {
        wx.saveImageToPhotosAlbum({
          filePath,
          success: resolve,
          fail: (error) => {
            const metadata = Object.assign(
              {},
              this.currentExportMetadata || {},
              { normalizedPath: filePath }
            )
            const enrichedError = this.createExportStageError(
              error,
              'save',
              metadata
            )
            if (this.isPermissionError(error) && retryCount === 0) {
              this.showAlbumPermissionGuide().then(() => {
                attemptSave(1)
              }).catch((guideError) => {
                guideError.stage = 'permission'
                guideError.errMsg = enrichedError.errMsg || ''
                guideError.message = enrichedError.message || ''
                guideError.exportMetadata = metadata
                Object.keys(metadata).forEach((key) => {
                  guideError[key] = metadata[key]
                })
                guideError.runtime = this.getRuntimeInfo()
                this.recordExportError(guideError)
                reject(guideError)
              })
              return
            }
            reject(enrichedError)
          }
        })
      }

      attemptSave(0)
    })
  },

  switchImage(event) {
    const index = Number(event.currentTarget.dataset.index)
    if (Number.isNaN(index) || !this.data.images[index]) {
      return
    }

    const images = this.decorateCropStates(this.data.images)
    const currentImage = normalizeImageRecord(images[index])
    const orientation = currentImage.orientation || 'portrait'
    const frameView = getFrameViewState(
      this.data.currentModel.id,
      this.data.activeColorId,
      orientation
    )
    this.setData(Object.assign({
      currentIndex: index,
      currentImage,
      images,
      orientation,
      fitMode: currentImage.fitMode || FIT_MODE_COVER,
      hasCurrentCrop: Boolean(currentImage.cropActive)
    }, frameView.viewData), () => {
      this.updateCurrentPreview()
    })
  },

  async addImages() {
    if (
      this.data.isSaving ||
      this.data.isPreparingCrop ||
      this.data.isChoosingMore
    ) {
      return
    }

    const remaining = 9 - this.data.images.length
    if (remaining <= 0) {
      wx.showToast({
        title: '一次最多选择 9 张图片',
        icon: 'none'
      })
      return
    }

    this.setData({ isChoosingMore: true })

    try {
      await requirePrivacyConsent(wx)
    } catch (error) {
      this.setData({ isChoosingMore: false })
      showPrivacyError(wx)
      return
    }

    chooseImages(wx, {
      count: remaining,
      success: (files) => {
        const additions = files.slice(0, remaining).map(createImageRecord)

        if (!additions.length) {
          this.setData({
            isChoosingMore: false,
            isCheckingSafety: false
          })
          return
        }

        const images = this.data.images.concat(additions)
        const currentIndex = this.data.images.length
          ? this.data.currentIndex
          : 0
        app.globalData.selectedImages = images
        this.setCurrentImageState(images, currentIndex)
        this.setData({ isChoosingMore: false })
        this.updateSafetyPresentation(images, {
          completed: 0,
          total: additions.length,
          pending: additions.length,
          stage: 'preparing'
        })
        this.queueEditorSafetyChecks(additions, Date.now())
      },
      fail: (error) => {
        const message = error && error.errMsg ? error.errMsg : ''
        if (isPrivacyError(error)) {
          showPrivacyError(wx)
        } else if (message.indexOf('cancel') === -1) {
          wx.showToast({
            title: '图片选择失败，请重试',
            icon: 'none'
          })
        }
        this.setData({
          isChoosingMore: false,
          isCheckingSafety: false
        })
      },
      complete: () => {}
    })
  },

  // 追加图片会马上显示在编辑器中；检测任务按批次串行，沿用单批检测原有的
  // 云端并发限制，避免用户连续添加时无意扩大内容安全调用并发。
  queueEditorSafetyChecks(images, startedAt) {
    const previous = this.editorSafetyQueueTail || Promise.resolve()
    const current = previous
      .catch(() => null)
      .then(() => this.startEditorSafetyChecks(images, startedAt))
    this.editorSafetyQueueTail = current.catch(() => null)
    return current
  },

  startEditorSafetyChecks(images, startedAt) {
    return checkImagesSafetyIndividually(images, {
      wxApi: wx,
      enableDiagnostics: isDevelopmentEnvironment(),
      onProgress: (progress) => {
        app.globalData.imageSafetyProgress = progress
        const update = { type: 'progress', progress }
        this.publishSafetyUpdate(update)
        if (typeof app.subscribeImageSafetyUpdates !== 'function') {
          this.handleSafetyUpdate(update)
        }
      },
      onImageResult: (result) => {
        const updatedImages = this.updateGlobalSafetyImage(result.image)
        const update = {
          type: 'image-result',
          images: updatedImages,
          result,
          progress: app.globalData.imageSafetyProgress
        }
        this.publishSafetyUpdate(update)
        if (typeof app.subscribeImageSafetyUpdates !== 'function') {
          this.handleSafetyUpdate(update)
        }
      }
    }).then((results) => {
      if (typeof app.recordImageFlowTiming === 'function') {
        app.recordImageFlowTiming('detection-complete', startedAt, {
          imageCount: results.length,
          passed: results.filter(isImageSafetyPassed).length,
          blocked: results.filter((image) => getImageSafetyState(image) === 'blocked').length,
          failed: results.filter((image) => getImageSafetyState(image) === 'error').length
        })
      }
      const update = {
        type: 'batch-complete',
        images: app.globalData.selectedImages || [],
        progress: app.globalData.imageSafetyProgress
      }
      this.publishSafetyUpdate(update)
      if (typeof app.subscribeImageSafetyUpdates !== 'function') {
        this.handleSafetyUpdate(update)
      }
      return results
    })
  },

  updateAddSafetyProgress(completed = 0, total = 0, details = {}) {
    const safeTotal = Math.max(0, Number(total) || 0)
    const safeCompleted = Math.min(safeTotal, Math.max(0, Number(completed) || 0))
    const hasStage = Object.prototype.hasOwnProperty.call(details, 'stage')
    this.setData({
      safetyProgressText: `已完成 ${safeCompleted}/${safeTotal} 张`,
      safetyStageText: hasStage
        ? this.getAddSafetyStageText(details)
        : this.data.safetyStageText
    })
  },

  getAddSafetyStageText(details = {}) {
    const totalParts = Math.max(0, Number(details.totalParts) || 0)
    const partIndex = Math.min(
      totalParts,
      Math.max(0, Number(details.partIndex) || 0)
    )
    const partText = totalParts > 1 && partIndex > 0
      ? ` · ${partIndex}/${totalParts} 片`
      : ''
    if (details.stage === 'preparing') return '正在准备检测'
    if (details.stage === 'copies-ready') {
      return totalParts > 1 ? `已准备 ${totalParts} 个分片` : '检测副本已准备'
    }
    if (details.stage === 'uploading') return `正在上传${partText || '检测副本'}`
    if (details.stage === 'checking') return `正在云端检查${partText}`
    return ''
  },

  removeCurrentImage() {
    if (this.data.isSaving || this.data.isPreparingCrop) {
      wx.showToast({
        title: '图片处理中，请稍候',
        icon: 'none'
      })
      return
    }

    if (!this.data.images.length) {
      return
    }

    if (this.data.images.length === 1) {
      if (this.isDeleteConfirmOpen) {
        return
      }

      this.isDeleteConfirmOpen = true
      wx.showModal({
        title: '确定删除全部截图？',
        content: '删除后可继续在编辑页添加截图。',
        confirmText: '删除',
        cancelText: '取消',
        confirmColor: '#FF3B30',
        success: (result) => {
          if (!result.confirm) {
            return
          }

          app.globalData.selectedImages = []
          this.setCurrentImageState([], 0)
        },
        complete: () => {
          this.isDeleteConfirmOpen = false
        }
      })
      return
    }

    const images = this.data.images.slice()
    images.splice(this.data.currentIndex, 1)
    const currentIndex = Math.min(this.data.currentIndex, images.length - 1)
    app.globalData.selectedImages = images
    this.setCurrentImageState(images, currentIndex)
  },

  selectTool(event) {
    if (this.data.isSaving || this.data.isPreparingCrop) return
    this.setData({
      activeTool: event.currentTarget.dataset.tool
    })
  },

  switchModel(event) {
    if (this.data.isSaving || this.data.isPreparingCrop || this.isFrameRedirecting) return
    const index = Number(event.currentTarget.dataset.index)
    const currentModel = MODELS[index]
    if (!currentModel) {
      return
    }

    const preferredColorId = this.data.selectedColorByModel[currentModel.id] ||
      currentModel.defaultColorId
    const activeColor = currentModel.colors.find((color) => (
      color.id === preferredColorId
    )) || currentModel.colors[0]
    const activeColorId = activeColor.id
    if (currentModel.id === 'iphone-17') {
      return this.prepareIphone17FrameSwitch(activeColorId, () => {
        this.commitModelSelection(index, currentModel, activeColorId)
      })
    }
    return this.prepareProFrameSwitch(currentModel.id, activeColorId, () => {
      this.commitModelSelection(index, currentModel, activeColorId)
    })
  },

  switchColor(event) {
    if (this.data.isSaving || this.data.isPreparingCrop || this.isFrameRedirecting) return
    const activeColorId = event.currentTarget.dataset.color
    let activeColor = null
    for (let index = 0; index < this.data.colorOptions.length; index += 1) {
      if (this.data.colorOptions[index].id === activeColorId) {
        activeColor = this.data.colorOptions[index]
        break
      }
    }
    if (!activeColor) {
      return
    }
    if (activeColorId === this.data.activeColorId) {
      this.cancelFrameSwitch()
      return
    }
    if (this.data.currentModel.id === 'iphone-17') {
      return this.prepareIphone17FrameSwitch(activeColorId, () => {
        this.commitColorSelection(activeColorId)
      })
    }
    return this.prepareProFrameSwitch(this.data.currentModel.id, activeColorId, () => {
      this.commitColorSelection(activeColorId)
    })
  },

  commitModelSelection(index, currentModel, activeColorId) {
    const frameView = getFrameViewState(
      currentModel.id,
      activeColorId,
      this.data.orientation
    )
    const selectedColorByModel = Object.assign({}, this.data.selectedColorByModel, {
      [currentModel.id]: activeColorId
    })
    const images = this.decorateCropStates(
      this.data.images,
      currentModel.id,
      activeColorId
    )
    this.setData(Object.assign({
      currentModel,
      currentModelIndex: index,
      colorOptions: currentModel.colors,
      activeColorId,
      selectedColorByModel,
      images,
      currentImage: images[this.data.currentIndex],
      isFrameSwitching: false,
      frameSwitchText: '',
      hasCurrentCrop: Boolean(
        images[this.data.currentIndex] && images[this.data.currentIndex].cropActive
      )
    }, frameView.viewData), () => {
      this.updateCurrentPreview()
    })
  },

  commitColorSelection(activeColorId) {
    const frameView = getFrameViewState(
      this.data.currentModel.id,
      activeColorId,
      this.data.orientation
    )
    const selectedColorByModel = Object.assign({}, this.data.selectedColorByModel, {
      [this.data.currentModel.id]: activeColorId
    })
    const images = this.decorateCropStates(
      this.data.images,
      this.data.currentModel.id,
      activeColorId
    )
    this.setData(Object.assign({
      activeColorId,
      selectedColorByModel,
      images,
      currentImage: images[this.data.currentIndex],
      isFrameSwitching: false,
      frameSwitchText: '',
      hasCurrentCrop: Boolean(
        images[this.data.currentIndex] && images[this.data.currentIndex].cropActive
      )
    }, frameView.viewData), () => {
      this.updateCurrentPreview()
    })
  },

  cancelFrameSwitch() {
    this.frameSwitchRequestId = (this.frameSwitchRequestId || 0) + 1
    if (this.pendingFrameSwitch) {
      clearTimeout(this.pendingFrameSwitch.timer)
      clearTimeout(this.pendingFrameSwitch.progressTimer)
      this.pendingFrameSwitch.resolve(false)
      this.pendingFrameSwitch = null
    }
    if (this.data.isFrameSwitching) {
      this.setData({
        isFrameSwitching: false,
        showFrameSwitchProgress: false,
        frameSwitchText: '',
        pendingFrameAsset: '',
        pendingFrames: [],
        frameLayers: [{ asset: this.data.currentFrameAsset, id: 0 }]
      })
    }
  },

  prepareProFrameSwitch(modelId, colorId, onReady) {
    return this.prepareFrameSwitch(modelId, colorId, onReady)
  },

  prepareFrameSwitch(modelId, colorId, onReady, prepareResources) {
    this.cancelFrameSwitch()
    const requestId = this.frameSwitchRequestId
    return new Promise((resolve) => {
      const timer = setTimeout(() => this.finishPendingFrame(requestId, false, 'timeout'), 12000)
      const progressTimer = setTimeout(() => {
        if (this.pendingFrameSwitch && this.pendingFrameSwitch.requestId === requestId) {
          this.setData({ showFrameSwitchProgress: true })
        }
      }, 150)
      this.pendingFrameSwitch = { requestId, modelId, colorId, onReady, resolve, timer, progressTimer, startedAt: Date.now() }
      this.logFrameSwitch('start', requestId)
      this.setData({
        isFrameSwitching: true,
        showFrameSwitchProgress: false,
        frameSwitchText: '正在加载机型颜色',
        pendingFrameRequestId: requestId
      })
      const ready = () => this.stagePendingFrame(requestId)
      if (prepareResources) {
        prepareResources().then(ready, (error) => {
          // 仅输出固定类别，禁止将模块/文件完整路径带入日志。
          const message = String(typeof error === 'string' ? error : error && (error.message || error.errMsg) || '')
          if (isDevelopmentEnvironment()) {
            console.log('[frame-switch]', { stage: 'resource-error', reason: message
              .replace(/\S*[/\\]\S*/g, '[path]').replace(/["'][^"']*["']/g, '[detail]')
              .replace(/\S*\.(png|js)\S*/gi, '[resource]').slice(0, 160) })
          }
          const reason = /^frame-[a-z-]+$/.test(message) ? message
            : /not defined|not found|is not a function/i.test(message) ? 'module-unavailable' : 'resource-failed'
          this.finishPendingFrame(requestId, false, reason)
        })
      } else ready()
    })
  },

  stagePendingFrame(requestId) {
    const pending = this.pendingFrameSwitch
    if (!pending || pending.requestId !== requestId) return
    const frame = getFrameConfig(pending.modelId, pending.colorId, this.data.orientation)
    pending.orientation = this.data.orientation
    if (frame.asset === this.data.currentFrameAsset) {
      this.finishPendingFrame(requestId, true, 'current-frame')
      return
    }
    this.setData({
      pendingFrameAsset: frame.asset,
      pendingFrames: [{ id: requestId, asset: frame.asset }],
      frameLayers: [
        { asset: this.data.currentFrameAsset, id: 0 },
        { asset: frame.asset, id: requestId }
      ],
      pendingFrameRequestId: requestId
    })
  },

  onPendingFrameLoad(event) {
    const requestId = Number(event.currentTarget.dataset.requestId)
    if (event.currentTarget.dataset.frameAsset && event.currentTarget.dataset.frameAsset !== this.data.pendingFrameAsset) return
    this.logFrameSwitch('image-load', requestId)
    this.finishPendingFrame(requestId, true, 'image-load')
  },

  onPendingFrameError(event) {
    const requestId = Number(event.currentTarget.dataset.requestId)
    if (event.currentTarget.dataset.frameAsset && event.currentTarget.dataset.frameAsset !== this.data.pendingFrameAsset) return
    // 不输出完整 errMsg，其中可能含设备文件路径。
    const message = String(event.detail && event.detail.errMsg || '').toLowerCase()
    const reason = /not found|no such|not exist/.test(message) ? 'not-found'
      : /permission|denied/.test(message) ? 'permission-denied'
      : /decode|format/.test(message) ? 'decode-error' : 'image-error'
    this.logFrameSwitch(reason, requestId)
    this.finishPendingFrame(requestId, false, reason)
  },

  logFrameSwitch(stage, requestId) {
    if (!isDevelopmentEnvironment()) return
    const pending = this.pendingFrameSwitch
    console.log('[frame-switch]', {
      stage,
      requestId: Number.isFinite(requestId) ? requestId : 'invalid',
      currentRequestId: this.frameSwitchRequestId,
      elapsedMs: pending ? Date.now() - pending.startedAt
        : this.frameSwitchStartedAt ? Date.now() - this.frameSwitchStartedAt : 0
    })
  },

  finishPendingFrame(requestId, success, reason) {
    const pending = this.pendingFrameSwitch
    if (!pending || pending.requestId !== requestId || requestId !== this.frameSwitchRequestId) return
    if (success && pending.orientation !== this.data.orientation) {
      // 等待期间用户仍可切方向；加载当前方向的机壳后才提交颜色。
      this.stagePendingFrame(requestId)
      return
    }
    this.logFrameSwitch(success ? 'success' : (reason || 'failed'), requestId)
    clearTimeout(pending.timer)
    clearTimeout(pending.progressTimer)
    this.pendingFrameSwitch = null
    if (success) pending.onReady()
    this.setData({
      isFrameSwitching: false, showFrameSwitchProgress: false,
      frameSwitchText: '', pendingFrameAsset: '', pendingFrames: [],
      frameLayers: [{ asset: this.data.currentFrameAsset, id: 0 }]
    })
    if (!success) wx.showToast({ title: '切换颜色失败，请重试', icon: 'none' })
    pending.resolve(success)
  },

  prepareIphone17FrameSwitch(colorId, onReady) {
    return this.prepareFrameSwitch('iphone-17', colorId, onReady, () => prepareIphone17Color(colorId))
  },

  prewarmIphone17Colors() {
    // 顺序预取，避免同时下载五个分包；不占内容安全服务的并发预算。
    // 所有 Promise 均处理失败，离页后不再启动后续颜色；前台点击可复用进行中的准备。
    const colors = [fixedIphone17ColorId].concat(IPHONE17_COLORS.filter(color => color !== fixedIphone17ColorId))
    this.frameWarmupStopped = false
    let sequence = Promise.resolve()
    colors.forEach((color) => {
      sequence = sequence.then(() => {
        if (this.frameWarmupStopped) return
        return prepareIphone17Color(color).catch(() => {
          this.logFrameSwitch('warmup-failed', this.frameSwitchRequestId)
        })
      })
    })
    this.frameWarmupPromise = sequence
  },

  switchOrientation(event) {
    if (this.data.isSaving || this.data.isPreparingCrop) return
    const orientation = event.currentTarget.dataset.orientation
    if (orientation !== 'portrait' && orientation !== 'landscape') {
      return
    }

    let images = updateImageAtIndex(
      this.data.images,
      this.data.currentIndex,
      { orientation }
    )
    images = this.decorateCropStates(images)
    const currentImage = images[this.data.currentIndex]
    const frameView = getFrameViewState(
      this.data.currentModel.id,
      this.data.activeColorId,
      orientation
    )
    app.globalData.selectedImages = images
    this.setData(Object.assign({
      images,
      currentImage,
      orientation,
      hasCurrentCrop: Boolean(currentImage && currentImage.cropActive)
    }, frameView.viewData), () => {
      this.updateCurrentPreview()
    })
  },

  applyCurrentOrientationToAll() {
    if (
      !this.data.images.length ||
      this.data.isSaving ||
      this.data.isPreparingCrop
    ) {
      return
    }

    const orientation = this.data.orientation
    const orientationName = orientation === 'landscape' ? '横屏' : '竖屏'
    wx.showModal({
      title: '应用到全部图片？',
      content: `将使用当前图片的${orientationName}设置覆盖全部 ${this.data.images.length} 张图片。`,
      confirmText: '确认覆盖',
      cancelText: '取消',
      success: (result) => {
        if (!result.confirm) {
          return
        }

        const images = this.decorateCropStates(
          applyOrientationToAll(this.data.images, orientation)
        )
        const currentImage = images[this.data.currentIndex]
        app.globalData.selectedImages = images
        this.setData({
          images,
          currentImage,
          hasCurrentCrop: Boolean(currentImage && currentImage.cropActive)
        }, () => {
          this.updateCurrentPreview()
          wx.showToast({
            title: `已全部设为${orientationName}`,
            icon: 'none'
          })
        })
      }
    })
  },

  switchFitMode(event) {
    if (this.data.isSaving || this.data.isPreparingCrop) return
    const fitMode = event.currentTarget.dataset.mode
    if (
      fitMode !== FIT_MODE_CONTAIN &&
      fitMode !== FIT_MODE_COVER &&
      fitMode !== FIT_MODE_SAFE
    ) {
      return
    }

    let images = updateImageAtIndex(
      this.data.images,
      this.data.currentIndex,
      { fitMode }
    )
    images = this.decorateCropStates(images)
    const currentImage = images[this.data.currentIndex]
    app.globalData.selectedImages = images
    this.setData({
      images,
      currentImage,
      fitMode,
      hasCurrentCrop: Boolean(currentImage && currentImage.cropActive)
    }, () => {
      this.updateCurrentPreview()
    })
  }
  })
}

module.exports = {
  createEditorPage
}
