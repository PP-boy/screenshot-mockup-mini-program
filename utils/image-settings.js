const ORIENTATION_PORTRAIT = 'portrait'
const ORIENTATION_LANDSCAPE = 'landscape'
const FIT_MODE_COVER = 'cover'
const FIT_MODE_CONTAIN = 'contain'
const FIT_MODE_SAFE = 'safe'

let imageSequence = 0

function createImageId() {
  imageSequence += 1
  return `image-${Date.now().toString(36)}-${imageSequence.toString(36)}`
}

function isValidOrientation(orientation) {
  return (
    orientation === ORIENTATION_PORTRAIT ||
    orientation === ORIENTATION_LANDSCAPE
  )
}

function isValidFitMode(fitMode) {
  return (
    fitMode === FIT_MODE_COVER ||
    fitMode === FIT_MODE_CONTAIN ||
    fitMode === FIT_MODE_SAFE
  )
}

function resolveDefaultOrientation(width, height) {
  return width > height
    ? ORIENTATION_LANDSCAPE
    : ORIENTATION_PORTRAIT
}

function createImageRecord(file) {
  return {
    id: createImageId(),
    tempFilePath: file.tempFilePath,
    size: file.size || 0,
    width: file.width || 0,
    height: file.height || 0,
    fileType: file.fileType || 'image',
    orientation: null,
    fitMode: FIT_MODE_COVER,
    imageInfoResolved: false,
    // 选图后立即可在本地预览；导出仍必须等到后台检测把此状态改为 pass。
    contentSafetyStatus: 'pending'
  }
}

function normalizeImageRecord(image) {
  const normalized = Object.assign({}, image)
  if (!normalized.id) {
    normalized.id = createImageId()
  }

  if (!isValidOrientation(normalized.orientation)) {
    normalized.orientation = normalized.imageInfoResolved
      ? resolveDefaultOrientation(normalized.width, normalized.height)
      : null
  }

  if (!isValidFitMode(normalized.fitMode)) {
    normalized.fitMode = FIT_MODE_COVER
  }

  return normalized
}

function normalizeImageList(images) {
  return (images || []).map(normalizeImageRecord)
}

function updateImageAtIndex(images, index, patch) {
  if (!Array.isArray(images) || index < 0 || index >= images.length) {
    return Array.isArray(images) ? images.slice() : []
  }

  const nextImages = images.slice()
  nextImages[index] = normalizeImageRecord(Object.assign({}, nextImages[index], patch))
  return nextImages
}

function replaceImageById(images, image) {
  if (!Array.isArray(images) || !image || !image.id) {
    return Array.isArray(images) ? images.slice() : []
  }

  const index = images.findIndex((item) => item && item.id === image.id)
  if (index === -1) {
    return images.slice()
  }

  const nextImages = images.slice()
  nextImages[index] = normalizeImageRecord(image)
  return nextImages
}

function mergeResolvedImageRecord(latestImage, resolvedImage) {
  if (!latestImage || !resolvedImage || latestImage.id !== resolvedImage.id) {
    return normalizeImageRecord(resolvedImage || latestImage || {})
  }

  return normalizeImageRecord(Object.assign({}, latestImage, resolvedImage, {
    id: latestImage.id,
    orientation: isValidOrientation(latestImage.orientation)
      ? latestImage.orientation
      : resolvedImage.orientation,
    fitMode: isValidFitMode(latestImage.fitMode)
      ? latestImage.fitMode
      : resolvedImage.fitMode
  }))
}

function applyOrientationToAll(images, orientation) {
  if (!isValidOrientation(orientation)) {
    return Array.isArray(images) ? images.slice() : []
  }

  return (images || []).map((image) => normalizeImageRecord(Object.assign({}, image, {
    orientation
  })))
}

function getImageExportSettings(image) {
  const normalized = normalizeImageRecord(image || {})
  return {
    orientation: isValidOrientation(normalized.orientation)
      ? normalized.orientation
      : resolveDefaultOrientation(normalized.width, normalized.height),
    fitMode: normalized.fitMode
  }
}

module.exports = {
  FIT_MODE_CONTAIN,
  FIT_MODE_COVER,
  FIT_MODE_SAFE,
  ORIENTATION_LANDSCAPE,
  ORIENTATION_PORTRAIT,
  applyOrientationToAll,
  createImageRecord,
  getImageExportSettings,
  isValidFitMode,
  isValidOrientation,
  mergeResolvedImageRecord,
  normalizeImageList,
  normalizeImageRecord,
  replaceImageById,
  resolveDefaultOrientation,
  updateImageAtIndex
}
