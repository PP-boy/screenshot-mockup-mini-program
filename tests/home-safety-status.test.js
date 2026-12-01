const assert = require('assert/strict')
const fs = require('fs')
const path = require('path')
const vm = require('vm')
const { createRequire } = require('module')
const imageSafety = require('../utils/image-safety')

const root = path.resolve(__dirname, '..')
const indexSource = fs.readFileSync(path.join(root, 'pages/index/index.js'), 'utf8')
const indexMarkup = fs.readFileSync(path.join(root, 'pages/index/index.wxml'), 'utf8')
const indexStyles = fs.readFileSync(path.join(root, 'pages/index/index.wxss'), 'utf8')
let assertions = 0

function check(value, message) {
  assertions += 1
  assert.ok(value, message)
}

function equal(actual, expected, message) {
  assertions += 1
  assert.equal(actual, expected, message)
}

function wait(milliseconds) {
  return new Promise((resolve) => setTimeout(resolve, milliseconds))
}

function captureSafetyEvents(run) {
  const events = []
  const previousLog = console.log
  const previousError = console.error
  console.log = (label, payload) => {
    if (label === '[safety]') events.push({ level: 'log', payload })
  }
  console.error = (label, payload) => {
    if (label === '[safety]') events.push({ level: 'error', payload })
  }
  return Promise.resolve()
    .then(run)
    .then(async (result) => {
      await wait(20)
      return { result, events }
    })
    .finally(() => {
      console.log = previousLog
      console.error = previousError
    })
}

function createPage({ checkImagesSafetyIndividually, showShareMenu }) {
  const filename = path.join(root, 'pages/index/index.js')
  let definition = null
  const app = {
    globalData: {},
    updates: [],
    publishImageSafetyUpdate(update) {
      this.updates.push(update)
    }
  }
  const wxApi = {
    showShareMenu: showShareMenu || (() => {}),
    getWindowInfo() {
      return { statusBarHeight: 20 }
    },
    chooseImage(options) {
      options.success({
        tempFilePaths: ['local-test-a.png', 'local-test-b.png'],
        tempFiles: [
          { path: 'local-test-a.png', size: 100 },
          { path: 'local-test-b.png', size: 100 }
        ]
      })
    },
    navigateTo(options) {
      wxApi.navigatedTo = options.url
      if (options.success) options.success({})
    }
  }
  const requireFromPage = createRequire(filename)
  const module = { exports: {} }
  vm.runInNewContext(indexSource, {
    require(request) {
      if (request === '../../utils/image-safety') {
        return {
          checkImagesSafetyIndividually,
          getImageSafetyState: imageSafety.getImageSafetyState
        }
      }
      if (request === '../../utils/privacy') {
        return {
          requirePrivacyConsent: () => Promise.resolve(),
          isPrivacyError: () => false,
          showPrivacyError() {},
          openPrivacyContract() {}
        }
      }
      return requireFromPage(request)
    },
    getApp: () => app,
    Page(value) { definition = value },
    wx: wxApi,
    console,
    setTimeout,
    clearTimeout,
    module,
    exports: module.exports
  }, { filename })
  definition.data = JSON.parse(JSON.stringify(definition.data))
  definition.setData = function setData(nextData) {
    Object.assign(this.data, nextData)
  }
  definition.onLoad()
  definition.__app = app
  definition.__wx = wxApi
  return definition
}

function createTimedWx(timings, counters) {
  let sequence = 0
  return {
    cloud: {
      uploadFile(options) {
        counters.uploads += 1
        setTimeout(() => options.success({ fileID: `test-file-${sequence++}` }), timings.upload)
      },
      callFunction(options) {
        counters.activeChecks += 1
        counters.maxActiveChecks = Math.max(counters.maxActiveChecks, counters.activeChecks)
        setTimeout(() => {
          counters.activeChecks -= 1
          if (timings.timeout) {
            options.fail({ errMsg: 'request:fail timeout' })
          } else {
            options.success({ result: { decision: 'pass' } })
          }
        }, timings.callFunction)
      },
      deleteFile(options) {
        counters.deletes += options.fileList.length
        setTimeout(() => options.success({}), timings.cloudDelete)
      }
    }
  }
}

function timedCopies(count, preprocessDelay) {
  return async () => {
    await wait(preprocessDelay)
    return Array.from({ length: count }, (_, index) => ({
      tempFilePath: `local-test-copy-${index}.jpg`,
      fileType: 'jpg',
      size: 12_000
    }))
  }
}

