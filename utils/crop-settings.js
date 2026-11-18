const FULL_CROP_RECT = Object.freeze({
  x: 0,
  y: 0,
  width: 1,
  height: 1
})

const MIN_NORMALIZED_SIZE = 0.02
const FULL_RECT_TOLERANCE = 0.001

function clamp(value, minimum, maximum) {
  return Math.min(maximum, Math.max(minimum, value))
}

function toFiniteNumber(value) {
  const number = Number(value)
  return Number.isFinite(number) ? number : null
}

function stabilizeNormalizedNumber(value) {
  // 避免横竖映射的二进制浮点尾差在“重新打开后确认”时逐次累积。
  return Math.round(value * 1e12) / 1e12
}

function normalizeCropRect(rect) {
  if (!rect || typeof rect !== 'object') {
    return null
  }

  const rawX = toFiniteNumber(rect.x)
  const rawY = toFiniteNumber(rect.y)
  const rawWidth = toFiniteNumber(rect.width)
  const rawHeight = toFiniteNumber(rect.height)
  if (
    rawX === null ||
    rawY === null ||
    rawWidth === null ||
    rawHeight === null ||
    rawWidth <= 0 ||
    rawHeight <= 0
  ) {
    return null
  }

  const x = clamp(stabilizeNormalizedNumber(rawX), 0, 1 - MIN_NORMALIZED_SIZE)
  const y = clamp(stabilizeNormalizedNumber(rawY), 0, 1 - MIN_NORMALIZED_SIZE)
  const width = clamp(stabilizeNormalizedNumber(rawWidth), MIN_NORMALIZED_SIZE, 1 - x)
  const height = clamp(stabilizeNormalizedNumber(rawHeight), MIN_NORMALIZED_SIZE, 1 - y)

  return { x, y, width, height }
}

function isFullCropRect(rect) {
  const normalized = normalizeCropRect(rect)
  if (!normalized) {
    return false
  }

  return (
    Math.abs(normalized.x) <= FULL_RECT_TOLERANCE &&
    Math.abs(normalized.y) <= FULL_RECT_TOLERANCE &&
    Math.abs(normalized.width - 1) <= FULL_RECT_TOLERANCE &&
    Math.abs(normalized.height - 1) <= FULL_RECT_TOLERANCE
  )
}

function createCropSignature(options = {}) {
  return [
    options.modelId || '',
    options.colorId || '',
    options.orientation || 'portrait',
    options.fitMode || 'cover'
  ].join(':')
}

function parseCropSignature(signature) {
  const parts = String(signature || '').split(':')
  if (parts.length !== 4 || !parts[0] || !parts[1] || !parts[3]) {
    return null
  }

  return {
    modelId: parts[0],
    colorId: parts[1],
    orientation: parts[2] === 'landscape' ? 'landscape' : 'portrait',
    fitMode: parts[3]
  }
}

function createCropBaseSignature(signature) {
  const parsed = parseCropSignature(signature)
  return parsed
    ? [parsed.modelId, parsed.colorId, parsed.fitMode].join(':')
    : ''
}

// 裁切范围描述的是当前图片在最终画布中保留的相对区域。机型与颜色只会
// 改变机壳外观和画布像素尺寸，不应让同一张图片已经确认的裁切突然失效；
// 真正会改变截图画面布局的是适配模式，因此它仍是裁切可复用性的边界。
function createCropContentSignature(signature) {
  const parsed = parseCropSignature(signature)
  return parsed ? parsed.fitMode : ''
}

function normalizeSourceRotation(rotation) {
  return rotation === 'clockwise' ? 'clockwise' : 'counterclockwise'
}

