// Apple Design Resources 官方 iPhone 17 标准版素材。
// 屏幕孔、灵动岛与横竖方向均由官方 PNG 实测；机壳不再由代码绘制。
const portrait = {
  canvas: { width: 1350, height: 2760 },
  frameBounds: { x: 0, y: 0, width: 1350, height: 2760 },
  screenRect: { x: 72, y: 69, width: 1206, height: 2622 },
  obstructionRect: { x: 489, y: 113, width: 372, height: 106 },
  screenMask: '',
  // 仅用于页面 DOM 预览；最终导出使用精确像素遮罩。
  previewScreenRadius: 180,
  sourceRotation: 'none'
}

const landscape = {
  canvas: { width: 2760, height: 1350 },
  frameBounds: { x: 0, y: 0, width: 2760, height: 1350 },
  screenRect: { x: 69, y: 72, width: 2622, height: 1206 },
  obstructionRect: { x: 113, y: 489, width: 106, height: 372 },
  screenMask: '',
  previewScreenRadius: 180,
  // 官方 Landscape 的灵动岛位于左侧，竖图转横图时应逆时针旋转。
  sourceRotation: 'counterclockwise'
}

const colors = [
  { id: 'black', name: '黑色', value: '#353638' },
  { id: 'white', name: '白色', value: '#F1F0EC' },
  { id: 'mist-blue', name: '青雾蓝色', value: '#B8C6D3' },
  { id: 'sage', name: '鼠尾草绿色', value: '#B1B9A3' },
  { id: 'lavender', name: '薰衣草紫色', value: '#C5BEDD' }
].map((color) => {
  const assetRoot = `/packages/iphone17-${color.id}/assets/device-frames/v1.2/official/iphone-17`
  return Object.assign({}, color, {
    asset: `${assetRoot}/${color.id}-portrait.png`,
    assets: {
      portrait: `${assetRoot}/${color.id}-portrait.png`,
      landscape: `${assetRoot}/${color.id}-landscape.png`
    },
    screenMasks: {
      portrait: `${assetRoot}/screen-mask-portrait.png`,
      landscape: `${assetRoot}/screen-mask-landscape.png`
    }
  })
})

module.exports = {
  id: 'iphone-17',
  name: 'iPhone 17',
  shortName: 'iPhone 17',
  category: 'iPhone',
  recommended: false,
  defaultColorId: 'black',
  topOpeningType: 'dynamic-island',
  hasOfficialAssets: true,
  assetsReady: true,
  assetSource: 'apple-design-resources',
  canDisplay: true,
  usesNativeOrientationAssets: true,
  orientations: {
    portrait,
    landscape
  },
  // 兼容只读取竖版几何的旧调用；getFrameConfig 会按方向返回精确配置。
  canvas: portrait.canvas,
  frameBounds: portrait.frameBounds,
  screenRect: portrait.screenRect,
  obstructionRect: portrait.obstructionRect,
  screenRadius: portrait.previewScreenRadius,
  safeGap: 24,
  layouts: {
    portrait: { exportWidth: 1350, exportHeight: 2760, strategy: 'native-asset' },
    landscape: { exportWidth: 2760, exportHeight: 1350, strategy: 'native-asset' }
  },
  colors
}
