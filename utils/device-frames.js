const STANDARD_LAYOUTS = {
  portrait: {
    exportWidth: 711,
    exportHeight: 1501,
    strategy: 'native'
  },
  landscape: {
    exportWidth: 1501,
    exportHeight: 711,
    strategy: 'rotate-canvas-90deg'
  }
}

const DEVICE_MODELS = [
  {
    id: 'iphone-17-pro',
    name: 'iPhone 17 Pro',
    shortName: 'iPhone 17 Pro',
    category: 'iPhone',
    recommended: true,
    defaultColorId: 'silver',
    topOpeningType: 'dynamic-island',
    hasOfficialAssets: false,
    assetsReady: true,
    canDisplay: true,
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
    layouts: STANDARD_LAYOUTS,
    colors: [
      {
        id: 'silver',
        name: '银色',
        value: '#D9D9D5',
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
      {
        id: 'blue',
        name: '深蓝',
        value: '#183B68',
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
      {
        id: 'orange',
        name: '宇宙橙',
        value: '#D97828',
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
    ]
  },
  require('./iphone17-model'),
  {
    id: 'iphone-16',
    name: 'iPhone 16',
    shortName: 'iPhone 16',
    category: 'iPhone',
    recommended: false,
    defaultColorId: 'black',
    topOpeningType: 'dynamic-island',
    hasOfficialAssets: false,
    canDisplay: false,
    canvas: { width: 853, height: 1844 },
    frameBounds: null,
    obstructionRect: null,
    safeGap: null,
    layouts: STANDARD_LAYOUTS,
    colors: [
      {
        id: 'black',
        name: '黑色',
        value: null,
        asset: '/assets/device-frames/v1.0/transparent/iphone-16-black.png',
        screenRect: null,
        screenRadius: null
      },
      {
        id: 'white',
        name: '白色',
        value: null,
        asset: '/assets/device-frames/v1.0/transparent/iphone-16-white.png',
        screenRect: null,
        screenRadius: null
      },
      {
        id: 'ultramarine',
        name: '深群青色',
        value: null,
        asset: '/assets/device-frames/v1.0/transparent/iphone-16-ultramarine.png',
        screenRect: null,
        screenRadius: null
      }
    ]
  },
  {
    id: 'iphone-13',
    name: 'iPhone 13',
    shortName: 'iPhone 13',
    category: 'iPhone',
    recommended: false,
    defaultColorId: 'midnight',
    topOpeningType: 'notch',
    hasOfficialAssets: false,
    canDisplay: false,
    canvas: { width: 853, height: 1844 },
    frameBounds: null,
    obstructionRect: null,
    safeGap: null,
    layouts: STANDARD_LAYOUTS,
    colors: [
      {
        id: 'midnight',
        name: '午夜色',
        value: null,
        asset: '/assets/device-frames/v1.0/transparent/iphone-13-midnight.png',
        screenRect: null,
        screenRadius: null
      },
      {
        id: 'starlight',
        name: '星光色',
        value: null,
        asset: '/assets/device-frames/v1.0/transparent/iphone-13-starlight.png',
        screenRect: null,
        screenRadius: null
      },
      {
        id: 'pink',
        name: '粉色',
        value: null,
        asset: '/assets/device-frames/v1.0/transparent/iphone-13-pink.png',
        screenRect: null,
        screenRadius: null
      }
    ]
  }
]

function getModelConfig(modelId) {
  return DEVICE_MODELS.find((model) => model.id === modelId) || null
}

function getAvailableModels() {
  return DEVICE_MODELS
    .filter((model) => model.canDisplay && model.assetsReady)
    .map((model) => ({
      id: model.id,
      name: model.name,
      shortName: model.shortName,
      category: model.category,
      recommended: model.recommended,
      defaultColorId: model.defaultColorId,
      topOpeningType: model.topOpeningType,
      colors: model.colors.map((color) => ({
        id: color.id,
        name: color.name,
        value: color.value,
        asset: color.asset,
        assets: color.assets || null
      }))
    }))
}

function getDefaultColorByModel() {
  return DEVICE_MODELS.reduce((result, model) => {
    result[model.id] = model.defaultColorId
    return result
  }, {})
}

const { resolveFrameResourcePath } = require('./frame-resource-paths')

function getFrameConfig(modelId, colorId, orientation = 'portrait') {
  const model = getModelConfig(modelId)
  if (!model || !model.canDisplay || !model.assetsReady) {
    return null
  }

  const color = model.colors.find((item) => item.id === colorId)
  const normalizedOrientation = orientation === 'landscape'
    ? 'landscape'
    : 'portrait'
  const orientationConfig = model.usesNativeOrientationAssets && model.orientations
    ? model.orientations[normalizedOrientation]
    : null
  const canvas = orientationConfig ? orientationConfig.canvas : model.canvas
  const screenRect = orientationConfig ? orientationConfig.screenRect : color && color.screenRect
  const screenRadius = orientationConfig
    ? orientationConfig.previewScreenRadius
    : color && color.screenRadius
  const frameBounds = orientationConfig ? orientationConfig.frameBounds : model.frameBounds
  const asset = orientationConfig && color && color.assets
    ? color.assets[normalizedOrientation]
    : color && color.asset
  if (!color || !asset || !screenRect || (!screenRadius && !(orientationConfig && orientationConfig.screenMask)) || !frameBounds) {
    return null
  }

  return {
    modelId: model.id,
    colorId,
    orientation: normalizedOrientation,
    orientationNative: Boolean(orientationConfig),
    canvas,
    asset: resolveFrameResourcePath(asset),
    screenMask: resolveFrameResourcePath(orientationConfig && color && color.screenMasks
      ? color.screenMasks[normalizedOrientation]
      : (orientationConfig ? orientationConfig.screenMask : null)),
    screenBackground: color.screenBackground || '#FFFFFF',
    screenRect,
    screenRadius,
    frameBounds,
    obstructionRect: orientationConfig
      ? orientationConfig.obstructionRect
      : model.obstructionRect,
    // 所有横屏样机统一以灵动岛在左侧的逆时针方向呈现：官方 iPhone 17
    // 横屏素材原生如此，旧 17 Pro 机壳也按同一方向旋转，避免切换机型时
    // 截图内容被翻转 180 度。
    sourceRotation: orientationConfig
      ? orientationConfig.sourceRotation
      : 'counterclockwise',
    longScreenshotRect: model.orientations
      ? model.orientations.portrait.screenRect
      : screenRect,
    topOpeningType: model.topOpeningType,
    safeGap: model.safeGap,
    layouts: model.layouts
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

function getPreviewDeviceStyle(frameConfig) {
  if (!frameConfig) return ''
  const bounds = frameConfig.frameBounds || frameConfig.canvas
  return `aspect-ratio: ${bounds.width} / ${bounds.height}`
}

module.exports = {
  getAvailableModels,
  getDefaultColorByModel,
  getFrameConfig,
  getModelConfig,
  getPreviewFrameStyle,
  getPreviewDeviceStyle,
  getPreviewScreenStyle
}
