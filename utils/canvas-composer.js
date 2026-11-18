const {
  FIT_MODE_CONTAIN,
  FIT_MODE_COVER,
  FIT_MODE_SAFE,
  ORIENTATION_LANDSCAPE,
  getAdaptiveBackgroundColor,
  getColorLuminance,
  getCompositionLayout,
  getImageLayout,
  getSourceSamplingRects
} = require('./image-layout')

function calculateAspectCoverRect(sourceWidth, sourceHeight, targetRect) {
  const coverRect = getImageLayout(
    sourceWidth,
    sourceHeight,
    targetRect,
    FIT_MODE_COVER
  )
  return {
    x: coverRect.drawX,
    y: coverRect.drawY,
    width: coverRect.drawWidth,
    height: coverRect.drawHeight
  }
}

function createRoundedRectPath(context, rect, radius) {
  const safeRadius = Math.max(
    0,
    Math.min(radius || 0, rect.width / 2, rect.height / 2)
  )
  const right = rect.x + rect.width
  const bottom = rect.y + rect.height

  context.beginPath()
  context.moveTo(rect.x + safeRadius, rect.y)
  context.lineTo(right - safeRadius, rect.y)
  context.arcTo(right, rect.y, right, rect.y + safeRadius, safeRadius)
  context.lineTo(right, bottom - safeRadius)
  context.arcTo(right, bottom, right - safeRadius, bottom, safeRadius)
  context.lineTo(rect.x + safeRadius, bottom)
  context.arcTo(rect.x, bottom, rect.x, bottom - safeRadius, safeRadius)
  context.lineTo(rect.x, rect.y + safeRadius)
  context.arcTo(rect.x, rect.y, rect.x + safeRadius, rect.y, safeRadius)
  context.closePath()
}

function loadCanvasImage(canvas, source) {
  return new Promise((resolve, reject) => {
    const image = canvas.createImage()
    image.onload = () => resolve(image)
    image.onerror = () => reject(new Error('image-load-failed'))
    image.src = source
  })
}

function resetContextTransform(context) {
  if (context && typeof context.setTransform === 'function') {
    context.setTransform(1, 0, 0, 1, 0, 0)
  }
}

function readPixelSamples(imageData) {
  const samples = []
  const data = imageData && imageData.data ? imageData.data : []

  for (let index = 0; index + 3 < data.length; index += 4) {
    samples.push({
      r: data[index],
      g: data[index + 1],
      b: data[index + 2],
      a: data[index + 3]
    })
  }

  return samples
}

function sampleWholeImageLuminance(context, image) {
  context.clearRect(0, 0, 1, 1)
  context.drawImage(
    image,
    0,
    0,
    image.width,
    image.height,
    0,
    0,
    1,
    1
  )
  const imageData = context.getImageData(0, 0, 1, 1)
  const sample = readPixelSamples(imageData)[0]
  context.clearRect(0, 0, 1, 1)

  if (!sample || sample.a <= 0) {
    throw new Error('adaptive-color-sampling-failed')
  }

  return getColorLuminance(sample.r, sample.g, sample.b)
}

function sampleAdaptiveBackgroundColor(context, image, samplingMode = 'edges') {
  if (
    !context ||
    !image ||
    !image.width ||
    !image.height ||
    typeof context.getImageData !== 'function'
  ) {
    throw new Error('adaptive-color-sampling-failed')
  }

  resetContextTransform(context)
  const samplingRects = getSourceSamplingRects(
    image.width,
    image.height,
    samplingMode
  )
  context.clearRect(0, 0, samplingRects.length, 2)

  samplingRects.forEach((rect, index) => {
    context.drawImage(
      image,
      rect.x,
      rect.y,
      rect.width,
      rect.height,
      index,
      0,
      1,
      1
    )
  })

  let samples = []
  try {
    samples = readPixelSamples(
      context.getImageData(0, 0, samplingRects.length, 1)
    )
  } catch (error) {
    context.clearRect(0, 0, samplingRects.length, 2)
    throw new Error('adaptive-color-sampling-failed')
  }

  context.clearRect(0, 0, samplingRects.length, 2)
  const hasVisibleSample = samples.some((sample) => sample.a > 0)
  if (hasVisibleSample) {
    return getAdaptiveBackgroundColor(samples)
  }

  try {
    const fallbackLuminance = sampleWholeImageLuminance(context, image)
    return getAdaptiveBackgroundColor([], fallbackLuminance)
  } catch (error) {
    throw new Error('adaptive-color-sampling-failed')
  }
}