function localCleanup() {
  return Promise.resolve()
}

function getDuration(events, stage) {
  const payload = events
    .map((event) => event.payload)
    .find((item) => item.stage === stage)
  return payload && payload.durationMs
}

async function testUploadAndCloudCheckStageOrder() {
  const eventOrder = []
  await imageSafety.checkImageSafety({ tempFilePath: 'local-stage-order.png' }, 0, {
    wxApi: {
      cloud: {
        uploadFile(options) {
          eventOrder.push('upload:start')
          options.success({ fileID: 'stage-order-file-id' })
          eventOrder.push('upload:success')
        },
        callFunction(options) {
          eventOrder.push('cloud-call:start')
          options.success({ result: { decision: 'pass' } })
        }
      }
    },
    prepareDetectionCopies: async () => [{
      tempFilePath: 'local-stage-order-copy.jpg',
      fileType: 'jpg',
      size: 12_000
    }],
    cleanupDetectionFiles: localCleanup,
    onStage({ stage }) {
      if (stage === 'uploading' || stage === 'checking') {
        eventOrder.push(`stage:${stage}`)
      }
    }
  })
  assertions += 1
  assert.deepEqual(
    eventOrder,
    ['stage:uploading', 'upload:start', 'upload:success', 'stage:checking', 'cloud-call:start'],
    '必须在上传成功后、云函数调用前才显示云端检查'
  )
}

