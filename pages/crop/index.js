const app = getApp()
const {
  FULL_CROP_RECT,
  createCropSetting,
  normalizeCropRect
} = require('../../utils/crop-settings')

const MIN_CROP_SIZE = 54
const RATIO_OPTIONS = [
  { id: 'free', label: '自由', value: null },
  { id: '1:1', label: '1:1', value: 1 },
  { id: '4:5', label: '4:5', value: 4 / 5 },
  { id: '3:4', label: '3:4', value: 3 / 4 },
  { id: '9:16', label: '9:16', value: 9 / 16 },
  { id: '16:9', label: '16:9', value: 16 / 9 }
]

function clamp(value, minimum, maximum) {
  return Math.min(maximum, Math.max(minimum, value))
}

function getTouchPoint(event) {
  const touches = event && event.touches ? event.touches : []
  const touch = touches[0]
  if (!touch) return null
  return {
    x: Number(touch.clientX) || 0,
    y: Number(touch.clientY) || 0
  }
}

Page({
  data: {
    statusBarHeight: 20,
    sourcePath: '',
    imageNumberLabel: '',
    stageHeight: 420,
    imageStyle: '',
    cropStyle: '',
    ratioOptions: RATIO_OPTIONS,
    activeRatioId: 'free',
    outputSizeLabel: ''
  },

  onLoad() {
    const draft = app.globalData.cropDraft
    if (!draft || !draft.sourcePath || !draft.width || !draft.height) {
      wx.showToast({
        title: '裁切图片已失效，请重新生成',
        icon: 'none'
      })
      this.returnCancelled()
      return
    }

    this.cropDraft = draft
    let windowInfo = {
      windowWidth: 375,
      windowHeight: 667,
      statusBarHeight: 20
    }
    try {
      windowInfo = Object.assign(windowInfo, wx.getWindowInfo())
    } catch (error) {
      // Older base libraries use the safe defaults above.
    }

    const stageWidth = Math.max(260, windowInfo.windowWidth - 24)
    const stageHeight = Math.max(
      250,
      windowInfo.windowHeight - (windowInfo.statusBarHeight || 20) - 246
    )
    const imageRect = this.getContainedImageRect(
      draft.width,
      draft.height,
      stageWidth,
      stageHeight
    )
    const cropSetting = draft.cropSetting || null
    const normalizedRect = cropSetting && cropSetting.rect
      ? normalizeCropRect(cropSetting.rect)
      : FULL_CROP_RECT
    const cropRect = this.denormalizeCropRect(
      normalizedRect || FULL_CROP_RECT,
      imageRect
    )

    this.stageWidth = stageWidth
    this.stageHeight = stageHeight
    this.imageRect = imageRect
    this.cropRect = cropRect
    this.setData({
      statusBarHeight: windowInfo.statusBarHeight || 20,
      sourcePath: draft.sourcePath,
      stageHeight,
      imageNumberLabel: draft.totalCount > 1
        ? `第 ${draft.imageIndex + 1}/${draft.totalCount} 张`
        : '',
      imageStyle: this.getRectStyle(imageRect),
      activeRatioId: cropSetting && cropSetting.ratioId
        ? cropSetting.ratioId
        : 'free'
    })
    this.updateCropView()
  },

  onUnload() {
    if (!this.resultDelivered && this.cropDraft) {
      app.globalData.cropResult = {
        imageId: this.cropDraft.imageId,
        sourcePath: this.cropDraft.sourcePath,
        cancelled: true
      }
      app.globalData.cropDraft = null
    }
  },

  getContainedImageRect(sourceWidth, sourceHeight, stageWidth, stageHeight) {
    const padding = 14
    const availableWidth = Math.max(1, stageWidth - padding * 2)
    const availableHeight = Math.max(1, stageHeight - padding * 2)
    const scale = Math.min(
      availableWidth / sourceWidth,
      availableHeight / sourceHeight
    )
    const width = sourceWidth * scale
    const height = sourceHeight * scale
    return {
      x: (stageWidth - width) / 2,
      y: (stageHeight - height) / 2,
      width,
      height
    }
  },

  denormalizeCropRect(rect, imageRect) {
    return {
      x: imageRect.x + rect.x * imageRect.width,
      y: imageRect.y + rect.y * imageRect.height,
      width: rect.width * imageRect.width,
      height: rect.height * imageRect.height
    }
  },

  normalizeCurrentCropRect() {
    const image = this.imageRect
    const crop = this.cropRect
    return normalizeCropRect({
      x: (crop.x - image.x) / image.width,
      y: (crop.y - image.y) / image.height,
      width: crop.width / image.width,
      height: crop.height / image.height
    }) || Object.assign({}, FULL_CROP_RECT)
  },

  getRectStyle(rect) {
    return [
      `left:${rect.x.toFixed(2)}px`,
      `top:${rect.y.toFixed(2)}px`,
      `width:${rect.width.toFixed(2)}px`,
      `height:${rect.height.toFixed(2)}px`
    ].join(';')
  },

  updateCropView() {
    if (!this.cropRect || !this.cropDraft) return
    const normalized = this.normalizeCurrentCropRect()
    const outputWidth = Math.max(1, Math.round(
      normalized.width * this.cropDraft.width
    ))
    const outputHeight = Math.max(1, Math.round(
      normalized.height * this.cropDraft.height
    ))
    this.setData({
      cropStyle: this.getRectStyle(this.cropRect),
      outputSizeLabel: `${outputWidth} × ${outputHeight}px`
    })
  },

  selectRatio(event) {
    const ratioId = event.currentTarget.dataset.ratio
    const option = RATIO_OPTIONS.find((item) => item.id === ratioId)
    if (!option) return

    if (!option.value) {
      this.setData({ activeRatioId: 'free' })
      return
    }

    const image = this.imageRect
    const maximumWidth = image.width * 0.9
    const maximumHeight = image.height * 0.9
    let width = maximumWidth
    let height = width / option.value
    if (height > maximumHeight) {
      height = maximumHeight
      width = height * option.value
    }

    this.cropRect = {
      x: image.x + (image.width - width) / 2,
      y: image.y + (image.height - height) / 2,
      width,
      height
    }
    this.setData({ activeRatioId: ratioId })
    this.updateCropView()
  },

  resetCrop() {
    this.cropRect = Object.assign({}, this.imageRect)
    this.setData({ activeRatioId: 'free' })
    this.updateCropView()
  },

  startGesture(event, type, handle = '') {
    const point = getTouchPoint(event)
    if (!point || !this.cropRect) return
    this.gesture = {
      type,
      handle,
      point,
      rect: Object.assign({}, this.cropRect)
    }
  },

  onCropTouchStart(event) {
    this.startGesture(event, 'move')
  },

  onHandleTouchStart(event) {
    this.startGesture(event, 'resize', event.currentTarget.dataset.handle || 'se')
  },

  onCropTouchMove(event) {
    this.continueGesture(event)
  },

  onHandleTouchMove(event) {
    this.continueGesture(event)
  },

  onGestureEnd() {
    this.gesture = null
  },

  continueGesture(event) {
    const point = getTouchPoint(event)
    const gesture = this.gesture
    if (!point || !gesture) return

    const deltaX = point.x - gesture.point.x
    const deltaY = point.y - gesture.point.y
    if (gesture.type === 'move') {
      this.moveCropRect(gesture.rect, deltaX, deltaY)
    } else {
      this.resizeCropRect(gesture.rect, gesture.handle, deltaX, deltaY)
    }
    this.updateCropView()
  },

  moveCropRect(startRect, deltaX, deltaY) {
    const image = this.imageRect
    this.cropRect = {
      x: clamp(
        startRect.x + deltaX,
        image.x,
        image.x + image.width - startRect.width
      ),
      y: clamp(
        startRect.y + deltaY,
        image.y,
        image.y + image.height - startRect.height
      ),
      width: startRect.width,
      height: startRect.height
    }
  },

  resizeCropRect(startRect, handle, deltaX, deltaY) {
    const image = this.imageRect
    const isWest = handle.indexOf('w') !== -1
    const isNorth = handle.indexOf('n') !== -1
    const anchorX = isWest ? startRect.x + startRect.width : startRect.x
    const anchorY = isNorth ? startRect.y + startRect.height : startRect.y
    const startHandleX = isWest ? startRect.x : startRect.x + startRect.width
    const startHandleY = isNorth ? startRect.y : startRect.y + startRect.height
    const targetX = clamp(
      startHandleX + deltaX,
      image.x,
      image.x + image.width
    )
    const targetY = clamp(
      startHandleY + deltaY,
      image.y,
      image.y + image.height
    )
    const ratioOption = RATIO_OPTIONS.find((item) => (
      item.id === this.data.activeRatioId
    ))
    const ratio = ratioOption && ratioOption.value

    if (!ratio) {
      const left = isWest
        ? Math.min(targetX, anchorX - MIN_CROP_SIZE)
        : anchorX
      const right = isWest
        ? anchorX
        : Math.max(targetX, anchorX + MIN_CROP_SIZE)
      const top = isNorth
        ? Math.min(targetY, anchorY - MIN_CROP_SIZE)
        : anchorY
      const bottom = isNorth
        ? anchorY
        : Math.max(targetY, anchorY + MIN_CROP_SIZE)
      this.cropRect = {
        x: clamp(left, image.x, image.x + image.width - MIN_CROP_SIZE),
        y: clamp(top, image.y, image.y + image.height - MIN_CROP_SIZE),
        width: clamp(right - left, MIN_CROP_SIZE, image.width),
        height: clamp(bottom - top, MIN_CROP_SIZE, image.height)
      }
      return
    }

    const horizontalDistance = Math.abs(targetX - anchorX)
    const verticalDistance = Math.abs(targetY - anchorY)
    let width = Math.max(
      horizontalDistance,
      verticalDistance * ratio,
      MIN_CROP_SIZE
    )
    const horizontalLimit = isWest
      ? anchorX - image.x
      : image.x + image.width - anchorX
    const verticalLimit = isNorth
      ? anchorY - image.y
      : image.y + image.height - anchorY
    width = Math.min(width, horizontalLimit, verticalLimit * ratio)
    const height = width / ratio
    this.cropRect = {
      x: isWest ? anchorX - width : anchorX,
      y: isNorth ? anchorY - height : anchorY,
      width,
      height
    }
  },

  confirmCrop() {
    if (!this.cropDraft || !this.cropRect) return
    const cropSetting = createCropSetting(
      this.normalizeCurrentCropRect(),
      this.cropDraft.signature,
      this.data.activeRatioId
    )
    this.resultDelivered = true
    app.globalData.cropResult = {
      imageId: this.cropDraft.imageId,
      sourcePath: this.cropDraft.sourcePath,
      cropSetting,
      cancelled: false
    }
    app.globalData.cropDraft = null
    wx.navigateBack({ delta: 1 })
  },

  returnCancelled() {
    const draft = this.cropDraft || app.globalData.cropDraft
    this.resultDelivered = true
    if (draft) {
      app.globalData.cropResult = {
        imageId: draft.imageId,
        sourcePath: draft.sourcePath,
        cancelled: true
      }
    }
    app.globalData.cropDraft = null
    wx.navigateBack({ delta: 1 })
  },

  goBack() {
    this.returnCancelled()
  }
})
