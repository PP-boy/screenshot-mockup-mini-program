const SAFETY_STATUS_PASS = 'pass'
const SAFETY_STATUS_BLOCKED = 'blocked'
const SAFETY_STATUS_ERROR = 'error'
const SAFETY_STATUS_PENDING = 'pending'
const { getCloudEnvId } = require('./cloud-config')

// The detection copy is deliberately conservative. The original image never
// leaves the device; only these temporary JPEG files are uploaded.
const DETECTION_MAX_WIDTH = 750
const DETECTION_MAX_HEIGHT = 1334
const DETECTION_MAX_BYTES = 1024 * 1024
const DETECTION_SLICE_OVERLAP = 16
const DETECTION_JPEG_QUALITIES = [0.82, 0.68, 0.54, 0.42, 0.32, 0.24]
const DEFAULT_IMAGE_CHECK_CONCURRENCY = 2
const DEFAULT_DETECTION_COPY_CONCURRENCY = 2
const SAFETY_UPLOAD_TIMEOUT_MS = 12_000
const SAFETY_CLOUD_CHECK_TIMEOUT_MS = 12_000
const PNG_SIGNATURE = [0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A]
const JPEG_SIGNATURE = [0xFF, 0xD8, 0xFF]

function createRequestId() {
  return `safety-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`
}

function getPathScheme(filePath, wxApi) {
  if (typeof filePath !== 'string') {
    return 'other'
  }
  if (/^https?:\/\/usr(?:\/|$)/i.test(filePath)) {
    return 'http-usr'
  }
  if (/^https?:\/\/tmp(?:\/|$)/i.test(filePath)) {
    return 'http-tmp'
  }
  if (/^wxfile:\/\//i.test(filePath)) {
    if (/^wxfile:\/\/(?:usr|user)/i.test(filePath)) {
      return 'user-data'
    }
    return 'wxfile'
  }
  const userDataPath = wxApi && wxApi.env && wxApi.env.USER_DATA_PATH
  if (typeof userDataPath === 'string' && userDataPath && filePath.indexOf(userDataPath) === 0) {
    return 'user-data'
  }
  return 'other'
}

function sanitizeLogValue(value) {
  if (value === undefined || value === null) {
    return ''
  }
  return String(value)
    .replace(/(?:https?:\/\/|wxfile:\/\/|file:\/\/)[^\s,;)}]+/gi, '[path]')
    .replace(/(?:^|\s)(\/[^\s,;)}]+)/g, '$1[path]')
}

function getErrorLogDetails(error) {
  return {
    errMsg: sanitizeLogValue(error && (error.errMsg || error.message)),
    errCode: error && (error.errCode !== undefined ? error.errCode : error.code)
  }
}

function createSafetyDiagnostics(imageIndex, wxApi, requestId = createRequestId()) {
  const startedAt = Date.now()
  const phaseStartedAt = Object.create(null)
  const getPhaseKey = (stage, details = {}) => (
    `${stage}:${details.partIndex === undefined ? -1 : details.partIndex}`
  )
  const diagnostics = {
    requestId,
    imageIndex,
    lastCompletedStage: 'none',
    log(stage, details = {}) {
      console.log('[safety]', Object.assign({
        requestId,
        imageIndex,
        partIndex: details.partIndex === undefined ? -1 : details.partIndex,
        stage,
        elapsedMs: Date.now() - startedAt
      }, details))
    },
    complete(stage, details = {}) {
      diagnostics.lastCompletedStage = stage
      diagnostics.log(stage, details)
    },
    startPhase(stage, details = {}) {
      phaseStartedAt[getPhaseKey(stage, details)] = Date.now()
      diagnostics.log(`${stage}:start`, details)
    },
    completePhase(stage, details = {}) {
      const phaseKey = getPhaseKey(stage, details)
      const phaseStart = phaseStartedAt[phaseKey]
      delete phaseStartedAt[phaseKey]
      diagnostics.complete(`${stage}:success`, Object.assign({}, details, {
        durationMs: Number.isFinite(phaseStart) ? Date.now() - phaseStart : undefined
      }))
    },
    failPhase(stage, error, details = {}, phaseKeyDetails = details) {
      const phaseKey = getPhaseKey(stage, phaseKeyDetails)
      const phaseStart = phaseStartedAt[phaseKey]
      delete phaseStartedAt[phaseKey]
      diagnostics.log(`${stage}:fail`, Object.assign({}, getErrorLogDetails(error), details, {
        lastCompletedStage: diagnostics.lastCompletedStage,
        durationMs: Number.isFinite(phaseStart) ? Date.now() - phaseStart : undefined
      }))
    },
    fail(error, details = {}) {
      const errorDetails = getErrorLogDetails(error)
      console.error('[safety]', Object.assign({
        requestId,
        imageIndex,
        partIndex: details.partIndex === undefined ? -1 : details.partIndex,
        stage: 'safety:fail',
        elapsedMs: Date.now() - startedAt,
        lastCompletedStage: diagnostics.lastCompletedStage
      }, errorDetails, details))
    },
    pathScheme(filePath) {
      return getPathScheme(filePath, wxApi)
    }
  }
  return diagnostics
}

function createNoopSafetyDiagnostics() {
  return {
    log() {},
    complete() {},
    startPhase() {},
    completePhase() {},
    failPhase() {},
    fail() {},
    pathScheme() {
      return 'other'
    }
  }
}

function getWxApi(wxApi) {
  if (wxApi) {
    return wxApi
  }
  return typeof wx !== 'undefined' ? wx : null
}

function createSafetyError(code, message, details = {}) {
  const error = new Error(message || 'image-safety-check-failed')
  error.code = code
  error.details = details
  return error
}

function getSafetyFailureMessage(error) {
  return error && error.code === 'image-safety-blocked'
    ? '图片内容未通过安全检测，请更换图片后重试。请勿上传违规内容。'
    : error && error.code === 'image-safety-timeout'
      ? '图片检测超时，请检查网络后重试。'
    : '图片检测暂时失败，请检查网络后重试。'
}

