const assert = require('assert/strict')
const fs = require('fs')
const path = require('path')
const vm = require('vm')
const { createRequire } = require('module')

const root = path.resolve(__dirname, '..')
const filename = path.join(root, 'app.js')
const source = fs.readFileSync(filename, 'utf8')
let assertions = 0

function check(value, message) {
  assertions += 1
  assert.ok(value, message)
}

function loadApp(wxApi, consoleApi) {
  let definition = null
  const requireFromApp = createRequire(filename)
  const module = { exports: {} }
  vm.runInNewContext(source, {
    require: requireFromApp,
    App(value) { definition = value },
    wx: wxApi,
    console: consoleApi,
    module,
    exports: module.exports
  }, { filename })
  return definition
}

function testCloudInitFailureDoesNotBlockAppStartup() {
  const errors = []
  const app = loadApp({
    cloud: {
      init() {
        throw { code: 'cloud-init-unavailable', errMsg: 'do not log this message' }
      }
    }
  }, {
    log() {},
    error(label, details) { errors.push({ label, details }) }
  })

  assert.doesNotThrow(() => app.onLaunch(), '云环境初始化同步异常不能阻止小程序启动')
  check(errors.some((entry) => entry.label === '[cloud] init:failed'), '云初始化失败必须留下非敏感诊断')
  check(errors.every((entry) => entry.details.code === 'cloud-init-unavailable'), '同步异常只记录稳定 error.code，不得记录完整 errMsg')
  check(Array.isArray(app.globalData.selectedImages), '启动失败兜底后必须保留正常全局数据')
}

async function testAsyncCloudInitFailureIsHandled() {
  const errors = []
  const app = loadApp({
    cloud: {
      init() {
        return Promise.reject({
          code: 'cloud-init-async-rejected',
          errMsg: 'do not log this async message'
        })
      }
    }
  }, {
    log() {},
    error(label, details) { errors.push({ label, details }) }
  })

  assert.doesNotThrow(() => app.onLaunch(), '云环境初始化异步拒绝不能阻止小程序启动')
  await Promise.resolve()
  check(errors.length === 1, '异步拒绝必须被捕获一次')
  check(errors[0].label === '[cloud] init:failed', '异步拒绝必须使用统一诊断标签')
  check(errors[0].details.code === 'cloud-init-async-rejected', '异步拒绝只记录稳定 error.code')
  check(!Object.prototype.hasOwnProperty.call(errors[0].details, 'errMsg'), '异步拒绝日志不得输出完整 errMsg')
}

function testCloudInitSuccessStillRuns() {
  let initializedEnv = ''
  const app = loadApp({
    cloud: {
      init({ env }) { initializedEnv = env }
    }
  }, { log() {}, error() {} })
  app.onLaunch()
  check(initializedEnv === 'cloud1-d1g0dbdxddc70a621', '正常环境仍必须初始化既有云环境')
}

async function main() {
  testCloudInitFailureDoesNotBlockAppStartup()
  await testAsyncCloudInitFailureIsHandled()
  testCloudInitSuccessStillRuns()
  console.log(`App startup guards PASS: ${assertions} assertions`)
}

main().catch((error) => {
  console.error(error)
  process.exitCode = 1
})
