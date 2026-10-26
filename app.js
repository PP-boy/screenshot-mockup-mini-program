const { getCloudEnvId } = require('./utils/cloud-config')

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
        wx.cloud.init({
          env: envId
        })
      }
    } finally {
      console.log('[cloud] init:after', {
        envConfigured,
        cloudApiAvailable,
        initInvoked
      })
    }
  },

  globalData: {
    selectedImages: [],
    cropDraft: null,
    cropResult: null
  }
})
