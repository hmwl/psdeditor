

import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const here = path.dirname(fileURLToPath(import.meta.url));
const ALL = [
  ['public-edition', '智能对象缓存像素导入与不可编辑实现检查'],
  ['rasterize-smart-objects', '缓存像素导入保持位深、通道及普通图层；已移除的实现不可访问'],
  ['release-security', '生产源码隔离、会话权限继承及变形越权回归'],
  ['psd-mask-interop', 'PSD蒙版文档坐标/默认色/合成透明度与保存通道'],
  ['psd-gradient-interop', 'Photoshop原生渐变中点/插值/几何及编辑往返'],
  ['psd-layer-interop', '组折叠及真实效果字节往返'],
  ['legacy-fx', '旧版 lrFX 图层样式转换与无描述符回退'],
  ['txt2-multi', '多文字层 Txt2 按 TextIndex 与字体表写回'],
  ['txt2-path', '路径/区域文字 Txt2 原生框与 PS 样本往返'],
  ['tool-samplers', '图像资源 1073 取样器 v3 解析与字节往返'],
  ['blend-modes', '27 种混合模式与 PS 的边界规则（实色/柔光/划分/深浅色）'],
  ['adjust-blackwhite-tint', '黑白六色权重/.5 向下取整/着色=颜色混合（PS LUT）'],
  ['gradient-map-classic', '渐变映射 Rec.601 亮度与经典插值 S 曲线（PS 实拍）'],
  ['photo-filter', '照片滤镜 ProPhoto 乘法与保留明度亮度偏移（PS 实拍）'],
  ['adjust-posterize-threshold', '色调分离/阈值/反相与 post/thrs 块 4 字节补零'],
  ['channel-mixer', '通道混合器：百分比矩阵 + 常数、单色四组同值'],
  ['selective-color', '可选颜色：9/10 组色板载荷与相对/绝对模式'],
  ['color-balance', '色彩平衡逐通道曲线与高光→阴影→中间调顺序（PS 实测）'],
  ['brightness-contrast', '新式亮度/对比度实测曲线与 CgEd 优先（PS 灰阶实拍）'],
  ['server-warnings', '服务端兼容性提示：可渲染的调整层不再误报'],
  ['lut-formats', '3D LUT 文本格式解析：.cube / .3dl / .look（PS 3DLUT 预设三种格式）'],
  ['vibrance-lut', '自然饱和度 17³ 实测 RGB 表（正负向/半强度，PS 随机色实拍）'],
  ['guide-resources', '参考线 1032/1092 方向、颜色与 PS 原生布局'],
  ['psd-clipping-interop', '剪贴调整作用域/栈顺序与透明度'],
  ['psd-special-blend-interop', '混合被剪切元素/浅深挖空/高级混合写回'],
  ['native-mask-write', '16/32位蒙版通道安全写回与预乘拒绝'],
  ['color-mode-compose', 'CMYK/Lab/32位原生合成与 PS 实测（含编辑后不透明度/混合）'],
  ['inflate-cursor', 'DEFLATE 检查点游标与有界随机读取'],
  ['frame-queue', 'GPU 在途预算与最新请求合并'],
  ['tile-cache', '跨层瓦片字节预算与可见集规划'],
  ['lod-raster', '分级瓦片解码与透明边缘/行复用'],
  ['sparse-pixels', '超大图层稀疏修改与分块历史'],
  ['selection-brush', '选区画笔稀疏覆盖与底选区保留'],
  ['sparse-write', '稀疏像素的 PSD/PSB 行写回与合成缓存'],
  ['frame-stroke', '原生图框空心描边/分组遮罩/CPU绘制清单'],
  ['color-books', 'ACB原始色库/分页/色彩数值/资源摘要'],
  ['raster-alpha', '透明边缘预乘采样与半开三角边'],
  ['lazy-raster', '大画布懒通道行索引与视口瓦片缓存'],
  ['lazy-write', '分层 PSD 写回：附加流式层、偏移包围盒与隐藏标记'],
  ['jpeg-wasm-parity', 'JPEG Rust/wasm 内核 ≡ JS 编码器（字节级）与吞吐'],
  ['inflate-wasm-parity', 'inflate Rust/wasm 内核 ≡ JS 解码（字节级）与吞吐'],
  ['cmyk-wasm-parity', 'CMYK 分色 Rust/wasm 内核 ≡ JS（字节级）与吞吐'],
  ['wasm-assets', '生产 wasm 资源落盘、MIME 与线上字节'],
  ['vector-mask-region', '矢量蒙版区域光栅化 ≡ 整幅（羽化/浓度/反相）'],
  ['native-frames', 'PS 2026 原生图框组解析、新建与边界写回'],
  ['native-planes', '16/32 位原生通道编辑及精度往返'],
  ['native-pixel-edit', '高位深局部编辑与原生基准保留'],
  ['hdr-native-interop', 'Photoshop原生HDR载体与32位通道'],
  ['native-16-color', '原生16位颜色满量程与暗通道'],
  ['cmyk-compose', 'CMYK原生四通道合成与保黑版缓存'],
  ['photoshop-presets', 'PS原始预设资源与格式兼容'],
  ['doc-color-context', '服务端ICC文档上下文与并发隔离'],
  ['formats', '位图编解码（TIFF / TGA / PNM / ICO / HDR / EXR / BMP）'],
  ['drawlist-cpu', '绘制清单 CPU 执行 ≡ compositeAll'],
  ['relight', 'AI 重新打光：模型通道、法线、深度与透明度'],
  ['relight-lighting', 'AI 重新打光：软阴影、皮肤散射与 CPU 回退'],
  ['golden', '合成结果回归（md5）'],
  ['edit-bytes', '内核字节层：写时拷贝 / 延后拼接 / 复用旧 RLE 行'],
  ['ps-script', 'PS 脚本沙箱（ExtendScript / UXP）'],
  ['cli', '命令行 + stdio MCP + 快捷批处理'],
  ['mcp-stdio', '远程 MCP 自动会话、错误处理与本地文件保护'],
  ['session-fonts', '会话字体隔离、配额与闲置清理'],
];
const want = process.argv.slice(2);
const list = want.length ? ALL.filter(([k]) => want.includes(k)) : ALL;
const results = [];
for (const [name, label] of list) {
  const t0 = Date.now();
  console.log(`\n━━ ${name} · ${label}`);
  const r = spawnSync(process.execPath, [path.join(here, name + '.mjs')], { stdio: 'inherit', env: process.env, timeout: 15 * 60000 });
  results.push([name, r.status === 0, ((Date.now() - t0) / 1000).toFixed(1)]);
}
console.log('\n━━ 汇总');
for (const [n, ok, s] of results) console.log(`${ok ? '✓' : '✗'} ${n.padEnd(14)} ${s}s`);
const bad = results.filter(r => !r[1]);
console.log(bad.length ? `\n${bad.length} 组失败` : '\n全部通过');
process.exit(bad.length ? 1 : 0);
