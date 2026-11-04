/* JPEG 熵编码内核（baseline 4:4:4，含 Adobe CMYK）—— core/jpeg-encode.js 的逐行移植。
 * enc_reset(..., rgba=1) 时输入按 RGBA 处理并在内核内做 CMYK 分色（省掉导出端整幅 pass）。
 * 目标是与 JS 编码器**字节级一致**（浮点运算次序、f32 存储、Math.round 语义全部对齐），
 * 由 tools/test/jpeg-wasm-parity.mjs 对拍保证；换内核后所有像素断言零风险。
 * 堆：从「初始页数之上」的新页开始 bump 分配（避开低地址的静态区与栈），out 越界时 memory.grow。 */
#![no_std]
#![allow(static_mut_refs)]

use core::arch::wasm32::{memory_grow, unreachable};

const ZIGZAG: [u8; 64] = [
  0, 1, 8, 16, 9, 2, 3, 10, 17, 24, 32, 25, 18, 11, 4, 5,
  12, 19, 26, 33, 40, 48, 41, 34, 27, 20, 13, 6, 7, 14, 21, 28,
  35, 42, 49, 56, 57, 50, 43, 36, 29, 22, 15, 23, 30, 37, 44, 51,
  58, 59, 52, 45, 38, 31, 39, 46, 53, 60, 61, 54, 47, 55, 62, 63,
];
const LUMA_Q: [u8; 64] = [
  16, 11, 10, 16, 24, 40, 51, 61, 12, 12, 14, 19, 26, 58, 60, 55,
  14, 13, 16, 24, 40, 57, 69, 56, 14, 17, 22, 29, 51, 87, 80, 62,
  18, 22, 37, 56, 68, 109, 103, 77, 24, 35, 55, 64, 81, 104, 113, 92,
  49, 64, 78, 87, 103, 121, 120, 101, 72, 92, 95, 98, 112, 100, 103, 99,
];
const CHROMA_Q: [u8; 64] = [
  17, 18, 24, 47, 99, 99, 99, 99, 18, 21, 26, 66, 99, 99, 99, 99,
  24, 26, 56, 99, 99, 99, 99, 99, 47, 66, 99, 99, 99, 99, 99, 99,
  99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99,
  99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99,
];
const DC_L_BITS: [u8; 16] = [0, 1, 5, 1, 1, 1, 1, 1, 1, 0, 0, 0, 0, 0, 0, 0];
const DC_L_VALS: [u8; 12] = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11];
const DC_C_BITS: [u8; 16] = [0, 3, 1, 1, 1, 1, 1, 1, 1, 1, 1, 0, 0, 0, 0, 0];
const DC_C_VALS: [u8; 12] = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11];
const AC_L_BITS: [u8; 16] = [0, 2, 1, 3, 3, 2, 4, 3, 5, 5, 4, 4, 0, 0, 1, 0x7d];
const AC_L_VALS: [u8; 162] = [
  0x01, 0x02, 0x03, 0x00, 0x04, 0x11, 0x05, 0x12, 0x21, 0x31, 0x41, 0x06, 0x13, 0x51, 0x61, 0x07,
  0x22, 0x71, 0x14, 0x32, 0x81, 0x91, 0xa1, 0x08, 0x23, 0x42, 0xb1, 0xc1, 0x15, 0x52, 0xd1, 0xf0,
  0x24, 0x33, 0x62, 0x72, 0x82, 0x09, 0x0a, 0x16, 0x17, 0x18, 0x19, 0x1a, 0x25, 0x26, 0x27, 0x28,
  0x29, 0x2a, 0x34, 0x35, 0x36, 0x37, 0x38, 0x39, 0x3a, 0x43, 0x44, 0x45, 0x46, 0x47, 0x48, 0x49,
  0x4a, 0x53, 0x54, 0x55, 0x56, 0x57, 0x58, 0x59, 0x5a, 0x63, 0x64, 0x65, 0x66, 0x67, 0x68, 0x69,
  0x6a, 0x73, 0x74, 0x75, 0x76, 0x77, 0x78, 0x79, 0x7a, 0x83, 0x84, 0x85, 0x86, 0x87, 0x88, 0x89,
  0x8a, 0x92, 0x93, 0x94, 0x95, 0x96, 0x97, 0x98, 0x99, 0x9a, 0xa2, 0xa3, 0xa4, 0xa5, 0xa6, 0xa7,
  0xa8, 0xa9, 0xaa, 0xb2, 0xb3, 0xb4, 0xb5, 0xb6, 0xb7, 0xb8, 0xb9, 0xba, 0xc2, 0xc3, 0xc4, 0xc5,
  0xc6, 0xc7, 0xc8, 0xc9, 0xca, 0xd2, 0xd3, 0xd4, 0xd5, 0xd6, 0xd7, 0xd8, 0xd9, 0xda, 0xe1, 0xe2,
  0xe3, 0xe4, 0xe5, 0xe6, 0xe7, 0xe8, 0xe9, 0xea, 0xf1, 0xf2, 0xf3, 0xf4, 0xf5, 0xf6, 0xf7, 0xf8,
  0xf9, 0xfa,
];
const AC_C_BITS: [u8; 16] = [0, 2, 1, 2, 4, 4, 3, 4, 7, 5, 4, 4, 0, 1, 2, 0x77];
const AC_C_VALS: [u8; 162] = [
  0x00, 0x01, 0x02, 0x03, 0x11, 0x04, 0x05, 0x21, 0x31, 0x06, 0x12, 0x41, 0x51, 0x07, 0x61, 0x71,
  0x13, 0x22, 0x32, 0x81, 0x08, 0x14, 0x42, 0x91, 0xa1, 0xb1, 0xc1, 0x09, 0x23, 0x33, 0x52, 0xf0,
  0x15, 0x62, 0x72, 0xd1, 0x0a, 0x16, 0x24, 0x34, 0xe1, 0x25, 0xf1, 0x17, 0x18, 0x19, 0x1a, 0x26,
  0x27, 0x28, 0x29, 0x2a, 0x35, 0x36, 0x37, 0x38, 0x39, 0x3a, 0x43, 0x44, 0x45, 0x46, 0x47, 0x48,
  0x49, 0x4a, 0x53, 0x54, 0x55, 0x56, 0x57, 0x58, 0x59, 0x5a, 0x63, 0x64, 0x65, 0x66, 0x67, 0x68,
  0x69, 0x6a, 0x73, 0x74, 0x75, 0x76, 0x77, 0x78, 0x79, 0x7a, 0x82, 0x83, 0x84, 0x85, 0x86, 0x87,
  0x88, 0x89, 0x8a, 0x92, 0x93, 0x94, 0x95, 0x96, 0x97, 0x98, 0x99, 0x9a, 0xa2, 0xa3, 0xa4, 0xa5,
  0xa6, 0xa7, 0xa8, 0xa9, 0xaa, 0xb2, 0xb3, 0xb4, 0xb5, 0xb6, 0xb7, 0xb8, 0xb9, 0xba, 0xc2, 0xc3,
  0xc4, 0xc5, 0xc6, 0xc7, 0xc8, 0xc9, 0xca, 0xd2, 0xd3, 0xd4, 0xd5, 0xd6, 0xd7, 0xd8, 0xd9, 0xda,
  0xe2, 0xe3, 0xe4, 0xe5, 0xe6, 0xe7, 0xe8, 0xe9, 0xea, 0xf2, 0xf3, 0xf4, 0xf5, 0xf6, 0xf7, 0xf8,
  0xf9, 0xfa,
];
/* JS 侧 Float32Array 化之后的 COS 表（f32 位模式逐字嵌入——跨语言重算 cos 会有末位 ulp 差）。 */
const COS_BITS: [u32; 64] = [
  0x3eb504f3, 0x3eb504f3, 0x3eb504f3, 0x3eb504f3, 0x3eb504f3, 0x3eb504f3, 0x3eb504f3, 0x3eb504f3,
  0x3efb14be, 0x3ed4db31, 0x3e8e39da, 0x3dc7c5c2, 0xbdc7c5c2, 0xbe8e39da, 0xbed4db31, 0xbefb14be,
  0x3eec835e, 0x3e43ef15, 0xbe43ef15, 0xbeec835e, 0xbeec835e, 0xbe43ef15, 0x3e43ef15, 0x3eec835e,
  0x3ed4db31, 0xbdc7c5c2, 0xbefb14be, 0xbe8e39da, 0x3e8e39da, 0x3efb14be, 0x3dc7c5c2, 0xbed4db31,
  0x3eb504f3, 0xbeb504f3, 0xbeb504f3, 0x3eb504f3, 0x3eb504f3, 0xbeb504f3, 0xbeb504f3, 0x3eb504f3,
  0x3e8e39da, 0xbefb14be, 0x3dc7c5c2, 0x3ed4db31, 0xbed4db31, 0xbdc7c5c2, 0x3efb14be, 0xbe8e39da,
  0x3e43ef15, 0xbeec835e, 0x3eec835e, 0xbe43ef15, 0xbe43ef15, 0x3eec835e, 0xbeec835e, 0x3e43ef15,
  0x3dc7c5c2, 0xbe8e39da, 0x3ed4db31, 0xbefb14be, 0x3efb14be, 0xbed4db31, 0x3e8e39da, 0xbdc7c5c2,
];

