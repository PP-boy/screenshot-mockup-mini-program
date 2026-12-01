const { getCloudEnvId } = require('./utils/cloud-config')

function getSafeCloudInitErrorCode(error) {
  const code = error && error.code
  return typeof code === 'string' && /^[a-zA-Z0-9_.:-]{1,80}$/.test(code)
    ? code
    : 'unknown'
}

App({
  onLaunch() {
    const envId = getCloudEnvId()
    const cloudApiAvailable = Boolean(
      wx.cloud && typeof wx.cloud.init === 'function'
    )
    const envConfigured = Boolean(envId)
    let initInvoked = false
    console.log('[cloud] init:before', {
      envConfigured,
      cloudApiAvailable,
      initInvoked
    })
    try {
      if (envConfigured && cloudApiAvailable) {
        initInvoked = true
        const initResult = wx.cloud.init({
          env: envId
        })
        if (initResult && typeof initResult.catch === 'function') {
          initResult.catch((error) => {
            console.error('[cloud] init:failed', {
              code: getSafeCloudInitErrorCode(error)
            })
          })
        }
      }
    } catch (error) {
      // 云环境异常不能阻止本地页面启动；后续图片检测会明确报错，不会默认放行。
      console.error('[cloud] init:failed', {
        code: getSafeCloudInitErrorCode(error)
      })
    } finally {
      console.log('[cloud] init:after', {
        envConfigured,
        cloudApiAvailable,
        initInvoked
      })
    }
  },

  publishImageSafetyUpdate(update) {
    const listeners = this.globalData.imageSafetyListeners || []
    listeners.slice().forEach((listener) => {
      try {
        listener(update)
      } catch (error) {
        // 页面已卸载或渲染失败时，不中断后台安全检测。
      }
    })
  },

  subscribeImageSafetyUpdates(listener) {
    if (typeof listener !== 'function') return () => {}
    const listeners = this.globalData.imageSafetyListeners || []
    listeners.push(listener)
    this.globalData.imageSafetyListeners = listeners
    return () => {
      this.globalData.imageSafetyListeners = (this.globalData.imageSafetyListeners || [])
        .filter((item) => item !== listener)
    }
  },

  recordImageFlowTiming(stage, startedAt, details = {}) {
    const durationMs = Math.max(0, Date.now() - Number(startedAt || Date.now()))
    const entry = Object.assign({ stage, durationMs }, details)
    const timings = this.globalData.imageFlowTimings || []
    timings.push(entry)
    this.globalData.imageFlowTimings = timings.slice(-20)
    try {
      const account = wx.getAccountInfoSync && wx.getAccountInfoSync()
      if (account && account.miniProgram && account.miniProgram.envVersion === 'develop') {
        console.log('[image-flow]', entry)
      }
    } catch (error) {
      // 非开发环境或旧基础库不记录开发诊断。
    }
  },

  globalData: {
    selectedImages: [],
    editorSession: null,
    cropDraft: null,
    cropResult: null,
    imageSafetyProgress: null,
    imageSafetyListeners: [],
    imageFlowTimings: [],
    imageFlowStartedAt: 0,
    imageFlowPreviewRecorded: false
  }
})
