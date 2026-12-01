// 检测副本的本地清理：只允许删除具备所有权标记的 canvas 临时文件。
const assert = require('assert/strict')
const { cleanupDetectionFiles } = require('../utils/image-safety')

let assertions = 0
function equal(actual, expected, message) {
  assert.strictEqual(actual, expected, message)
  assertions += 1
}
function check(value, message) {
  assert.ok(value, message)
  assertions += 1
}

function createDiagnostics(events) {
  return { log(stage, details) { events.push({ stage, details }) } }
}

function copy(filePath) {
  return { tempFilePath: filePath, isDetectionCopy: true, fileType: 'jpg' }
}

async function main() {
  // 成功：仅删除已标记的检测副本。
  const deleted = []
  const successEvents = []
  const successResult = await cleanupDetectionFiles({
    getFileSystemManager() {
      return { unlink(options) { deleted.push(options.filePath); options.success({}) } }
    }
  }, [copy('wxfile://tmp/detection-a.jpg')], createDiagnostics(successEvents), { retry: false })
  equal(successResult.successCount, 1, '标记的检测副本应当被删除')
  equal(deleted[0], 'wxfile://tmp/detection-a.jpg', '删除路径必须是检测副本路径')
  check(successEvents.some((event) => event.stage === 'localCleanup:success'), '成功必须保留可审计日志')

  // 兼容：临时路径为 http://tmp 时，首次失败后只尝试同一文件的 wxfile://tmp 形式。
  const candidates = []
  const fallbackResult = await cleanupDetectionFiles({
    getFileSystemManager() {
      return {
        unlink(options) {
          candidates.push(options.filePath)
          if (options.filePath.startsWith('http://tmp/')) options.fail({ errCode: 'ENOENT' })
          else options.success({})
        }
      }
    }
  }, [copy('http://tmp/detection-b.jpg')], null, { retry: false })
  equal(fallbackResult.successCount, 1, '兼容路径成功后清理应成功')
  deepStrictEqual(candidates, ['http://tmp/detection-b.jpg', 'wxfile://tmp/detection-b.jpg'], '兼容重试不得改变文件名')

  // 失败：记录安全错误代码，并安排一次后台重试；失败不会抛出或阻断调用方。
  const failedEvents = []
  const scheduled = []
  const failedResult = await cleanupDetectionFiles({
    getFileSystemManager() {
      return { unlink(options) { options.fail({ errCode: 'EACCES', errMsg: '/private/path must not leak' }) } }
    }
  }, [copy('wxfile://tmp/detection-c.jpg')], createDiagnostics(failedEvents), {
    setTimeout(callback) { scheduled.push(callback) }
  })
  equal(failedResult.failedCount, 1, '失败必须如实返回失败数量')
  check(failedEvents.some((event) => event.stage === 'localCleanup:fail' && event.details.errorCodes.includes('EACCES')), '失败日志仅记录安全错误代码')
  check(!JSON.stringify(failedEvents).includes('/private/path'), '清理日志不得泄露路径或 errMsg')
  equal(scheduled.length, 1, '失败应仅安排一次后台重试')
  scheduled[0]()
  await new Promise((resolve) => setImmediate(resolve))
  check(failedEvents.some((event) => event.stage === 'localCleanup:retry-fail'), '重试失败必须如实记录')

  // 微信可能只返回 errMsg；只记录固定原因分类，不能泄漏路径或任意消息。
  const cases = [
    ['wxfile://tmp/secret.jpg', 'wxfile-temp', 'wxfile'],
    ['http://tmp/secret.jpg', 'http-temp', 'http'],
    ['wxfile://usr/secret.jpg', 'user-data', 'wxfile'],
    ['wxfile://opaque/secret.jpg', 'unknown', 'wxfile'],
    ['file:///private/secret.jpg', 'unknown', 'file'],
    ['/unrecognized/secret.jpg', 'unknown', 'absolute']
  ]
  for (const [path, expectedType, expectedProtocol] of cases) {
    const events = []
    await cleanupDetectionFiles({ getFileSystemManager() { return { unlink(options) {
      options.fail({ errMsg: `unlink:fail no such file ${options.filePath}` })
    } } } }, [copy(path)], createDiagnostics(events), { retry: false })
    const attempt = events.find((event) => event.stage === 'localCleanup:attempt')
    equal(attempt.details.pathType, expectedType, '路径分类应正确')
    equal(attempt.details.pathProtocol, expectedProtocol, '协议分类应正确')
    equal(attempt.details.reason, 'file-not-found', '应解析微信 errMsg')
    equal(attempt.details.method, 'unlink', '记录清理方法')
    check(!JSON.stringify(events).includes('secret.jpg'), '诊断不得泄漏文件名')
  }

  const retryEvents = []
  const retryTasks = []
  let calls = 0
  await cleanupDetectionFiles({ getFileSystemManager() { return { unlink(options) {
    calls += 1
    if (calls === 1) options.fail({ errMsg: 'unlink:fail permission denied' })
    else options.success({})
  } } } }, [copy('/private/detection.jpg')], createDiagnostics(retryEvents), { setTimeout(fn) { retryTasks.push(fn) } })
  retryTasks[0]()
  await new Promise((resolve) => setImmediate(resolve))
  check(retryEvents.some((event) => event.stage === 'localCleanup:retry-success'), '重试成功必须如实记录')

  // API 不可用：不能伪造成功，且不删除任何路径。
  const unavailableEvents = []
  const unavailableResult = await cleanupDetectionFiles({}, [copy('wxfile://tmp/detection-d.jpg')], createDiagnostics(unavailableEvents), { retry: false })
  equal(unavailableResult.unavailableCount, 1, '文件系统接口不可用必须如实记录')
  check(unavailableEvents.some((event) => event.stage === 'localCleanup:unavailable'), '不可用状态必须可审计')

  // 原图没有 isDetectionCopy 标记，传入也必须跳过，绝不能删除。
  const originalDeleted = []
  const originalResult = await cleanupDetectionFiles({
    getFileSystemManager() {
      return { unlink(options) { originalDeleted.push(options.filePath); options.success({}) } }
    }
  }, [{ tempFilePath: 'wxfile://tmp/user-original.png' }], null, { retry: false })
  equal(originalResult.skippedCount, 1, '未标记原图必须跳过')
  equal(originalDeleted.length, 0, '用户原图绝不能被本地清理删除')

  console.log(`Image safety cleanup: PASS (${assertions} assertions)`)
}

function deepStrictEqual(actual, expected, message) {
  assert.deepStrictEqual(actual, expected, message)
  assertions += 1
}

main().catch((error) => {
  console.error(error)
  process.exitCode = 1
})
