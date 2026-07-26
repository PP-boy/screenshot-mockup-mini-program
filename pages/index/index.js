const app = getApp()

Page({
  data: {
    statusBarHeight: 20,
    isChoosing: false,
    isGuideVisible: false
  },

  onLoad() {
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
        const images = (result.tempFiles || []).slice(0, 9).map((file) => ({
          tempFilePath: file.tempFilePath,
          size: file.size || 0,
          width: file.width || 0,
          height: file.height || 0,
          fileType: file.fileType || 'image'
        }))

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
    if (this.data.isGuideVisible) {
      return
    }

    this.setData({ isGuideVisible: true })
  },

  hideGuide() {
    this.setData({ isGuideVisible: false })
  },

  keepGuideOpen() {
    // Consume overlay taps and touch moves so the home page stays inactive.
  }
})