// 裁切的持久化基准统一放在竖屏坐标系。横屏展示/导出时按机壳实际的
// 旋转方向从这一基准重新计算，避免每次横竖切换都拿上一轮的浮点结果继续转。
function rotatePortraitRectToLandscape(rect, sourceRotation) {
  const normalized = normalizeCropRect(rect)
  if (!normalized) return null

  if (normalizeSourceRotation(sourceRotation) === 'clockwise') {
    return normalizeCropRect({
      x: 1 - normalized.y - normalized.height,
      y: normalized.x,
      width: normalized.height,
      height: normalized.width
    })
  }

  return normalizeCropRect({
    x: normalized.y,
    y: 1 - normalized.x - normalized.width,
    width: normalized.height,
    height: normalized.width
  })
}

function rotateLandscapeRectToPortrait(rect, sourceRotation) {
  const normalized = normalizeCropRect(rect)
  if (!normalized) return null

  if (normalizeSourceRotation(sourceRotation) === 'clockwise') {
    return normalizeCropRect({
      x: normalized.y,
      y: 1 - normalized.x - normalized.width,
      width: normalized.height,
      height: normalized.width
    })
  }

  return normalizeCropRect({
    x: 1 - normalized.y - normalized.height,
    y: normalized.x,
    width: normalized.height,
    height: normalized.width
  })
}

function createCropSetting(rect, signature, ratioId = 'free', options = {}) {
  const normalizedRect = normalizeCropRect(rect)
  if (!normalizedRect || !signature || isFullCropRect(normalizedRect)) {
    return null
  }

  const signatureInfo = parseCropSignature(signature)
  const sourceRotation = normalizeSourceRotation(options.sourceRotation)
  const canonicalRect = normalizeCropRect(options.canonicalRect) || (
    signatureInfo && signatureInfo.orientation === 'landscape'
      ? rotateLandscapeRectToPortrait(normalizedRect, sourceRotation)
      : normalizedRect
  )

  return {
    rect: normalizedRect,
    signature: String(signature),
    ratioId: ratioId || 'free',
    // 兼容已保存的方向签名：它仍记录裁切当时的输出配置；实际可用性
    // 则以适配模式和 canonicalRect 判断。baseSignature 保留用于追溯
    // 裁切创建时的机型、颜色与适配模式。
    baseSignature: createCropBaseSignature(signature),
    contentSignature: createCropContentSignature(signature),
    canonicalRect,
    referenceOrientation: 'portrait',
    sourceRotation
  }
}

function normalizeCropSetting(setting, options = {}) {
  if (!setting || typeof setting !== 'object') {
    return null
  }

  const rect = normalizeCropRect(setting.rect)
  const signature = setting.signature ? String(setting.signature) : ''
  const signatureInfo = parseCropSignature(signature)
  if (!rect || !signature || isFullCropRect(rect)) {
    return null
  }

  const sourceRotation = normalizeSourceRotation(
    options.sourceRotation || setting.sourceRotation
  )
  const canonicalRect = normalizeCropRect(setting.canonicalRect) || (
    signatureInfo && signatureInfo.orientation === 'landscape'
      ? rotateLandscapeRectToPortrait(rect, sourceRotation)
      : rect
  )
  if (!canonicalRect) return null

  return {
    rect,
    signature,
    ratioId: setting.ratioId || 'free',
    baseSignature: setting.baseSignature || createCropBaseSignature(signature),
    // 旧记录没有 contentSignature 时，从原始签名确定性推导，避免升级后
    // 把用户已经确认的裁切误判为无效。
    contentSignature: setting.contentSignature || createCropContentSignature(signature),
    canonicalRect,
    referenceOrientation: 'portrait',
    sourceRotation
  }
}

function resolveCropSettingRect(setting, signature, options = {}) {
  const normalized = normalizeCropSetting(setting, options)
  const signatureInfo = parseCropSignature(signature)
  if (!normalized || !signatureInfo) {
    return null
  }

  if (normalized.contentSignature !== createCropContentSignature(signature)) {
    return null
  }

  return signatureInfo.orientation === 'landscape'
    ? rotatePortraitRectToLandscape(
        normalized.canonicalRect,
        options.sourceRotation || normalized.sourceRotation
      )
    : Object.assign({}, normalized.canonicalRect)
}

