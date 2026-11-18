// iPhone 17 标准版的官方原图按颜色放入独立分包，避免改变 PNG 原字节而触发单包体积上限。
const COLORS = ['black', 'white', 'mist-blue', 'sage', 'lavender']

function isIphone17Color(colorId) {
  return COLORS.includes(colorId)
}

function getIphone17EditorRoute(colorId) {
  if (!isIphone17Color(colorId)) {
    return ''
  }
  return `/packages/iphone17-${colorId}/pages/editor/index`
}

module.exports = {
  COLORS,
  isIphone17Color,
  getIphone17EditorRoute
}
