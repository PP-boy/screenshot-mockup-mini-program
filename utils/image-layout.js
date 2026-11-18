const FIT_MODE_COVER = 'cover'
const FIT_MODE_CONTAIN = 'contain'
const FIT_MODE_SAFE = 'safe'
const ORIENTATION_PORTRAIT = 'portrait'
const ORIENTATION_LANDSCAPE = 'landscape'
const LONG_SCREENSHOT_RATIO_MULTIPLIER = 1.35
const EXIF_SWAP_ORIENTATIONS = [
  'left',
  'right',
  'left-mirrored',
  'right-mirrored'
]

function validateLayoutInput(sourceWidth, sourceHeight, targetRect) {
  if (
    !sourceWidth ||
    !sourceHeight ||
    !targetRect ||
    !targetRect.width ||
    !targetRect.height
  ) {
    throw new Error('invalid-image-size')
  }
}

function cloneRect(rect) {
  return {
    x: rect.x,
    y: rect.y,
    width: rect.width,
    height: rect.height
  }
}

function offsetRect(rect, offset) {
  return {
    x: rect.x - offset.x,
    y: rect.y - offset.y,
    width: rect.width,
    height: rect.height
  }
}

function getNormalizedImageSize(sourceWidth, sourceHeight, exifOrientation) {
  if (!sourceWidth || !sourceHeight) {
    throw new Error('invalid-image-size')
  }

  const swapsDimensions = EXIF_SWAP_ORIENTATIONS.indexOf(exifOrientation) !== -1
  return {
    width: swapsDimensions ? sourceHeight : sourceWidth,
    height: swapsDimensions ? sourceWidth : sourceHeight,
    exifOrientation: exifOrientation || 'up',
    swapsDimensions
  }
}

function isLongScreenshot(sourceWidth, sourceHeight, targetRect) {
  validateLayoutInput(sourceWidth, sourceHeight, targetRect)

  const sourceRatio = sourceHeight / sourceWidth
  const targetRatio = targetRect.height / targetRect.width
  return sourceRatio > targetRatio * LONG_SCREENSHOT_RATIO_MULTIPLIER
}

function resolveDrawPosition(targetStart, targetSize, drawSize, alignment) {
  if (alignment === 'start' || alignment === 'top' || alignment === 'left') {
    return targetStart
  }

  if (alignment === 'end' || alignment === 'bottom' || alignment === 'right') {
    return targetStart + targetSize - drawSize
  }

  return targetStart + (targetSize - drawSize) / 2
}

function getCoverRect(sourceWidth, sourceHeight, targetRect, options = {}) {
  validateLayoutInput(sourceWidth, sourceHeight, targetRect)

  const longScreenshot = typeof options.isLongScreenshot === 'boolean'
    ? options.isLongScreenshot
    : isLongScreenshot(sourceWidth, sourceHeight, targetRect)
  const verticalAlignment = options.verticalAlignment || (
    longScreenshot ? 'top' : 'center'
  )
  const horizontalAlignment = options.horizontalAlignment || 'center'
  const scale = Math.max(
    targetRect.width / sourceWidth,
    targetRect.height / sourceHeight
  )
  const drawWidth = sourceWidth * scale
  const drawHeight = sourceHeight * scale
  const drawX = resolveDrawPosition(
    targetRect.x,
    targetRect.width,
    drawWidth,
    horizontalAlignment
  )
  const drawY = resolveDrawPosition(
    targetRect.y,
    targetRect.height,
    drawHeight,
    verticalAlignment
  )
  const crop = {
    left: Math.max(0, targetRect.x - drawX),
    top: Math.max(0, targetRect.y - drawY),
    right: Math.max(
      0,
      drawX + drawWidth - targetRect.x - targetRect.width
    ),
    bottom: Math.max(
      0,
      drawY + drawHeight - targetRect.y - targetRect.height
    )
  }

  return {
    fitMode: FIT_MODE_COVER,
    drawX,
    drawY,
    drawWidth,
    drawHeight,
    scale,
    crop: {
      left: crop.left,
      top: crop.top,
      right: crop.right,
      bottom: crop.bottom,
      sourceLeft: crop.left / scale,
      sourceTop: crop.top / scale,
      sourceRight: crop.right / scale,
      sourceBottom: crop.bottom / scale
    },
    remaining: {
      left: 0,
      top: 0,
      right: 0,
      bottom: 0
    },
    isLongScreenshot: longScreenshot,
    verticalAlignment,
    horizontalAlignment
  }
}

