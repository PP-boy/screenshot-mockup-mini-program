const { COLORS } = require('./iphone17-editor-routes')
const { registerFrameResourcePaths } = require('./frame-resource-paths')

// 使用小程序文档支持的跨分包异步 require，不跳转页面，不调用小游戏 API。
// 保留字面量路径，供微信编译器识别各分包依赖。
function loadColorPackage(color) {
  return new Promise((resolve, reject) => {
    switch (color) {
      case 'black': require('../packages/iphone17-black/frame-resources', resolve, reject); break
      case 'white': require('../packages/iphone17-white/frame-resources', resolve, reject); break
      case 'mist-blue': require('../packages/iphone17-mist-blue/frame-resources', resolve, reject); break
      case 'sage': require('../packages/iphone17-sage/frame-resources', resolve, reject); break
      case 'lavender': require('../packages/iphone17-lavender/frame-resources', resolve, reject); break
      default: reject(new Error('invalid-frame-color'))
    }
  })
}

function callFileSystem(fs, method, options) {
  return new Promise((resolve, reject) => {
    if (!fs || typeof fs[method] !== 'function') return reject(new Error('frame-filesystem-unavailable'))
    fs[method](Object.assign({}, options, { success: resolve, fail: (error) => {
      const message = String(error && (error.errMsg || error.message) || '').toLowerCase()
      const reason = /permission|denied/.test(message) ? 'permission-denied'
        : /no such|not found|not exist/.test(message) ? 'not-found'
        : /quota|limit|space/.test(message) ? 'storage-limit' : 'file-error'
      reject(new Error(`frame-${method}-${reason}`))
    } }))
  })
}

function createFrameCache(wxApi, loadPackage, registerPaths) {
  const colors = Object.create(null)
  const files = Object.create(null)
  return function prepareColor(color) {
    if (!COLORS.includes(color)) return Promise.reject(new Error('invalid-frame-color'))
    if (colors[color]) return colors[color]
    colors[color] = Promise.resolve().then(() => loadPackage(color)).then(async (resource) => {
      const root = wxApi.env && wxApi.env.USER_DATA_PATH
      if (!root) throw new Error('frame-filesystem-unavailable')
      const fs = wxApi.getFileSystemManager()
      const paths = {}
      for (const file of resource.files) {
        // 缓存只包含官方机壳/遮罩，文件名固定：五色两方向 + 两个共用遮罩。
        // 每次小程序进程首次使用都从当前代码包写入，避免沿用旧版本/失败写入。
        // 最多 12 个文件，无时间戳累积；从不接收或删除用户图片。
        if (!/^(black|white|mist-blue|sage|lavender|screen-mask)-(portrait|landscape)$/.test(file.key)) {
          throw new Error('invalid-frame-resource')
        }
        if (!files[file.key]) {
          files[file.key] = callFileSystem(fs, 'readFile', { filePath: file.source }).then((result) => {
            if (!result.data || result.data.byteLength !== file.bytes) throw new Error('frame-resource-size')
            const filePath = `${root}/official-frame-${file.key}.png`
            return callFileSystem(fs, 'writeFile', { filePath, data: result.data }).then(() => filePath)
          }).catch((error) => {
            delete files[file.key]
            throw error
          })
        }
        paths[file.source] = await files[file.key]
      }
      // 四份资源全部准备成功后才使预览/导出共同使用这些路径。
      registerPaths(paths)
      return paths
    }).catch((error) => {
      delete colors[color]
      try {
        const account = wxApi.getAccountInfoSync && wxApi.getAccountInfoSync()
        if (account && account.miniProgram.envVersion === 'develop') {
          const reason = String(typeof error === 'string' ? error : error && (error.errMsg || error.message) || 'unknown')
            .replace(/\S*[/\\]\S*/g, '[path]')
            .replace(/["'][^"']*["']/g, '[detail]')
            .replace(/\S*\.(png|js)\S*/gi, '[resource]').slice(0, 160)
          console.log('[frame-cache]', { stage: 'failed', color, reason })
        }
      } catch (ignored) { /* 日志不可用不影响错误结果。 */ }
      throw error
    })
    return colors[color]
  }
}

let prepare
function prepareIphone17Color(color) {
  if (!prepare) prepare = createFrameCache(wx, loadColorPackage, registerFrameResourcePaths)
  return prepare(color)
}

module.exports = { prepareIphone17Color, createFrameCache }