async function resolveAdaptiveBackgroundColor(
  canvas,
  screenshotPath,
  samplingMode = 'edges'
) {
  if (!canvas || !screenshotPath) {
    throw new Error('invalid-sampling-options')
  }

  const minimumWidth = samplingMode === 'top' ? 3 : 8
  if (canvas.width < minimumWidth) {
    canvas.width = minimumWidth
  }
  if (canvas.height < 2) {
    canvas.height = 2
  }

  const screenshot = await loadCanvasImage(canvas, screenshotPath)
  const context = canvas.getContext('2d')
  const result = sampleAdaptiveBackgroundColor(
    context,
    screenshot,
    samplingMode
  )
  resetContextTransform(context)
  context.clearRect(0, 0, canvas.width, canvas.height)
  return result
}

function validateCoverLayout(layout, targetRect) {
  const tolerance = 0.01
  const right = layout.drawX + layout.drawWidth
  const bottom = layout.drawY + layout.drawHeight
  const targetRight = targetRect.x + targetRect.width
  const targetBottom = targetRect.y + targetRect.height
  const fillsTarget = (
    layout.drawWidth + tolerance >= targetRect.width &&
    layout.drawHeight + tolerance >= targetRect.height &&
    layout.drawX <= targetRect.x + tolerance &&
    layout.drawY <= targetRect.y + tolerance &&
    right + tolerance >= targetRight &&
    bottom + tolerance >= targetBottom
  )

  if (!fillsTarget) {
    throw new Error('cover-layout-gap')
  }
}

function drawExifNormalizedImage(
  context,
  image,
  width,
  height,
  exifOrientation
) {
  const orientation = exifOrientation || 'up'
  if (orientation === 'right') {
    context.transform(0, 1, -1, 0, width, 0)
    context.drawImage(image, 0, 0, height, width)
  } else if (orientation === 'left') {
    context.transform(0, -1, 1, 0, 0, height)
    context.drawImage(image, 0, 0, height, width)
  } else if (orientation === 'right-mirrored') {
    context.transform(0, -1, -1, 0, width, height)
    context.drawImage(image, 0, 0, height, width)
  } else if (orientation === 'left-mirrored') {
    context.transform(0, 1, 1, 0, 0, 0)
    context.drawImage(image, 0, 0, height, width)
  } else {
    context.drawImage(image, 0, 0, width, height)
  }
}

function drawOrientedImage(
  context,
  image,
  drawRect,
  rotation,
  exifOrientation = 'up'
) {
  const normalizedRotation = rotation === true
    ? 'clockwise'
    : (rotation || 'none')
  context.save()
  try {
    context.translate(drawRect.x, drawRect.y)
    if (normalizedRotation === 'clockwise') {
      context.translate(drawRect.width, 0)
      context.rotate(Math.PI / 2)
      drawExifNormalizedImage(
        context,
        image,
        drawRect.height,
        drawRect.width,
        exifOrientation
      )
      return
    }
    if (normalizedRotation === 'counterclockwise') {
      context.translate(0, drawRect.height)
      context.rotate(-Math.PI / 2)
      drawExifNormalizedImage(
        context,
        image,
        drawRect.height,
        drawRect.width,
        exifOrientation
      )
      return
    }

    drawExifNormalizedImage(
      context,
      image,
      drawRect.width,
      drawRect.height,
      exifOrientation
    )
  } finally {
    context.restore()
  }
}

