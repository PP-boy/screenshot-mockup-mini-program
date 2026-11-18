// 历史文件名保留作兼容；当前只核验 Apple 官方素材，不再生成、自绘或改色。
const assert = require('assert/strict')
const fs = require('fs')
const path = require('path')
const { createCanvas, loadImage } = require('@napi-rs/canvas')
const model = require('../utils/iphone17-model')

const root = path.resolve(__dirname, '..')

async function inspectAsset(assetPath, expectedSize) {
  const absolutePath = path.join(root, assetPath)
  assert.ok(fs.existsSync(absolutePath), `缺少官方素材：${assetPath}`)
  const image = await loadImage(absolutePath)
  assert.deepEqual([image.width, image.height], expectedSize)
  return { assetPath, width: image.width, height: image.height }
}

async function verify() {
  const inspected = []
  for (const color of model.colors) {
    inspected.push(await inspectAsset(color.assets.portrait, [1350, 2760]))
    inspected.push(await inspectAsset(color.assets.landscape, [2760, 1350]))
  }
  let maskCount = 0
  for (const orientation of ['portrait', 'landscape']) {
    const config = model.orientations[orientation]
    for (const color of model.colors) {
      const maskPath = path.join(root, color.screenMasks[orientation])
      const mask = await loadImage(maskPath)
      assert.deepEqual([mask.width, mask.height], [config.canvas.width, config.canvas.height])
      const canvas = createCanvas(mask.width, mask.height)
      const context = canvas.getContext('2d')
      context.drawImage(mask, 0, 0)
      const center = context.getImageData(
        Math.floor(config.canvas.width / 2),
        Math.floor(config.canvas.height / 2),
        1,
        1
      ).data
      assert.equal(center[3], 255, `${color.id} ${orientation} 屏幕遮罩中心必须可填充`)
      maskCount += 1
    }
  }
  console.log(`Official iPhone 17 assets PASS: ${inspected.length} PNGs and ${maskCount} packaged masks verified; no files generated.`)
  return inspected
}

if (require.main === module) {
  verify().catch((error) => {
    console.error(error)
    process.exitCode = 1
  })
}

module.exports = { verify }
