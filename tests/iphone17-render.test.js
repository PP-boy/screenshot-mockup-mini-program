// 使用真实 Canvas 像素而非绘图调用桩：检验机框、贴合、横竖布局及 PNG。
const assert = require('assert/strict')
const fs = require('fs')
const path = require('path')
const { createCanvas, Image, loadImage } = require('@napi-rs/canvas')
const { getAvailableModels, getFrameConfig, getPreviewDeviceStyle } = require('../utils/device-frames')
const { composeTransparentPng } = require('../utils/canvas-composer')
const { inspectPngData } = require('../utils/png-export')
const root = path.resolve(__dirname, '..')
const out = path.join(root, '_review/current-results/rendered')
fs.mkdirSync(out, { recursive: true })

function canvasAdapter(width, height) {
  const canvas = createCanvas(width, height)
  canvas.createImage = () => {
    const image = new Image()
    const source = Object.getOwnPropertyDescriptor(Image.prototype, 'src')
    Object.defineProperty(image, 'src', {
      get() { return source.get.call(this) },
      set(value) {
        const isProjectAsset = value.startsWith('/assets/') || value.startsWith('/packages/')
        source.set.call(this, isProjectAsset ? path.join(root, value) : value)
      }
    })
    return image
  }
  return canvas
}

function makeFixture(width, height, name) {
  const c = createCanvas(width, height)
  const ctx = c.getContext('2d')
  ctx.fillStyle = '#F3F4F8'
  ctx.fillRect(0, 0, width, height)
  const unit = width / 1206
  ctx.fillStyle = '#7057D9'
  ctx.fillRect(0, 0, width, 330 * unit)
  ctx.fillStyle = '#FFFFFF'
  ctx.font = `bold ${64 * unit}px sans-serif`
  ctx.fillText('SCREENSHOT / PIXEL CHECK', 64 * unit, 210 * unit)
  for (let y = 440 * unit, row = 1; y < height - 100 * unit; y += 176 * unit, row += 1) {
    ctx.fillStyle = '#FFFFFF'
    ctx.fillRect(42 * unit, y - 70 * unit, width - 84 * unit, 136 * unit)
    ctx.fillStyle = '#222333'
    ctx.font = `${38 * unit}px sans-serif`
    ctx.fillText(`${row}. Transparent PNG / 0123456789`, 66 * unit, y)
    ctx.fillStyle = '#777787'
    ctx.font = `${24 * unit}px sans-serif`
    ctx.fillText('Original aspect ratio / Edge alignment', 66 * unit, y + 42 * unit)
  }
  const file = path.join(out, `${name}.png`)
  fs.writeFileSync(file, c.toBuffer('image/png'))
  return file
}

function withinRoundRect(x, y, rect, radius) {
  if (x < rect.x || y < rect.y || x > rect.x + rect.width || y > rect.y + rect.height) return false
  const cx = Math.max(rect.x + radius, Math.min(rect.x + rect.width - radius, x))
  const cy = Math.max(rect.y + radius, Math.min(rect.y + rect.height - radius, y))
  return (x - cx) ** 2 + (y - cy) ** 2 <= radius ** 2
}

