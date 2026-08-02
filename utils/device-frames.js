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
    hasOfficialAssets: true,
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
    .filter((model) => model.canDisplay && model.hasOfficialAssets)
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
        asset: color.asset
      }))
    }))
}

function getDefaultColorByModel() {
  return DEVICE_MODELS.reduce((result, model) => {
    result[model.id] = model.defaultColorId
    return result
  }, {})
}

function getFrameConfig(modelId, colorId) {
  const model = getModelConfig(modelId)
  if (!model || !model.canDisplay || !model.hasOfficialAssets) {
    return null
  }

  const color = model.colors.find((item) => item.id === colorId)
  if (!color || !color.screenRect || !color.screenRadius || !model.frameBounds) {
    return null
  }

  return {
    modelId: model.id,
    colorId,
    canvas: model.canvas,
    asset: color.asset,
    screenBackground: color.screenBackground || '#FFFFFF',
    screenRect: color.screenRect,
    screenRadius: color.screenRadius,
    frameBounds: model.frameBounds,
    obstructionRect: model.obstructionRect,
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

module.exports = {
  getAvailableModels,
  getDefaultColorByModel,
  getFrameConfig,
  getModelConfig,
  getPreviewFrameStyle,
  getPreviewScreenStyle
}
