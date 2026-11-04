# 色彩模式校准样本

这些 PSD 仅包含程序生成的纯色图层或 Lab 渐变，用于验证 Photoshop 原生通道、色彩模式及 16/32 位合成行为，无照片、文字图层或嵌入式智能对象。

- `probe-mode-cmyk.psd`、`probe-mode-lab.psd`：200 × 200 的色彩转换与纯色叠层。
- `probe-16bit.psd`、`probe-32bit.psd`：300 × 300 的 RGB 高位深纯色叠层。
- `probe-lab-ramps.psd`：260 × 160 的 Lab 渐变校准图。

保留原始图层及像素通道字节，以及测试需要的 ICC、分辨率、像素比例和全局光照资源。已移除 XMP、EXIF、打印信息、缩略图等非测试必需元数据。