function getContainRect(sourceWidth, sourceHeight, targetRect, options = {}) {
  validateLayoutInput(sourceWidth, sourceHeight, targetRect)

  const scale = Math.min(
    targetRect.width / sourceWidth,
    targetRect.height / sourceHeight
  )
  const drawWidth = sourceWidth * scale
  const drawHeight = sourceHeight * scale
  const drawX = targetRect.x + (targetRect.width - drawWidth) / 2
  const drawY = targetRect.y + (targetRect.height - drawHeight) / 2
  const longScreenshot = typeof options.isLongScreenshot === 'boolean'
    ? options.isLongScreenshot
    : isLongScreenshot(sourceWidth, sourceHeight, targetRect)

  return {
    fitMode: FIT_MODE_CONTAIN,
    drawX,
    drawY,
    drawWidth,
    drawHeight,
    scale,
    crop: {
      left: 0,
      top: 0,
      right: 0,
      bottom: 0,
      sourceLeft: 0,
      sourceTop: 0,
      sourceRight: 0,
      sourceBottom: 0
    },
    remaining: {
      left: Math.max(0, drawX - targetRect.x),
      top: Math.max(0, drawY - targetRect.y),
      right: Math.max(
        0,
        targetRect.x + targetRect.width - drawX - drawWidth
      ),
      bottom: Math.max(
        0,
        targetRect.y + targetRect.height - drawY - drawHeight
      )
    },
    isLongScreenshot: longScreenshot,
    verticalAlignment: 'center',
    horizontalAlignment: 'center'
  }
}

function getImageLayout(
  sourceWidth,
  sourceHeight,
  targetRect,
  fitMode,
  options = {}
) {
  if (fitMode === FIT_MODE_CONTAIN) {
    return getContainRect(sourceWidth, sourceHeight, targetRect, options)
  }

  const result = getCoverRect(
    sourceWidth,
    sourceHeight,
    targetRect,
    options
  )
  if (fitMode === FIT_MODE_SAFE) {
    result.fitMode = FIT_MODE_SAFE
  }
  return result
}

function getImagePreviewStyle(layout, targetRect, options = {}) {
  if (!layout || !targetRect || !targetRect.width || !targetRect.height) {
    return ''
  }

  const toPercent = (value, total) => `${((value / total) * 100).toFixed(4)}%`
  const rotation = options.rotation || 0
  let drawX = layout.drawX
  let drawY = layout.drawY
  let drawWidth = layout.drawWidth
  let drawHeight = layout.drawHeight

  if (rotation === -90 || rotation === 90) {
    const rotatedWidth = drawHeight
    const rotatedHeight = drawWidth
    drawX += (drawWidth - rotatedWidth) / 2
    drawY += (drawHeight - rotatedHeight) / 2
    drawWidth = rotatedWidth
    drawHeight = rotatedHeight
  }

  const styles = [
    `left: ${toPercent(drawX - targetRect.x, targetRect.width)}`,
    `top: ${toPercent(drawY - targetRect.y, targetRect.height)}`,
    `width: ${toPercent(drawWidth, targetRect.width)}`,
    `height: ${toPercent(drawHeight, targetRect.height)}`
  ]
  if (rotation) {
    styles.push(`transform: rotate(${rotation}deg)`)
    styles.push('transform-origin: center')
  }
  return styles.join('; ')
}

function getCoverPreviewStyle(coverRect, targetRect) {
  return getImagePreviewStyle(coverRect, targetRect)
}

function getOrientedCanvasSize(canvasSize, orientation) {
  if (!canvasSize || !canvasSize.width || !canvasSize.height) {
    throw new Error('invalid-canvas-size')
  }

  if (orientation === ORIENTATION_LANDSCAPE) {
    return {
      width: canvasSize.height,
      height: canvasSize.width
    }
  }

  return {
    width: canvasSize.width,
    height: canvasSize.height
  }
}

function rotateRectClockwise(rect, canvasSize) {
  if (
    !rect ||
    !canvasSize ||
    !canvasSize.width ||
    !canvasSize.height
  ) {
    throw new Error('invalid-rotation-input')
  }

  return {
    x: canvasSize.height - rect.y - rect.height,
    y: rect.x,
    width: rect.height,
    height: rect.width
  }
}

