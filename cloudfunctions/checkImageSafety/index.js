const cloud = require('wx-server-sdk')

cloud.init({
  env: cloud.DYNAMIC_CURRENT_ENV
})

function normalizeResult(result) {
  const value = result && result.errCode
  const errCode = value === null || value === undefined || value === '' ? NaN : Number(value)
  const errMsg = String(result && result.errMsg ? result.errMsg : '').toLowerCase()

  if (
    errCode === 87014 ||
    errMsg.indexOf('risky') !== -1 ||
    errMsg.indexOf('review') !== -1 ||
    errMsg.indexOf('violation') !== -1 ||
    errMsg.indexOf('illegal') !== -1 ||
    errMsg.indexOf('block') !== -1
  ) {
    return { decision: 'blocked' }
  }
  if (errCode === 0) {
    return { decision: 'pass' }
  }
  return { decision: 'error' }
}

exports.main = async (event) => {
  const fileID = event && event.fileID
  const contentType = event && event.contentType
  if (!fileID) {
    return { decision: 'error' }
  }

  try {
    if (event.source !== 'detection-copy' || contentType !== 'image/jpeg') {
      return { decision: 'error' }
    }

    const downloaded = await cloud.downloadFile({ fileID })
    if (!downloaded || !downloaded.fileContent) {
      return { decision: 'error' }
    }

    const result = await cloud.openapi.security.imgSecCheck({
      media: {
        contentType,
        value: downloaded.fileContent
      }
    })
    return normalizeResult(result)
  } catch (error) {
    if (Number(error && error.errCode) === 87014) {
      return { decision: 'blocked' }
    }
    return { decision: 'error' }
  } finally {
    try {
      await cloud.deleteFile({ fileList: [fileID] })
    } catch (error) {
      // A cleanup failure never changes the safety decision.
    }
  }
}