function resolveDrawableExifOrientation(image, options) {
  const orientation = options.sourceExifOrientation || 'up'
  const swapsDimensions = (
    orientation === 'left' ||
    orientation === 'right' ||
    orientation === 'left-mirrored' ||
    orientation === 'right-mirrored'
  )
  if (!swapsDimensions) {
    return 'up'
  }

  const rawWidth = options.sourceRawWidth
  const rawHeight = options.sourceRawHeight
  const normalizedWidth = options.sourceWidth
  const normalizedHeight = options.sourceHeight
  if (
    !rawWidth ||
    !rawHeight ||
    !normalizedWidth ||
    !normalizedHeight ||
    (rawWidth === normalizedWidth && rawHeight === normalizedHeight)
  ) {
    return 'up'
  }

  const canvasImageIsRaw = (
    image.width === rawWidth &&
    image.height === rawHeight
  )
  const canvasImageIsNormalized = (
    image.width === normalizedWidth &&
    image.height === normalizedHeight
  )
  if (canvasImageIsRaw && !canvasImageIsNormalized) {
    return orientation
  }

  return 'up'
}

function drawOrientedFrame(
  context,
  frame,
  portraitCanvas,
  outputCanvas,
  orientation,
  orientationNative = false,
  landscapeRotation = 'clockwise'
) {
  if (orientationNative || orientation !== ORIENTATION_LANDSCAPE) {
    context.drawImage(
      frame,
      0,
      0,
      portraitCanvas.width,
      portraitCanvas.height
    )
    return
  }

  context.save()
  try {
    if (landscapeRotation === 'counterclockwise') {
      context.translate(0, outputCanvas.height)
      context.rotate(-Math.PI / 2)
    } else {
      context.translate(outputCanvas.width, 0)
      context.rotate(Math.PI / 2)
    }
    context.drawImage(
      frame,
      0,
      0,
      portraitCanvas.width,
      portraitCanvas.height
    )
  } finally {
    context.restore()
  }
}

function drawComposition(options) {
  const {
    context,
    screenshot,
    frame,
    frameConfig,
    compositionLayout,
    backgroundColor,
    drawableExifOrientation,
    screenMask
  } = options
  const {
    canvas,
    portraitCanvas,
    screenRect,
    imageLayout,
    orientation,
    fitMode
  } = compositionLayout

  if (fitMode === FIT_MODE_COVER) {
    validateCoverLayout(imageLayout, screenRect)
  }

  if (!backgroundColor) {
    throw new Error('adaptive-color-sampling-failed')
  }

  const drawScreenContent = () => {
    context.globalAlpha = 1
    context.globalCompositeOperation = 'source-over'
    context.fillStyle = backgroundColor
    context.fillRect(
      screenRect.x,
      screenRect.y,
      screenRect.width,
      screenRect.height
    )

    context.globalAlpha = 1
    context.globalCompositeOperation = 'source-over'
    drawOrientedImage(
      context,
      screenshot,
      compositionLayout.drawRect,
      compositionLayout.source.rotation || compositionLayout.source.rotatedClockwise,
      drawableExifOrientation
    )
  }

  context.save()
  try {
    if (screenMask) {
      context.beginPath()
      context.rect(screenRect.x, screenRect.y, screenRect.width, screenRect.height)
      context.clip()
    } else {
      createRoundedRectPath(context, screenRect, frameConfig.screenRadius)
      context.clip()
    }
    drawScreenContent()
  } finally {
    context.restore()
  }

  if (screenMask) {
    context.save()
    try {
      context.globalAlpha = 1
      context.globalCompositeOperation = 'destination-in'
      context.drawImage(screenMask, 0, 0, canvas.width, canvas.height)
    } finally {
      context.restore()
    }
  }

  context.globalAlpha = 1
  context.globalCompositeOperation = 'source-over'
  drawOrientedFrame(
    context,
    frame,
    portraitCanvas,
    canvas,
    orientation,
    frameConfig.orientationNative,
    frameConfig.sourceRotation
  )
}

