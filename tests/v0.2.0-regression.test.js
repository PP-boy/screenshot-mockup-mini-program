const assert = require('assert')
const fs = require('fs')
const path = require('path')
const zlib = require('zlib')

const imageSettings = require('../utils/image-settings')
const deviceFrames = require('../utils/device-frames')
const imageLayout = require('../utils/image-layout')
const share = require('../utils/share')
const pngExport = require('../utils/png-export')

const projectRoot = path.resolve(__dirname, '..')
let assertionCount = 0

function check(condition, message) {
  assert(condition, message)
  assertionCount += 1
}

function equal(actual, expected, message) {
  assert.strictEqual(actual, expected, message)
  assertionCount += 1
}

function deepEqual(actual, expected, message) {
  assert.deepStrictEqual(actual, expected, message)
  assertionCount += 1
}

function readPngCornerAlpha(data) {
  const signature = Buffer.from([0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A])
  assert(data.subarray(0, 8).equals(signature), 'PNG signature is invalid')

  let offset = 8
  let width = 0
  let height = 0
  let colorType = null
  const idat = []
  while (offset < data.length) {
    const length = data.readUInt32BE(offset)
    const type = data.subarray(offset + 4, offset + 8).toString('ascii')
    const chunk = data.subarray(offset + 8, offset + 8 + length)
    offset += length + 12
    if (type === 'IHDR') {
      width = chunk.readUInt32BE(0)
      height = chunk.readUInt32BE(4)
      colorType = chunk[9]
    } else if (type === 'IDAT') {
      idat.push(chunk)
    } else if (type === 'IEND') {
      break
    }
  }

  assert.strictEqual(colorType, 6, 'Expected non-interlaced RGBA PNG')
  const raw = zlib.inflateSync(Buffer.concat(idat))
  const bytesPerPixel = 4
  const stride = width * bytesPerPixel
  const rows = []
  let rawOffset = 0
  let previous = Buffer.alloc(stride)

  for (let rowIndex = 0; rowIndex < height; rowIndex += 1) {
    const filter = raw[rawOffset]
    rawOffset += 1
    const row = Buffer.from(raw.subarray(rawOffset, rawOffset + stride))
    rawOffset += stride
    for (let index = 0; index < stride; index += 1) {
      const left = index >= bytesPerPixel ? row[index - bytesPerPixel] : 0
      const up = previous[index]
      const upperLeft = index >= bytesPerPixel
        ? previous[index - bytesPerPixel]
        : 0
      if (filter === 1) {
        row[index] = (row[index] + left) & 0xFF
      } else if (filter === 2) {
        row[index] = (row[index] + up) & 0xFF
      } else if (filter === 3) {
        row[index] = (row[index] + Math.floor((left + up) / 2)) & 0xFF
      } else if (filter === 4) {
        const estimate = left + up - upperLeft
        const leftDistance = Math.abs(estimate - left)
        const upDistance = Math.abs(estimate - up)
        const upperLeftDistance = Math.abs(estimate - upperLeft)
        const predictor = leftDistance <= upDistance && leftDistance <= upperLeftDistance
          ? left
          : upDistance <= upperLeftDistance
            ? up
            : upperLeft
        row[index] = (row[index] + predictor) & 0xFF
      } else {
        assert.strictEqual(filter, 0, `Unsupported PNG filter ${filter}`)
      }
    }
    rows.push(row)
    previous = row
  }

  return [
    rows[0][3],
    rows[0][(width - 1) * 4 + 3],
    rows[height - 1][3],
    rows[height - 1][(width - 1) * 4 + 3]
  ]
}

function readProjectFile(relativePath) {
  return fs.readFileSync(path.join(projectRoot, relativePath), 'utf8')
}

