// 只登记已从官方代码包成功复制的素材；原始配置仍保留官方来源路径。
const localPaths = Object.create(null)

function registerFrameResourcePaths(paths) {
  Object.assign(localPaths, paths)
}

function resolveFrameResourcePath(source) {
  return localPaths[source] || source
}

module.exports = { registerFrameResourcePaths, resolveFrameResourcePath }
