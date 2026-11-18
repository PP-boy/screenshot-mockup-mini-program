const app = getApp()
const {
  FULL_CROP_RECT,
  createCropSetting,
  normalizeCropRect
} = require('../../utils/crop-settings')

const MIN_CROP_SIZE = 54
const EDGE_TOUCH_TARGET = 28
const CENTER_MOVE_REGION_RATIO = 0.36
const GESTURE_UPDATE_INTERVAL = 16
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

function getAxisEdgeTouchTarget(length) {
  const dimension = Math.max(0, Number(length) || 0)
  const maximumForCenter = Math.max(0, (dimension * (1 - CENTER_MOVE_REGION_RATIO)) / 2)
  return Math.min(EDGE_TOUCH_TARGET, maximumForCenter)
}

function createCropPage() {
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
    this.clearScheduledCropViewUpdate()
    if (!this.resultDelivered && this.cropDraft) {
      app.globalData.cropResult = {
        imageId: this.cropDraft.imageId,
        sourcePath: this.cropDraft.sourcePath,
        cancelled: true
      }
      app.globalData.cropDraft = null
    }
  },

  onReady() {
    this.measureStageOrigin()
  },

  measureStageOrigin() {
    if (!wx.createSelectorQuery) return
    const query = wx.createSelectorQuery()
    query.select('.crop-stage').boundingClientRect((rect) => {
      if (!rect) return
      this.stageOrigin = {
        x: Number(rect.left) || 0,
        y: Number(rect.top) || 0
      }
    }).exec()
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

  scheduleCropViewUpdate() {
    if (this.cropViewUpdateTimer) return
    this.cropViewUpdateTimer = setTimeout(() => {
      this.cropViewUpdateTimer = null
      this.updateCropView()
    }, GESTURE_UPDATE_INTERVAL)
  },

  flushScheduledCropViewUpdate() {
    if (!this.cropViewUpdateTimer) return
    clearTimeout(this.cropViewUpdateTimer)
    this.cropViewUpdateTimer = null
    this.updateCropView()
  },

  clearScheduledCropViewUpdate() {
    if (!this.cropViewUpdateTimer) return
    clearTimeout(this.cropViewUpdateTimer)
    this.cropViewUpdateTimer = null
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
    const point = this.getStagePoint(event)
    if (!point || !this.cropRect) return
    this.gesture = {
      type,
      handle,
      point,
      rect: Object.assign({}, this.cropRect)
    }
  },

  getStagePoint(event) {
    const point = getTouchPoint(event)
    if (!point) return null
    const origin = this.stageOrigin || { x: 0, y: 0 }
    return {
      x: point.x - origin.x,
      y: point.y - origin.y
    }
  },

  getGestureTarget(point) {
    const crop = this.cropRect
    if (!crop) return null
    const left = crop.x
    const right = crop.x + crop.width
    const top = crop.y
    const bottom = crop.y + crop.height
    const horizontalTouchTarget = getAxisEdgeTouchTarget(crop.width)
    const verticalTouchTarget = getAxisEdgeTouchTarget(crop.height)
    const insideHorizontal = point.x >= left && point.x <= right
    const insideVertical = point.y >= top && point.y <= bottom
    const nearEdge = point.x >= left - horizontalTouchTarget &&
      point.x <= right + horizontalTouchTarget &&
      point.y >= top - verticalTouchTarget &&
      point.y <= bottom + verticalTouchTarget
    if (!nearEdge) return null

    const nearestHorizontal = Math.min(Math.abs(point.x - left), Math.abs(point.x - right))
    const nearestVertical = Math.min(Math.abs(point.y - top), Math.abs(point.y - bottom))
    const horizontalHandle = nearestHorizontal <= horizontalTouchTarget
      ? (Math.abs(point.x - left) <= Math.abs(point.x - right) ? 'w' : 'e')
      : ''
    const verticalHandle = nearestVertical <= verticalTouchTarget
      ? (Math.abs(point.y - top) <= Math.abs(point.y - bottom) ? 'n' : 's')
      : ''
    if (horizontalHandle || verticalHandle) {
      return {
        type: 'resize',
        handle: `${verticalHandle}${horizontalHandle}`
      }
    }
    if (insideHorizontal && insideVertical) {
      return { type: 'move', handle: '' }
    }
    return null
  },

  onStageTouchStart(event) {
    const point = this.getStagePoint(event)
    const target = point && this.getGestureTarget(point)
    if (!target) return
    this.startGesture(event, target.type, target.handle)
  },

  onCropTouchMove(event) {
    this.continueGesture(event)
  },

  onGestureEnd() {
    this.flushScheduledCropViewUpdate()
    this.gesture = null
  },

  continueGesture(event) {
    const point = this.getStagePoint(event)
    const gesture = this.gesture
    if (!point || !gesture) return

    const deltaX = point.x - gesture.point.x
    const deltaY = point.y - gesture.point.y
    if (gesture.type === 'move') {
      this.moveCropRect(gesture.rect, deltaX, deltaY)
    } else {
      this.resizeCropRect(gesture.rect, gesture.handle, deltaX, deltaY)
    }
    this.scheduleCropViewUpdate()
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
    const hasHorizontal = handle.indexOf('w') !== -1 || handle.indexOf('e') !== -1
    const hasVertical = handle.indexOf('n') !== -1 || handle.indexOf('s') !== -1
    const isWest = handle.indexOf('w') !== -1
    const isNorth = handle.indexOf('n') !== -1
    const anchorX = isWest ? startRect.x + startRect.width : startRect.x
    const anchorY = isNorth ? startRect.y + startRect.height : startRect.y
    const targetX = hasHorizontal ? clamp(
      (isWest ? startRect.x : startRect.x + startRect.width) + deltaX,
      image.x,
      image.x + image.width
    ) : null
    const targetY = hasVertical ? clamp(
      (isNorth ? startRect.y : startRect.y + startRect.height) + deltaY,
      image.y,
      image.y + image.height
    ) : null
    const ratioOption = RATIO_OPTIONS.find((item) => (
      item.id === this.data.activeRatioId
    ))
    const ratio = ratioOption && ratioOption.value

    if (!ratio) {
      const minimumWidth = Math.min(MIN_CROP_SIZE, image.width)
      const minimumHeight = Math.min(MIN_CROP_SIZE, image.height)
      let left = startRect.x
      let right = startRect.x + startRect.width
      let top = startRect.y
      let bottom = startRect.y + startRect.height
      if (hasHorizontal) {
        left = isWest ? Math.min(targetX, anchorX - minimumWidth) : anchorX
        right = isWest ? anchorX : Math.max(targetX, anchorX + minimumWidth)
      }
      if (hasVertical) {
        top = isNorth ? Math.min(targetY, anchorY - minimumHeight) : anchorY
        bottom = isNorth ? anchorY : Math.max(targetY, anchorY + minimumHeight)
      }
      this.cropRect = {
        x: clamp(left, image.x, image.x + image.width - minimumWidth),
        y: clamp(top, image.y, image.y + image.height - minimumHeight),
        width: clamp(right - left, minimumWidth, image.width),
        height: clamp(bottom - top, minimumHeight, image.height)
      }
      return
    }

    const centerX = startRect.x + startRect.width / 2
    const centerY = startRect.y + startRect.height / 2
    const horizontalDistance = hasHorizontal ? Math.abs(targetX - anchorX) : 0
    const verticalDistance = hasVertical ? Math.abs(targetY - anchorY) : 0
    const horizontalLimit = hasHorizontal
      ? (isWest ? anchorX - image.x : image.x + image.width - anchorX)
      : Math.min(centerX - image.x, image.x + image.width - centerX) * 2
    const verticalLimit = hasVertical
      ? (isNorth ? anchorY - image.y : image.y + image.height - anchorY)
      : Math.min(centerY - image.y, image.y + image.height - centerY) * 2
    const maximumWidth = Math.min(horizontalLimit, verticalLimit * ratio)
    const minimumWidth = Math.min(MIN_CROP_SIZE, maximumWidth)
    const intendedWidth = hasHorizontal && hasVertical
      ? Math.max(horizontalDistance, verticalDistance * ratio)
      : (hasHorizontal ? horizontalDistance : verticalDistance * ratio)
    const width = clamp(
      intendedWidth,
      minimumWidth,
      maximumWidth
    )
    const height = width / ratio
    this.cropRect = {
      x: hasHorizontal ? (isWest ? anchorX - width : anchorX) : centerX - width / 2,
      y: hasVertical ? (isNorth ? anchorY - height : anchorY) : centerY - height / 2,
      width,
      height
    }
  },

  confirmCrop() {
    if (!this.cropDraft || !this.cropRect) return
    const cropSetting = createCropSetting(
      this.normalizeCurrentCropRect(),
      this.cropDraft.signature,
      this.data.activeRatioId,
      { sourceRotation: this.cropDraft.sourceRotation }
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
}

module.exports = {
  createCropPage
}