function testPerImageSettings() {
  equal(imageSettings.resolveDefaultOrientation(200, 100), 'landscape')
  equal(imageSettings.resolveDefaultOrientation(100, 200), 'portrait')
  equal(imageSettings.resolveDefaultOrientation(100, 100), 'portrait')

  const firstImport = imageSettings.createImageRecord({
    tempFilePath: 'first.png',
    width: 200,
    height: 100
  })
  const secondImport = imageSettings.createImageRecord({
    tempFilePath: 'second.png',
    width: 100,
    height: 200
  })
  check(firstImport.id !== secondImport.id, 'Imported images need unique IDs')
  equal(firstImport.orientation, null, 'Direction waits for EXIF-normalized dimensions')
  equal(firstImport.fitMode, 'cover')

  const images = [
    imageSettings.normalizeImageRecord(Object.assign({}, firstImport, {
      width: 200,
      height: 100,
      imageInfoResolved: true
    })),
    imageSettings.normalizeImageRecord(Object.assign({}, secondImport, {
      width: 100,
      height: 200,
      imageInfoResolved: true
    }))
  ]
  deepEqual(images.map((image) => image.orientation), ['landscape', 'portrait'])

  const firstChanged = imageSettings.updateImageAtIndex(images, 0, {
    orientation: 'portrait',
    fitMode: 'safe'
  })
  equal(firstChanged[0].orientation, 'portrait')
  equal(firstChanged[0].fitMode, 'safe')
  equal(firstChanged[1].orientation, 'portrait')
  equal(firstChanged[1].fitMode, 'cover')
  equal(images[0].orientation, 'landscape', 'Original list must remain unchanged')

  const secondChanged = imageSettings.updateImageAtIndex(firstChanged, 1, {
    orientation: 'landscape',
    fitMode: 'contain'
  })
  deepEqual(secondChanged.map(imageSettings.getImageExportSettings), [
    { orientation: 'portrait', fitMode: 'safe' },
    { orientation: 'landscape', fitMode: 'contain' }
  ])

  const applyAllResult = imageSettings.applyOrientationToAll(
    secondChanged,
    'landscape'
  )
  deepEqual(applyAllResult.map((image) => image.orientation), [
    'landscape',
    'landscape'
  ])
  deepEqual(applyAllResult.map((image) => image.fitMode), ['safe', 'contain'])

  const replacement = Object.assign({}, applyAllResult[1], { rawWidth: 3024 })
  const replaced = imageSettings.replaceImageById(applyAllResult, replacement)
  deepEqual(replaced.map((image) => image.id), applyAllResult.map((image) => image.id))
  equal(replaced[1].rawWidth, 3024)

  const latestManualSettings = Object.assign({}, firstImport, {
    orientation: 'portrait',
    fitMode: 'safe'
  })
  const delayedResolution = Object.assign({}, firstImport, {
    width: 200,
    height: 100,
    rawWidth: 200,
    rawHeight: 100,
    orientation: 'landscape',
    fitMode: 'cover',
    imageInfoResolved: true
  })
  const mergedResolution = imageSettings.mergeResolvedImageRecord(
    latestManualSettings,
    delayedResolution
  )
  equal(mergedResolution.orientation, 'portrait', 'Latest manual direction wins')
  equal(mergedResolution.fitMode, 'safe', 'Latest manual fit mode wins')
  equal(mergedResolution.rawWidth, 200, 'Resolved metadata is retained')
}

function testDeviceConfiguration() {
  deepEqual(
    deviceFrames.getAvailableModels().map((model) => model.id),
    ['iphone-17-pro'],
    'Models without official assets must stay hidden'
  )
  deepEqual(deviceFrames.getDefaultColorByModel(), {
    'iphone-17-pro': 'silver',
    'iphone-16': 'black',
    'iphone-13': 'midnight'
  })
  equal(deviceFrames.getFrameConfig('iphone-16', 'black'), null)
  equal(deviceFrames.getFrameConfig('iphone-13', 'midnight'), null)

  const iphone16 = deviceFrames.getModelConfig('iphone-16')
  const iphone13 = deviceFrames.getModelConfig('iphone-13')
  equal(iphone16.hasOfficialAssets, false)
  equal(iphone16.canDisplay, false)
  equal(iphone13.hasOfficialAssets, false)
  equal(iphone13.canDisplay, false)
  equal(iphone16.frameBounds, null, 'Unmeasured geometry must not be invented')
  equal(iphone13.obstructionRect, null, 'Unmeasured notch geometry must stay empty')
  deepEqual(iphone16.colors.map((color) => color.id), [
    'black',
    'white',
    'ultramarine'
  ])
  deepEqual(iphone13.colors.map((color) => color.id), [
    'midnight',
    'starlight',
    'pink'
  ])

  const sources = [
    [1170, 2532],
    [2532, 1170],
    [1080, 2400]
  ]
  let layoutCaseCount = 0
  for (const colorId of ['silver', 'blue', 'orange']) {
    const frameConfig = deviceFrames.getFrameConfig('iphone-17-pro', colorId)
    check(frameConfig, `Missing iPhone 17 Pro ${colorId} frame configuration`)
    deepEqual(frameConfig.frameBounds, {
      x: 71,
      y: 156,
      width: 711,
      height: 1501
    })

    for (const orientation of ['portrait', 'landscape']) {
      for (const fitMode of ['cover', 'contain', 'safe']) {
        for (const [sourceWidth, sourceHeight] of sources) {
          const result = imageLayout.getCompositionLayout({
            sourceWidth,
            sourceHeight,
            frameConfig,
            orientation,
            fitMode
          })
          const expectedSize = orientation === 'landscape'
            ? [1501, 711]
            : [711, 1501]
          deepEqual([
            result.exportRect.width,
            result.exportRect.height
          ], expectedSize)
          layoutCaseCount += 1
        }
      }
    }
  }
  equal(layoutCaseCount, 54)
}

