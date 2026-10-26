const app = getApp()
const { requirePrivacyConsent, isPrivacyError, showPrivacyError, openPrivacyContract } = require('../../utils/privacy')
const { createImageRecord } = require('../../utils/image-settings')
const {
  getHomeShareAppMessage,
  getHomeShareTimeline
} = require('../../utils/share')
const {
  checkImagesSafety,
  getSafetyFailureMessage
} = require('../../utils/image-safety')

Page({
  data: {
    statusBarHeight: 20,
    isChoosing: false,
    isCheckingSafety: false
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

  async chooseScreenshots() {
    if (this.data.isChoosing || this.data.isCheckingSafety) {
      return
    }

    this.setData({ isChoosing: true })

    try {
      await requirePrivacyConsent(wx)
    } catch (error) {
      this.setData({ isChoosing: false })
      showPrivacyError(wx)
      return
    }

    wx.chooseMedia({
      count: 9,
      mediaType: ['image'],
      sourceType: ['album'],
      sizeType: ['original'],
      success: (result) => {
        const images = (result.tempFiles || []).slice(0, 9).map(createImageRecord)

        if (!images.length) {
          this.setData({ isChoosing: false })
          return
        }

        this.setData({ isCheckingSafety: true })
        wx.showLoading({
          title: '图片安全检测中…',
          mask: true
        })
        checkImagesSafety(images, { wxApi: wx })
          .then((safeImages) => {
            app.globalData.selectedImages = safeImages
            setTimeout(() => {
              wx.navigateTo({
                url: '/pages/editor/index'
              })
            }, 260)
          })
          .catch((error) => {
            wx.showToast({
              title: getSafetyFailureMessage(error),
              icon: 'none',
              duration: 2600
            })
          })
          .finally(() => {
            wx.hideLoading()
            this.setData({
              isChoosing: false,
              isCheckingSafety: false
            })
          })
      },
      fail: (error) => {
        const message = error && error.errMsg ? error.errMsg : ''
        if (isPrivacyError(error)) {
          showPrivacyError(wx)
        } else if (message.indexOf('cancel') === -1) {
          wx.showToast({
            title: '图片选择失败，请重试',
            icon: 'none'
          })
        }
        this.setData({
          isChoosing: false,
          isCheckingSafety: false
        })
      },
      complete: () => {}
    })
  },

  showGuide() {
    wx.navigateTo({
      url: '/pages/guide/index'
    })
  },

  showPrivacyContract() {
    openPrivacyContract(wx)
  },

  onShareAppMessage() {
    return getHomeShareAppMessage()
  },

  onShareTimeline() {
    return getHomeShareTimeline()
  }
})
