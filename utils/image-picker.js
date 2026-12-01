function normalizeChosenImageFiles(result = {}) {
  const paths = Array.isArray(result.tempFilePaths)
    ? result.tempFilePaths
    : []
  const files = Array.isArray(result.tempFiles)
    ? result.tempFiles
    : []
  const count = Math.max(paths.length, files.length)

  return Array.from({ length: count }, (_, index) => {
    const file = files[index] || {}
    const tempFilePath = file.tempFilePath || file.path || paths[index] || ''
    return Object.assign({}, file, { tempFilePath })
  }).filter((file) => Boolean(file.tempFilePath))
}

function chooseImages(wxApi, options = {}) {
  const success = (result) => {
    if (typeof options.success === 'function') {
      options.success(normalizeChosenImageFiles(result))
    }
  }
  const commonOptions = {
    count: options.count,
    sourceType: ['album'],
    sizeType: ['original'],
    success,
    fail: options.fail,
    complete: options.complete
  }

  // 这里只选择图片。chooseImage 在当前开发者工具和真机调试链路中更稳定；
  // chooseMedia 仅作为极旧运行环境缺少 chooseImage 时的兼容兜底。
  if (wxApi && typeof wxApi.chooseImage === 'function') {
    wxApi.chooseImage(commonOptions)
    return
  }

  if (wxApi && typeof wxApi.chooseMedia === 'function') {
    wxApi.chooseMedia(Object.assign({}, commonOptions, {
      mediaType: ['image']
    }))
    return
  }

  if (typeof options.fail === 'function') {
    options.fail({ errMsg: 'chooseImage:fail unsupported' })
  }
  if (typeof options.complete === 'function') {
    options.complete()
  }
}

module.exports = {
  chooseImages,
  normalizeChosenImageFiles
}
