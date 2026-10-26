const PNG_SIGNATURE = [
  0x89, 0x50, 0x4E, 0x47,
  0x0D, 0x0A, 0x1A, 0x0A
]

const JPEG_SIGNATURE = [0xFF, 0xD8, 0xFF]

function toBytes(data) {
  if (!data) {
    return null
  }

  if (data instanceof Uint8Array) {
    return data
  }

  // 某些开发者工具版本会把未指定 encoding 的文件返回为二进制字符串。
  // 仅按 0～255 的字符码转换，最终仍必须通过 PNG/JPEG 文件头校验。
  if (typeof data === 'string') {
    const bytes = new Uint8Array(data.length)
    for (let index = 0; index < data.length; index += 1) {
      const code = data.charCodeAt(index)
      if (code > 0xFF) {
        return null
      }
      bytes[index] = code
    }
    return bytes
  }

  if (typeof ArrayBuffer !== 'undefined' && data instanceof ArrayBuffer) {
    return new Uint8Array(data)
  }

  if (
    typeof ArrayBuffer !== 'undefined' &&
    ArrayBuffer.isView &&
    ArrayBuffer.isView(data)
  ) {
    return new Uint8Array(data.buffer, data.byteOffset, data.byteLength)
  }

  // 微信开发者工具返回的对象可能来自另一个 JS Realm，instanceof 判断会失效；
  // 只要它保留 buffer/byteOffset/byteLength，就按 TypedArray 视图读取真实字节。
  if (
    typeof data === 'object' &&
    data.buffer &&
    typeof data.byteLength === 'number'
  ) {
    try {
      return new Uint8Array(
        data.buffer,
        Number(data.byteOffset) || 0,
        data.byteLength
      )
    } catch (error) {
      return null
    }
  }

  if (
    typeof ArrayBuffer !== 'undefined' &&
    Object.prototype.toString.call(data) === '[object ArrayBuffer]'
  ) {
    try {
      return new Uint8Array(data)
    } catch (error) {
      return null
    }
  }

  return null
}

function getDataType(data) {
  if (data === null) {
    return 'null'
  }
  if (data === undefined) {
    return 'undefined'
  }
  if (typeof data === 'string') {
    return 'string'
  }
  if (typeof ArrayBuffer !== 'undefined' && data instanceof ArrayBuffer) {
    return 'ArrayBuffer'
  }
  if (typeof ArrayBuffer !== 'undefined' && ArrayBuffer.isView && ArrayBuffer.isView(data)) {
    return data.constructor && data.constructor.name
      ? data.constructor.name
      : 'ArrayBufferView'
  }
  if (data && data.constructor && data.constructor.name) {
    return data.constructor.name
  }
  return typeof data
}

function hasSignature(bytes, signature) {
  return Boolean(
    bytes &&
    bytes.length >= signature.length &&
    signature.every((value, index) => bytes[index] === value)
  )
}

function getFileExtension(filePath) {
  if (typeof filePath !== 'string') {
    return ''
  }

  const match = filePath.match(/\.([^.\\/]+)$/)
  return match ? match[1].toLowerCase() : ''
}

function getHeaderHex(data, length = 8) {
  const bytes = toBytes(data)
  if (!bytes) {
    return ''
  }

  return Array.prototype.slice.call(bytes, 0, length)
    .map((value) => (`0${value.toString(16)}`).slice(-2))
    .join(' ')
}

function inspectPngData(data) {
  const bytes = toBytes(data)
  const isPngSignature = hasSignature(bytes, PNG_SIGNATURE)
  const isJpeg = hasSignature(bytes, JPEG_SIGNATURE)

  if (!bytes || !isPngSignature || bytes.length < 26) {
    return {
      isPng: false,
      isJpeg,
      hasAlphaChannel: false,
      width: 0,
      height: 0,
      colorType: null,
      byteLength: bytes ? bytes.length : 0,
      header: getHeaderHex(bytes),
      dataType: getDataType(data)
    }
  }

  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  const isIhdr = (
    bytes[12] === 0x49 &&
    bytes[13] === 0x48 &&
    bytes[14] === 0x44 &&
    bytes[15] === 0x52
  )
  const colorType = isIhdr ? bytes[25] : null

  return {
    isPng: isPngSignature && isIhdr,
    isJpeg: false,
    hasAlphaChannel: colorType === 4 || colorType === 6,
    width: isIhdr ? view.getUint32(16) : 0,
    height: isIhdr ? view.getUint32(20) : 0,
    colorType,
    byteLength: bytes.length,
    header: getHeaderHex(bytes),
    dataType: getDataType(data)
  }
}

function isPngFilePath(filePath) {
  return typeof filePath === 'string' && /\.png$/i.test(filePath)
}

function shouldCopyPngFile(filePath, inspection) {
  return Boolean(
    inspection &&
    inspection.isPng &&
    inspection.hasAlphaChannel &&
    !isPngFilePath(filePath)
  )
}

module.exports = {
  JPEG_SIGNATURE,
  PNG_SIGNATURE,
  getFileExtension,
  getHeaderHex,
  getDataType,
  inspectPngData,
  isPngFilePath,
  shouldCopyPngFile
}