function normalizeSafetyResult(response) {
  const result = response && response.result
    ? response.result
    : response
  if (!result || typeof result !== 'object') {
    return { status: SAFETY_STATUS_ERROR }
  }

  if (
    result.decision === SAFETY_STATUS_BLOCKED ||
    result.decision === 'review' ||
    result.decision === 'risky' ||
    Number(result.errCode) === 87014
  ) {
    return { status: SAFETY_STATUS_BLOCKED }
  }
  if (result.decision) {
    return { status: result.decision === SAFETY_STATUS_PASS ? SAFETY_STATUS_PASS : SAFETY_STATUS_ERROR }
  }
  if (result.errCode !== null && result.errCode !== undefined && result.errCode !== '' && Number(result.errCode) === 0) {
    return { status: SAFETY_STATUS_PASS }
  }
  return { status: SAFETY_STATUS_ERROR }
}

function invokeMethod(api, methodName, options, timeoutOptions = {}) {
  return new Promise((resolve, reject) => {
    if (!api || typeof api[methodName] !== 'function') {
      reject(createSafetyError('image-safety-unavailable', 'api-unavailable'))
      return
    }

    let settled = false
    let timeoutId = null
    let requestTask = null
    const clearTimeoutTimer = () => {
      if (timeoutId !== null) {
        clearTimeout(timeoutId)
        timeoutId = null
      }
    }
    const resolveOnce = (value) => {
      if (!settled) {
        settled = true
        clearTimeoutTimer()
        resolve(value)
      }
    }
    const rejectOnce = (error) => {
      if (!settled) {
        settled = true
        clearTimeoutTimer()
        reject(error)
      }
    }

    try {
      const request = Object.assign({}, options, {
        success: resolveOnce,
        fail: rejectOnce
      })
      requestTask = api[methodName](request)
      const timeoutMs = Math.max(0, Number(timeoutOptions.timeoutMs) || 0)
      if (timeoutMs > 0) {
        timeoutId = setTimeout(() => {
          if (requestTask && typeof requestTask.abort === 'function') {
            try {
              requestTask.abort()
            } catch (error) {
              // The callback below remains the authoritative safety result.
            }
          }
          rejectOnce(createSafetyError(
            timeoutOptions.timeoutCode || 'image-safety-timeout',
            timeoutOptions.timeoutMessage || `${methodName}-timeout`
          ))
        }, timeoutMs)
      }
      if (requestTask && typeof requestTask.then === 'function') {
        requestTask.then(resolveOnce, rejectOnce)
      }
    } catch (error) {
      rejectOnce(error)
    }
  })
}

function getImageContentType(image) {
  const declaredType = image && image.fileType
  if (typeof declaredType === 'string' && declaredType.indexOf('image/') === 0) {
    return declaredType
  }
  if (typeof declaredType === 'string') {
    const normalizedType = declaredType.toLowerCase()
    if (normalizedType === 'png') return 'image/png'
    if (normalizedType === 'webp') return 'image/webp'
    if (normalizedType === 'gif') return 'image/gif'
    if (normalizedType === 'bmp') return 'image/bmp'
    if (normalizedType === 'jpg' || normalizedType === 'jpeg') return 'image/jpeg'
  }

  const filePath = image && image.tempFilePath
  const match = typeof filePath === 'string'
    ? filePath.match(/\.([a-z0-9]+)(?:\?.*)?$/i)
    : null
  const extension = match ? match[1].toLowerCase() : ''
  if (extension === 'png') return 'image/png'
  if (extension === 'webp') return 'image/webp'
  if (extension === 'gif') return 'image/gif'
  if (extension === 'bmp') return 'image/bmp'
  return 'image/jpeg'
}

function getCloudPath(image, index, partIndex = 0) {
  const extension = getImageContentType(image).split('/')[1] || 'jpeg'
  const suffix = Math.random().toString(36).slice(2, 10)
  return `content-safety/${Date.now()}-${index}-${partIndex}-${suffix}.${extension}`
}

function isPositiveNumber(value) {
  return Number.isFinite(Number(value)) && Number(value) > 0
}

function roundDimension(value) {
  return Math.max(1, Math.round(Number(value)))
}

/**
 * Build a loss-limited but content-preserving detection plan. Width is scaled
 * only when necessary, then a tall image is split vertically with a small
 * overlap so no content falls between two safety checks.
 */
function getDetectionPlan(width, height) {
  if (!isPositiveNumber(width) || !isPositiveNumber(height)) {
    throw createSafetyError('image-safety-preprocess', 'image-dimensions-invalid')
  }

  const sourceWidth = Number(width)
  const sourceHeight = Number(height)
  const scale = sourceWidth > DETECTION_MAX_WIDTH
    ? DETECTION_MAX_WIDTH / sourceWidth
    : 1
  const scaledWidth = roundDimension(sourceWidth * scale)
  const scaledHeight = roundDimension(sourceHeight * scale)

  if (scaledHeight <= DETECTION_MAX_HEIGHT) {
    return [{
      index: 0,
      sourceX: 0,
      sourceY: 0,
      sourceWidth,
      sourceHeight,
      width: scaledWidth,
      height: scaledHeight,
      scale
    }]
  }

  const overlap = Math.min(DETECTION_SLICE_OVERLAP, DETECTION_MAX_HEIGHT - 1)
  const step = DETECTION_MAX_HEIGHT - overlap
  const slices = []
  let scaledY = 0
  while (scaledY < scaledHeight) {
    const y = Math.min(scaledY, scaledHeight - DETECTION_MAX_HEIGHT)
    const heightInPixels = Math.min(DETECTION_MAX_HEIGHT, scaledHeight - y)
    const sourceY = Math.max(0, Math.floor(y / scale))
    const sourceBottom = y + heightInPixels >= scaledHeight
      ? sourceHeight
      : Math.min(sourceHeight, Math.ceil((y + heightInPixels) / scale))
    const sourceSliceHeight = Math.max(1, sourceBottom - sourceY)

    slices.push({
      index: slices.length,
      sourceX: 0,
      sourceY,
      sourceWidth,
      sourceHeight: sourceSliceHeight,
      width: scaledWidth,
      height: heightInPixels,
      scale,
      scaledY: y
    })

    if (y + heightInPixels >= scaledHeight) {
      break
    }
    scaledY = y + step
  }
  return slices
}