async function main() {
  const firstOnly = process.argv.includes('--first')
  const fixture = makeFixture(1206, 2622, 'text-screenshot')
  const sources = firstOnly ? [[1206, 2622, fixture]] : [
    [1206, 2622, fixture],
    [2622, 1206, makeFixture(2622, 1206, 'landscape-screenshot')],
    [1206, 6000, makeFixture(1206, 6000, 'long-screenshot')]
  ]
  const models = firstOnly ? getAvailableModels().filter(m => m.id === 'iphone-17') : getAvailableModels()
  const sampleCount = models.reduce((total, model) => (
    total + (firstOnly ? 1 : model.colors.length)
  ), 0)
  const sheet = createCanvas(Math.max(1, sampleCount) * 210, 510)
  const sc = sheet.getContext('2d')
  sc.fillStyle = '#EBEBEF'
  sc.fillRect(0, 0, sheet.width, sheet.height)
  let sampleIndex = 0
  let cases = 0
  for (const model of models) {
    const colors = firstOnly ? model.colors.slice(0, 1) : model.colors
    for (const color of colors) {
      for (const orientation of ['portrait', 'landscape']) {
        const frame = getFrameConfig(model.id, color.id, orientation)
        const asset = await loadImage(path.join(root, frame.asset))
        assert.equal(asset.width, frame.canvas.width)
        assert.equal(asset.height, frame.canvas.height)
        assert.match(getPreviewDeviceStyle(frame), new RegExp(`${frame.frameBounds.width} / ${frame.frameBounds.height}`))
        if (model.id === 'iphone-17') {
          assert.equal(frame.orientationNative, true)
          assert.ok(frame.screenMask, '官方标准版必须使用实测透明屏幕遮罩')
          const mask = await loadImage(path.join(root, frame.screenMask))
          assert.deepEqual([mask.width, mask.height], [frame.canvas.width, frame.canvas.height])
          const c = createCanvas(asset.width, asset.height)
          c.getContext('2d').drawImage(asset, 0, 0)
          const rgba = c.getContext('2d').getImageData(0, 0, c.width, c.height).data
          const middleY = Math.floor(c.height / 2)
          assert.equal(rgba[(middleY * c.width + Math.floor(c.width / 2)) * 4 + 3], 0)
          let leftEdgeVisible = false
          let rightEdgeVisible = false
          for (let x = 0; x < Math.ceil(c.width * 0.1); x += 1) {
            leftEdgeVisible = leftEdgeVisible || rgba[(middleY * c.width + x) * 4 + 3] > 0
            rightEdgeVisible = rightEdgeVisible || rgba[(middleY * c.width + c.width - x - 1) * 4 + 3] > 0
          }
          assert.ok(leftEdgeVisible, '官方机身左侧轮廓存在')
          assert.ok(rightEdgeVisible, '官方机身右侧轮廓存在')
        }
        for (const fitMode of ['cover', 'contain', 'safe']) {
          for (const [sourceWidth, sourceHeight, screenshotPath] of sources) {
            const canvas = canvasAdapter(1, 1)
            const result = await composeTransparentPng({ canvas, screenshotPath, sourceWidth, sourceHeight, frameConfig: frame, orientation, fitMode })
            const rect = result.exportRect
            const target = createCanvas(rect.width, rect.height)
            const ctx = target.getContext('2d')
            ctx.drawImage(canvas, rect.x, rect.y, rect.width, rect.height, 0, 0, rect.width, rect.height)
            const png = target.toBuffer('image/png')
            const info = inspectPngData(png)
            assert.equal(info.isPng, true)
            assert.equal(info.hasAlphaChannel, true)
            assert.deepEqual([info.width, info.height], [frame.layouts[orientation].exportWidth, frame.layouts[orientation].exportHeight])
            const decoded = await loadImage(png)
            ctx.clearRect(0, 0, target.width, target.height)
            ctx.drawImage(decoded, 0, 0)
            for (const [x, y] of [[0, 0], [target.width - 1, 0], [0, target.height - 1], [target.width - 1, target.height - 1]]) {
              assert.equal(ctx.getImageData(x, y, 1, 1).data[3], 0, '实际 PNG 四角透明')
            }
            const pixelData = canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height).data
            const s = result.screenRect
            // 每隔 4px 扫描屏幕内部，检测意外透明孔与缝隙。
            const inner = { x: s.x + 2, y: s.y + 2, width: s.width - 4, height: s.height - 4 }
            for (let y = Math.ceil(s.y); y < s.y + s.height; y += 4) {
              for (let x = Math.ceil(s.x); x < s.x + s.width; x += 4) {
                if (withinRoundRect(x + 0.5, y + 0.5, inner, frame.screenRadius)) {
                  assert.ok(pixelData[(y * canvas.width + x) * 4 + 3] >= 250, `${model.id}/${color.id}/${orientation}/${fitMode} 屏幕内部透明缝: ${x},${y}`)
                }
              }
            }
            const scaleX = result.drawRect.width / (orientation === 'landscape' && sourceWidth < sourceHeight ? sourceHeight : sourceWidth)
            const scaleY = result.drawRect.height / (orientation === 'landscape' && sourceWidth < sourceHeight ? sourceWidth : sourceHeight)
            assert.ok(Math.abs(scaleX - scaleY) < 1e-9, '截图不能非等比拉伸')
            if (screenshotPath === fixture) {
              const name = `${model.id}-${color.id}-${orientation}-${fitMode}.png`
              fs.writeFileSync(path.join(out, name), png)
              if (orientation === 'portrait' && fitMode === 'cover') {
                const width = 182
                const height = decoded.height / decoded.width * width
                sc.drawImage(decoded, 14 + sampleIndex * 210, 35, width, height)
                sc.fillStyle = '#252535'
                sc.font = '13px sans-serif'
                sc.fillText(`${model.name} / ${color.id}`, 10 + sampleIndex * 210, 460)
                sampleIndex += 1
              }
            }
            cases += 1
          }
        }
      }
    }
  }
  fs.writeFileSync(path.join(out, 'comparison.png'), sheet.toBuffer('image/png'))
  console.log(`Canvas rendering PASS: ${cases} compositions; PNG/alpha/geometry/aspect ratio checked.`)
}

if (require.main === module) main().catch(error => { console.error(error); process.exitCode = 1 })
module.exports = { canvasAdapter, withinRoundRect }