function getCropSettingForSignature(setting, signature, options = {}) {
  const normalized = normalizeCropSetting(setting, options)
  const rect = resolveCropSettingRect(normalized, signature, options)
  if (!normalized || !rect) {
    return null
  }

  return Object.assign({}, normalized, {
    rect,
    signature: String(signature),
    sourceRotation: normalizeSourceRotation(
      options.sourceRotation || normalized.sourceRotation
    )
  })
}

function isCropSettingActive(setting, signature, options = {}) {
  return Boolean(resolveCropSettingRect(setting, signature, options))
}

function resolveCropExportRect(exportRect, setting, signature, options = {}) {
  if (
    !exportRect ||
    !Number.isFinite(exportRect.x) ||
    !Number.isFinite(exportRect.y) ||
    !Number.isFinite(exportRect.width) ||
    !Number.isFinite(exportRect.height) ||
    exportRect.width <= 0 ||
    exportRect.height <= 0
  ) {
    throw new Error('invalid-export-rect')
  }

  const rect = resolveCropSettingRect(setting, signature, options)
  if (!rect) {
    return Object.assign({}, exportRect)
  }

  const left = Math.round(exportRect.x + rect.x * exportRect.width)
  const top = Math.round(exportRect.y + rect.y * exportRect.height)
  const requestedWidth = Math.round(rect.width * exportRect.width)
  const requestedHeight = Math.round(rect.height * exportRect.height)
  const right = Math.min(
    Math.round(exportRect.x + exportRect.width),
    left + Math.max(1, requestedWidth)
  )
  const bottom = Math.min(
    Math.round(exportRect.y + exportRect.height),
    top + Math.max(1, requestedHeight)
  )

  return {
    x: left,
    y: top,
    width: Math.max(1, right - left),
    height: Math.max(1, bottom - top)
  }
}

// 编辑页的机壳 DOM 在旧款横屏时仍以竖版节点旋转呈现。这里把导出坐标中的
// 裁切范围映射回该节点坐标，令预览边界与最终 PNG 的裁切边界保持一致。
function resolvePreviewCropRect(setting, signature, frameConfig) {
  if (!frameConfig) {
    return null
  }

  const rect = resolveCropSettingRect(setting, signature, {
    sourceRotation: frameConfig.sourceRotation
  })
  if (!rect) return null
  const bounds = frameConfig.frameBounds || frameConfig.canvas
  if (!bounds || !bounds.width || !bounds.height) {
    return null
  }

  if (!frameConfig.orientationNative && frameConfig.orientation === 'landscape') {
    if (frameConfig.sourceRotation === 'counterclockwise') {
      return {
        x: 1 - rect.y - rect.height,
        y: rect.x,
        width: rect.height,
        height: rect.width
      }
    }
    return {
      x: rect.y,
      y: 1 - rect.x - rect.width,
      width: rect.height,
      height: rect.width
    }
  }

  return rect
}

function getPreviewCropStyle(setting, signature, frameConfig) {
  const rect = resolvePreviewCropRect(setting, signature, frameConfig)
  if (!rect) {
    return ''
  }

  const toPercent = (value) => `${(Math.max(0, Math.min(1, value)) * 100).toFixed(4)}%`
  return `clip-path: inset(${toPercent(rect.y)} ${toPercent(1 - rect.x - rect.width)} ${toPercent(1 - rect.y - rect.height)} ${toPercent(rect.x)})`
}

module.exports = {
  FULL_CROP_RECT,
  createCropSetting,
  createCropBaseSignature,
  createCropContentSignature,
  createCropSignature,
  getCropSettingForSignature,
  isCropSettingActive,
  getPreviewCropStyle,
  isFullCropRect,
  normalizeCropRect,
  normalizeCropSetting,
  parseCropSignature,
  resolvePreviewCropRect,
  resolveCropSettingRect,
  resolveCropExportRect
}
