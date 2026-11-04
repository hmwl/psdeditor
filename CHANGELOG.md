# 更新日志

## 0.14.0 · 2026-11-04

本次更新主要改善大文件保存、颜色显示、文字兼容性和接口稳定性。

- 大文件：改进分块保存、Worker ZIP 压缩、合并预览与缩略图写回；加入 JPEG、解压及 CMYK 分色的 WASM 加速。
- 色彩：扩展 16/32 位、CMYK、Lab 和灰度文档的原生合成及调整图层，修正渐变插值和高位深解析。
- 文字：更新文字变形、路径文字、排版与英文断字，增强保存后的参数兼容。
- 接口：改进 CLI 色彩渲染、MCP 自动会话及错误处理；会话字体按用户隔离并清理过期数据。
- 智能对象导入：只读取 Photoshop 保存的缓存像素，作为普通像素图层编辑；保留文档其他独立图层，不提供内嵌源编辑、换图或网格写回。导出后不保留可编辑智能对象源，请保留原文件。
- 数据保护：合并大图层时若读不到原图像素，会停止操作并保留原内容。
- 安全：默认启动改为生产模式，开发源码仅在显式 `PSD_EDITOR_DEV=1` 时提供；API Key 创建的会话继承原有权限和配额，撤销 Key 后会话失效。
- 依赖：更新 body-parser、multer、qs，修复本次依赖审计发现的拒绝服务漏洞。

升级后先安装锁定依赖并运行 `npm run build`，再用 `npm start` 启动。本地开发使用 `npm run dev`。

已知限制：缓存缺失或通道数据不完整的智能对象可能无法导入，应先在 Photoshop 中重新保存；溶解混合模式仍为近似效果；部分 HDR 高级调整及路径文字翻转仍有限制。

## 0.14.0 · English

This update improves large-file saving, color rendering, text compatibility, and API reliability.

- Improved streaming saves, Worker ZIP compression, composite previews, thumbnails, and optional JPEG, decompression, and CMYK WASM acceleration.
- Better gradients and native composition for 16/32-bit, CMYK, Lab, and grayscale documents.
- Improved text warping, path text, layout, and English hyphenation.
- Smart objects import as Photoshop's cached pixel layers. Separate document layers are preserved; embedded-source editing, source replacement, and mesh writeback are not available. Exports do not retain editable smart-object sources, so keep the original file.
- Large-layer merges stop if original pixels cannot be read. CLI rendering, MCP sessions, error handling, and per-session font isolation have also improved.
- Production mode is the default. API-key sessions retain their original permissions and quotas. Dependency updates address the denial-of-service issues found during this update's audit.

Reinstall locked dependencies, run `npm run build`, then start with `npm start`. Use `npm run dev` for local development.

Known limits: smart objects with missing caches or incomplete channels may require resaving in Photoshop. Dissolve blending is approximate; some HDR adjustments and flipped path text remain limited.
