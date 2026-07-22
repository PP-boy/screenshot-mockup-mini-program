const { getCoverRect } = require('./image-layout')

function calculateAspectCoverRect(sourceWidth, sourceHeight, targetRect) {
  const coverRect = getCoverRect(sourceWidth, sourceHeight, targetRect)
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

async function composeTransparentPng(options) {
  const {
    canvas,
    screenshotPath,
    frameConfig
  } = options

  if (!canvas || !screenshotPath || !frameConfig) {
    throw new Error('invalid-compose-options')
  }

  const {
    canvas: canvasSize,
    asset,
    screenRect,
    screenRadius
  } = frameConfig

  canvas.width = canvasSize.width
  canvas.height = canvasSize.height

  const context = canvas.getContext('2d')
  const [screenshot, frame] = await Promise.all([
    loadCanvasImage(canvas, screenshotPath),
    loadCanvasImage(canvas, asset)
  ])

  context.clearRect(0, 0, canvas.width, canvas.height)
  context.save()
  createRoundedRectPath(context, screenRect, screenRadius)
  context.clip()

  const coverRect = getCoverRect(
    screenshot.width,
    screenshot.height,
    screenRect
  )
  context.drawImage(
    screenshot,
    coverRect.drawX,
    coverRect.drawY,
    coverRect.drawWidth,
    coverRect.drawHeight
  )
  context.restore()

  context.drawImage(frame, 0, 0, canvas.width, canvas.height)

  return {
    width: canvas.width,
    height: canvas.height,
    drawRect: {
      x: coverRect.drawX,
      y: coverRect.drawY,
      width: coverRect.drawWidth,
      height: coverRect.drawHeight
    },
    crop: coverRect.crop,
    isLongScreenshot: coverRect.isLongScreenshot,
    verticalAlignment: coverRect.verticalAlignment
  }
}

module.exports = {
  calculateAspectCoverRect,
  composeTransparentPng
}