function normalizeBytes(data) {
  if (!data) {
    return null
  }

  const type = Object.prototype.toString.call(data)
  if (
    type === '[object ArrayBuffer]' ||
    (typeof ArrayBuffer !== 'undefined' && data instanceof ArrayBuffer)
  ) {
    try {
      return new Uint8Array(data)
    } catch (error) {
      return null
    }
  }

  const isView = typeof ArrayBuffer !== 'undefined' && typeof ArrayBuffer.isView === 'function'
    ? ArrayBuffer.isView(data)
    : false
  if (isView || (
    data &&
    data.buffer &&
    Number.isFinite(Number(data.byteOffset)) &&
    Number.isFinite(Number(data.byteLength))
  )) {
    try {
      return new Uint8Array(
        data.buffer,
        Number(data.byteOffset) || 0,
        Number(data.byteLength)
      )
    } catch (error) {
      return null
    }
  }
  return null
}

function getRuntimeDataType(value) {
  if (value === null) return 'null'
  if (value === undefined) return 'undefined'
  return Object.prototype.toString.call(value).slice(8, -1)
}

function getSafeFieldKeys(value) {
  if (!value || typeof value !== 'object') {
    return []
  }
  return Object.keys(value).slice(0, 12)
}

function hasSignature(bytes, signature) {
  if (!bytes || bytes.length < signature.length) {
    return false
  }
  return signature.every((value, index) => bytes[index] === value)
}

function readFileBytes(wxApi, filePath, length = 16, diagnostics, partIndex = -1) {
  const fileSystemManager = wxApi && typeof wxApi.getFileSystemManager === 'function'
    ? wxApi.getFileSystemManager()
    : null
  if (!fileSystemManager || typeof fileSystemManager.readFile !== 'function') {
    throw createSafetyError('image-safety-preprocess', 'detection-file-read-unavailable')
  }

  const parse = (result) => {
    const rawData = result && Object.prototype.hasOwnProperty.call(result, 'data')
      ? result.data
      : result
    const bytes = normalizeBytes(rawData)
    if (!bytes || bytes.byteLength <= 0) {
      throw createSafetyError('image-safety-preprocess', 'detection-file-data-invalid', {
        dataType: getRuntimeDataType(rawData),
        hasDataField: Boolean(result && Object.prototype.hasOwnProperty.call(result, 'data')),
        fieldKeys: getSafeFieldKeys(result)
      })
    }
    if (diagnostics) {
      diagnostics.log('fileRead:success', {
        partIndex,
        dataType: getRuntimeDataType(rawData),
        hasDataField: Boolean(result && Object.prototype.hasOwnProperty.call(result, 'data')),
        byteLength: bytes.byteLength
      })
    }
    return bytes
  }
  const parseFailure = (error) => {
    const details = error && error.details ? error.details : {}
    if (diagnostics) {
      diagnostics.log('fileRead:fail', Object.assign({
        partIndex,
        dataType: details.dataType || 'unknown',
        hasDataField: details.hasDataField === true,
        fieldKeys: Array.isArray(details.fieldKeys) ? details.fieldKeys : []
      }, getErrorLogDetails(error)))
    }
    return error
  }
  return invokeMethod(fileSystemManager, 'readFile', {
    filePath,
    position: 0,
    length
  }).then(parse).catch((error) => {
    parseFailure(error)
    return invokeMethod(fileSystemManager, 'readFile', {
      filePath
    }).then(parse).catch((retryError) => {
      parseFailure(retryError)
      throw retryError
    })
  })
}

function getFileSize(wxApi, filePath, diagnostics, partIndex = -1) {
  const getSizeFromStat = () => {
    const fileSystemManager = wxApi && typeof wxApi.getFileSystemManager === 'function'
      ? wxApi.getFileSystemManager()
      : null
    if (!fileSystemManager || typeof fileSystemManager.stat !== 'function') {
      return Promise.reject(createSafetyError(
        'image-safety-preprocess',
        'detection-file-size-unavailable'
      ))
    }
    return invokeMethod(fileSystemManager, 'stat', { path: filePath }).then((result) => {
      const size = Number(result && result.stats && result.stats.size)
      if (!Number.isFinite(size) || size <= 0) {
        throw createSafetyError('image-safety-preprocess', 'detection-file-size-invalid')
      }
      return size
    })
  }

  const fileSystemManager = wxApi && typeof wxApi.getFileSystemManager === 'function'
    ? wxApi.getFileSystemManager()
    : null
  if (fileSystemManager && typeof fileSystemManager.getFileInfo === 'function') {
    return invokeMethod(fileSystemManager, 'getFileInfo', { filePath })
      .then((result) => {
        const rawSize = result && result.size !== undefined
          ? result.size
          : result && result.stats && result.stats.size
        const size = Number(rawSize)
        if (!Number.isFinite(size) || size <= 0) {
          throw createSafetyError('image-safety-preprocess', 'detection-file-size-invalid')
        }
        if (diagnostics) {
          diagnostics.log('fileInfo:success', {
            partIndex,
            fileSize: size,
            fileSizeType: getRuntimeDataType(rawSize),
            fieldKeys: getSafeFieldKeys(result)
          })
        }
        return size
      })
      .catch((error) => {
        if (diagnostics) {
          diagnostics.log('fileInfo:fail', Object.assign({
            partIndex,
            fieldKeys: getSafeFieldKeys(error && error.details)
          }, getErrorLogDetails(error)))
        }
        if (error && error.code === 'image-safety-preprocess' && error.message === 'detection-file-size-invalid') {
          throw error
        }
        return getSizeFromStat()
      })
  }
  return getSizeFromStat()
}

