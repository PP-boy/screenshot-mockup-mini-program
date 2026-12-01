const assert = require('assert')
const fs = require('fs')
const path = require('path')
const zlib = require('zlib')

const imageSettings = require('../utils/image-settings')
const imagePicker = require('../utils/image-picker')
const deviceFrames = require('../utils/device-frames')
const imageLayout = require('../utils/image-layout')
const share = require('../utils/share')
const pngExport = require('../utils/png-export')
const imageSafety = require('../utils/image-safety')
const cloudEnvConfig = require('../utils/cloud-config')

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
  equal(firstImport.fitMode, 'cover', '新选图片必须默认铺满裁切')
  equal(
    imageSettings.normalizeImageRecord({ tempFilePath: 'legacy.png' }).fitMode,
    'cover',
    '旧会话缺少适配模式时也必须回退铺满裁切'
  )
  equal(
    imageSettings.getImageExportSettings({ tempFilePath: 'invalid.png', fitMode: 'unknown' }).fitMode,
    'cover',
    '无效适配模式导出时不得回退完整留白'
  )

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

  const latestCroppedImage = Object.assign({}, firstImport, {
    orientation: 'portrait',
    fitMode: 'cover',
    cropSetting: {
      signature: 'iphone-17:black:portrait:cover',
      rect: { x: 0.1, y: 0, width: 0.25, height: 1 },
      canonicalRect: { x: 0.1, y: 0, width: 0.25, height: 1 }
    }
  })
  const delayedSafetyResult = Object.assign({}, firstImport, {
    contentSafetyStatus: 'pass'
  })
  const mergedSafety = imageSettings.mergeSafetyResultImage(
    latestCroppedImage,
    delayedSafetyResult
  )
  equal(mergedSafety.contentSafetyStatus, 'pass', '安全检测晚返回仍要写入通过状态')
  deepEqual(mergedSafety.cropSetting, latestCroppedImage.cropSetting, '安全检测晚返回不得覆盖已确认裁切')
  equal(mergedSafety.orientation, 'portrait', '安全检测晚返回不得覆盖已选方向')
  equal(mergedSafety.fitMode, 'cover', '安全检测晚返回不得覆盖适配模式')

  const latestRestoredImage = Object.assign({}, latestCroppedImage, {
    cropSetting: null
  })
  const staleResolvedCrop = Object.assign({}, delayedResolution, {
    cropSetting: latestCroppedImage.cropSetting
  })
  const mergedRestoredCrop = imageSettings.mergeResolvedImageRecord(
    latestRestoredImage,
    staleResolvedCrop
  )
  equal(
    mergedRestoredCrop.cropSetting,
    null,
    '恢复原图后，晚到的旧图片信息不得重新写回已清除的裁切'
  )
}

function testImagePickerCompatibility() {
  const files = imagePicker.normalizeChosenImageFiles({
    tempFilePaths: ['first.png', 'second.png'],
    tempFiles: [
      { path: 'first.png', size: 10 },
      { tempFilePath: 'second.png', size: 20 }
    ]
  })
  deepEqual(files.map((file) => file.tempFilePath), ['first.png', 'second.png'])

  let chosenWith = ''
  imagePicker.chooseImages({
    chooseImage(options) {
      chosenWith = 'chooseImage'
      equal(options.count, 9)
      deepEqual(options.sourceType, ['album'])
      deepEqual(options.sizeType, ['original'])
      options.success({ tempFilePaths: ['picked.png'] })
    },
    chooseMedia() {
      chosenWith = 'chooseMedia'
    }
  }, {
    count: 9,
    success(result) {
      equal(result[0].tempFilePath, 'picked.png')
    }
  })
  equal(chosenWith, 'chooseImage', '图片专用入口应优先使用当前运行时更稳定的 chooseImage')
}