#[panic_handler]
fn ph(_: &core::panic::PanicInfo) -> ! { unreachable() }

fn cos_at(i: usize) -> f32 { f32::from_bits(COS_BITS[i]) }

#[derive(Clone, Copy)]
struct Huff { codes: [u16; 256], lens: [u8; 256] }

fn huff_table(bits: &[u8; 16], vals: &[u8]) -> Huff {
  let mut h = Huff { codes: [0; 256], lens: [0; 256] };
  let mut code: u16 = 0; let mut k = 0;
  for len in 1..=16usize {
    for _ in 0..bits[len - 1] {
      h.codes[vals[k] as usize] = code; code += 1;
      h.lens[vals[k] as usize] = len as u8; k += 1;
    }
    code <<= 1;
  }
  h
}

fn scale_table(base: &[u8; 64], quality: i32) -> [u8; 64] {
  let q = quality.clamp(1, 100);
  let s = if q < 50 { 5000.0 / q as f64 } else { 200.0 - q as f64 * 2.0 };
  let mut out = [0u8; 64];
  for i in 0..64 {
    let v = js_floor((base[i] as f64 * s + 50.0) / 100.0);   // JS Math.floor
    out[i] = v.clamp(1.0, 255.0) as u8;
  }
  out
}

struct Enc {
  w: usize,
  cmyk: bool,
  rgba: bool,
  fill: usize,
  y0: usize,
  q0: [u8; 64], q1: [u8; 64],
  dc_l: Huff, ac_l: Huff, dc_c: Huff, ac_c: Huff,
  prev: [i16; 4],
  in_base: usize,
  out_base: usize, out_len: usize, out_cap: usize,
  acc: u32, nbits: u32, oom: bool,
  t: [f32; 64], d: [f32; 64], qcoef: [i16; 64],
  y: [f32; 64], cb: [f32; 64], cr: [f32; 64], k8: [f32; 64],
}