function testProjectIntegration() {
  const editorSource = readProjectFile('pages/editor/index.js')
  const saveFunction = editorSource.slice(
    editorSource.indexOf('async saveCurrentImage()'),
    editorSource.indexOf('chooseSaveScope(imageCount)')
  )
  check(saveFunction.includes('getImageExportSettings(image)'))
  check(!saveFunction.includes('const orientation = this.data.orientation'))
  check(!saveFunction.includes('const fitMode = this.data.fitMode'))
  check(editorSource.includes('prepareLandscapeExportCanvas'))
  check(editorSource.includes('resolvePendingImageSettings(images, currentImage.id)'))
  check(editorSource.includes('mergeResolvedImageRecord(latestImage, resolvedImage)'))

  const guideMarkup = readProjectFile('pages/guide/index.wxml')
  equal((guideMarkup.match(/open-type="contact"/g) || []).length, 1)
  check(!guideMarkup.includes('session-from'))
  check(!guideMarkup.includes('bindcontact'))
  for (const requiredText of [
    '1～9',
    '缩略图',
    '应用到全部',
    '避开顶部开孔',
    '保存当前图片',
    '保存全部图片',
    '前往设置'
  ]) {
    check(guideMarkup.includes(requiredText), `Guide is missing: ${requiredText}`)
  }

  const pageFiles = [
    'pages/index/index.wxml',
    'pages/editor/index.wxml',
    'pages/guide/index.wxml'
  ].map(readProjectFile)
  equal(
    pageFiles.join('\n').match(/open-type="contact"/g).length,
    1,
    'Customer service entry must only appear on the guide page'
  )

  const appConfig = JSON.parse(readProjectFile('app.json'))
  check(appConfig.pages.includes('pages/guide/index'))
  const projectConfig = JSON.parse(readProjectFile('project.config.json'))
  check(projectConfig.packOptions.ignore.some((item) => (
    item.type === 'folder' && item.value === 'tests'
  )), 'Tests directory must be excluded from the mini program package')
}

