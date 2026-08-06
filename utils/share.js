const SHARE_TITLE = '给截图加个手机壳，让每张截图更出片'
const HOME_SHARE_PATH = '/pages/index/index'
const EDITOR_SHARE_IMAGE = '/assets/device-frames/v1.0/transparent/iphone-17-pro-silver.png'

function enablePageShare(enableTimeline = false) {
  if (typeof wx.showShareMenu !== 'function') {
    return
  }

  const menus = ['shareAppMessage']
  if (enableTimeline) {
    menus.push('shareTimeline')
  }

  wx.showShareMenu({ menus })
}

function getHomeShareAppMessage() {
  return {
    title: SHARE_TITLE,
    path: HOME_SHARE_PATH
  }
}

function getEditorShareAppMessage() {
  return {
    title: SHARE_TITLE,
    path: HOME_SHARE_PATH,
    imageUrl: EDITOR_SHARE_IMAGE
  }
}

function getHomeShareTimeline() {
  return {
    title: SHARE_TITLE,
    query: ''
  }
}

module.exports = {
  enablePageShare,
  getHomeShareAppMessage,
  getEditorShareAppMessage,
  getHomeShareTimeline
}