function rotateRectCounterClockwise(rect, portraitCanvasSize) {
  if (
    !rect ||
    !portraitCanvasSize ||
    !portraitCanvasSize.width ||
    !portraitCanvasSize.height
  ) {
    throw new Error('invalid-rotation-input')
  }

  return {
    x: rect.y,
    y: portraitCanvasSize.width - rect.x - rect.width,
    width: rect.height,
    height: rect.width
  }
}

function getOrientedScreenRect(
  screenRect,
  canvasSize,
  orientation,
  landscapeRotation = 'clockwise'
) {
  if (orientation === ORIENTATION_LANDSCAPE) {
    return landscapeRotation === 'counterclockwise'
      ? rotateRectCounterClockwise(screenRect, canvasSize)
      : rotateRectClockwise(screenRect, canvasSize)
  }

  return cloneRect(screenRect)
}

function getFrameBounds(frameConfig, orientation) {
  const portraitBounds = frameConfig.frameBounds || {
    x: 0,
    y: 0,
    width: frameConfig.canvas.width,
    height: frameConfig.canvas.height
  }

  if (orientation === ORIENTATION_LANDSCAPE) {
    return frameConfig.sourceRotation === 'counterclockwise'
      ? rotateRectCounterClockwise(portraitBounds, frameConfig.canvas)
      : rotateRectClockwise(portraitBounds, frameConfig.canvas)
  }

  return cloneRect(portraitBounds)
}

function getSafeContentRect(
  screenRect,
  obstructionRect,
  safeGap,
  orientation,
  landscapeRotation = 'clockwise'
) {
  if (!screenRect || !obstructionRect) {
    throw new Error('safe-area-config-not-found')
  }

  const gap = Math.max(12, safeGap || 0)
  if (orientation === ORIENTATION_LANDSCAPE) {
    if (landscapeRotation === 'counterclockwise') {
      const left = Math.max(
        screenRect.x,
        obstructionRect.x + obstructionRect.width + gap
      )
      return {
        x: left,
        y: screenRect.y,
        width: Math.max(1, screenRect.x + screenRect.width - left),
        height: screenRect.height
      }
    }
    const right = Math.min(
      screenRect.x + screenRect.width,
      obstructionRect.x - gap
    )
    return {
      x: screenRect.x,
      y: screenRect.y,
      width: Math.max(1, right - screenRect.x),
      height: screenRect.height
    }
  }

  const top = Math.max(
    screenRect.y,
    obstructionRect.y + obstructionRect.height + gap
  )
  return {
    x: screenRect.x,
    y: top,
    width: screenRect.width,
    height: Math.max(1, screenRect.y + screenRect.height - top)
  }
}