// 仅清理由 canvasToTempFilePath 生成并明确标记的检测副本。绝不能接收原图路径。
function getOwnedDetectionCopies(files) {
  return (files || []).filter((file) => (
    file
    && typeof file === 'object'
    && file.isDetectionCopy === true
    && typeof file.tempFilePath === 'string'
    && file.tempFilePath
  ))
}

function getCleanupPathCandidates(filePath) {
  const candidates = [filePath]
  const httpTmpMatch = /^https?:\/\/tmp\/(.+)$/i.exec(filePath)
  const wxfileTmpMatch = /^wxfile:\/\/tmp\/(.+)$/i.exec(filePath)
  // 部分基础库把同一个临时目录返回为 http://tmp；文件系统则使用 wxfile://tmp。
  if (httpTmpMatch) candidates.push(`wxfile://tmp/${httpTmpMatch[1]}`)
  if (wxfileTmpMatch) candidates.push(`http://tmp/${wxfileTmpMatch[1]}`)
  return [...new Set(candidates)]
}

function getLocalFileSystemManager(wxApi) {
  try {
    const manager = wxApi && typeof wxApi.getFileSystemManager === 'function'
      ? wxApi.getFileSystemManager()
      : null
    return manager && typeof manager.unlink === 'function' ? manager : null
  } catch (error) {
    return null
  }
}

function getSafeCleanupErrorCode(error) {
  const code = error && (error.errCode || error.code)
  return typeof code === 'number' || (typeof code === 'string' && /^[A-Z0-9_-]{1,64}$/i.test(code))
    ? String(code)
    : 'unknown'
}

// 只输出固定分类，不输出微信错误消息中可能包含的路径、文件名或其他数据。
function getCleanupReason(error) {
  const message = typeof error === 'string' ? error : (error && (error.errMsg || error.message))
  const text = typeof message === 'string' ? message.toLowerCase() : ''
  if (/no such file|not exist|enoent/.test(text)) return 'file-not-found'
  if (/permission denied|access denied|eacces|operation not permitted/.test(text)) return 'permission-denied'
  if (/not a regular file|is a directory|eisdir/.test(text)) return 'not-a-file'
  if (/invalid|illegal|parameter|argument/.test(text)) return 'invalid-argument'
  if (/system error|internal error/.test(text)) return 'system-error'
  return text ? 'unclassified-error-message' : 'no-error-message'
}

function getCleanupPathType(filePath, wxApi) {
  if (/^wxfile:\/\/tmp(?:\/|$)/i.test(filePath)) return 'wxfile-temp'
  if (/^https?:\/\/tmp(?:\/|$)/i.test(filePath)) return 'http-temp'
  const scheme = getPathScheme(filePath, wxApi)
  return scheme === 'user-data' || scheme === 'http-usr' ? 'user-data' : 'unknown'
}

