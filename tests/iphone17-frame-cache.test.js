const assert = require('assert/strict')
const fs = require('fs')
const path = require('path')
const { createFrameCache } = require('../utils/iphone17-frame-cache')
const { COLORS } = require('../utils/iphone17-editor-routes')
const root = path.resolve(__dirname, '..')
let count = 0
const check = (value, message) => { assert.ok(value, message); count++ }

async function main() {
  const written = new Map()
  let reads = 0, loads = 0, failWrite = false
  const fileSystem = {
    readFile(options) {
      reads++
      const data = fs.readFileSync(path.join(root, options.filePath))
      options.success({ data: data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength) })
    },
    writeFile(options) {
      if (failWrite) return options.fail({ errMsg: 'writeFile:fail quota exceeded' })
      written.set(options.filePath, Buffer.from(options.data))
      options.success({})
    }
  }
  const registered = {}
  const api = { env: { USER_DATA_PATH: 'wxfile://usr' }, getFileSystemManager: () => fileSystem }
  const load = color => {
    loads++
    return Promise.resolve(require(`../packages/iphone17-${color}/frame-resources`))
  }
  const prepare = createFrameCache(api, load, paths => Object.assign(registered, paths))
  const one = prepare('black'), same = prepare('black')
  check(one === same, '前台点击复用后台同一颜色准备，不重复下载')
  await Promise.all([one, same])
  const readsBefore = reads
  await prepare('black')
  check(loads === 1 && reads === readsBefore, '进程内再次切色不重复读取或写入')
  for (const color of COLORS) {
    const paths = await prepare(color)
    check(Object.keys(paths).length === 4, '每色准备横竖机壳和对应遮罩')
    for (const [source, local] of Object.entries(paths)) {
      check(written.get(local).equals(fs.readFileSync(path.join(root, source))), '缓存与官方PNG/实测遮罩逐字节相同')
    }
  }
  check(written.size === 12, '五色十张机壳共用两份遮罩，缓存固定12个文件')
  check(Object.keys(registered).length === 20, '预览与导出20个素材引用全部映射成功')
  check([...written.keys()].every(key => /^wxfile:\/\/usr\/official-frame-[a-z-]+\.png$/.test(key)), '缓存仅写程序自己的固定文件')
  check(!Object.prototype.hasOwnProperty.call(fileSystem, 'unlink'), '素材准备不依赖任何删除接口')

  const unavailable = createFrameCache({ env: { USER_DATA_PATH: 'wxfile://usr' }, getFileSystemManager: () => ({}) }, load, () => assert.fail('失败不登记路径'))
  await assert.rejects(unavailable('black'), /frame-filesystem-unavailable/); count++
  const invalid = createFrameCache(api, load, () => {})
  await assert.rejects(invalid('../user-photo'), /invalid-frame-color/); count++

  let registeredAfterFailure = false
  const retry = createFrameCache(api, load, () => { registeredAfterFailure = true })
  failWrite = true
  await assert.rejects(retry('white')); count++
  check(!registeredAfterFailure, '写入失败不把不完整素材交给预览和导出')
  failWrite = false
  await retry('white')
  check(registeredAfterFailure, '失败不缓存拒绝结果，恢复后可重试')
  const badSize = createFrameCache(api, () => ({ files: [{ key: 'black-portrait', source: '/packages/iphone17-black/assets/device-frames/v1.2/official/iphone-17/black-portrait.png', bytes: 1 }] }), () => assert.fail('错误资源不登记'))
  await assert.rejects(badSize('black'), /frame-resource-size/); count++
  const downloadFailure = createFrameCache(api, () => Promise.reject(new Error('download-failed')), () => {})
  await assert.rejects(downloadFailure('sage'), /download-failed/); count++
  console.log(`iPhone17 frame cache PASS: ${count} assertions (official bytes, bounded cache, coalescing, failures, retry, no user-image deletion).`)
}

main().catch(error => { console.error(error); process.exitCode = 1 })
