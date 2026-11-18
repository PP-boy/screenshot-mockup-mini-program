const {
  enablePageShare,
  getHomeShareAppMessage
} = require('../../utils/share')

const { openPrivacyContract } = require('../../utils/privacy')

Page({
  showPrivacyContract() {
    openPrivacyContract(wx)
  },
  onLoad() {
    enablePageShare()
  },

  onShareAppMessage() {
    return getHomeShareAppMessage()
  }
})
