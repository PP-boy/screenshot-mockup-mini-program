const app = getApp()
const { requirePrivacyConsent, isPrivacyError, showPrivacyError, openPrivacyContract } = require('../../utils/privacy')
const {
  createImageRecord,
  mergeSafetyResultImage,
  replaceImageById
} = require('../../utils/image-settings')
const { chooseImages } = require('../../utils/image-picker')
const {
  getHomeShareAppMessage,
  getHomeShareTimeline
} = require('../../utils/share')
const {
  checkImagesSafetyIndividually,
  getImageSafetyState
} = require('../../utils/image-safety')

function isDevelopmentEnvironment() {
  try {
    const account = wx.getAccountInfoSync && wx.getAccountInfoSync()
    return Boolean(account && account.miniProgram && account.miniProgram.envVersion === 'develop')
  } catch (error) {
    return false
  }
}

function publishSafetyUpdate(update) {
  if (typeof app.publishImageSafetyUpdate === 'function') {
    app.publishImageSafetyUpdate(update)
  }
}

function updateSelectedImageSafety(result) {
  const currentImages = app.globalData.selectedImages || []
  const checkedImage = result && result.image
  if (!checkedImage || !checkedImage.id || !currentImages.some((image) => image.id === checkedImage.id)) {
    return currentImages
  }
  const latestImage = currentImages.find((image) => image.id === checkedImage.id)
  const images = replaceImageById(
    currentImages,
    mergeSafetyResultImage(latestImage, checkedImage)
  )
  app.globalData.selectedImages = images
  return images
}

function startBackgroundSafetyChecks(images, startedAt) {
  return checkImagesSafetyIndividually(images, {
    wxApi: wx,
    enableDiagnostics: isDevelopmentEnvironment(),
    onProgress: (progress) => {
      app.globalData.imageSafetyProgress = progress
      publishSafetyUpdate({ type: 'progress', progress })
    },
    onImageResult: (result) => {
      const nextImages = updateSelectedImageSafety(result)
      publishSafetyUpdate({
        type: 'image-result',
        images: nextImages,
        result,
        progress: app.globalData.imageSafetyProgress
      })
    }
  }).then((results) => {
    const states = results.reduce((counts, image) => {
      counts[getImageSafetyState(image)] += 1
      return counts
    }, { pass: 0, blocked: 0, error: 0, pending: 0 })
    app.globalData.imageSafetyProgress = Object.assign({
      completed: results.length,
      total: results.length,
      pending: 0
    }, states)
    if (typeof app.recordImageFlowTiming === 'function') {
      app.recordImageFlowTiming('detection-complete', startedAt, {
        imageCount: results.length,
        passed: states.pass,
        blocked: states.blocked,
        failed: states.error
      })
    }
    publishSafetyUpdate({
      type: 'batch-complete',
      images: app.globalData.selectedImages || [],
      progress: app.globalData.imageSafetyProgress
    })
    return results
  })
}

Page({
  data: {
    statusBarHeight: 20,
    isChoosing: false,
    isCheckingSafety: false,
    safetyState: 'idle',
    safetyTitle: '',
    safetyProgressText: '',
    safetyStageText: ''
  },

  updateSafetyStatus(state, completed = 0, total = 0, details = {}) {
    const safeTotal = Math.max(0, Number(total) || 0)
    const safeCompleted = Math.min(safeTotal, Math.max(0, Number(completed) || 0))
    const status = {
      checking: {
        title: '安全检测中',
        progress: `已完成 ${safeCompleted}/${safeTotal} 张`,
        stage: this.getSafetyStageText(details)
      },
      passed: {
        title: '图片安全检测完成',
        progress: `已完成 ${safeTotal}/${safeTotal} 张`,
        stage: ''
      },
      blocked: {
        title: '图片未通过安全检测',
        progress: '请更换图片后重试',
        stage: ''
      },
      failed: {
        title: '图片安全检测未完成',
        progress: '请检查网络后重试',
        stage: ''
      },
      idle: {
        title: '',
        progress: '',
        stage: ''
      }
    }[state] || { title: '', progress: '' }
    this.setData({
      safetyState: state,
      safetyTitle: status.title,
      safetyProgressText: status.progress,
      safetyStageText: status.stage
    })
  },

  getSafetyStageText(details = {}) {
    const totalParts = Math.max(0, Number(details.totalParts) || 0)
    const partIndex = Math.min(
      totalParts,
      Math.max(0, Number(details.partIndex) || 0)
    )
    const partText = totalParts > 1 && partIndex > 0
      ? ` · 第 ${partIndex}/${totalParts} 片`
      : ''
    if (details.stage === 'preparing') {
      return '正在准备检测'
    }
    if (details.stage === 'copies-ready') {
      return totalParts > 1 ? `已准备 ${totalParts} 个检测分片` : '检测副本已准备'
    }
    if (details.stage === 'uploading') {
      return `正在上传检测副本${partText}`
    }
    if (details.stage === 'checking') {
      return `正在云端检查${partText}`
    }
    return ''
  },

  onLoad() {
    try {
      if (typeof wx.showShareMenu === 'function') {
        wx.showShareMenu({
          menus: ['shareAppMessage', 'shareTimeline'],
          success(res) {
            console.log('[share] showShareMenu success', res)
          },
          fail(err) {
            console.error('[share] showShareMenu fail', err)
          }
        })
      }
    } catch (error) {
      // 分享入口不可用不应阻止首页和选图流程。
      console.error('[share] showShareMenu error', {
        code: (error && (error.code || error.errMsg)) || 'unknown'
      })
    }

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
    if (this.data.isChoosing) {
      return
    }

    this.setData({ isChoosing: true })
    this.updateSafetyStatus('idle')

    try {
      await requirePrivacyConsent(wx)
    } catch (error) {
      this.setData({ isChoosing: false })
      showPrivacyError(wx)
      return
    }

    chooseImages(wx, {
      count: 9,
      success: (files) => {
        const images = files.slice(0, 9).map(createImageRecord)

        if (!images.length) {
          this.setData({ isChoosing: false })
          return
        }

        const startedAt = Date.now()
        app.globalData.selectedImages = images
        app.globalData.imageFlowStartedAt = startedAt
        app.globalData.imageFlowPreviewRecorded = false
        app.globalData.imageSafetyProgress = {
          completed: 0,
          total: images.length,
          passed: 0,
          blocked: 0,
          failed: 0,
          pending: images.length,
          stage: 'preparing'
        }
        if (typeof app.recordImageFlowTiming === 'function') {
          app.recordImageFlowTiming('selection-complete', startedAt, {
            imageCount: images.length
          })
        }
        this.setData({
          isChoosing: false,
          isCheckingSafety: false
        })
        wx.navigateTo({
          url: '/packages/iphone17-black/pages/editor/index',
          success: () => {
            // 预览导航先完成；检测只处理临时副本，且不会阻断编辑。
            startBackgroundSafetyChecks(images, startedAt)
          },
          fail: () => {
            wx.showToast({
              title: '无法打开编辑页，请重试',
              icon: 'none'
            })
          }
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