function getCompositionLayout(options) {
  const {
    sourceWidth,
    sourceHeight,
    frameConfig
  } = options
  const orientation = options.orientation === ORIENTATION_LANDSCAPE
    ? ORIENTATION_LANDSCAPE
    : ORIENTATION_PORTRAIT
  const fitMode = options.fitMode || FIT_MODE_COVER

  if (!frameConfig || !frameConfig.canvas || !frameConfig.screenRect) {
    throw new Error('invalid-frame-config')
  }
  if (
    frameConfig.orientationNative &&
    frameConfig.orientation !== orientation
  ) {
    throw new Error('frame-orientation-mismatch')
  }
  if (
    fitMode !== FIT_MODE_COVER &&
    fitMode !== FIT_MODE_CONTAIN &&
    fitMode !== FIT_MODE_SAFE
  ) {
    throw new Error('invalid-fit-mode')
  }

  validateLayoutInput(sourceWidth, sourceHeight, frameConfig.screenRect)
  const nativeOrientation = Boolean(frameConfig.orientationNative)
  const landscapeRotation = frameConfig.sourceRotation === 'counterclockwise'
    ? 'counterclockwise'
    : 'clockwise'
  const portraitCanvas = frameConfig.canvas
  const fullCanvas = nativeOrientation
    ? { width: frameConfig.canvas.width, height: frameConfig.canvas.height }
    : getOrientedCanvasSize(portraitCanvas, orientation)
  const frameBounds = nativeOrientation
    ? cloneRect(frameConfig.frameBounds)
    : getFrameBounds(frameConfig, orientation)
  const portraitFrameBounds = nativeOrientation
    ? cloneRect(frameConfig.frameBounds)
    : getFrameBounds(frameConfig, ORIENTATION_PORTRAIT)
  const fullScreenRect = nativeOrientation
    ? cloneRect(frameConfig.screenRect)
    : getOrientedScreenRect(
      frameConfig.screenRect,
      portraitCanvas,
      orientation,
      landscapeRotation
    )
  const fullObstructionRect = frameConfig.obstructionRect
    ? (nativeOrientation
        ? cloneRect(frameConfig.obstructionRect)
        : getOrientedScreenRect(
          frameConfig.obstructionRect,
          portraitCanvas,
          orientation,
          landscapeRotation
        ))
    : null
  const longScreenshot = isLongScreenshot(
    sourceWidth,
    sourceHeight,
    frameConfig.longScreenshotRect || frameConfig.screenRect
  )
  const sourceIsLandscape = sourceWidth > sourceHeight
  const rotateSource = (
    orientation === ORIENTATION_LANDSCAPE &&
    !sourceIsLandscape
  )
  const sourceRotation = rotateSource
    ? (frameConfig.sourceRotation || 'clockwise')
    : 'none'
  const orientedSource = rotateSource
    ? { width: sourceHeight, height: sourceWidth }
    : { width: sourceWidth, height: sourceHeight }
  const contentRect = fitMode === FIT_MODE_SAFE
    ? getSafeContentRect(
      fullScreenRect,
      fullObstructionRect,
      frameConfig.safeGap,
      orientation,
      frameConfig.sourceRotation
    )
    : cloneRect(fullScreenRect)
  const layoutOptions = {
    isLongScreenshot: longScreenshot
  }

  if (fitMode === FIT_MODE_SAFE) {
    layoutOptions.verticalAlignment = orientation === ORIENTATION_PORTRAIT
      ? 'top'
      : 'center'
    layoutOptions.horizontalAlignment = orientation === ORIENTATION_LANDSCAPE
      ? 'right'
      : 'center'
  } else if (fitMode === FIT_MODE_COVER && longScreenshot) {
    layoutOptions.verticalAlignment = orientation === ORIENTATION_PORTRAIT
      ? 'top'
      : 'center'
    layoutOptions.horizontalAlignment = orientation === ORIENTATION_LANDSCAPE
      ? 'right'
      : 'center'
  }

  const imageLayout = getImageLayout(
    orientedSource.width,
    orientedSource.height,
    contentRect,
    fitMode,
    layoutOptions
  )
  const orientedDrawRect = {
    x: imageLayout.drawX,
    y: imageLayout.drawY,
    width: imageLayout.drawWidth,
    height: imageLayout.drawHeight
  }
  const compactDrawRect = offsetRect(orientedDrawRect, frameBounds)
  const orientedFrameCanvas = {
    width: portraitFrameBounds.height,
    height: portraitFrameBounds.width
  }
  const previewDrawRect = !nativeOrientation && orientation === ORIENTATION_LANDSCAPE
    ? (landscapeRotation === 'counterclockwise'
        ? rotateRectClockwise(compactDrawRect, orientedFrameCanvas)
        : rotateRectCounterClockwise(compactDrawRect, orientedFrameCanvas))
    : cloneRect(compactDrawRect)
  const previewImageLayout = Object.assign({}, imageLayout, {
    drawX: previewDrawRect.x,
    drawY: previewDrawRect.y,
    drawWidth: previewDrawRect.width,
    drawHeight: previewDrawRect.height
  })

  return {
    orientation,
    fitMode,
    canvas: fullCanvas,
    fullCanvas,
    portraitCanvas: {
      width: portraitCanvas.width,
      height: portraitCanvas.height
    },
    frameBounds,
    exportRect: cloneRect(frameBounds),
    portraitFrameBounds,
    screenRect: fullScreenRect,
    portraitScreenRect: offsetRect(
      frameConfig.screenRect,
      portraitFrameBounds
    ),
    obstructionRect: fullObstructionRect,
    contentRect,
    source: {
      width: orientedSource.width,
      height: orientedSource.height,
      isLandscape: sourceIsLandscape,
      rotatedClockwise: sourceRotation === 'clockwise',
      rotation: sourceRotation
    },
    imageLayout,
    previewImageLayout,
    drawRect: orientedDrawRect,
    previewDrawRect,
    previewRotation: nativeOrientation
      ? (sourceRotation === 'counterclockwise'
          ? -90
          : (sourceRotation === 'clockwise' ? 90 : 0))
      : ((
          orientation === ORIENTATION_LANDSCAPE &&
          !rotateSource
        ) ? (landscapeRotation === 'counterclockwise' ? 90 : -90) : 0),
    isLongScreenshot: longScreenshot,
    backgroundSampling: fitMode === FIT_MODE_SAFE ? 'top' : 'edges'
  }
}

