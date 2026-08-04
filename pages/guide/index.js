const {
  enablePageShare,
  getHomeShareAppMessage
} = require('../../utils/share')

Page({
  onLoad() {
    enablePageShare()
  },

  onShareAppMessage() {
    return getHomeShareAppMessage()
  }
})