async function testSafetyTimingAndConcurrency() {
  const timings = { preprocess: 12, upload: 20, callFunction: 44, cloudDelete: 6 }

  const sequentialCounters = { uploads: 0, deletes: 0, activeChecks: 0, maxActiveChecks: 0 }
  const sequentialRun = await captureSafetyEvents(() => imageSafety.checkImageSafety(
    { tempFilePath: 'local-long-test.png' },
    0,
    {
      wxApi: createTimedWx(timings, sequentialCounters),
      cloudEnvId: 'local-test-env',
      prepareDetectionCopies: timedCopies(3, timings.preprocess),
      cleanupDetectionFiles: localCleanup,
      enableDiagnostics: true,
      copyConcurrency: 1
    }
  ))
  const sequentialDuration = getDuration(sequentialRun.events, 'safety:success')
  equal(sequentialCounters.uploads, 3, '长图的每个检测分片都必须上传检测')
  equal(sequentialCounters.deletes, 3, '每个检测分片都必须保留客户端删除兜底')
  equal(sequentialCounters.maxActiveChecks, 1, '基准串行模式只能同时检查一个分片')
  check(Number.isFinite(sequentialDuration), '安全检测总耗时必须被记录')
  check(Number.isFinite(getDuration(sequentialRun.events, 'preprocess:success')), '预处理耗时必须被记录')
  check(Number.isFinite(getDuration(sequentialRun.events, 'upload:success')), '上传耗时必须被记录')
  check(Number.isFinite(getDuration(sequentialRun.events, 'callFunction:success')), '云函数与内容安全调用耗时必须被记录')
  check(Number.isFinite(getDuration(sequentialRun.events, 'cloudDelete:success')), '客户端删除兜底耗时必须被记录')

  const parallelCounters = { uploads: 0, deletes: 0, activeChecks: 0, maxActiveChecks: 0 }
  const parallelRun = await captureSafetyEvents(() => imageSafety.checkImageSafety(
    { tempFilePath: 'local-long-test.png' },
    0,
    {
      wxApi: createTimedWx(timings, parallelCounters),
      cloudEnvId: 'local-test-env',
      prepareDetectionCopies: timedCopies(3, timings.preprocess),
      cleanupDetectionFiles: localCleanup,
      enableDiagnostics: true,
      copyConcurrency: 2
    }
  ))
  const parallelDuration = getDuration(parallelRun.events, 'safety:success')
  equal(parallelCounters.uploads, 3, '并行优化不能跳过任何长图分片')
  equal(parallelCounters.deletes, 3, '并行优化不能跳过删除兜底')
  equal(parallelCounters.maxActiveChecks, 2, '单张长图最多同时检查两个分片')
  check(parallelDuration < sequentialDuration - 25, '本地桩下双分片并行必须缩短长图等待时间')

  const multiCounters = { uploads: 0, deletes: 0, activeChecks: 0, maxActiveChecks: 0 }
  const multiRun = await captureSafetyEvents(() => imageSafety.checkImagesSafety([
    { tempFilePath: 'local-multi-a.png' },
    { tempFilePath: 'local-multi-b.png' },
    { tempFilePath: 'local-multi-c.png' }
  ], {
    wxApi: createTimedWx(timings, multiCounters),
    cloudEnvId: 'local-test-env',
    prepareDetectionCopies: timedCopies(1, timings.preprocess),
    cleanupDetectionFiles: localCleanup
  }))
  const multiResult = multiRun.result
  equal(multiResult.length, 3, '多图检测必须逐张返回通过结果')
  equal(multiCounters.uploads, 3, '多图检测不能漏传检测副本')
  equal(multiCounters.maxActiveChecks, 2, '多图检测必须保持当前最多两张并行的预算')

  const progressEvents = []
  await imageSafety.checkImagesSafety([
    { tempFilePath: 'local-progress-long.png' }
  ], {
    wxApi: createTimedWx(timings, { uploads: 0, deletes: 0, activeChecks: 0, maxActiveChecks: 0 }),
    cloudEnvId: 'local-test-env',
    prepareDetectionCopies: timedCopies(3, timings.preprocess),
    cleanupDetectionFiles: localCleanup,
    copyConcurrency: 1,
    onProgress(event) { progressEvents.push(event) }
  })
  check(progressEvents.some((event) => event.stage === 'preparing'), '进度必须先告知正在准备检测')
  check(progressEvents.some((event) => event.stage === 'uploading' && event.partIndex === 1 && event.totalParts === 3), '长图上传必须报告当前分片和总分片')
  check(progressEvents.some((event) => event.stage === 'checking' && event.partIndex === 3 && event.totalParts === 3), '长图云端检查必须覆盖最后一个分片')
  check(progressEvents.some((event) => event.stage === 'image-complete' && event.completed === 1), '整张完成进度必须保留')

  const timeoutCounters = { uploads: 0, deletes: 0, activeChecks: 0, maxActiveChecks: 0 }
  let timeoutError = null
  await captureSafetyEvents(async () => {
    try {
      await imageSafety.checkImageSafety({ tempFilePath: 'local-timeout.png' }, 0, {
      wxApi: createTimedWx(Object.assign({}, timings, { timeout: true }), timeoutCounters),
      cloudEnvId: 'local-test-env',
      prepareDetectionCopies: timedCopies(1, timings.preprocess),
      cleanupDetectionFiles: localCleanup
      })
    } catch (error) {
      timeoutError = error
    }
  })
  equal(timeoutError && timeoutError.code, 'image-safety-error', '超时必须阻止图片进入编辑器')
  equal(timeoutCounters.deletes, 1, '超时后仍必须请求删除临时检测副本')

  const stageSummary = {
    preprocess: getDuration(parallelRun.events, 'preprocess:success'),
    upload: getDuration(parallelRun.events, 'upload:success'),
    cloudFunction: getDuration(parallelRun.events, 'callFunction:success'),
    fallbackDelete: getDuration(parallelRun.events, 'cloudDelete:success'),
    sequentialTotal: sequentialDuration,
    twoCopyTotal: parallelDuration
  }
  console.log(`Home safety local timing (mock, ms): ${JSON.stringify(stageSummary)}`)
}