static mut ENC: Option<Enc> = None;
/* 堆从「初次 reset 时的页顶」开始：静态区/栈都在初始页里，增长出来的页必然空闲。 */
static mut HEAP_BASE: usize = 0;

fn pages_now() -> usize { memory_grow(0, 0) }
fn grow_to(end: usize) -> bool {
  let need = (end + 65535) / 65536;
  let cur = pages_now();
  if need > cur {
    let r = memory_grow(0, need - cur);
    if r == usize::MAX { return false; }
  }
  true
}

/* no_std 没有 libm：手写 floor/round（输入有界，i64 截断安全）。
 * JS Math.round = floor(x+0.5)：half 往 +∞ 取（Rust 的 round 是 half-away-from-zero，负半数上不同）。 */
fn js_floor(x: f64) -> f64 {
  let t = x as i64 as f64;
  if x < 0.0 && t != x { t - 1.0 } else { t }
}
fn js_round(x: f64) -> f64 { js_floor(x + 0.5) }

/// RGBA → 正常墨量 CMYK（alpha 压白底），与 core/cmyk-convert.js / cmyk-wasm 逐式一致。
fn sep_rgba(r8: i32, g8: i32, b8: i32, a8: i32) -> (u8, u8, u8, u8) {
  let a = a8 as f64 / 255.0;
  let ia = 255.0 * (1.0 - a);
  let r = (r8 as f64 * a + ia) / 255.0;
  let g = (g8 as f64 * a + ia) / 255.0;
  let b = (b8 as f64 * a + ia) / 255.0;
  let mx = if r >= g { if r >= b { r } else { b } } else { if g >= b { g } else { b } };
  let k = 1.0 - mx;
  let ik = 1.0 - k;
  let ch = |v: f64| js_round((if ik > 1e-6 { (1.0 - v - k) / ik } else { 0.0 }) * 255.0) as u8;
  (ch(r), ch(g), ch(b), js_round(k * 255.0) as u8)
}