function testPngExportConfiguration() {
  const editorSource = readProjectFile('pages/editor/index.js')
  const composerSource = readProjectFile('utils/canvas-composer.js')
  const pngExportSource = readProjectFile('utils/png-export.js')

  check(editorSource.includes("fileType: 'png'"))
  check(editorSource.includes("toDataURL('image/png')"))
  check(editorSource.includes('.png'))
  check(editorSource.includes('normalizePngTempFile'))
  check(editorSource.includes('wx.getFileSystemManager().copyFile'))
  check(editorSource.includes('destPath: destinationPath'))
  check(editorSource.includes('ai-screenshot-export-'))
  check(editorSource.includes('getRuntimeInfo'))
  for (const stage of [
    'generate',
    'read',
    'validate',
    'normalizePath',
    'copy',
    'permission',
    'save'
  ]) {
    check(editorSource.includes(`'${stage}'`), `Missing export stage: ${stage}`)
  }
  check(editorSource.includes('attemptSave(1)'))
  check(editorSource.includes('cleanupGeneratedExportFiles'))
  check(editorSource.includes('wx.base64ToArrayBuffer(base64Data)'))
  check(editorSource.includes('decodeReadFileData(result.data)'))
  check(editorSource.includes('sourceDataType'))
  check(editorSource.includes("dataType: inspection.dataType"))
  check(!editorSource.includes('await this.ensureAlbumPermission()'))
  check(!editorSource.match(/wx\.authorize\s*\(/))
  check(editorSource.includes('validateTransparentCorners'))
  check(editorSource.includes('getImageData(x, y, 1, 1).data[3]'))
  check(!editorSource.match(/fileType:\s*['\"](?:jpg|jpeg)['\"]/i))
  check(!editorSource.match(/image\/jpeg/i))
  check(!composerSource.match(/fileType:\s*['\"](?:jpg|jpeg)['\"]/i))
  check(!composerSource.match(/image\/jpeg/i))
  check(pngExportSource.includes('PNG_SIGNATURE'))

  const framePath = path.join(
    projectRoot,
    'assets/device-frames/v1.0/transparent/iphone-17-pro-silver.png'
  )
  const frameData = fs.readFileSync(framePath)
  const frameInspection = pngExport.inspectPngData(frameData)
  check(frameInspection.isPng, 'Frame must have a PNG signature')
  check(frameInspection.hasAlphaChannel, 'Frame must retain an alpha channel')
  equal(frameInspection.colorType, 6, 'Frame must be RGBA PNG')
  equal(frameInspection.dataType, 'Buffer')
  deepEqual(readPngCornerAlpha(frameData), [0, 0, 0, 0])
  const frameBytes = Uint8Array.from(frameData)
  const frameArrayBufferInspection = pngExport.inspectPngData(frameBytes.buffer)
  check(frameArrayBufferInspection.isPng)
  let frameBinaryString = ''
  for (let offset = 0; offset < frameBytes.length; offset += 8192) {
    const chunk = frameBytes.subarray(offset, offset + 8192)
    frameBinaryString += String.fromCharCode.apply(null, chunk)
  }
  const frameBinaryStringInspection = pngExport.inspectPngData(
    frameBinaryString
  )
  check(frameBinaryStringInspection.isPng)
  const paddedFrame = new Uint8Array(frameBytes.length + 8)
  paddedFrame.set(frameBytes, 4)
  const frameViewInspection = pngExport.inspectPngData(
    paddedFrame.subarray(4, 4 + frameBytes.length)
  )
  check(frameViewInspection.isPng)
  equal(frameViewInspection.header, '89 50 4e 47 0d 0a 1a 0a')
  check(pngExport.isPngFilePath('/tmp/export-0.png'))
  check(!pngExport.isPngFilePath('/tmp/export-0.jpg'))
  equal(pngExport.getFileExtension('/tmp/wxfile-export'), '')
  equal(pngExport.getFileExtension('/tmp/wxfile-export.jpg'), 'jpg')
  equal(pngExport.getFileExtension('/tmp/wxfile-export.png'), 'png')
  equal(
    pngExport.getFileExtension('http://usr/ai-screenshot-export-1-0-1.png'),
    'png'
  )
  check(pngExport.shouldCopyPngFile('/tmp/wxfile-export', frameInspection))
  check(pngExport.shouldCopyPngFile('/tmp/wxfile-export.jpg', frameInspection))
  check(!pngExport.shouldCopyPngFile('/tmp/wxfile-export.png', frameInspection))
  check(!pngExport.shouldCopyPngFile(
    'http://usr/ai-screenshot-export-1786024477793-0-2.png',
    frameInspection
  ))
  equal(
    pngExport.getHeaderHex(frameData),
    '89 50 4e 47 0d 0a 1a 0a'
  )

  const jpegInspection = pngExport.inspectPngData(
    Buffer.from([0xFF, 0xD8, 0xFF, 0xE0, 0x00, 0x10])
  )
  check(jpegInspection.isJpeg, 'JPEG data must be detected by content')
  check(!jpegInspection.isPng, 'JPEG data must not be treated as PNG')
  check(!jpegInspection.hasAlphaChannel)
  check(!pngExport.shouldCopyPngFile('/tmp/wxfile-export.jpg', jpegInspection))
  const invalidInspection = pngExport.inspectPngData(Uint8Array.from([1, 2, 3, 4]))
  check(!invalidInspection.isPng)
  check(invalidInspection.header === '01 02 03 04')
  check(!editorSource.match(/filePath\.replace\([^\n]*\.png/))
  check((editorSource.match(/wx\.saveImageToPhotosAlbum\(/g) || []).length === 1)

  const saveSource = editorSource.slice(
    editorSource.indexOf('async saveCurrentImage()'),
    editorSource.indexOf('chooseSaveScope(imageCount)')
  )
  check((saveSource.match(/savePngToAlbum\(/g) || []).length >= 1)
  check(saveSource.includes('for (let index = 0; index < images.length; index += 1)'))
  check(saveSource.includes('exportCanvasToPng'))
}

function testSaveSuccessModal() {
  const editorSource = readProjectFile('pages/editor/index.js')
  const editorMarkup = readProjectFile('pages/editor/index.wxml')
  const editorStyles = readProjectFile('pages/editor/index.wxss')
  const successNoticeMethodStart = editorSource.indexOf('\n  markSaveSuccessNoticeRead()')
  const saveFunction = editorSource.slice(
    editorSource.indexOf('async saveCurrentImage()'),
    successNoticeMethodStart
  )
  const successNoticeMethod = editorSource.slice(
    successNoticeMethodStart,
    editorSource.indexOf('noop() {}')
  )
  const closeModalMethod = editorSource.slice(
    editorSource.indexOf('closeSaveSuccessModal()'),
    editorSource.indexOf('noop() {}')
  )

  check(editorSource.includes('showSaveSuccessModal: false'))
  check(editorSource.includes("SAVE_SUCCESS_NOTICE_STORAGE_KEY = 'screenshot_shell.save_success_original_read_v1'"))
  check(editorSource.includes('loadSaveSuccessNoticeState()'))
  check(editorSource.includes('wx.getStorageSync(SAVE_SUCCESS_NOTICE_STORAGE_KEY)'))
  check(editorSource.includes('wx.setStorageSync(SAVE_SUCCESS_NOTICE_STORAGE_KEY, true)'))
  check(editorSource.includes('markSaveSuccessNoticeRead()'))
  check(editorSource.includes('let savedCount = 0'))
  check(editorSource.includes('savedCount += 1'))
  check(editorSource.includes("throw new Error('save-count-mismatch')"))
  check(saveFunction.indexOf('await this.savePngToAlbum(tempFilePath)') !== -1)
  check(saveFunction.indexOf('await this.savePngToAlbum(tempFilePath)') < saveFunction.indexOf('this.markSaveSuccessNoticeRead()'))
  check(saveFunction.indexOf('this.markSaveSuccessNoticeRead()') < saveFunction.indexOf('this.setData({ showSaveSuccessModal: true })'))
  check(saveFunction.includes('if (!this.hasShownSaveSuccessModal)'))
  check(editorSource.includes('this.setData({ showSaveSuccessModal: true })'))
  check(editorSource.includes('title: successTitle'))
  check(editorSource.includes('closeSaveSuccessModal()'))
  check(successNoticeMethod.includes('this.hasReadSaveSuccessNotice = true'))
  check(successNoticeMethod.includes('wx.setStorageSync(SAVE_SUCCESS_NOTICE_STORAGE_KEY, true)'))
  check(!closeModalMethod.includes('wx.setStorageSync'))
  check(!closeModalMethod.includes('savePngToAlbum'))
  check(saveFunction.includes('if (this.data.isSaving || !this.validateExport())'))
  check(!saveFunction.includes('this.markSaveSuccessNoticeRead()\n        this.setData({ showSaveSuccessModal: true })'))
  check(editorMarkup.includes('class="save-success-modal"'))
  check(editorMarkup.includes('透明 PNG 已保存'))
  check(editorMarkup.includes('<text class="save-success-modal__check">✓</text>'))
  check(editorMarkup.includes('微信发送时，记得勾选'))
  check(editorMarkup.includes('「原图」'))
  check(editorMarkup.includes('未勾选可能丢失透明背景'))
  check(editorMarkup.includes('选择图片'))
  check(editorMarkup.includes('勾选'))
  check(editorMarkup.includes('发送'))
  check(editorMarkup.includes('我知道了'))
  check(editorMarkup.includes('catchtouchmove="noop"'))
  check(editorStyles.includes('.save-success-modal__mask'))
  check(editorStyles.includes('.save-success-modal__icon'))
  const successIconStyle = editorStyles.slice(
    editorStyles.indexOf('.save-success-modal__icon'),
    editorStyles.indexOf('.save-success-modal__check')
  )
  check(successIconStyle.includes('width: 64px'))
  check(successIconStyle.includes('height: 64px'))
  check(successIconStyle.includes('border-radius: 16px'))
  check(successIconStyle.includes('align-items: center'))
  check(successIconStyle.includes('justify-content: center'))
  check(!successIconStyle.includes('transform: rotate'))
  const successCheckStyle = editorStyles.slice(
    editorStyles.indexOf('.save-success-modal__check'),
    editorStyles.indexOf('.save-success-modal__title')
  )
  check(successCheckStyle.includes('font-size: 29px'))
  check(successCheckStyle.includes('line-height: 30px'))
  check(editorStyles.includes('.save-success-steps'))
  check(editorStyles.includes('.save-success-step__checkbox'))
  check(editorStyles.includes('.save-success-modal__button'))
  check(editorStyles.includes('@keyframes save-success-icon-in'))
}

function testSharingConfiguration() {
  const expectedTitle = '给截图加个壳，张张都出片'
  const appMessage = share.getHomeShareAppMessage()
  const editorMessage = share.getEditorShareAppMessage()
  const timelineMessage = share.getHomeShareTimeline()

  equal(appMessage.title, expectedTitle)
  equal(appMessage.path, '/pages/index/index')
  check(!Object.prototype.hasOwnProperty.call(appMessage, 'imageUrl'))
  check(!Object.prototype.hasOwnProperty.call(appMessage, 'query'))
  equal(editorMessage.title, expectedTitle)
  equal(editorMessage.path, '/pages/index/index')
  equal(editorMessage.imageUrl, '/assets/device-frames/v1.0/transparent/iphone-17-pro-silver.png')
  check(!Object.prototype.hasOwnProperty.call(editorMessage, 'query'))
  equal(timelineMessage.title, expectedTitle)
  equal(timelineMessage.query, '')
  check(!Object.prototype.hasOwnProperty.call(timelineMessage, 'imageUrl'))

  const previousWx = global.wx
  const shareMenuCalls = []
  global.wx = {
    showShareMenu(options) {
      shareMenuCalls.push(options)
    }
  }
  share.enablePageShare(true)
  share.enablePageShare(false)
  equal(JSON.stringify(shareMenuCalls), JSON.stringify([
    { menus: ['shareAppMessage', 'shareTimeline'] },
    { menus: ['shareAppMessage'] }
  ]))
  if (previousWx === undefined) {
    delete global.wx
  } else {
    global.wx = previousWx
  }

  const indexSource = readProjectFile('pages/index/index.js')
  const editorSource = readProjectFile('pages/editor/index.js')
  const guideSource = readProjectFile('pages/guide/index.js')
  check(indexSource.includes("wx.showShareMenu({"))
  check(indexSource.includes("menus: ['shareAppMessage', 'shareTimeline']"))
  check(indexSource.includes("console.log('[share] showShareMenu success'"))
  check(indexSource.includes("console.error('[share] showShareMenu fail'"))
  check(indexSource.includes('onShareAppMessage()'))
  check(indexSource.includes('onShareTimeline()'))
  check(indexSource.includes("require('../../utils/share')"))
  check(indexSource.includes('return getHomeShareAppMessage()'))
  check(indexSource.includes('return getHomeShareTimeline()'))
  check(editorSource.includes('enablePageShare()'))
  check(editorSource.includes('onShareAppMessage()'))
  check(!editorSource.includes('onShareTimeline()'))
  check(guideSource.includes('enablePageShare()'))
  check(guideSource.includes('onShareAppMessage()'))
}

testPerImageSettings()
testDeviceConfiguration()
testProjectIntegration()
testPngExportConfiguration()
testSaveSuccessModal()
testSharingConfiguration()

console.log(`V0.2.0 phase-one regression: PASS (${assertionCount} assertions)`)
