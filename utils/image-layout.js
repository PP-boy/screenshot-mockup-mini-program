const LONG_SCREENSHOT_RATIO_MULTIPLIER = 1.35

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

function isLongScreenshot(sourceWidth, sourceHeight, targetRect) {
  validateLayoutInput(sourceWidth, sourceHeight, targetRect)

  const sourceRatio = sourceHeight / sourceWidth
  const targetRatio = targetRect.height / targetRect.width
  return sourceRatio > targetRatio * LONG_SCREENSHOT_RATIO_MULTIPLIER
}

function getCoverRect(sourceWidth, sourceHeight, targetRect, options = {}) {
  validateLayoutInput(sourceWidth, sourceHeight, targetRect)

  const longScreenshot = isLongScreenshot(
    sourceWidth,
    sourceHeight,
    targetRect
  )
  const verticalAlignment = options.verticalAlignment || (
    longScreenshot ? 'top' : 'center'
  )
  const scale = Math.max(
    targetRect.width / sourceWidth,
    targetRect.height / sourceHeight
  )
  const drawWidth = sourceWidth * scale
  const drawHeight = sourceHeight * scale
  const drawX = targetRect.x + (targetRect.width - drawWidth) / 2
  const drawY = verticalAlignment === 'top'
    ? targetRect.y
    : targetRect.y + (targetRect.height - drawHeight) / 2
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
    isLongScreenshot: longScreenshot,
    verticalAlignment
  }
}

function getCoverPreviewStyle(coverRect, targetRect) {
  if (!coverRect || !targetRect || !targetRect.width || !targetRect.height) {
    return ''
  }

  const toPercent = (value, total) => `${((value / total) * 100).toFixed(4)}%`

  return [
    `left: ${toPercent(coverRect.drawX - targetRect.x, targetRect.width)}`,
    `top: ${toPercent(coverRect.drawY - targetRect.y, targetRect.height)}`,
    `width: ${toPercent(coverRect.drawWidth, targetRect.width)}`,
    `height: ${toPercent(coverRect.drawHeight, targetRect.height)}`
  ].join('; ')
}

module.exports = {
  LONG_SCREENSHOT_RATIO_MULTIPLIER,
  getCoverPreviewStyle,
  getCoverRect,
  isLongScreenshot
}
