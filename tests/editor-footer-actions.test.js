const assert = require('assert');
const fs = require('fs');
const path = require('path');

const projectRoot = path.resolve(__dirname, '..');
const wxml = fs.readFileSync(path.join(projectRoot, 'pages/editor/index.wxml'), 'utf8');
const wxss = fs.readFileSync(path.join(projectRoot, 'pages/editor/index.wxss'), 'utf8');

let assertions = 0;
function expect(condition, message) {
  assertions += 1;
  assert.ok(condition, message);
}

function labelsFor(state) {
  return {
    crop: state.isPreparingCrop ? '正在生成…' : (state.hasCurrentCrop ? '调整裁切' : '裁切成片'),
    save: state.isSaving ? '正在保存…' : (state.imageCount > 1 ? '保存图片（当前 / 全部）' : '保存图片')
  };
}

function footerWidths(viewportWidth, sidePadding, cropBasis) {
  const gap = 10;
  const cropMinWidth = 96;
  const availableWidth = viewportWidth - sidePadding * 2;
  const cropWidth = Math.max(cropMinWidth, availableWidth * cropBasis);
  return {
    cropWidth,
    saveWidth: availableWidth - gap - cropWidth
  };
}

expect(wxml.includes("isPreparingCrop ? '正在生成…'"), '加载状态必须显示完整的“正在生成…”文案');
expect(wxml.includes("hasCurrentCrop ? '调整裁切' : '裁切成片'"), '完成裁切后必须显示“调整裁切”');
expect(wxml.includes("isSaving ? '正在保存…'"), '保存加载状态必须显示“正在保存…”文案');
expect(wxml.includes("images.length > 1 ? '保存图片（当前 / 全部）' : '保存图片'"), '保存按钮必须保留单张和多张两种文案');
expect((wxml.match(/class="save-action__label"/g) || []).length === 2, '两个底部按钮都必须使用不可换行的文字容器');
expect(!wxml.includes('class="preview-empty"'), '样机预览中央不得保留空状态容器');
expect(!wxml.includes('添加截图'), '样机预览中央不得保留“添加截图”按钮');
expect(!wxml.includes('暂无截图，点击添加'), '样机预览中央不得保留空状态文字');
expect(wxml.includes('class="filmstrip-action {{isChoosingMore || isCheckingSafety ? \'filmstrip-action--disabled\' : \'\'}}"'), '底部缩略图栏的添加入口必须保留');
expect(wxml.includes('bindtap="addImages"'), '底部添加入口必须继续绑定原有添加逻辑');

expect(!wxss.includes('.preview-empty'), '已删除的预览空状态不得保留无用样式');

expect(/\.secondary-crop,\s*\.primary-save\s*\{[\s\S]*?min-width:\s*0;/.test(wxss), '底部按钮必须允许在 flex 容器内按规则收缩');
expect(/\.secondary-crop,\s*\.primary-save\s*\{[\s\S]*?box-sizing:\s*border-box;/.test(wxss), '按钮宽度计算必须包含自身内边距');
expect(/\.secondary-crop,\s*\.primary-save\s*\{[\s\S]*?padding:\s*0 8px;/.test(wxss), '按钮必须重置默认横向内边距');
expect(/\.secondary-crop,\s*\.primary-save\s*\{[\s\S]*?white-space:\s*nowrap;/.test(wxss), '按钮文字不得自动换行');
expect(/\.save-action__label\s*\{[\s\S]*?white-space:\s*nowrap;/.test(wxss), '按钮文字容器不得自动换行');
expect(/\.secondary-crop\s*\{[\s\S]*?flex:\s*0 1 34%;[\s\S]*?min-width:\s*96px;/.test(wxss), '裁切按钮必须保留单行加载文案所需的最小宽度');
expect(/\.primary-save\s*\{[\s\S]*?flex:\s*1 1 0;/.test(wxss), '保存按钮必须有明确的可伸缩宽度基准');
expect(/@media \(max-width:\s*340px\)[\s\S]*?\.secondary-crop\s*\{[\s\S]*?min-width:\s*96px;/.test(wxss), '窄屏规则必须继续保留裁切按钮的最小宽度');
expect(/padding:\s*5px 12px calc\(5px \+ env\(safe-area-inset-bottom\)\);/.test(wxss), '窄屏规则必须保留底部安全区留白');

expect(labelsFor({ isPreparingCrop: false, hasCurrentCrop: false, isSaving: false, imageCount: 1 }).crop === '裁切成片', '默认状态的左侧文案错误');
expect(labelsFor({ isPreparingCrop: true, hasCurrentCrop: false, isSaving: false, imageCount: 1 }).crop === '正在生成…', '生成加载状态的左侧文案错误');
expect(labelsFor({ isPreparingCrop: false, hasCurrentCrop: true, isSaving: false, imageCount: 1 }).crop === '调整裁切', '裁切完成状态的左侧文案错误');
expect(labelsFor({ isPreparingCrop: false, hasCurrentCrop: false, isSaving: true, imageCount: 1 }).save === '正在保存…', '保存加载状态的右侧文案错误');
expect(labelsFor({ isPreparingCrop: false, hasCurrentCrop: false, isSaving: false, imageCount: 1 }).save === '保存图片', '保存失败后恢复默认状态的右侧文案错误');
expect(labelsFor({ isPreparingCrop: false, hasCurrentCrop: false, isSaving: false, imageCount: 2 }).save === '保存图片（当前 / 全部）', '多图状态的右侧文案错误');

const narrow = footerWidths(320, 12, 0.35);
expect(narrow.cropWidth >= 96, '320px 窄屏下左侧按钮不得小于单行文案最小宽度');
expect(narrow.saveWidth >= 176, '320px 窄屏下右侧保存按钮不得被挤得过窄');
expect(narrow.cropWidth - 16 >= 80, '320px 窄屏下左侧按钮内侧必须容纳“正在生成…”单行文字');

const standard = footerWidths(375, 16, 0.34);
expect(standard.cropWidth >= 96, '标准宽度下左侧按钮不得小于最小宽度');
expect(standard.saveWidth > narrow.saveWidth, '标准宽度下保存按钮应获得更多可用空间');

console.log(`Editor footer action labels PASS: ${assertions} assertions`);