impl Enc {
  fn byte(&mut self, b: u8) {
    if self.out_len + 2 > self.out_cap {
      self.out_cap = (self.out_cap * 2).max(self.out_len + 2 + (1 << 20));
      if !grow_to(self.out_base + self.out_cap) { self.oom = true; return; }
    }
    unsafe { *((self.out_base + self.out_len) as *mut u8) = b; }
    self.out_len += 1;
    if b == 0xFF {
      unsafe { *((self.out_base + self.out_len) as *mut u8) = 0; }
      self.out_len += 1;
    }
  }
  fn bits(&mut self, code: u32, len: u32) {
    if len == 0 { return; }
    self.acc = (self.acc << len) | (code & ((1u32 << len).wrapping_sub(1)));
    self.nbits += len;
    while self.nbits >= 8 {
      self.nbits -= 8;
      let b = ((self.acc >> self.nbits) & 255) as u8;
      self.byte(b);
      if self.oom { return; }
    }
    self.acc &= (1u32 << self.nbits).wrapping_sub(1);
  }
  fn flush(&mut self) { if self.nbits > 0 { let pad = 8 - self.nbits; self.bits((1u32 << pad) - 1, pad); } }

  fn dct(&mut self, src: &[f32; 64]) {
    for y in 0..8usize {
      let row = y * 8;
      for u in 0..8usize {
        let mut s = 0f64;
        for x in 0..8usize { s += src[row + x] as f64 * cos_at(u * 8 + x) as f64; }
        self.t[row + u] = s as f32;
      }
    }
    for x in 0..8usize {
      for v in 0..8usize {
        let mut s = 0f64;
        for y in 0..8usize { s += self.t[y * 8 + x] as f64 * cos_at(v * 8 + y) as f64; }
        self.d[v * 8 + x] = s as f32;
      }
    }
  }
  fn write_val(&mut self, v: i32, n: u32) {
    if n == 0 { return; }
    let v = if v < 0 { v + (1i32 << n) - 1 } else { v };
    self.bits(v as u32, n);
  }
  fn block(&mut self, src: &[f32; 64], chroma: bool, comp: usize, chroma_table: bool) {
    self.dct(src);
    let q = if chroma { self.q1 } else { self.q0 };
    for k in 0..64usize {
      let i = ZIGZAG[k] as usize;
      let v = js_round(self.d[i] as f64 / q[i] as f64).clamp(-1023.0, 1023.0);
      self.qcoef[k] = v as i16;
    }
    let dc = self.qcoef[0];
    let diff = dc as i32 - self.prev[comp] as i32;
    self.prev[comp] = dc;
    let n = mag(diff);
    let (dctab, actab) = if chroma_table { (self.dc_c, self.ac_c) } else { (self.dc_l, self.ac_l) };   // Copy：按值取，避开与 self.bits 的借用冲突
    let sym = n as usize;
    self.bits(dctab.codes[sym] as u32, dctab.lens[sym] as u32);
    self.write_val(diff, n as u32);
    let mut run = 0u32;
    for k in 1..64usize {
      let v = self.qcoef[k] as i32;
      if v == 0 { run += 1; continue; }
      while run > 15 { self.bits(actab.codes[0xF0] as u32, actab.lens[0xF0] as u32); run -= 16; }
      let c = mag(v);
      let sym = ((run << 4) | c) as usize;
      self.bits(actab.codes[sym] as u32, actab.lens[sym] as u32);
      self.write_val(v, c as u32);
      run = 0;
    }
    if run > 0 { self.bits(actab.codes[0x00] as u32, actab.lens[0x00] as u32); }
  }
  fn encode_strip(&mut self) {
    let w = self.w;
    let stride = w * 4;
    let base = self.in_base;
    let mut x0 = 0usize;
    while x0 < w {
      for yy in 0..8usize {
        for xx in 0..8usize {
          let sx = (x0 + xx).min(w - 1);
          let o = base + yy * stride + sx * 4;
          let (r8, g8, b8, a8) = unsafe {
            let p = o as *const u8;
            (*p as i32, *p.add(1) as i32, *p.add(2) as i32, *p.add(3) as i32)
          };
          let q = yy * 8 + xx;
          if self.rgba {
            /* 融合路径：内核里直接 RGBA→CMYK，省掉导出端整幅分色与两次跨边界拷贝。 */
            let (c, m, y, k) = sep_rgba(r8, g8, b8, a8);
            let (c, m, y, k) = (c as i32, m as i32, y as i32, k as i32);
            self.y[q] = ((255 - c) - 128) as f32;
            self.cb[q] = ((255 - m) - 128) as f32;
            self.cr[q] = ((255 - y) - 128) as f32;
            self.k8[q] = ((255 - k) - 128) as f32;
            continue;
          }
          if self.cmyk {
            self.y[q] = ((255 - r8) - 128) as f32;
            self.cb[q] = ((255 - g8) - 128) as f32;
            self.cr[q] = ((255 - b8) - 128) as f32;
            self.k8[q] = ((255 - a8) - 128) as f32;
            continue;
          }
          let (mut r, mut g, mut b) = (r8 as f64, g8 as f64, b8 as f64);
          if a8 < 255 {
            let k = a8 as f64 / 255.0;
            r = js_round(r * k + 255.0 * (1.0 - k));
            g = js_round(g * k + 255.0 * (1.0 - k));
            b = js_round(b * k + 255.0 * (1.0 - k));
          }
          self.y[q] = (0.299 * r + 0.587 * g + 0.114 * b - 128.0) as f32;
          self.cb[q] = (-0.168736 * r - 0.331264 * g + 0.5 * b) as f32;
          self.cr[q] = (0.5 * r - 0.418688 * g - 0.081312 * b) as f32;
        }
      }
      let (yv, cbv, crv, kv) = (self.y, self.cb, self.cr, self.k8);
      if self.cmyk {
        self.block(&yv, false, 0, false);
        self.block(&cbv, false, 1, false);
        self.block(&crv, false, 2, false);
        self.block(&kv, false, 3, false);
      } else {
        self.block(&yv, false, 0, false);
        self.block(&cbv, true, 1, true);
        self.block(&crv, true, 2, true);
      }
      x0 += 8;
    }
    self.y0 += 8;
  }
}