async function composeTransparentPng(options) {
  const {
    canvas,
    screenshotPath,
    frameConfig
  } = options
  const fitMode = options.fitMode || FIT_MODE_COVER

  if (!canvas || !screenshotPath || !frameConfig) {
    throw new Error('invalid-compose-options')
  }
  if (
    fitMode !== FIT_MODE_COVER &&
    fitMode !== FIT_MODE_CONTAIN &&
    fitMode !== FIT_MODE_SAFE
  ) {
    throw new Error('invalid-fit-mode')
  }

  const orientation = options.orientation
  const compositionLayout = getCompositionLayout({
    sourceWidth: options.sourceWidth || 1,
    sourceHeight: options.sourceHeight || 1,
    frameConfig,
    orientation,
    fitMode
  })
  canvas.width = compositionLayout.canvas.width
  canvas.height = compositionLayout.canvas.height

  const context = canvas.getContext('2d')
  const [screenshot, frame, screenMask] = await Promise.all([
    loadCanvasImage(canvas, screenshotPath),
    loadCanvasImage(canvas, frameConfig.asset),
    frameConfig.screenMask
      ? loadCanvasImage(canvas, frameConfig.screenMask)
      : Promise.resolve(null)
  ])
  const finalLayout = getCompositionLayout({
    sourceWidth: options.sourceWidth || screenshot.width,
    sourceHeight: options.sourceHeight || screenshot.height,
    frameConfig,
    orientation,
    fitMode
  })
  const drawableExifOrientation = resolveDrawableExifOrientation(
    screenshot,
    options
  )
  let backgroundResult = null

  if (options.adaptiveBackgroundColor) {
    backgroundResult = {
      color: options.adaptiveBackgroundColor,
      luminance: null,
      usedFallback: false
    }
  } else {
    backgroundResult = sampleAdaptiveBackgroundColor(
      context,
      screenshot,
      finalLayout.backgroundSampling
    )
  }

  resetContextTransform(context)
  context.clearRect(0, 0, canvas.width, canvas.height)
  drawComposition({
    context,
    screenshot,
    frame,
    frameConfig,
    compositionLayout: finalLayout,
    backgroundColor: backgroundResult ? backgroundResult.color : null,
    drawableExifOrientation,
    screenMask
  })

  return {
    width: finalLayout.exportRect.width,
    height: finalLayout.exportRect.height,
    canvasWidth: canvas.width,
    canvasHeight: canvas.height,
    exportRect: finalLayout.exportRect,
    orientation: finalLayout.orientation,
    fitMode: finalLayout.fitMode,
    screenRect: finalLayout.screenRect,
    portraitScreenRect: finalLayout.portraitScreenRect,
    obstructionRect: finalLayout.obstructionRect,
    frameBounds: finalLayout.frameBounds,
    contentRect: finalLayout.contentRect,
    drawRect: finalLayout.drawRect,
    previewDrawRect: finalLayout.previewDrawRect,
    crop: finalLayout.imageLayout.crop,
    remaining: finalLayout.imageLayout.remaining,
    backgroundColor: backgroundResult ? backgroundResult.color : null,
    drawableExifOrientation,
    isLongScreenshot: finalLayout.isLongScreenshot,
    verticalAlignment: finalLayout.imageLayout.verticalAlignment,
    horizontalAlignment: finalLayout.imageLayout.horizontalAlignment
  }
}

module.exports = {
  calculateAspectCoverRect,
  composeTransparentPng,
  drawOrientedFrame,
  drawOrientedImage,
  resolveDrawableExifOrientation,
  resolveAdaptiveBackgroundColor,
  sampleAdaptiveBackgroundColor,
  validateCoverLayout
}