function testDeviceConfiguration() {
  deepEqual(
    deviceFrames.getAvailableModels().map((model) => model.id),
    ['iphone-17-pro', 'iphone-17'],
    'Only models with ready assets are visible'
  )
  deepEqual(deviceFrames.getDefaultColorByModel(), {
    'iphone-17-pro': 'silver',
    'iphone-17': 'black',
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
  check(saveFunction.includes('composeImageForOutput(images[index], canvas)'))
  check(editorSource.includes('async composeImageForOutput(image, canvas)'))
  check(editorSource.includes('const imageSettings = getImageExportSettings(resolvedImage)'))
  check(!saveFunction.includes('const orientation = this.data.orientation'))
  check(!saveFunction.includes('const fitMode = this.data.fitMode'))
  check(editorSource.includes('prepareLandscapeExportCanvas'))
  check(editorSource.includes('resolvePendingImageSettings(decoratedImages, currentImage.id)'))
  check(editorSource.includes('mergeResolvedImageRecord(latestImage, resolvedImage)'))
  check(editorSource.includes('mergeSafetyResultImage(latestImage, image)'))
  check(readProjectFile('pages/index/index.js').includes('mergeSafetyResultImage(latestImage, checkedImage)'))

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
  check(appConfig.subPackages.some((item) => item.root === 'packages/iphone17-black'))
  check(appConfig.subPackages.some((item) => item.root === 'packages/studio-tools'))
  const projectConfig = JSON.parse(readProjectFile('project.config.json'))
  check(projectConfig.packOptions.ignore.some((item) => (
    item.type === 'folder' && item.value === 'tests'
  )), 'Tests directory must be excluded from the mini program package')
  equal(
    projectConfig.setting.ignoreDevUnusedFiles,
    false,
    '分包运行时引用的共享编辑页文件不能被构建器按未使用文件排除'
  )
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
    editorSource.indexOf('async performSaveRequest(images, successTitle)'),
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
  check(editorSource.includes('async saveCurrentImage()'))
  check(editorSource.includes('startSaveRequest(request)'))
  check(saveFunction.includes('this.data.isSaving || !this.validateExport(images)'))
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

function testImageSafetyConfiguration() {
  const appSource = readProjectFile('app.js')
  const indexSource = readProjectFile('pages/index/index.js')
  const editorSource = readProjectFile('pages/editor/index.js')
  const homeMarkup = readProjectFile('pages/index/index.wxml')
  const guideMarkup = readProjectFile('pages/guide/index.wxml')
  const cloudConfigSource = readProjectFile('utils/cloud-config.js')
  const safetySource = readProjectFile('utils/image-safety.js')
  const cloudSource = readProjectFile('cloudfunctions/checkImageSafety/index.js')
  const cloudConfig = JSON.parse(readProjectFile('cloudfunctions/checkImageSafety/config.json'))
  const cloudPackage = JSON.parse(readProjectFile('cloudfunctions/checkImageSafety/package.json'))
  const projectConfig = JSON.parse(readProjectFile('project.config.json'))

  check(appSource.includes('wx.cloud.init'))
  check(appSource.includes('getCloudEnvId'))
  check(!appSource.includes('wx.cloud.DYNAMIC_CURRENT_ENV'))
  check(appSource.includes("console.log('[cloud] init:before'"))
  check(appSource.includes("console.log('[cloud] init:after'"))
  check(appSource.includes('envConfigured'))
  check(appSource.includes('cloudApiAvailable'))
  check(appSource.includes('initInvoked'))
  const expectedCloudEnvId = 'cloud1-d1g0dbdxddc70a621'
  equal(cloudEnvConfig.CLOUD_ENV_ID, expectedCloudEnvId)
  equal(cloudEnvConfig.getCloudEnvId(), expectedCloudEnvId)
  check(cloudEnvConfig.CLOUD_ENV_ID.length > 0)
  equal(cloudEnvConfig.CLOUD_ENV_ID.trim(), cloudEnvConfig.CLOUD_ENV_ID)
  check(cloudConfigSource.includes(`const CLOUD_ENV_ID = '${expectedCloudEnvId}'`))
  check(cloudConfigSource.includes('getCloudEnvId'))
  equal(projectConfig.cloudfunctionRoot, 'cloudfunctions/')
  check(indexSource.includes('checkImagesSafetyIndividually(images, {'))
  check(indexSource.includes("publishSafetyUpdate({ type: 'progress', progress })"))
  check(indexSource.includes("type: 'image-result'"))
  check(!indexSource.includes('wx.showLoading'))
  check(indexSource.includes('app.globalData.selectedImages = images'))
  check(!indexSource.includes('this.data.isChoosing || this.data.isCheckingSafety'))
  check(editorSource.includes('checkImagesSafetyIndividually(images, {'))
  check(editorSource.includes("type: 'image-result'"))
  check(editorSource.includes('安全检测中，可继续编辑'))
  const editorAddStart = editorSource.indexOf('async addImages()')
  const editorAddEnd = editorSource.indexOf('removeCurrentImage()', editorAddStart)
  check(editorAddStart !== -1 && editorAddEnd > editorAddStart)
  check(!editorSource.slice(editorAddStart, editorAddEnd).includes('wx.showLoading'))
  check(editorSource.includes('isImageSafetyPassed'))
  check(editorSource.includes('有图片未通过安全检测，请删除或重选'))
  check(editorSource.includes('isCheckingSafety'))
  check(editorSource.includes('this.data.isChoosingMore'))
  check(!editorSource.slice(editorAddStart, editorAddEnd).includes('this.data.isCheckingSafety'))
  check(editorSource.includes('queueEditorSafetyChecks(additions, Date.now())'))
  check(editorSource.includes('editorSafetyQueueTail'))
  check(editorSource.includes('const pending = images.filter'))
  check(editorSource.includes('saveSafetyText'))
  check(homeMarkup.includes('检测副本临时上传，检测后请求删除；原图仅在本机合成。'))
  check(guideMarkup.includes('临时上传至微信云开发，由微信内容安全服务检测'))
  check(guideMarkup.includes('检测结束后请求删除云端副本'))
  check(safetySource.includes('cloud.uploadFile'))
  check(safetySource.includes('cloud.callFunction'))
  check(safetySource.includes('cloud.deleteFile'))
  check(safetySource.includes("'getFileInfo'"))
  check(!safetySource.includes('wxApi.getFileInfo'))
  check(safetySource.includes('http-tmp'))
  check(safetySource.includes('prepareDetectionCopies'))
  check(safetySource.includes('DETECTION_MAX_BYTES'))
  check(safetySource.includes('DETECTION_MAX_WIDTH'))
  check(safetySource.includes('DETECTION_MAX_HEIGHT'))
  check(safetySource.includes("fileType: 'jpg'"))
  check(safetySource.includes("contentType: 'image/jpeg'"))
  check(safetySource.includes('getDetectionPlan'))
  check(safetySource.includes('cleanupDetectionFiles'))
  check(safetySource.includes("name: 'checkImageSafety'"))
  check(safetySource.includes('DEFAULT_IMAGE_CHECK_CONCURRENCY = 2'))
  check(safetySource.includes('DEFAULT_DETECTION_COPY_CONCURRENCY = 2'))
  check(safetySource.includes('checkDetectionCopies'))
  check(safetySource.includes('await Promise.all(workers)'))
  check(safetySource.includes("throw createSafetyError('image-safety-error'"))
  check(cloudSource.includes('cloud.openapi.security.imgSecCheck'))
  check(cloudSource.includes('cloud.DYNAMIC_CURRENT_ENV'))
  check(cloudSource.includes('cloud.downloadFile'))
  check(cloudSource.includes('cloud.deleteFile'))
  check(cloudSource.includes('finally'))
  check(cloudSource.includes("event.source !== 'detection-copy'"))
  check(cloudSource.includes("contentType !== 'image/jpeg'"))
  check(cloudSource.includes("decision: 'blocked'"))
  check(cloudConfig.permissions.openapi.includes('security.imgSecCheck'))
  equal(cloudPackage.dependencies['wx-server-sdk'], '^4.0.2')
  check(!cloudSource.match(/appsecret|access_token|token\s*[:=]/i))
  check(!safetySource.match(/console\.(log|error|warn)[^\n]*(tempFilePath|fileID|base64|ArrayBuffer)/i))
  check(safetySource.includes('diagnostics.startPhase'))
  check(safetySource.includes('diagnostics.completePhase'))
  check(safetySource.includes('diagnostics.failPhase'))
  ;[
    'preprocess:plan',
    'canvasExport:start',
    'canvasExport:success',
    'validate:start',
    'fileInfo:success',
    'fileInfo:fail',
    'fileRead:success',
    'fileRead:fail',
    'validate:success',
    'localCleanup:start',
    'localCleanup:success',
    'localCleanup:fail'
  ].forEach((stage) => check(safetySource.includes(`'${stage}'`)))

  const homeCheckIndex = indexSource.lastIndexOf('startBackgroundSafetyChecks(images, startedAt)')
  const homeNavigateIndex = indexSource.indexOf("url: '/packages/iphone17-black/pages/editor/index'")
  check(homeCheckIndex !== -1 && homeCheckIndex > homeNavigateIndex)
  const editorCheckIndex = editorSource.indexOf('checkImagesSafetyIndividually(images, {')
  const editorAppendIndex = editorSource.indexOf('this.data.images.concat(additions)')
  check(editorCheckIndex !== -1 && editorAppendIndex !== -1 && editorAppendIndex < editorCheckIndex)

  equal(imageSafety.normalizeSafetyResult({ result: { decision: 'pass' } }).status, 'pass')
  equal(imageSafety.normalizeSafetyResult({ result: { decision: 'blocked' } }).status, 'blocked')
  equal(imageSafety.normalizeSafetyResult({ result: { decision: 'review' } }).status, 'blocked')
  equal(imageSafety.normalizeSafetyResult({ errCode: 87014 }).status, 'blocked')
  equal(imageSafety.getImageContentType({ fileType: 'png' }), 'image/png')
  equal(imageSafety.getImageContentType({ tempFilePath: 'upload.jpg' }), 'image/jpeg')
  equal(imageSafety.getSafetyFailureMessage({ code: 'image-safety-blocked' }), '图片内容未通过安全检测，请更换图片后重试。请勿上传违规内容。')
  equal(imageSafety.getSafetyFailureMessage({ code: 'image-safety-error' }), '图片检测暂时失败，请检查网络后重试。')
}

async function testImageSafetyRuntime() {
  const callLog = []
  const progressLog = []
  let resultIndex = 0
  const cleanupLog = []
  const prepareDetectionCopies = async (image) => ([{
    tempFilePath: `detection-copy/${image.tempFilePath}`,
    fileType: 'jpg'
  }])
  const cleanupDetectionFiles = async (wxApi, files) => {
    cleanupLog.push(files.map((file) => file.tempFilePath))
  }
  const mockWx = {
    cloud: {
      uploadFile(options) {
        callLog.push(`upload:${options.filePath}`)
        options.success({ fileID: `cloud-file-${resultIndex}` })
      },
      callFunction(options) {
        callLog.push(`check:${options.data.fileID}`)
        options.success({ result: { decision: resultIndex++ === 0 ? 'pass' : 'pass' } })
      },
      deleteFile(options) {
        callLog.push(`delete:${options.fileList[0]}`)
        options.success({})
      }
    }
  }
  const safeImages = await imageSafety.checkImagesSafety([
    { tempFilePath: 'first.png' },
    { tempFilePath: 'second.jpg' }
  ], {
    wxApi: mockWx,
    cloudEnvId: 'test-env',
    prepareDetectionCopies,
    cleanupDetectionFiles,
    onProgress(progress) {
      progressLog.push(progress)
    }
  })
  equal(safeImages.length, 2)
  check(safeImages.every((image) => image.contentSafetyStatus === 'pass'))
  equal(callLog.filter((item) => item.indexOf('upload:') === 0).length, 2)
  equal(callLog.filter((item) => item.indexOf('check:') === 0).length, 2)
  equal(callLog.filter((item) => item.indexOf('delete:') === 0).length, 2)
  check(callLog.every((item) => item.indexOf('upload:detection-copy/') === 0 || item.indexOf('upload:') !== 0))
  equal(cleanupLog.length, 2)
  equal(progressLog[0].completed, 0)
  equal(progressLog[progressLog.length - 1].completed, 2)
  check(progressLog.every((progress) => progress.total === 2))

  let concurrentCalls = 0
  let maximumConcurrentCalls = 0
  const concurrentWx = {
    cloud: {
      uploadFile(options) {
        options.success({ fileID: `concurrent-${options.filePath}` })
      },
      callFunction(options) {
        concurrentCalls += 1
        maximumConcurrentCalls = Math.max(maximumConcurrentCalls, concurrentCalls)
        setTimeout(() => {
          concurrentCalls -= 1
          options.success({ result: { decision: 'pass' } })
        }, 8)
      },
      deleteFile(options) {
        options.success({})
      }
    }
  }
  await imageSafety.checkImagesSafety([
    { tempFilePath: 'concurrent-a.png' },
    { tempFilePath: 'concurrent-b.png' },
    { tempFilePath: 'concurrent-c.png' }
  ], {
    wxApi: concurrentWx,
    cloudEnvId: 'test-env',
    prepareDetectionCopies,
    cleanupDetectionFiles
  })
  equal(maximumConcurrentCalls, 2)

  const blockedLog = []
  let blockedIndex = 0
  const blockedWx = {
    cloud: {
      uploadFile(options) {
        const fileID = `blocked-file-${blockedIndex}`
        blockedLog.push(`upload:${fileID}`)
        options.success({ fileID })
      },
      callFunction(options) {
        const decision = blockedIndex++ === 0 ? 'pass' : 'blocked'
        blockedLog.push(`check:${decision}`)
        options.success({ result: { decision } })
      },
      deleteFile(options) {
        blockedLog.push(`delete:${options.fileList[0]}`)
        options.success({})
      }
    }
  }
  let blockedError = null
  try {
      await imageSafety.checkImagesSafety([
      { tempFilePath: 'first.png' },
      { tempFilePath: 'blocked.png' },
      { tempFilePath: 'not-reached.png' }
    ], {
      wxApi: blockedWx,
      cloudEnvId: 'test-env',
      prepareDetectionCopies,
      cleanupDetectionFiles
    })
  } catch (error) {
    blockedError = error
  }
  equal(blockedError && blockedError.code, 'image-safety-blocked')
  const blockedCheckCount = blockedLog.filter((item) => item.indexOf('check:') === 0).length
  check(blockedCheckCount >= 2 && blockedCheckCount <= 3)
  equal(blockedLog.filter((item) => item.indexOf('delete:') === 0).length, blockedCheckCount)
  equal(cleanupLog.length, 5 + blockedCheckCount)

  const failedLog = []
  const failedWx = {
    cloud: {
      uploadFile(options) {
        failedLog.push('upload')
        options.success({ fileID: 'failed-file' })
      },
      callFunction(options) {
        failedLog.push('check')
        options.fail({ errMsg: 'request:fail timeout' })
      },
      deleteFile(options) {
        failedLog.push('delete')
        options.success({})
      }
    }
  }
  let failedError = null
  try {
    await imageSafety.checkImageSafety({ tempFilePath: 'timeout.png' }, 0, {
      wxApi: failedWx,
      cloudEnvId: 'test-env',
      prepareDetectionCopies,
      cleanupDetectionFiles
    })
  } catch (error) {
    failedError = error
  }
  equal(failedError && failedError.code, 'image-safety-error')
  check(failedLog.includes('delete'))

  let unavailableError = null
  let unavailableUploadCount = 0
  const unconfiguredWx = {
    cloud: {
      uploadFile() {
        unavailableUploadCount += 1
      }
    }
  }
  try {
    await imageSafety.checkImageSafety({ tempFilePath: 'no-cloud.png' }, 0, {
      wxApi: unconfiguredWx,
      prepareDetectionCopies,
      cleanupDetectionFiles
    })
  } catch (error) {
    unavailableError = error
  }
  equal(unavailableError && unavailableError.code, 'image-safety-unavailable')
  equal(unavailableUploadCount, 0)
}

async function captureSafetyDiagnostics(run) {
  const events = []
  const previousLog = console.log
  const previousError = console.error
  console.log = (label, payload) => {
    if (label === '[safety]') {
      events.push({ level: 'log', payload })
    }
  }
  console.error = (label, payload) => {
    if (label === '[safety]') {
      events.push({ level: 'error', payload })
    }
  }
  try {
    await run()
  } finally {
    console.log = previousLog
    console.error = previousError
  }
  return events
}

async function testSafetyDiagnostics() {
  const prepareDetectionCopies = async () => ([{
    tempFilePath: 'http://usr/private-detection-copy.jpg',
    fileType: 'jpg',
    size: 12345
  }])
  const cleanupDetectionFiles = async () => undefined
  const successWx = {
    env: { USER_DATA_PATH: 'wxfile://usr' },
    cloud: {
      uploadFile(options) {
        options.success({ fileID: 'cloud://private-file-id' })
      },
      callFunction(options) {
        options.success({ result: { decision: 'pass' } })
      },
      deleteFile(options) {
        options.success({})
      }
    }
  }
  const successEvents = await captureSafetyDiagnostics(() => imageSafety.checkImageSafety({
    tempFilePath: '/private/original-image.png'
  }, 0, {
    wxApi: successWx,
    cloudEnvId: 'test-env',
    prepareDetectionCopies,
    cleanupDetectionFiles,
    enableDiagnostics: true
  }))
  const successPayloads = successEvents.map((event) => event.payload)
  const successStages = successPayloads.map((payload) => payload.stage)
  check(successStages.includes('safety:start'))
  check(successStages.includes('preprocess:success'))
  check(successStages.includes('upload:start'))
  check(successStages.includes('upload:success'))
  check(successStages.includes('callFunction:start'))
  check(successStages.includes('callFunction:success'))
  check(successStages.includes('cloudDelete:start'))
  check(successStages.includes('cloudDelete:success'))
  check(successStages.includes('safety:success'))
  check(successStages.indexOf('upload:start') < successStages.indexOf('callFunction:start'))
  const successLogText = JSON.stringify(successPayloads)
  check(!successLogText.includes('/private/detection-copy.jpg'))
  check(!successLogText.includes('/private/original-image.png'))
  check(!successLogText.includes('cloud://private-file-id'))
  check(successPayloads.every((payload) => payload.requestId && payload.imageIndex === 0))
  check(successPayloads.every((payload) => Number.isFinite(payload.elapsedMs)))

  const failedWx = {
    cloud: {
      uploadFile(options) {
        options.fail({ errMsg: 'upload:fail http://usr/private-path', errCode: 500 })
      },
      callFunction() {
        throw new Error('callFunction should not run after upload failure')
      }
    }
  }
  let failedError = null
  const failedEvents = await captureSafetyDiagnostics(async () => {
    try {
      await imageSafety.checkImageSafety({ tempFilePath: 'failed.png' }, 2, {
        wxApi: failedWx,
        cloudEnvId: 'test-env',
        prepareDetectionCopies,
        cleanupDetectionFiles,
        enableDiagnostics: true
      })
    } catch (error) {
      failedError = error
    }
  })
  equal(failedError && failedError.code, 'image-safety-error')
  const failedPayloads = failedEvents.map((event) => event.payload)
  const failurePayload = failedPayloads.find((payload) => payload.stage === 'safety:fail')
  check(failurePayload)
  equal(failurePayload.lastCompletedStage, 'preprocess:success')
  equal(failurePayload.errCode, 500)
  check(String(failurePayload.errMsg).includes('[path]'))
  check(!JSON.stringify(failedPayloads).includes('http://usr/private-path'))
}

function createDetectionPreprocessWx(factoryOptions = {}) {
  const exportLog = []
  const deletedPaths = []
  const sizes = Object.create(null)
  let exportIndex = 0
  const readDataMode = factoryOptions.readDataMode || 'offset'
  const filePathForExport = factoryOptions.filePath || 'http://usr/detection-0.jpg'
  const readData = () => {
    const backing = new Uint8Array(12)
    backing[2] = 0xFF
    backing[3] = 0xD8
    backing[4] = 0xFF
    const validBytes = backing.subarray(2, 10)
    if (readDataMode === 'arraybuffer') {
      return validBytes.slice().buffer
    }
    if (readDataMode === 'uint8array') {
      return new Uint8Array(validBytes)
    }
    if (readDataMode === 'empty') {
      return new Uint8Array(0)
    }
    if (readDataMode === 'invalid') {
      return 'not-binary-data'
    }
    return validBytes
  }

  const wxApi = {
    createOffscreenCanvas(options) {
      const context = {
        globalAlpha: 1,
        globalCompositeOperation: 'source-over',
        setTransform() {},
        clearRect() {},
        drawImage() {}
      }
      return {
        width: options.width,
        height: options.height,
        getContext() {
          return context
        },
        createImage() {
          const image = {}
          Object.defineProperty(image, 'src', {
            set() {
              setTimeout(() => image.onload(), 0)
            }
          })
          return image
        }
      }
    },
    canvasToTempFilePath(options) {
      const filePath = typeof filePathForExport === 'function'
        ? filePathForExport(exportIndex)
        : filePathForExport.replace('detection-0', `detection-${exportIndex}`)
      exportIndex += 1
      exportLog.push({
        filePath,
        fileType: options.fileType,
        quality: options.quality,
        width: options.width,
        height: options.height
      })
      sizes[filePath] = options.quality >= 0.82 ? 1_200_000 : 600_000
      options.success({ tempFilePath: filePath })
    },
    getFileSystemManager() {
      return {
        getFileInfo(options) {
          if (Object.prototype.hasOwnProperty.call(factoryOptions, 'fileInfoResult')) {
            options.success(factoryOptions.fileInfoResult)
            return
          }
          const configuredSize = Object.prototype.hasOwnProperty.call(factoryOptions, 'sizeValue')
            ? factoryOptions.sizeValue
            : sizes[options.filePath] || 600_000
          options.success({
            size: configuredSize
          })
        },
        readFile(options) {
          if (readDataMode === 'direct-result') {
            options.success(readData())
            return
          }
          options.success({ data: readData() })
        },
        unlink(options) {
          deletedPaths.push(options.filePath)
          options.success({})
        }
      }
    }
  }

  return { wxApi, exportLog, deletedPaths }
}

async function testDetectionPreprocessingRuntime() {
  const boundaryPlan = imageSafety.getDetectionPlan(750, 1334)
  equal(boundaryPlan.length, 1)
  equal(boundaryPlan[0].width, 750)
  equal(boundaryPlan[0].height, 1334)

  const ordinaryPlan = imageSafety.getDetectionPlan(1600, 900)
  equal(ordinaryPlan.length, 1)
  check(ordinaryPlan[0].width <= imageSafety.DETECTION_MAX_WIDTH)
  check(ordinaryPlan[0].height <= imageSafety.DETECTION_MAX_HEIGHT)

  const longPlan = imageSafety.getDetectionPlan(1200, 6000)
  check(longPlan.length > 1)
  check(longPlan.every((slice) => (
    slice.width <= imageSafety.DETECTION_MAX_WIDTH &&
    slice.height <= imageSafety.DETECTION_MAX_HEIGHT
  )))
  equal(longPlan[0].sourceY, 0)
  equal(
    longPlan[longPlan.length - 1].sourceY +
      longPlan[longPlan.length - 1].sourceHeight,
    6000
  )

  const ordinaryRuntime = createDetectionPreprocessWx()
  const ordinaryCopies = await imageSafety.prepareDetectionCopies({
    tempFilePath: 'original-large.png',
    width: 1600,
    height: 900
  }, { wxApi: ordinaryRuntime.wxApi })
  equal(ordinaryCopies.length, 1)
  check(ordinaryCopies[0].tempFilePath.indexOf('original-large.png') === -1)
  equal(ordinaryCopies[0].fileType, 'jpg')
  check(ordinaryCopies[0].size <= imageSafety.DETECTION_MAX_BYTES)
  check(ordinaryRuntime.exportLog.some((entry) => entry.quality < 0.82))
  await imageSafety.cleanupDetectionFiles(ordinaryRuntime.wxApi, ordinaryCopies)
  equal(ordinaryRuntime.deletedPaths.length, 2)

  const longRuntime = createDetectionPreprocessWx()
  const longCopies = await imageSafety.prepareDetectionCopies({
    tempFilePath: 'original-long.png',
    width: 1200,
    height: 6000
  }, { wxApi: longRuntime.wxApi })
  equal(longCopies.length, longPlan.length)
  check(longCopies.every((copy) => copy.fileType === 'jpg'))
  check(longCopies.every((copy) => copy.size <= imageSafety.DETECTION_MAX_BYTES))
  check(longRuntime.exportLog.every((entry) => entry.fileType === 'jpg'))
  check(longRuntime.exportLog.every((entry) => entry.width <= imageSafety.DETECTION_MAX_WIDTH))
  check(longRuntime.exportLog.every((entry) => entry.height <= imageSafety.DETECTION_MAX_HEIGHT))
  await imageSafety.cleanupDetectionFiles(longRuntime.wxApi, longCopies)
  check(longRuntime.deletedPaths.length >= longCopies.length)
}

async function testFileValidationCompatibilityRuntime() {
  const modes = ['arraybuffer', 'uint8array', 'offset', 'direct-result']
  for (const readDataMode of modes) {
    const runtime = createDetectionPreprocessWx({
      readDataMode,
      filePath: 'local-temp-without-scheme'
    })
    const copies = await imageSafety.prepareDetectionCopies({
      tempFilePath: 'original.png',
      width: 600,
      height: 900
    }, { wxApi: runtime.wxApi })
    equal(copies.length, 1)
    check(copies[0].size > 0)
    await imageSafety.cleanupDetectionFiles(runtime.wxApi, copies)
  }

  for (const sizeValue of [0, undefined, 'not-a-number']) {
    const runtime = createDetectionPreprocessWx({
      sizeValue,
      filePath: 'http://tmp/invalid-size.jpg'
    })
    let error = null
    try {
      await imageSafety.prepareDetectionCopies({
        tempFilePath: 'original.png',
        width: 600,
        height: 900
      }, { wxApi: runtime.wxApi })
    } catch (caughtError) {
      error = caughtError
    }
    equal(error && error.message, 'detection-file-size-invalid')
  }

  const invalidDataRuntime = createDetectionPreprocessWx({
    readDataMode: 'invalid',
    filePath: 'http://tmp/invalid-data.jpg'
  })
  let invalidDataError = null
  try {
    await imageSafety.prepareDetectionCopies({
      tempFilePath: 'original.png',
      width: 600,
      height: 900
    }, { wxApi: invalidDataRuntime.wxApi })
  } catch (error) {
    invalidDataError = error
  }
  equal(invalidDataError && invalidDataError.message, 'detection-file-data-invalid')

  const blockedUploadLog = []
  const validRuntime = createDetectionPreprocessWx({
    filePath: 'other-local-temp.jpg'
  })
  validRuntime.wxApi.cloud = {
    uploadFile(options) {
      blockedUploadLog.push('upload')
      options.success({ fileID: 'cloud-file' })
    },
    callFunction(options) {
      blockedUploadLog.push('callFunction')
      options.success({ result: { decision: 'pass' } })
    },
    deleteFile(options) {
      options.success({})
    }
  }
  let checked = null
  const validEvents = await captureSafetyDiagnostics(async () => {
    checked = await imageSafety.checkImageSafety({
      tempFilePath: 'original.png',
      width: 600,
      height: 900
    }, 0, {
      wxApi: validRuntime.wxApi,
      cloudEnvId: 'test-env',
      enableDiagnostics: true
    })
  })
  equal(checked.contentSafetyStatus, 'pass')
  check(blockedUploadLog.includes('upload'))
  check(blockedUploadLog.includes('callFunction'))
  const validPayloads = validEvents.map((event) => event.payload)
  const validStages = validPayloads.map((payload) => payload.stage)
  check(validStages.indexOf('validate:success') < validStages.indexOf('upload:start'))
  check(validPayloads.some((payload) => payload.stage === 'validate:success' && payload.pathScheme === 'other'))
  check(validPayloads.some((payload) => payload.stage === 'fileInfo:success' && payload.fileSize > 0))
  check(validPayloads.some((payload) => payload.stage === 'fileRead:success' && payload.byteLength > 0))
  check(!JSON.stringify(validPayloads).includes('other-local-temp.jpg'))

  const invalidUploadLog = []
  const invalidRuntime = createDetectionPreprocessWx({
    readDataMode: 'invalid',
    filePath: 'other-invalid-temp.jpg'
  })
  invalidRuntime.wxApi.cloud = {
    uploadFile(options) {
      invalidUploadLog.push('upload')
      options.success({ fileID: 'cloud-file' })
    },
    callFunction(options) {
      invalidUploadLog.push('callFunction')
      options.success({ result: { decision: 'pass' } })
    }
  }
  let safetyError = null
  const invalidEvents = await captureSafetyDiagnostics(async () => {
    try {
      await imageSafety.checkImageSafety({
        tempFilePath: 'original.png',
        width: 600,
        height: 900
      }, 0, {
        wxApi: invalidRuntime.wxApi,
        cloudEnvId: 'test-env',
        enableDiagnostics: true
      })
    } catch (error) {
      safetyError = error
    }
  })
  equal(safetyError && safetyError.message, 'detection-file-data-invalid')
  equal(invalidUploadLog.length, 0)
  check(!JSON.stringify(invalidEvents).includes('other-invalid-temp.jpg'))
}

testPerImageSettings()
testImagePickerCompatibility()
testDeviceConfiguration()
testProjectIntegration()
testPngExportConfiguration()
testSaveSuccessModal()
testSharingConfiguration()
testImageSafetyConfiguration()

testImageSafetyRuntime()
  .then(testSafetyDiagnostics)
  .then(testDetectionPreprocessingRuntime)
  .then(testFileValidationCompatibilityRuntime)
  .then(() => {
  console.log(`V0.2.0 phase-one regression: PASS (${assertionCount} assertions)`)
}).catch((error) => {
  console.error(error)
  process.exitCode = 1
})
