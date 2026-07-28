const IPHONE_17_PRO = {
  id: 'iphone-17-pro',
  canvas: {
    width: 853,
    height: 1844
  },
  frameBounds: {
    x: 71,
    y: 156,
    width: 711,
    height: 1501
  },
  obstructionRect: {
    x: 333,
    y: 213,
    width: 188,
    height: 58
  },
  safeGap: 12,
  colors: {
    silver: {
      asset: '/assets/device-frames/v1.0/transparent/iphone-17-pro-silver.png',
      screenBackground: '#FFFFFF',
      screenRect: {
        x: 118,
        y: 198,
        width: 618,
        height: 1418
      },
      screenRadius: 32
    },
    blue: {
      asset: '/assets/device-frames/v1.0/transparent/iphone-17-pro-blue.png',
      screenBackground: '#FFFFFF',
      screenRect: {
        x: 118,
        y: 197,
        width: 618,
        height: 1416
      },
      screenRadius: 33
    },
    orange: {
      asset: '/assets/device-frames/v1.0/transparent/iphone-17-pro-orange.png',
      screenBackground: '#FFFFFF',
      screenRect: {
        x: 118,
        y: 197,
        width: 617,
        height: 1415
      },
      screenRadius: 33
    }
  }
}

function getFrameConfig(modelId, colorId) {
  if (modelId !== IPHONE_17_PRO.id) {
    return null
  }

  const color = IPHONE_17_PRO.colors[colorId]
  if (!color) {
    return null
  }

  return {
    modelId: IPHONE_17_PRO.id,
    colorId,
    canvas: IPHONE_17_PRO.canvas,
    asset: color.asset,
    screenBackground: color.screenBackground,
    screenRect: color.screenRect,
    screenRadius: color.screenRadius,
    frameBounds: IPHONE_17_PRO.frameBounds,
    obstructionRect: IPHONE_17_PRO.obstructionRect,
    safeGap: IPHONE_17_PRO.safeGap
  }
}

function getPreviewScreenStyle(frameConfig) {
  if (!frameConfig) {
    return ''
  }

  const {
    frameBounds,
    screenRect,
    screenRadius
  } = frameConfig
  const bounds = frameBounds || {
    x: 0,
    y: 0,
    width: frameConfig.canvas.width,
    height: frameConfig.canvas.height
  }
  const toPercent = (value, total) => `${((value / total) * 100).toFixed(4)}%`

  return [
    `left: ${toPercent(screenRect.x - bounds.x, bounds.width)}`,
    `top: ${toPercent(screenRect.y - bounds.y, bounds.height)}`,
    `width: ${toPercent(screenRect.width, bounds.width)}`,
    `height: ${toPercent(screenRect.height, bounds.height)}`,
    `border-radius: ${toPercent(screenRadius, screenRect.width)} / ${toPercent(screenRadius, screenRect.height)}`
  ].join('; ')
}

function getPreviewFrameStyle(frameConfig) {
  if (!frameConfig) {
    return ''
  }

  const { canvas } = frameConfig
  const bounds = frameConfig.frameBounds || {
    x: 0,
    y: 0,
    width: canvas.width,
    height: canvas.height
  }
  const toPercent = (value, total) => `${((value / total) * 100).toFixed(4)}%`

  return [
    `left: ${toPercent(-bounds.x, bounds.width)}`,
    `top: ${toPercent(-bounds.y, bounds.height)}`,
    `width: ${toPercent(canvas.width, bounds.width)}`,
    `height: ${toPercent(canvas.height, bounds.height)}`
  ].join('; ')
}

module.exports = {
  getFrameConfig,
  getPreviewFrameStyle,
  getPreviewScreenStyle
}