function getSourceSamplingRects(sourceWidth, sourceHeight, mode = 'edges') {
  if (!sourceWidth || !sourceHeight) {
    throw new Error('invalid-image-size')
  }

  const patchWidth = Math.max(1, Math.floor(sourceWidth * 0.06))
  const patchHeight = Math.max(1, Math.floor(sourceHeight * 0.06))
  const right = Math.max(0, sourceWidth - patchWidth)
  const bottom = Math.max(0, sourceHeight - patchHeight)
  const centerX = Math.max(0, Math.floor((sourceWidth - patchWidth) / 2))
  const centerY = Math.max(0, Math.floor((sourceHeight - patchHeight) / 2))

  if (mode === 'top') {
    return [
      { x: 0, y: 0, width: patchWidth, height: patchHeight },
      { x: centerX, y: 0, width: patchWidth, height: patchHeight },
      { x: right, y: 0, width: patchWidth, height: patchHeight }
    ]
  }

  return [
    { x: 0, y: 0, width: patchWidth, height: patchHeight },
    { x: right, y: 0, width: patchWidth, height: patchHeight },
    { x: 0, y: bottom, width: patchWidth, height: patchHeight },
    { x: right, y: bottom, width: patchWidth, height: patchHeight },
    { x: centerX, y: 0, width: patchWidth, height: patchHeight },
    { x: centerX, y: bottom, width: patchWidth, height: patchHeight },
    { x: 0, y: centerY, width: patchWidth, height: patchHeight },
    { x: right, y: centerY, width: patchWidth, height: patchHeight }
  ]
}

function clampChannel(value) {
  return Math.max(0, Math.min(255, Math.round(value)))
}

function channelToHex(value) {
  const hex = clampChannel(value).toString(16).toUpperCase()
  return hex.length === 1 ? `0${hex}` : hex
}

function getColorLuminance(red, green, blue) {
  return red * 0.299 + green * 0.587 + blue * 0.114
}

function getAdaptiveBackgroundColor(samples, fallbackLuminance) {
  let redTotal = 0
  let greenTotal = 0
  let blueTotal = 0
  let weightTotal = 0

  ;(samples || []).forEach((sample) => {
    if (!sample) {
      return
    }

    const alpha = typeof sample.a === 'number' ? sample.a : 255
    if (alpha <= 0) {
      return
    }

    const weight = alpha / 255
    redTotal += clampChannel(sample.r) * weight
    greenTotal += clampChannel(sample.g) * weight
    blueTotal += clampChannel(sample.b) * weight
    weightTotal += weight
  })

  if (!weightTotal) {
    if (typeof fallbackLuminance !== 'number') {
      throw new Error('adaptive-color-sampling-failed')
    }

    const fallbackColor = fallbackLuminance < 128 ? '#000000' : '#FFFFFF'
    return {
      color: fallbackColor,
      luminance: fallbackLuminance,
      usedFallback: true
    }
  }

  const red = clampChannel(redTotal / weightTotal)
  const green = clampChannel(greenTotal / weightTotal)
  const blue = clampChannel(blueTotal / weightTotal)

  return {
    color: `#${channelToHex(red)}${channelToHex(green)}${channelToHex(blue)}`,
    luminance: getColorLuminance(red, green, blue),
    usedFallback: false
  }
}

module.exports = {
  FIT_MODE_CONTAIN,
  FIT_MODE_COVER,
  FIT_MODE_SAFE,
  LONG_SCREENSHOT_RATIO_MULTIPLIER,
  ORIENTATION_LANDSCAPE,
  ORIENTATION_PORTRAIT,
  getAdaptiveBackgroundColor,
  getColorLuminance,
  getCompositionLayout,
  getContainRect,
  getCoverPreviewStyle,
  getCoverRect,
  getImageLayout,
  getImagePreviewStyle,
  getFrameBounds,
  getNormalizedImageSize,
  getOrientedCanvasSize,
  getOrientedScreenRect,
  getSafeContentRect,
  getSourceSamplingRects,
  isLongScreenshot,
  rotateRectClockwise,
  rotateRectCounterClockwise
}