async function testIndividualSafetyResultsDoNotDiscardOtherImages() {
  const resultEvents = []
  const progressEvents = []
  const deleted = []
  const wxApi = {
    cloud: {
      uploadFile(options) {
        options.success({ fileID: `copy:${options.filePath}` })
      },
      callFunction(options) {
        const fileID = options.data.fileID
        if (fileID.includes('blocked')) {
          options.success({ result: { decision: 'blocked' } })
        } else if (fileID.includes('timeout')) {
          options.fail({ errMsg: 'request:fail timeout' })
        } else {
          options.success({ result: { decision: 'pass' } })
        }
      },
      deleteFile(options) {
        deleted.push(options.fileList[0])
        options.success({})
      }
    }
  }
  const images = [
    { id: 'normal', tempFilePath: 'normal.png' },
    { id: 'blocked', tempFilePath: 'blocked.png' },
    { id: 'timeout', tempFilePath: 'timeout.png' }
  ]
  const results = await imageSafety.checkImagesSafetyIndividually(images, {
    wxApi,
    cloudEnvId: 'local-test-env',
    prepareDetectionCopies: async (image) => [{
      tempFilePath: `copy-${image.tempFilePath}`,
      fileType: 'jpg',
      size: 12_000
    }],
    cleanupDetectionFiles: () => Promise.resolve(),
    onProgress(event) { progressEvents.push(event) },
    onImageResult(event) { resultEvents.push(event) }
  })
  equal(results.length, 3, '逐张检测即使有拒绝或超时也必须保留全部图片结果')
  equal(results[0].contentSafetyStatus, 'pass', '普通图片必须通过')
  equal(results[1].contentSafetyStatus, 'blocked', '内容拒绝必须只标记对应图片')
  equal(results[2].contentSafetyStatus, 'error', '超时必须只标记对应图片为失败')
  equal(resultEvents.length, 3, '每张图片完成后都必须单独通知页面')
  check(progressEvents.some((event) => event.stage === 'uploading'), '后台进度必须保留上传阶段')
  check(progressEvents.some((event) => event.stage === 'checking'), '后台进度必须在上传成功后报告云端检查阶段')
  equal(deleted.length, 3, '通过、拒绝与超时都必须请求删除云端检测副本')

  const longProgress = []
  let longUploads = 0
  await imageSafety.checkImagesSafetyIndividually([{ id: 'long', tempFilePath: 'long.png' }], {
    wxApi: {
      cloud: {
        uploadFile(options) { longUploads += 1; options.success({ fileID: `long-${longUploads}` }) },
        callFunction(options) { options.success({ result: { decision: 'pass' } }) },
        deleteFile(options) { options.success({}) }
      }
    },
    cloudEnvId: 'local-test-env',
    prepareDetectionCopies: async () => [1, 2, 3].map((index) => ({
      tempFilePath: `long-${index}.jpg`, fileType: 'jpg', size: 12_000
    })),
    cleanupDetectionFiles: () => Promise.resolve(),
    copyConcurrency: 1,
    onProgress(event) { longProgress.push(event) }
  })
  equal(longUploads, 3, '长图必须完整上传全部检测分片')
  check(longProgress.some((event) => event.stage === 'uploading' && event.totalParts === 3), '长图等待时必须报告分片总数')
}

async function testCloudRequestTimeoutIsRecoverable() {
  let aborted = false
  let deleted = false
  const startedAt = Date.now()
  let timeoutError = null
  try {
    await imageSafety.checkImageSafety({ tempFilePath: 'stalled.png' }, 0, {
      wxApi: {
        cloud: {
          uploadFile(options) { options.success({ fileID: 'stalled-file-id' }) },
          callFunction() {
            return { abort() { aborted = true } }
          },
          deleteFile(options) { deleted = options.fileList[0] === 'stalled-file-id'; options.success({}) }
        }
      },
      cloudEnvId: 'local-test-env',
      prepareDetectionCopies: async () => [{
        tempFilePath: 'stalled-copy.jpg', fileType: 'jpg', size: 12_000
      }],
      cleanupDetectionFiles: () => Promise.resolve(),
      cloudCheckTimeoutMs: 8
    })
  } catch (error) {
    timeoutError = error
  }
  equal(timeoutError && timeoutError.code, 'image-safety-timeout', '云端无回调时必须明确标记为超时失败')
  check(Date.now() - startedAt < 500, '超时兜底必须结束等待，不可无限停留在云端检查')
  check(aborted, '支持取消的云端请求超时时必须主动中止')
  check(deleted, '已上传副本在云端检查超时后仍必须请求删除')
  equal(imageSafety.getSafetyFailureMessage(timeoutError), '图片检测超时，请检查网络后重试。', '超时提示必须可恢复且明确')
}