fn mag(v: i32) -> u32 {
  let mut a = v.unsigned_abs();
  let mut n = 0u32;
  while a != 0 { n += 1; a >>= 1; }
  n
}

#[no_mangle]
pub extern "C" fn enc_reset(w: i32, quality: i32, cmyk: i32, rgba: i32) -> i32 {
  if w <= 0 { return -1; }
  let w = w as usize;
  let rgba = rgba != 0;
  let cmyk = cmyk != 0 || rgba;
  let stride = w * 4;
  unsafe {
    let heap_base = if HEAP_BASE == 0 {
      let cur = pages_now();
      let base = (cur * 65536 + 15) & !15;
      HEAP_BASE = base;
      base
    } else { HEAP_BASE };
    let in_base = heap_base;
    let out_base = (in_base + stride * 8 + 15) & !15;
    let end = out_base + (1 << 20);
    if !grow_to(end) { return -3; }
    ENC = Some(Enc {
      w, cmyk, rgba, fill: 0, y0: 0,
      q0: scale_table(&LUMA_Q, quality), q1: scale_table(&CHROMA_Q, quality),
      dc_l: huff_table(&DC_L_BITS, &DC_L_VALS), ac_l: huff_table(&AC_L_BITS, &AC_L_VALS),
      dc_c: huff_table(&DC_C_BITS, &DC_C_VALS), ac_c: huff_table(&AC_C_BITS, &AC_C_VALS),
      prev: [0; 4],
      in_base, out_base, out_len: 0, out_cap: 1 << 20,
      acc: 0, nbits: 0, oom: false,
      t: [0.0; 64], d: [0.0; 64], qcoef: [0; 64],
      y: [0.0; 64], cb: [0.0; 64], cr: [0.0; 64], k8: [0.0; 64],
    });
  }
  0
}

