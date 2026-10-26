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

  const x = clamp(rawX, 0, 1 - MIN_NORMALIZED_SIZE)
  const y = clamp(rawY, 0, 1 - MIN_NORMALIZED_SIZE)
  const width = clamp(rawWidth, MIN_NORMALIZED_SIZE, 1 - x)
  const height = clamp(rawHeight, MIN_NORMALIZED_SIZE, 1 - y)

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

function createCropSetting(rect, signature, ratioId = 'free') {
  const normalizedRect = normalizeCropRect(rect)
  if (!normalizedRect || !signature || isFullCropRect(normalizedRect)) {
    return null
  }

  return {
    rect: normalizedRect,
    signature: String(signature),
    ratioId: ratioId || 'free'
  }
}

function normalizeCropSetting(setting) {
  if (!setting || typeof setting !== 'object') {
    return null
  }

  return createCropSetting(
    setting.rect,
    setting.signature,
    setting.ratioId
  )
}

function isCropSettingActive(setting, signature) {
  const normalized = normalizeCropSetting(setting)
  return Boolean(normalized && normalized.signature === signature)
}

function resolveCropExportRect(exportRect, setting, signature) {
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

  const normalized = normalizeCropSetting(setting)
  if (!normalized || normalized.signature !== signature) {
    return Object.assign({}, exportRect)
  }

  const left = Math.round(exportRect.x + normalized.rect.x * exportRect.width)
  const top = Math.round(exportRect.y + normalized.rect.y * exportRect.height)
  const requestedWidth = Math.round(normalized.rect.width * exportRect.width)
  const requestedHeight = Math.round(normalized.rect.height * exportRect.height)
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

module.exports = {
  FULL_CROP_RECT,
  createCropSetting,
  createCropSignature,
  isCropSettingActive,
  isFullCropRect,
  normalizeCropRect,
  normalizeCropSetting,
  resolveCropExportRect
}
