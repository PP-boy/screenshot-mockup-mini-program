const assert = require('assert')
const fs = require('fs')
const path = require('path')

const imageSettings = require('../utils/image-settings')
const deviceFrames = require('../utils/device-frames')
const imageLayout = require('../utils/image-layout')
const share = require('../utils/share')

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

function testSharingConfiguration() {
  const expectedTitle = '给截图加个手机壳，几秒生成样机图'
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
  check(indexSource.includes("title: '给截图加个手机壳，几秒生成样机图'"))
  check(indexSource.includes("path: '/pages/index/index'"))
  check(indexSource.includes("query: ''"))
  check(editorSource.includes('enablePageShare()'))
  check(editorSource.includes('onShareAppMessage()'))
  check(!editorSource.includes('onShareTimeline()'))
  check(guideSource.includes('enablePageShare()'))
  check(guideSource.includes('onShareAppMessage()'))
}

testPerImageSettings()
testDeviceConfiguration()
testProjectIntegration()
testSharingConfiguration()

console.log(`V0.2.0 phase-one regression: PASS (${assertionCount} assertions)`)
