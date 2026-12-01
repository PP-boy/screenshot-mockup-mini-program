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
    save: state.isSaving ? '正在保存…' : (state.imageCount > 1 ? '保存图片（当前 / 全部）' : '保存图片')
  };
}

expect(/class="tool-button tool-button--crop/.test(wxml), '裁切必须作为独立编辑工具放入工具栏');
expect(wxml.includes('bindtap="openCropEditor"'), '工具栏裁切入口必须连接原有裁切逻辑');
expect(wxml.includes("hasCurrentCrop ? '调整当前图片裁切' : '裁切当前图片'"), '已裁切图片的工具栏入口必须提供调整语义');
expect((wxml.match(/bindtap="openCropEditor"/g) || []).length === 1, '裁切入口只能保留一处，避免与底部主操作争夺注意力');
expect(wxml.includes("isSaving ? '正在保存…'"), '保存加载状态必须显示“正在保存…”文案');
expect(wxml.includes("images.length > 1 ? '保存图片（当前 / 全部）' : '保存图片'"), '保存按钮必须保留单张和多张两种文案');
expect((wxml.match(/class="save-action__label"/g) || []).length === 1, '底部只能保留一个保存主操作');
expect(!wxml.includes('secondary-crop'), '底部不得保留与保存按钮争夺主视觉的裁切按钮');
expect(!wxml.includes('class="preview-empty"'), '样机预览中央不得保留空状态容器');
expect(!wxml.includes('添加截图'), '样机预览中央不得保留“添加截图”按钮');
expect(!wxml.includes('暂无截图，点击添加'), '样机预览中央不得保留空状态文字');
expect(wxml.includes('class="filmstrip-action {{isChoosingMore || images.length >= 9 ? \'filmstrip-action--disabled\' : \'\'}}"'), '底部缩略图栏的添加入口必须在选图期间或达到上限时禁用');
expect(!wxml.includes('isChoosingMore || isCheckingSafety'), '安全检测期间不得禁用继续添加入口');
expect(wxml.includes('bindtap="addImages"'), '底部添加入口必须继续绑定原有添加逻辑');

expect(!wxss.includes('.preview-empty'), '已删除的预览空状态不得保留无用样式');

expect(!wxss.includes('.secondary-crop'), '已移除的底部裁切按钮不得保留无用样式');
expect(/\.save-actions\s*\{[\s\S]*?width:\s*100%;/.test(wxss), '保存操作容器必须占满可用宽度');
expect(/\.primary-save\s*\{[\s\S]*?width:\s*100%;/.test(wxss), '保存按钮必须占满底部可用宽度');
expect(/\.primary-save\s*\{[\s\S]*?flex:\s*1 1 auto;/.test(wxss), '保存按钮必须使用单一主操作的弹性宽度');
expect(/\.primary-save\s*\{[\s\S]*?box-sizing:\s*border-box;/.test(wxss), '保存按钮宽度计算必须包含自身内边距');
expect(/\.primary-save\s*\{[\s\S]*?padding:\s*0 8px;/.test(wxss), '保存按钮必须重置默认横向内边距');
expect(/\.primary-save\s*\{[\s\S]*?white-space:\s*nowrap;/.test(wxss), '保存按钮文字不得自动换行');
expect(/\.save-action__label\s*\{[\s\S]*?white-space:\s*nowrap;/.test(wxss), '按钮文字容器不得自动换行');
expect(/\.tool-button--crop\s*\{[\s\S]*?border-left:/.test(wxss), '裁切作为动作入口需与设置类工具有清晰分隔');
expect(/\.tool-button--crop-applied\s*\{[\s\S]*?color:\s*#6D5FEA;/.test(wxss), '已裁切时工具栏入口必须有可辨识状态');
expect(/\.tool-button--crop\[disabled\]\s*\{[\s\S]*?color:\s*#B9B9BE;/.test(wxss), '无图片或忙碌时裁切入口必须显示不可用状态');
expect(/\.tool-button\s*\{[\s\S]*?min-width:\s*0;[\s\S]*?white-space:\s*nowrap;/.test(wxss), '五项工具栏在窄屏中不得因默认最小宽度换行或撑破容器');
expect(/padding:\s*5px 12px calc\(5px \+ env\(safe-area-inset-bottom\)\);/.test(wxss), '窄屏规则必须保留底部安全区留白');

expect(labelsFor({ isPreparingCrop: false, hasCurrentCrop: false, isSaving: true, imageCount: 1 }).save === '正在保存…', '保存加载状态的右侧文案错误');
expect(labelsFor({ isPreparingCrop: false, hasCurrentCrop: false, isSaving: false, imageCount: 1 }).save === '保存图片', '保存失败后恢复默认状态的右侧文案错误');
expect(labelsFor({ isPreparingCrop: false, hasCurrentCrop: false, isSaving: false, imageCount: 2 }).save === '保存图片（当前 / 全部）', '多图状态的右侧文案错误');

console.log(`Editor footer action hierarchy PASS: ${assertions} assertions`);
