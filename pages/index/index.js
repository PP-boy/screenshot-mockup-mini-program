const app = getApp()
const { createImageRecord } = require('../../utils/image-settings')
const {
  getHomeShareAppMessage,
  getHomeShareTimeline
} = require('../../utils/share')

Page({
  data: {
    statusBarHeight: 20,
    isChoosing: false
  },

  onLoad() {
    wx.showShareMenu({
      menus: ['shareAppMessage', 'shareTimeline'],
      success(res) {
        console.log('[share] showShareMenu success', res)
      },
      fail(err) {
        console.error('[share] showShareMenu fail', err)
      }
    })

    try {
      const windowInfo = wx.getWindowInfo()
      this.setData({
        statusBarHeight: windowInfo.statusBarHeight || 20
      })
    } catch (error) {
      // Older base libraries use the safe default height above.
    }
  },

  chooseScreenshots() {
    if (this.data.isChoosing) {
      return
    }

    this.setData({ isChoosing: true })

    wx.chooseMedia({
      count: 9,
      mediaType: ['image'],
      sourceType: ['album'],
      sizeType: ['original', 'compressed'],
      success: (result) => {
        const images = (result.tempFiles || []).slice(0, 9).map(createImageRecord)

        if (!images.length) {
          return
        }

        app.globalData.selectedImages = images
        this.setData({ isChoosing: false })

        setTimeout(() => {
          wx.navigateTo({
            url: '/pages/editor/index'
          })
        }, 260)
      },
      fail: (error) => {
        const message = error && error.errMsg ? error.errMsg : ''
        if (message.indexOf('cancel') === -1) {
          wx.showToast({
            title: '图片选择失败，请重试',
            icon: 'none'
          })
        }
      },
      complete: () => {
        this.setData({ isChoosing: false })
      }
    })
  },

  showGuide() {
    wx.navigateTo({
      url: '/pages/guide/index'
    })
  },

  onShareAppMessage() {
    return getHomeShareAppMessage()
  },

  onShareTimeline() {
    return getHomeShareTimeline()
  }
})