// 协议仅从固定白名单中选择，不暴露路径的任何片段。
function getCleanupPathProtocol(filePath) {
  if (typeof filePath !== 'string') return 'unknown'
  if (/^wxfile:\/\//i.test(filePath)) return 'wxfile'
  if (/^https?:\/\//i.test(filePath)) return 'http'
  if (/^file:\/\//i.test(filePath)) return 'file'
  if (/^\//.test(filePath)) return 'absolute'
  return 'unknown'
}

async function unlinkOwnedDetectionCopy(wxApi, copy, diagnostics) {
  if (!copy || copy.isDetectionCopy !== true || !copy.tempFilePath) {
    return { status: 'skipped' }
  }
  const fileSystemManager = getLocalFileSystemManager(wxApi)
  if (!fileSystemManager) {
    if (diagnostics) diagnostics.log('localCleanup:attempt', { pathType: getCleanupPathType(copy.tempFilePath, wxApi), pathProtocol: getCleanupPathProtocol(copy.tempFilePath), method: 'unlink', result: 'unavailable' })
    return { status: 'unavailable' }
  }
  const candidates = getCleanupPathCandidates(copy.tempFilePath)
  let lastError = null
  for (let index = 0; index < candidates.length; index += 1) {
    try {
      await invokeMethod(fileSystemManager, 'unlink', { filePath: candidates[index] })
      if (diagnostics) diagnostics.log('localCleanup:attempt', { pathType: getCleanupPathType(candidates[index], wxApi), pathProtocol: getCleanupPathProtocol(candidates[index]), method: 'unlink', result: 'success' })
      return { status: 'success', fallbackUsed: index > 0 }
    } catch (error) {
      lastError = error
      if (diagnostics) diagnostics.log('localCleanup:attempt', {
        pathType: getCleanupPathType(candidates[index], wxApi), pathProtocol: getCleanupPathProtocol(candidates[index]), method: 'unlink', result: 'fail',
        errorType: error === null ? 'null' : typeof error,
        errorCode: getSafeCleanupErrorCode(error), reason: getCleanupReason(error)
      })
    }
  }
  return { status: 'failed', errorCode: getSafeCleanupErrorCode(lastError) }
}

function summarizeCleanupResults(results) {
  return results.reduce((summary, result) => {
    summary[`${result.status}Count`] += 1
    if (result.fallbackUsed) summary.fallbackCount += 1
    if (result.status === 'failed') summary.errorCodes.push(result.errorCode)
    return summary
  }, {
    successCount: 0,
    failedCount: 0,
    unavailableCount: 0,
    skippedCount: 0,
    fallbackCount: 0,
    errorCodes: []
  })
}

function cleanupDetectionFiles(wxApi, files, diagnostics, options = {}) {
  const copies = getOwnedDetectionCopies(files)
  const skippedCount = Math.max(0, (files || []).length - copies.length)
  if (diagnostics) {
    diagnostics.log('localCleanup:start', { fileCount: copies.length, skippedCount })
  }
  return Promise.all(copies.map((copy) => unlinkOwnedDetectionCopy(wxApi, copy, diagnostics))).then((results) => {
    const summary = summarizeCleanupResults(results)
    summary.skippedCount += skippedCount
    const payload = {
      fileCount: copies.length,
      fallbackCount: summary.fallbackCount,
      skippedCount: summary.skippedCount
    }
    if (summary.failedCount) {
      payload.failedCount = summary.failedCount
      payload.errorCodes = [...new Set(summary.errorCodes)]
      if (diagnostics) diagnostics.log('localCleanup:fail', payload)
    } else if (summary.unavailableCount) {
      payload.unavailableCount = summary.unavailableCount
      if (diagnostics) diagnostics.log('localCleanup:unavailable', payload)
    } else if (diagnostics) {
      diagnostics.log('localCleanup:success', payload)
    }

    // 失败时只重试同一批已标记的检测副本；重试在后台运行，不影响预览、编辑或保存。
    if (summary.failedCount && options.retry !== false) {
      const failedCopies = copies.filter((copy, index) => results[index].status === 'failed')
      const schedule = typeof options.setTimeout === 'function' ? options.setTimeout : setTimeout
      if (diagnostics) diagnostics.log('localCleanup:retry-scheduled', { fileCount: failedCopies.length })
      schedule(() => {
        cleanupDetectionFiles(wxApi, failedCopies, diagnostics, { retry: false }).then((retrySummary) => {
          if (diagnostics) {
            diagnostics.log(
              retrySummary.failedCount || retrySummary.unavailableCount ? 'localCleanup:retry-fail' : 'localCleanup:retry-success',
              { fileCount: failedCopies.length }
            )
          }
        }).catch(() => undefined)
      }, 500)
    }
    return summary
  })
}

function getImageInfo(wxApi, image) {
  if (isPositiveNumber(image && image.width) && isPositiveNumber(image && image.height)) {
    return Promise.resolve({
      width: Number(image.width),
      height: Number(image.height)
    })
  }
  if (!wxApi || typeof wxApi.getImageInfo !== 'function') {
    return Promise.reject(createSafetyError('image-safety-preprocess', 'image-info-unavailable'))
  }
  return invokeMethod(wxApi, 'getImageInfo', { src: image.tempFilePath }).then((result) => {
    const width = Number(result && result.width)
    const height = Number(result && result.height)
    if (!isPositiveNumber(width) || !isPositiveNumber(height)) {
      throw createSafetyError('image-safety-preprocess', 'image-dimensions-invalid')
    }
    return { width, height }
  })
}

function createDetectionCanvas(wxApi, width, height) {
  if (!wxApi || typeof wxApi.createOffscreenCanvas !== 'function') {
    throw createSafetyError('image-safety-preprocess', 'offscreen-canvas-unavailable')
  }
  const canvas = wxApi.createOffscreenCanvas({
    type: '2d',
    width,
    height
  })
  if (!canvas || typeof canvas.getContext !== 'function' || typeof canvas.createImage !== 'function') {
    throw createSafetyError('image-safety-preprocess', 'offscreen-canvas-unavailable')
  }
  return canvas
}

function loadCanvasImage(canvas, source, diagnostics) {
  return new Promise((resolve, reject) => {
    let image
    try {
      image = canvas.createImage()
      image.onload = () => {
        if (diagnostics) {
          diagnostics.complete('canvasImage:onload')
        }
        resolve(image)
      }
      image.onerror = (error) => {
        if (diagnostics) {
          diagnostics.log('canvasImage:onerror', getErrorLogDetails(error))
        }
        reject(createSafetyError(
          'image-safety-preprocess',
          'detection-image-load-failed',
          getErrorLogDetails(error)
        ))
      }
      image.src = source
    } catch (error) {
      if (diagnostics) {
        diagnostics.log('canvasImage:onerror', getErrorLogDetails(error))
      }
      reject(createSafetyError('image-safety-preprocess', 'detection-image-load-failed'))
    }
  })
}

function resetCanvasContext(context, width, height) {
  if (context && typeof context.setTransform === 'function') {
    context.setTransform(1, 0, 0, 1, 0, 0)
  }
  if (context) {
    context.globalAlpha = 1
    context.globalCompositeOperation = 'source-over'
    context.clearRect(0, 0, width, height)
  }
}

async function exportDetectionSlice(wxApi, canvas, image, slice, quality, diagnostics) {
  const context = canvas.getContext('2d')
  resetCanvasContext(context, slice.width, slice.height)
  if (diagnostics) {
    diagnostics.log('canvasExport:start', {
      partIndex: slice.index,
      width: slice.width,
      height: slice.height
    })
  }
  context.drawImage(
    image,
    slice.sourceX,
    slice.sourceY,
    slice.sourceWidth,
    slice.sourceHeight,
    0,
    0,
    slice.width,
    slice.height
  )

  let result
  try {
    result = await invokeMethod(wxApi, 'canvasToTempFilePath', {
      canvas,
      x: 0,
      y: 0,
      width: slice.width,
      height: slice.height,
      destWidth: slice.width,
      destHeight: slice.height,
      fileType: 'jpg',
      quality
    })
  } catch (error) {
    if (diagnostics) {
      diagnostics.log('canvasExport:fail', Object.assign({
        partIndex: slice.index
      }, getErrorLogDetails(error)))
    }
    throw error
  }

  const filePath = result && result.tempFilePath
  if (!filePath) {
    const error = createSafetyError('image-safety-preprocess', 'detection-file-path-missing')
    if (diagnostics) {
      diagnostics.log('canvasExport:fail', {
        partIndex: slice.index,
        errMsg: error.message,
        errCode: error.code
      })
    }
    throw error
  }

  if (diagnostics) {
    diagnostics.complete('canvasExport:success', {
      partIndex: slice.index,
      width: slice.width,
      height: slice.height,
      pathScheme: diagnostics.pathScheme(filePath)
    })
    diagnostics.log('validate:start', {
      partIndex: slice.index,
      pathScheme: diagnostics.pathScheme(filePath)
    })
  }

  try {
    const size = await getFileSize(wxApi, filePath, diagnostics, slice.index)
    if (size > DETECTION_MAX_BYTES) {
      await unlinkOwnedDetectionCopy(wxApi, {
        tempFilePath: filePath,
        isDetectionCopy: true
      })
      throw createSafetyError(
        'image-safety-detection-copy-too-large',
        'detection-copy-too-large',
        { size }
      )
    }

    const header = await readFileBytes(wxApi, filePath, 8, diagnostics, slice.index)
    if (hasSignature(header, PNG_SIGNATURE) || !hasSignature(header, JPEG_SIGNATURE)) {
      await unlinkOwnedDetectionCopy(wxApi, {
        tempFilePath: filePath,
        isDetectionCopy: true
      })
      throw createSafetyError('image-safety-preprocess', 'detection-copy-format-invalid')
    }

    if (diagnostics) {
      diagnostics.complete('validate:success', {
        partIndex: slice.index,
        fileSize: size,
        pathScheme: diagnostics.pathScheme(filePath)
      })
    }

    return {
      tempFilePath: filePath,
      isDetectionCopy: true,
      fileType: 'jpg',
      contentType: 'image/jpeg',
      width: slice.width,
      height: slice.height,
      size,
      sourceSlice: slice.index
    }
  } catch (error) {
    if (diagnostics) {
      diagnostics.log('validate:fail', Object.assign({
        partIndex: slice.index,
        pathScheme: diagnostics.pathScheme(filePath)
      }, getErrorLogDetails(error)))
    }
    throw error
  }
}

async function prepareDetectionCopies(image, options = {}) {
  const wxApi = getWxApi(options.wxApi)
  const diagnostics = options.diagnostics
  const dimensions = await getImageInfo(wxApi, image)
  const plan = getDetectionPlan(dimensions.width, dimensions.height)
  if (typeof options.onStage === 'function') {
    options.onStage({
      stage: 'copies-ready',
      totalParts: plan.length
    })
  }
  if (diagnostics) {
    diagnostics.log('preprocess:plan', {
      width: dimensions.width,
      height: dimensions.height,
      sliceCount: plan.length
    })
  }
  const maxQualityAttempts = DETECTION_JPEG_QUALITIES.length
  const createdFiles = []
  let canvas = null
  let sourceImage = null

  try {
    canvas = createDetectionCanvas(wxApi, plan[0].width, plan[0].height)
    sourceImage = await loadCanvasImage(canvas, image.tempFilePath, diagnostics)

    const copies = []
    for (const slice of plan) {
      let lastError = null
      let copy = null
      for (let attempt = 0; attempt < maxQualityAttempts; attempt += 1) {
        try {
          copy = await exportDetectionSlice(
            wxApi,
            canvas,
            sourceImage,
            slice,
            DETECTION_JPEG_QUALITIES[attempt],
            diagnostics
          )
          createdFiles.push(copy)
          break
        } catch (error) {
          lastError = error
          if (!error || error.code !== 'image-safety-detection-copy-too-large') {
            throw error
          }
        }
      }
      if (!copy) {
        throw lastError || createSafetyError(
          'image-safety-preprocess',
          'detection-copy-size-limit'
        )
      }
      copies.push(copy)
    }
    return copies
  } catch (error) {
    await cleanupDetectionFiles(wxApi, createdFiles, diagnostics)
    throw error
  }
}

async function checkDetectionCopy(copy, imageIndex, partIndex, options = {}) {
  const wxApi = getWxApi(options.wxApi)
  const diagnostics = options.diagnostics
  const cloud = wxApi && wxApi.cloud
  if (
    !cloud ||
    typeof cloud.uploadFile !== 'function' ||
    typeof cloud.callFunction !== 'function'
  ) {
    throw createSafetyError('image-safety-unavailable', 'cloud-safety-not-configured')
  }

  let fileID = ''
  try {
    if (typeof options.onStage === 'function') {
      options.onStage({
        stage: 'uploading',
        partIndex: partIndex + 1,
        totalParts: options.totalParts
      })
    }
    if (diagnostics) {
      const uploadDetails = {
        partIndex,
        pathScheme: diagnostics.pathScheme(copy && copy.tempFilePath)
      }
      if (copy && Number.isFinite(Number(copy.size))) {
        uploadDetails.fileSize = Number(copy.size)
      }
      diagnostics.startPhase('upload', uploadDetails)
    }
    let uploadResult
    try {
      uploadResult = await invokeMethod(cloud, 'uploadFile', {
        cloudPath: getCloudPath(copy, imageIndex, partIndex),
        filePath: copy.tempFilePath
      }, {
        timeoutMs: options.uploadTimeoutMs || SAFETY_UPLOAD_TIMEOUT_MS,
        timeoutCode: 'image-safety-timeout',
        timeoutMessage: 'safety-upload-timeout'
      })
    } catch (error) {
      if (diagnostics) {
        diagnostics.failPhase('upload', error, { partIndex })
      }
      throw error
    }
    fileID = uploadResult && uploadResult.fileID
    if (!fileID) {
      throw createSafetyError('image-safety-error', 'safety-upload-missing-file-id')
    }
    if (diagnostics) {
      diagnostics.completePhase('upload', {
        partIndex,
        fileIdPresent: Boolean(fileID)
      })
    }
    if (typeof options.onStage === 'function') {
      options.onStage({
        stage: 'checking',
        partIndex: partIndex + 1,
        totalParts: options.totalParts
      })
    }

    if (diagnostics) {
      diagnostics.startPhase('callFunction', {
        partIndex,
        fileIdPresent: Boolean(fileID)
      })
    }
    let checkResult
    try {
      checkResult = await invokeMethod(cloud, 'callFunction', {
        name: 'checkImageSafety',
        data: {
          fileID,
          source: 'detection-copy',
          contentType: 'image/jpeg'
        }
      }, {
        timeoutMs: options.cloudCheckTimeoutMs || SAFETY_CLOUD_CHECK_TIMEOUT_MS,
        timeoutCode: 'image-safety-timeout',
        timeoutMessage: 'safety-cloud-check-timeout'
      })
    } catch (error) {
      if (diagnostics) {
        diagnostics.failPhase('callFunction', error, { partIndex })
      }
      throw error
    }
    if (diagnostics) {
      diagnostics.completePhase('callFunction', {
        partIndex,
        fileIdPresent: Boolean(fileID)
      })
    }
    const normalized = normalizeSafetyResult(checkResult)
    if (normalized.status === SAFETY_STATUS_BLOCKED) {
      throw createSafetyError('image-safety-blocked', 'image-safety-blocked', {
        imageIndex,
        partIndex
      })
    }
    if (normalized.status !== SAFETY_STATUS_PASS) {
      throw createSafetyError('image-safety-error', 'image-safety-result-unknown', {
        imageIndex,
        partIndex
      })
    }
  } catch (error) {
    if (error && error.code && error.code.indexOf('image-safety-') === 0) {
      throw error
    }
    throw createSafetyError('image-safety-error', 'image-safety-request-failed', Object.assign({
      imageIndex,
      partIndex
    }, getErrorLogDetails(error)))
  } finally {
    // The cloud function is the primary owner of cloud cleanup. This client
    // delete is a best-effort fallback and never changes the user result.
    if (fileID && cloud && typeof cloud.deleteFile === 'function') {
      if (diagnostics) {
        diagnostics.startPhase('cloudDelete', {
          partIndex,
          fileIdPresent: true
        })
      }
      // The cloud function has already awaited its own cleanup before it
      // returns. Keep this client request as a fallback, but do not extend the
      // user's blocking wait for a second, duplicate deletion round-trip.
      invokeMethod(cloud, 'deleteFile', {
        fileList: [fileID]
      }).then(() => {
        if (diagnostics) {
          diagnostics.completePhase('cloudDelete', {
            partIndex,
            fileIdPresent: true
          })
        }
      }).catch((error) => {
        if (diagnostics) {
          diagnostics.failPhase('cloudDelete', error, {
            partIndex,
            fileIdPresent: true
          })
        }
        // Duplicate or unavailable deletion is intentionally ignored.
      })
    }
  }
}

function getBoundedConcurrency(requestedConcurrency, itemCount, fallback) {
  const requested = Number(requestedConcurrency)
  return Math.min(
    itemCount,
    Math.max(1, Number.isFinite(requested) ? Math.floor(requested) : fallback)
  )
}

async function checkDetectionCopies(detectionCopies, imageIndex, options = {}) {
  const copyConcurrency = getBoundedConcurrency(
    options.copyConcurrency,
    detectionCopies.length,
    DEFAULT_DETECTION_COPY_CONCURRENCY
  )
  const diagnostics = options.diagnostics
  if (diagnostics) {
    diagnostics.startPhase('sliceChecks', {
      sliceCount: detectionCopies.length,
      copyConcurrency
    })
  }

  let nextPartIndex = 0
  let firstFailure = null
  const workers = Array.from({ length: copyConcurrency }, async () => {
    while (!firstFailure) {
      const partIndex = nextPartIndex
      nextPartIndex += 1
      if (partIndex >= detectionCopies.length) return
      try {
        await checkDetectionCopy(detectionCopies[partIndex], imageIndex, partIndex, Object.assign({}, options, {
          totalParts: detectionCopies.length
        }))
      } catch (error) {
        if (!firstFailure) firstFailure = error
      }
    }
  })
  await Promise.all(workers)
  if (firstFailure) {
    if (diagnostics) {
      diagnostics.failPhase('sliceChecks', firstFailure, {
        sliceCount: detectionCopies.length,
        copyConcurrency
      })
    }
    throw firstFailure
  }
  if (diagnostics) {
    diagnostics.completePhase('sliceChecks', {
      sliceCount: detectionCopies.length,
      copyConcurrency
    })
  }
}

async function checkImageSafety(image, index = 0, options = {}) {
  const wxApi = getWxApi(options.wxApi)
  const diagnostics = options.diagnostics || (
    options.enableDiagnostics
      ? createSafetyDiagnostics(index, wxApi)
      : createNoopSafetyDiagnostics()
  )
  diagnostics.startPhase('safety')
  if (!image || !image.tempFilePath) {
    const error = createSafetyError('image-safety-invalid-image', 'image-path-missing')
    diagnostics.failPhase('safety', error)
    throw error
  }

  const cloudEnvId = typeof options.cloudEnvId === 'string'
    ? options.cloudEnvId.trim()
    : getCloudEnvId()
  if (!cloudEnvId) {
    const error = createSafetyError(
      'image-safety-unavailable',
      'cloud-environment-not-configured'
    )
    diagnostics.failPhase('safety', error)
    throw error
  }

  const prepare = options.prepareDetectionCopies || prepareDetectionCopies
  const cleanup = options.cleanupDetectionFiles || cleanupDetectionFiles
  let detectionCopies = []
  let result = null
  let failure = null
  let preprocessingComplete = false
  try {
    if (typeof options.onStage === 'function') {
      options.onStage({ stage: 'preparing' })
    }
    diagnostics.startPhase('preprocess')
    detectionCopies = await prepare(image, Object.assign({}, options, {
      wxApi,
      diagnostics,
      imageIndex: index
    }))
    if (!Array.isArray(detectionCopies) || !detectionCopies.length) {
      throw createSafetyError('image-safety-preprocess', 'detection-copy-empty')
    }
    diagnostics.completePhase('preprocess', { sliceCount: detectionCopies.length })
    preprocessingComplete = true

    await checkDetectionCopies(detectionCopies, index, Object.assign({}, options, { wxApi, diagnostics }))

    result = Object.assign({}, image, {
      contentSafetyStatus: SAFETY_STATUS_PASS
    })
  } catch (error) {
    failure = error
    if (!preprocessingComplete) {
      diagnostics.failPhase('preprocess', error)
    }
  } finally {
    // 清理不参与安全结论，也不能让用户等待预览、编辑或保存。
    Promise.resolve(cleanup(wxApi, detectionCopies, diagnostics)).catch(() => undefined)
  }
  if (failure) {
    diagnostics.failPhase('safety', failure, failure && failure.details, {})
    throw failure
  }
  diagnostics.completePhase('safety', { sliceCount: detectionCopies.length })
  return result
}

async function checkImagesSafety(images, options = {}) {
  if (!Array.isArray(images) || !images.length) {
    throw createSafetyError('image-safety-invalid-image', 'image-list-empty')
  }

  const concurrency = getBoundedConcurrency(
    options.concurrency,
    images.length,
    DEFAULT_IMAGE_CHECK_CONCURRENCY
  )
  // Keep a batch within its existing two-image network budget. A lone long
  // screenshot can still check two fully covered detection copies in parallel.
  const copyConcurrency = options.copyConcurrency === undefined
    ? (images.length === 1 ? DEFAULT_DETECTION_COPY_CONCURRENCY : 1)
    : options.copyConcurrency
  const checkedImages = new Array(images.length)
  let nextIndex = 0
  let completed = 0
  let firstFailure = null

  const reportProgress = (details = {}) => {
    if (typeof options.onProgress !== 'function') return
    try {
      options.onProgress(Object.assign({
        completed,
        total: images.length
      }, details))
    } catch (error) {
      // UI progress must never change the safety decision.
    }
  }

  reportProgress()
  const workers = Array.from({ length: concurrency }, async () => {
    while (!firstFailure) {
      const index = nextIndex
      nextIndex += 1
      if (index >= images.length) return
      try {
        checkedImages[index] = await checkImageSafety(images[index], index, Object.assign({}, options, {
          copyConcurrency,
          onStage: (stageDetails) => {
            reportProgress(Object.assign({
              imageIndex: index + 1
            }, stageDetails))
          }
        }))
        completed += 1
        reportProgress({
          stage: 'image-complete',
          imageIndex: index + 1
        })
      } catch (error) {
        if (!firstFailure) firstFailure = error
      }
    }
  })
  await Promise.all(workers)
  if (firstFailure) throw firstFailure
  return checkedImages
}

function getImageSafetyState(image) {
  const status = image && image.contentSafetyStatus
  if (status === SAFETY_STATUS_PASS || status === SAFETY_STATUS_BLOCKED || status === SAFETY_STATUS_ERROR) {
    return status
  }
  return SAFETY_STATUS_PENDING
}

function createSafetyResultImage(image, error) {
  const status = error && error.code === 'image-safety-blocked'
    ? SAFETY_STATUS_BLOCKED
    : SAFETY_STATUS_ERROR
  return Object.assign({}, image, {
    contentSafetyStatus: status,
    contentSafetyErrorCode: error && error.code ? error.code : 'image-safety-error'
  })
}

async function checkImagesSafetyIndividually(images, options = {}) {
  if (!Array.isArray(images) || !images.length) {
    throw createSafetyError('image-safety-invalid-image', 'image-list-empty')
  }

  const concurrency = getBoundedConcurrency(
    options.concurrency,
    images.length,
    DEFAULT_IMAGE_CHECK_CONCURRENCY
  )
  const copyConcurrency = options.copyConcurrency === undefined
    ? (images.length === 1 ? DEFAULT_DETECTION_COPY_CONCURRENCY : 1)
    : options.copyConcurrency
  const results = new Array(images.length)
  let nextIndex = 0
  let completed = 0
  let passed = 0
  let blocked = 0
  let failed = 0

  const reportProgress = (details = {}) => {
    if (typeof options.onProgress !== 'function') return
    try {
      options.onProgress(Object.assign({
        completed,
        total: images.length,
        passed,
        blocked,
        failed,
        pending: Math.max(0, images.length - completed)
      }, details))
    } catch (error) {
      // 页面展示异常不能改变任何图片的安全判定。
    }
  }

  const reportImageResult = (result) => {
    if (typeof options.onImageResult !== 'function') return
    try {
      options.onImageResult(result)
    } catch (error) {
      // 页面回调异常不能中断其他图片的完整检测。
    }
  }

  reportProgress({ stage: 'preparing' })
  const workers = Array.from({ length: concurrency }, async () => {
    while (true) {
      const index = nextIndex
      nextIndex += 1
      if (index >= images.length) return
      let checkedImage
      let error = null
      try {
        checkedImage = await checkImageSafety(images[index], index, Object.assign({}, options, {
          copyConcurrency,
          onStage: (stageDetails) => {
            reportProgress(Object.assign({ imageIndex: index + 1 }, stageDetails))
          }
        }))
        passed += 1
      } catch (caught) {
        error = caught
        checkedImage = createSafetyResultImage(images[index], caught)
        if (checkedImage.contentSafetyStatus === SAFETY_STATUS_BLOCKED) {
          blocked += 1
        } else {
          failed += 1
        }
      }
      results[index] = checkedImage
      completed += 1
      reportImageResult({
        imageIndex: index + 1,
        image: checkedImage,
        error
      })
      reportProgress({
        stage: 'image-complete',
        imageIndex: index + 1,
        image: checkedImage,
        error
      })
    }
  })
  await Promise.all(workers)
  return results
}

function isImageSafetyPassed(image) {
  return Boolean(image && image.contentSafetyStatus === SAFETY_STATUS_PASS)
}

module.exports = {
  DETECTION_JPEG_QUALITIES,
  DEFAULT_DETECTION_COPY_CONCURRENCY,
  DEFAULT_IMAGE_CHECK_CONCURRENCY,
  DETECTION_MAX_BYTES,
  DETECTION_MAX_HEIGHT,
  DETECTION_MAX_WIDTH,
  DETECTION_SLICE_OVERLAP,
  SAFETY_STATUS_BLOCKED,
  SAFETY_STATUS_ERROR,
  SAFETY_STATUS_PENDING,
  SAFETY_STATUS_PASS,
  SAFETY_CLOUD_CHECK_TIMEOUT_MS,
  SAFETY_UPLOAD_TIMEOUT_MS,
  checkImageSafety,
  checkImagesSafety,
  checkImagesSafetyIndividually,
  checkDetectionCopies,
  cleanupDetectionFiles,
  createNoopSafetyDiagnostics,
  createSafetyDiagnostics,
  createSafetyError,
  getCloudPath,
  getDetectionPlan,
  getImageContentType,
  getImageSafetyState,
  getSafetyFailureMessage,
  isImageSafetyPassed,
  normalizeSafetyResult,
  prepareDetectionCopies
}