#[no_mangle]
pub extern "C" fn enc_y0() -> i32 { unsafe { ENC.as_ref().map(|e| e.y0 as i32).unwrap_or(-1) } }
#[no_mangle]
pub extern "C" fn enc_in_base() -> i32 { unsafe { ENC.as_ref().map(|e| e.in_base as i32).unwrap_or(-1) } }
#[no_mangle]
pub extern "C" fn enc_fill() -> i32 { unsafe { ENC.as_ref().map(|e| e.fill as i32).unwrap_or(-1) } }
#[no_mangle]
pub extern "C" fn enc_out_base() -> i32 { unsafe { ENC.as_ref().map(|e| e.out_base as i32).unwrap_or(-1) } }
#[no_mangle]
pub extern "C" fn enc_out_len() -> i32 { unsafe { ENC.as_ref().map(|e| e.out_len as i32).unwrap_or(-1) } }
/// JS 已把 out 区 [0, out_len) 拷走：游标归零、复用同一块输出缓冲（不缩容）。
#[no_mangle]
pub extern "C" fn enc_out_reset() -> i32 {
  unsafe { match ENC.as_mut() { Some(e) => { e.out_len = 0; 0 } None => -1 } }
}

/// JS 已把 take 行 RGBA 拷到 in_base + 旧 fill×stride；这里推进 fill 并编码完整的 8 行条带。
#[no_mangle]
pub extern "C" fn enc_write(take_rows: i32) -> i32 {
  if take_rows < 0 { return -1; }
  let take = take_rows as usize;
  unsafe {
    let e = match ENC.as_mut() { Some(e) => e, None => return -2 };
    if take > 8 - e.fill { return -3; }
    e.fill += take;
    if e.fill == 8 { e.encode_strip(); e.fill = 0; }
    0
  }
}

/// 收尾：不足 8 行的用最后一行补齐（与 JS finish 同口径），刷位流。返回熵流长度；<0 = 失败。
#[no_mangle]
pub extern "C" fn enc_finish() -> i32 {
  unsafe {
    let e = match ENC.as_mut() { Some(e) => e, None => return -1 };
    if e.fill > 0 {
      let stride = e.w * 4;
      let last = (e.fill - 1) * stride;
      for r in e.fill..8 {
        let src = e.in_base + last;
        let dst = e.in_base + r * stride;
        let s = src as *const u8; let d = dst as *mut u8;
        for i in 0..stride { *d.add(i) = *s.add(i); }
      }
      e.fill = 8;
      e.encode_strip();
      e.fill = 0;
    }
    e.flush();
    if e.oom { return -2; }
    e.out_len as i32
  }
}
