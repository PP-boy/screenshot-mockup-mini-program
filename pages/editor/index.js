const app = getApp()
const {
  getAvailableModels,
  getDefaultColorByModel,
  getFrameConfig,
  getPreviewFrameStyle,
  getPreviewScreenStyle
} = require('../../utils/device-frames')
const {
  composeTransparentPng,
  resolveAdaptiveBackgroundColor
} = require('../../utils/canvas-composer')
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
  normalizeImageList,
  normalizeImageRecord,
  replaceImageById,
  updateImageAtIndex
} = require('../../utils/image-settings')
const {
  enablePageShare,
  getEditorShareAppMessage
} = require('../../utils/share')

const MODELS = getAvailableModels()
const DEFAULT_MODEL = MODELS[0]
const DEFAULT_COLOR_BY_MODEL = getDefaultColorByModel()
const DEFAULT_COLOR_ID = DEFAULT_COLOR_BY_MODEL[DEFAULT_MODEL.id]
const DEFAULT_COLOR = DEFAULT_MODEL.colors.find((color) => (
  color.id === DEFAULT_COLOR_ID
)) || DEFAULT_MODEL.colors[0]
const DEFAULT_FRAME_CONFIG = getFrameConfig(DEFAULT_MODEL.id, DEFAULT_COLOR.id)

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
    selectedColorByModel: DEFAULT_COLOR_BY_MODEL,
    orientation: 'portrait',
    fitMode: 'cover',
    activeTool: 'model',
    showRealFrame: true,
    currentFrameAsset: DEFAULT_COLOR.asset,
    currentFrameStyle: getPreviewFrameStyle(DEFAULT_FRAME_CONFIG),
    currentScreenStyle: getPreviewScreenStyle(DEFAULT_FRAME_CONFIG),
    currentPreviewImageStyle: '',
    currentScreenBackgroundColor: 'transparent',
    isLongScreenshot: false,
    isChoosingMore: false,
    isSaving: false
  },

  onLoad() {
    enablePageShare()

    try {
      const windowInfo = wx.getWindowInfo()
      this.setData({
        statusBarHeight: windowInfo.statusBarHeight || 20
      })
    } catch (error) {
      // Older base libraries use the safe default height above.
    }

    this.refreshImages()
  },

  onUnload() {
    this.exportCanvas = null
    this.landscapeExportCanvas = null
    this.previewSampleCanvas = null
    this.adaptiveBackgroundCache = null
  },

  onShow() {
    if (this.data.images.length) {
      this.refreshImages(this.data.currentIndex)
    }
  },

  onShareAppMessage() {
    return getEditorShareAppMessage()
  },

  refreshImages(preferredIndex = 0) {
    const images = normalizeImageList(app.globalData.selectedImages || [])
    app.globalData.selectedImages = images
    this.setCurrentImageState(images, preferredIndex)
  },

  setCurrentImageState(images, preferredIndex = 0) {
    if (!images.length) {
      this.setData({
        images: [],
        currentIndex: 0,
        currentImage: null,
        currentPreviewImageStyle: '',
        currentScreenBackgroundColor: 'transparent',
        isLongScreenshot: false
      })
      return
    }

    const currentIndex = Math.min(preferredIndex, images.length - 1)
    const currentImage = normalizeImageRecord(images[currentIndex])
    this.setData({
      images,
      currentIndex,
      currentImage,
      orientation: currentImage.orientation || 'portrait',
      fitMode: currentImage.fitMode || FIT_MODE_COVER
    }, () => {
      this.updateCurrentPreview()
      this.resolvePendingImageSettings(images, currentImage.id)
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
      fitMode: currentSettings.fitMode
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
    const currentImage = this.data.currentImage
    const currentImageId = currentImage && currentImage.id
    const currentModelId = this.data.currentModel.id
    const activeColorId = this.data.activeColorId
    const frameConfig = getFrameConfig(
      currentModelId,
      activeColorId
    )
    if (!currentImage || !frameConfig) {
      this.setData({
        currentPreviewImageStyle: '',
        currentScreenBackgroundColor: 'transparent',
        isLongScreenshot: false
      })
      return
    }

    const resolvedImage = await this.ensureImageDimensions(currentImage)
    if (
      !this.data.currentImage ||
      this.data.currentImage.id !== currentImageId
    ) {
      return
    }

    const image = mergeResolvedImageRecord(
      this.data.currentImage,
      resolvedImage
    )
    const images = replaceImageById(this.data.images, image)
    const currentIndex = images.findIndex((item) => item.id === image.id)
    const imageSettings = getImageExportSettings(image)
    const orientation = imageSettings.orientation
    const fitMode = imageSettings.fitMode
    app.globalData.selectedImages = images
    this.setData({
      images,
      currentIndex,
      currentImage: image,
      orientation,
      fitMode
    })

    if (!image.width || !image.height) {
      this.setData({
        currentPreviewImageStyle: '',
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

    const canvas = await this.preparePreviewSampleCanvas()
    const result = await resolveAdaptiveBackgroundColor(
      canvas,
      image.tempFilePath,
      samplingMode
    )
    if (!result || !result.color) {
      throw new Error('adaptive-color-sampling-failed')
    }

    this.adaptiveBackgroundCache[cacheKey] = result.color
    return result.color
  },

  goBack() {
    wx.navigateBack()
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

  validateExport() {
    if (!this.data.images.length) {
      wx.showToast({
        title: '请先选择截图',
        icon: 'none'
      })
      return false
    }

    const hasUnreadableImage = this.data.images.some((image) => (
      !image || !image.tempFilePath
    ))
    if (hasUnreadableImage) {
      wx.showToast({
        title: '部分图片无法读取',
        icon: 'none'
      })
      return false
    }

    return true
  },

  async saveCurrentImage() {
    if (this.data.isSaving || !this.validateExport()) {
      return
    }

    this.setData({ isSaving: true })
    let isLoading = false

    try {
      let images = this.data.images.slice()
      let successTitle = images.length === 1
        ? '已保存到相册'
        : `已保存 ${images.length} 张图片`

      if (images.length > 1) {
        const saveScope = await this.chooseSaveScope(images.length)
        if (!saveScope) {
          return
        }

        if (saveScope === 'current') {
          const currentImage = images[this.data.currentIndex]
          if (!currentImage) {
            throw new Error('image-not-found')
          }
          images = [currentImage]
          successTitle = '已保存当前图片'
        }
      }

      const imageCount = images.length
      const adaptiveBackgroundCache = this.adaptiveBackgroundCache || {}

      try {
        await this.ensureAlbumPermission()
      } catch (error) {
        if (error && error.code === 'permission-guided') {
          throw error
        }
        throw this.createBatchSaveError(
          error,
          0,
          'permission',
          0,
          imageCount
        )
      }

      const frameConfig = getFrameConfig(
        this.data.currentModel.id,
        this.data.activeColorId
      )
      if (!frameConfig) {
        throw new Error('frame-config-not-found')
      }

      const canvas = await this.prepareExportCanvas()

      for (let index = 0; index < images.length; index += 1) {
        wx.showLoading({
          title: `正在保存 ${index + 1}/${imageCount}`,
          mask: true
        })
        isLoading = true
        let currentStage = 'generate'

        try {
          const image = await this.ensureImageDimensions(images[index])
          const imageSettings = getImageExportSettings(image)
          const orientation = imageSettings.orientation
          const fitMode = imageSettings.fitMode
          images[index] = image

          const allImages = replaceImageById(this.data.images, image)
          app.globalData.selectedImages = allImages
          this.setData({
            images: allImages,
            currentImage: allImages[this.data.currentIndex]
          })

          const compositionResult = await composeTransparentPng({
            canvas,
            screenshotPath: image.tempFilePath,
            sourceWidth: image.width,
            sourceHeight: image.height,
            sourceRawWidth: image.rawWidth,
            sourceRawHeight: image.rawHeight,
            sourceExifOrientation: image.exifOrientation,
            frameConfig,
            orientation,
            fitMode,
            adaptiveBackgroundColor: adaptiveBackgroundCache[
              `${image.tempFilePath}:${fitMode === FIT_MODE_SAFE ? 'top' : 'edges'}`
            ] || null
          })
          await this.waitForCanvasFlush()
          const tempFilePath = await this.exportCanvasToPng(
            canvas,
            compositionResult.exportRect,
            index
          )
          currentStage = 'save'
          await this.savePngToAlbum(tempFilePath)
        } catch (error) {
          throw this.createBatchSaveError(
            error,
            index,
            currentStage,
            index,
            imageCount
          )
        }
      }

      wx.hideLoading()
      isLoading = false
      wx.showToast({
        title: successTitle,
        icon: 'success'
      })
    } catch (error) {
      if (isLoading) {
        wx.hideLoading()
      }

      if (!error || error.code !== 'permission-guided') {
        this.showSaveError(error)
      }
    } finally {
      this.setData({ isSaving: false })
    }
  },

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
    batchError.stage = stage
    batchError.savedCount = savedCount
    batchError.totalCount = totalCount || this.data.images.length
    return batchError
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
    const nativeMessage = error && error.errMsg ? error.errMsg : ''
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

    if (errorMessage === 'image-load-failed') {
      reason = '图片读取失败'
    } else if (errorMessage === 'invalid-image-size') {
      reason = '图片尺寸异常'
    } else if (
      errorMessage === 'empty-export-path' ||
      errorMessage === 'invalid-png-data'
    ) {
      reason = 'PNG 文件生成失败'
    } else if (errorMessage === 'offscreen-export-not-supported') {
      reason = '当前设备不支持离屏导出'
    } else if (errorMessage === 'adaptive-color-sampling-failed') {
      reason = '无法读取截图背景色'
    } else if (
      nativeMessage.indexOf('auth deny') !== -1 ||
      nativeMessage.indexOf('authorize') !== -1
    ) {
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

  ensureAlbumPermission() {
    return new Promise((resolve, reject) => {
      wx.getSetting({
        success: (settingResult) => {
          const permission = settingResult.authSetting['scope.writePhotosAlbum']
          if (permission === true) {
            resolve()
            return
          }

          if (permission === false) {
            this.showAlbumPermissionGuide().then(resolve).catch(reject)
            return
          }

          wx.authorize({
            scope: 'scope.writePhotosAlbum',
            success: resolve,
            fail: () => {
              this.showAlbumPermissionGuide().then(resolve).catch(reject)
            }
          })
        },
        fail: reject
      })
    })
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

  async exportCanvasToPng(canvas, exportRect, exportIndex = 0) {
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

    return new Promise((resolve, reject) => {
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
            reject(new Error('empty-export-path'))
            return
          }

          resolve(result.tempFilePath)
        },
        fail: () => {
          this.writeOffscreenCanvasPng(
            targetCanvas,
            targetRect,
            exportIndex
          ).then(resolve).catch(reject)
        }
      }, this)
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
          reject(new Error('offscreen-export-not-supported'))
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
          reject(new Error('offscreen-export-not-supported'))
          return
        }

        const dataUrl = dataUrlCanvas.toDataURL('image/png')
        const base64Data = dataUrl.replace(/^data:image\/png;base64,/, '')
        if (!base64Data || base64Data === dataUrl) {
          reject(new Error('invalid-png-data'))
          return
        }

        const filePath = `${wx.env.USER_DATA_PATH}/screenshot-shell-export-${Date.now()}-${exportIndex}.png`
        wx.getFileSystemManager().writeFile({
          filePath,
          data: base64Data,
          encoding: 'base64',
          success: () => resolve(filePath),
          fail: reject
        })
      } catch (error) {
        reject(error)
      }
    })
  },

  waitForCanvasFlush() {
    return new Promise((resolve) => {
      setTimeout(resolve, 50)
    })
  },

  savePngToAlbum(filePath) {
    return new Promise((resolve, reject) => {
      wx.saveImageToPhotosAlbum({
        filePath,
        success: resolve,
        fail: reject
      })
    })
  },

  switchImage(event) {
    const index = Number(event.currentTarget.dataset.index)
    if (Number.isNaN(index) || !this.data.images[index]) {
      return
    }

    const currentImage = normalizeImageRecord(this.data.images[index])
    this.setData({
      currentIndex: index,
      currentImage,
      orientation: currentImage.orientation || 'portrait',
      fitMode: currentImage.fitMode || FIT_MODE_COVER
    }, () => {
      this.updateCurrentPreview()
    })
  },

  addImages() {
    if (this.data.isChoosingMore) {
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

    wx.chooseMedia({
      count: remaining,
      mediaType: ['image'],
      sourceType: ['album'],
      sizeType: ['original', 'compressed'],
      success: (result) => {
        const additions = (result.tempFiles || []).slice(0, remaining).map(createImageRecord)

        if (!additions.length) {
          return
        }

        const images = this.data.images.concat(additions)
        app.globalData.selectedImages = images
        const currentIndex = this.data.images.length
          ? this.data.currentIndex
          : 0
        this.setCurrentImageState(images, currentIndex)
      },
      fail: (error) => {
        const message = error && error.errMsg ? error.errMsg : ''
        if (message.indexOf('cancel') === -1) {
          wx.showToast({
            title: '图片选择失败，请重试',
            icon: 'none'
          })
        }
      },
      complete: () => {
        this.setData({ isChoosingMore: false })
      }
    })
  },

  removeCurrentImage() {
    if (this.data.isSaving) {
      wx.showToast({
        title: '图片保存中，请稍候',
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
    this.setData({
      activeTool: event.currentTarget.dataset.tool
    })
  },

  switchModel(event) {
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
    const currentFrameAsset = activeColor.asset || ''
    const frameConfig = getFrameConfig(currentModel.id, activeColorId)
    const selectedColorByModel = Object.assign({}, this.data.selectedColorByModel, {
      [currentModel.id]: activeColorId
    })
    this.setData({
      currentModel,
      currentModelIndex: index,
      colorOptions: currentModel.colors,
      activeColorId,
      selectedColorByModel,
      showRealFrame: Boolean(frameConfig && currentFrameAsset),
      currentFrameAsset,
      currentFrameStyle: getPreviewFrameStyle(frameConfig),
      currentScreenStyle: getPreviewScreenStyle(frameConfig)
    }, () => {
      this.updateCurrentPreview()
    })
  },

  switchColor(event) {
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
    const currentFrameAsset = activeColor && activeColor.asset ? activeColor.asset : ''
    const frameConfig = getFrameConfig(this.data.currentModel.id, activeColorId)
    const selectedColorByModel = Object.assign({}, this.data.selectedColorByModel, {
      [this.data.currentModel.id]: activeColorId
    })
    this.setData({
      activeColorId,
      selectedColorByModel,
      showRealFrame: Boolean(frameConfig && currentFrameAsset),
      currentFrameAsset,
      currentFrameStyle: getPreviewFrameStyle(frameConfig),
      currentScreenStyle: getPreviewScreenStyle(frameConfig)
    }, () => {
      this.updateCurrentPreview()
    })
  },

  switchOrientation(event) {
    const orientation = event.currentTarget.dataset.orientation
    if (orientation !== 'portrait' && orientation !== 'landscape') {
      return
    }

    const images = updateImageAtIndex(
      this.data.images,
      this.data.currentIndex,
      { orientation }
    )
    const currentImage = images[this.data.currentIndex]
    app.globalData.selectedImages = images
    this.setData({
      images,
      currentImage,
      orientation
    }, () => {
      this.updateCurrentPreview()
    })
  },

  applyCurrentOrientationToAll() {
    if (!this.data.images.length || this.data.isSaving) {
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

        const images = applyOrientationToAll(this.data.images, orientation)
        const currentImage = images[this.data.currentIndex]
        app.globalData.selectedImages = images
        this.setData({
          images,
          currentImage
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
    const fitMode = event.currentTarget.dataset.mode
    if (
      fitMode !== FIT_MODE_CONTAIN &&
      fitMode !== FIT_MODE_COVER &&
      fitMode !== FIT_MODE_SAFE
    ) {
      return
    }

    const images = updateImageAtIndex(
      this.data.images,
      this.data.currentIndex,
      { fitMode }
    )
    const currentImage = images[this.data.currentIndex]
    app.globalData.selectedImages = images
    this.setData({
      images,
      currentImage,
      fitMode
    }, () => {
      this.updateCurrentPreview()
    })
  }
})