async function testHomeStartsBackgroundSafetyImmediately() {
  let releaseSuccess = null
  const successPage = createPage({
    checkImagesSafetyIndividually(images, options) {
      options.onProgress({ completed: 0, total: images.length, stage: 'preparing', imageIndex: 1 })
      return new Promise((resolve) => {
        releaseSuccess = () => {
          options.onProgress({
            completed: 0,
            total: images.length,
            stage: 'checking',
            imageIndex: 1,
            partIndex: 2,
            totalParts: 3
          })
          options.onProgress({ completed: images.length, total: images.length, stage: 'image-complete' })
          const passed = images.map((image) => Object.assign({}, image, {
            contentSafetyStatus: 'pass'
          }))
          passed.forEach((image, index) => {
            options.onImageResult({ imageIndex: index + 1, image, error: null })
          })
          resolve(passed)
        }
      })
    }
  })
  successPage.chooseScreenshots()
  await wait(5)
  equal(successPage.__wx.navigatedTo, '/packages/iphone17-black/pages/editor/index', '选图后必须立即进入编辑页')
  equal(successPage.__app.globalData.selectedImages.length, 2, '选图后必须立即保留全部本地图片')
  check(successPage.__app.globalData.selectedImages.every((image) => image.contentSafetyStatus === 'pending'), '预览出现前安全状态必须是待检测，而不是默认通过')
  equal(successPage.__app.globalData.imageSafetyProgress.stage, 'preparing', '后台检测开始时必须发布准备阶段')
  successPage.__app.globalData.selectedImages[0] = Object.assign(
    {},
    successPage.__app.globalData.selectedImages[0],
    {
      orientation: 'portrait',
      cropSetting: {
        signature: 'iphone-17:black:portrait:cover',
        rect: { x: 0.1, y: 0, width: 0.25, height: 1 },
        canonicalRect: { x: 0.1, y: 0, width: 0.25, height: 1 }
      }
    }
  )
  releaseSuccess()
  await wait(5)
  check(successPage.__app.globalData.selectedImages.every((image) => image.contentSafetyStatus === 'pass'), '检测完成后必须逐张写回通过结果')
  equal(successPage.__app.globalData.selectedImages[0].orientation, 'portrait', '检测晚返回不得覆盖用户已选方向')
  equal(successPage.__app.globalData.selectedImages[0].cropSetting.rect.width, 0.25, '检测晚返回不得覆盖用户已确认裁切')
  check(successPage.__app.updates.some((update) => update.type === 'image-result'), '逐张结果必须通知编辑页，不能等待整批结束')
  equal(successPage.__app.globalData.imageSafetyProgress.pending, 0, '整批完成后不能残留待检测计数')
}

function testStatusMarkupAndLayout() {
  check(!indexSource.includes('wx.showLoading'), '首页检测不得再使用会遮挡卡片的系统加载浮层')
  check(indexSource.includes('startBackgroundSafetyChecks(images, startedAt)'), '选图后必须启动后台逐张安全检测')
  const navigationStart = indexSource.indexOf('wx.navigateTo({', indexSource.indexOf('async chooseScreenshots()'))
  const safetyStart = indexSource.indexOf('startBackgroundSafetyChecks(images, startedAt)', navigationStart)
  check(navigationStart !== -1 && safetyStart > navigationStart, '必须先导航到编辑页，再开始后台检测')
  check(indexSource.includes('map(createImageRecord)'), '图片初始安全状态必须由统一图片记录创建')
  check(!indexMarkup.includes('iPhone 17 五色'), '首页不得把可扩展机型范围写死为当前机型数量')
  check(!indexMarkup.includes('hero__subtitle'), '首页不得保留已删除的机型数量副标题容器')
  check(!indexStyles.includes('.hero__subtitle'), '已删除的首页机型数量副标题不得保留无用样式')
  check(indexMarkup.includes('检测副本临时上传，检测后请求删除；原图仅在本机合成。'), '页脚隐私说明必须与实际流程一致')
  check(indexStyles.includes('.safety-status'), '保留首页历史状态样式不会影响后台检测流程')
  check(indexSource.includes('chooseImages(wx, {'), '首页应使用只选图片的兼容入口，避免 chooseMedia 在当前运行时卡住')
  check(!indexSource.includes('wx.chooseMedia({'), '首页不应直接调用已复现超时的 chooseMedia')
}

function testHomeStillStartsWhenShareMenuRegistrationThrows() {
  const previousError = console.error
  console.error = () => {}
  const page = createPage({
    checkImagesSafetyIndividually: async (images) => images,
    showShareMenu() {
      throw new Error('unsupported share menu')
    }
  })
  console.error = previousError
  equal(page.data.statusBarHeight, 20, '分享菜单注册异常时首页仍应完成初始化')
}

testStatusMarkupAndLayout()
testHomeStillStartsWhenShareMenuRegistrationThrows()
testHomeStartsBackgroundSafetyImmediately()
  .then(testUploadAndCloudCheckStageOrder)
  .then(testSafetyTimingAndConcurrency)
  .then(testIndividualSafetyResultsDoNotDiscardOtherImages)
  .then(testCloudRequestTimeoutIsRecoverable)
  .then(() => {
    console.log(`Home safety status PASS: ${assertions} assertions`)
  })
  .catch((error) => {
    console.error(error)
    process.exitCode = 1
  })
