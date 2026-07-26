const IPHONE_17_PRO = {
  id: 'iphone-17-pro',
  canvas: {
    width: 853,
    height: 1844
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
    obstructionRect: IPHONE_17_PRO.obstructionRect,
    safeGap: IPHONE_17_PRO.safeGap
  }
}

function getPreviewScreenStyle(frameConfig) {
  if (!frameConfig) {
    return ''
  }

  const { canvas, screenRect, screenRadius } = frameConfig
  const toPercent = (value, total) => `${((value / total) * 100).toFixed(4)}%`

  return [
    `left: ${toPercent(screenRect.x, canvas.width)}`,
    `top: ${toPercent(screenRect.y, canvas.height)}`,
    `width: ${toPercent(screenRect.width, canvas.width)}`,
    `height: ${toPercent(screenRect.height, canvas.height)}`,
    `border-radius: ${toPercent(screenRadius, screenRect.width)} / ${toPercent(screenRadius, screenRect.height)}`
  ].join('; ')
}

module.exports = {
  getFrameConfig,
  getPreviewScreenStyle
}
