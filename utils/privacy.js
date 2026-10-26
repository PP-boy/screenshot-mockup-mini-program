// 使用微信官方隐私弹窗；后台仍须配置与实际处理行为一致的隐私保护指引。
function requirePrivacyConsent(wxApi) {
  return new Promise((resolve, reject) => {
    if (typeof wxApi.requirePrivacyAuthorize !== 'function') {
      reject({ code: 'privacy-unavailable' })
      return
    }
    wxApi.requirePrivacyAuthorize({
      success: resolve,
      fail: (error) => reject(Object.assign({}, error, { code: 'privacy-denied' }))
    })
  })
}

function isPrivacyError(error) {
  return Boolean(error && (
    /^privacy-/.test(error.code || '') ||
    Number(error.errno) === 104 || Number(error.errCode) === 104 ||
    /privacy|隐私/i.test(error.errMsg || error.message || '')
  ))
}

function showPrivacyError(wxApi) {
  wxApi.showToast({ title: '请先阅读并同意隐私保护指引；若无法打开，请更新微信后重试', icon: 'none', duration: 3000 })
}

function openPrivacyContract(wxApi) {
  if (typeof wxApi.openPrivacyContract !== 'function') {
    wxApi.showToast({ title: '请更新微信后查看隐私保护指引', icon: 'none' })
    return
  }
  wxApi.openPrivacyContract({
    fail: () => wxApi.showToast({ title: '隐私保护指引暂时无法打开，请稍后重试', icon: 'none' })
  })
}

module.exports = { requirePrivacyConsent, isPrivacyError, showPrivacyError, openPrivacyContract }
