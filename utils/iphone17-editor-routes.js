// 官方原图仍按颜色分包以遵守单包上限；编辑页通过异步资源准备同页切色。
const COLORS = ['black', 'white', 'mist-blue', 'sage', 'lavender']

function isIphone17Color(colorId) {
  return COLORS.includes(colorId)
}

function getIphone17EditorRoute(colorId) {
  const packageName = getIphone17SubPackageName(colorId)
  if (!packageName) {
    return ''
  }
  return `/packages/${packageName}/pages/editor/index`
}

function getIphone17SubPackageName(colorId) {
  if (!isIphone17Color(colorId)) {
    return ''
  }
  return `iphone17-${colorId}`
}

module.exports = {
  COLORS,
  isIphone17Color,
  getIphone17SubPackageName,
  getIphone17EditorRoute
}
