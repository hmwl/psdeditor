/* CMYK 分色内核 —— core/cmyk-convert.js 的 rgbaBandToCmykJs 的逐行移植。
 * 字节级一致（f64 运算次序 + js_round 半值向 +∞ 与 Math.round 对齐），由
 * tools/test/cmyk-wasm-parity.mjs 对拍保证；jpeg-wasm 的 cmyk-from-RGBA 分支同式。 */
#![no_std]
#![allow(static_mut_refs)]

use core::arch::wasm32::{memory_grow, unreachable};

#[panic_handler]
fn ph(_: &core::panic::PanicInfo) -> ! { unreachable() }

static mut IN_BASE: usize = 0;
static mut IN_CAP: usize = 0;
static mut OUT_BASE: usize = 0;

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

/* JS Math.round：half 往 +∞（Rust round 是 away-from-zero，负半数不同） */
fn js_round(x: f64) -> f64 {
  let t = (x + 0.5) as i64 as f64;
  if x < 0.0 && t != x { t - 1.0 } else { t }
}

#[no_mangle]
pub extern "C" fn cmyk_reset(px: i32) -> i32 {
  if px <= 0 { return -1; }
  let n = px as usize * 4;
  unsafe {
    let heap = if IN_BASE == 0 {
      let cur = pages_now();
      (cur * 65536 + 15) & !15
    } else { IN_BASE };
    if n > IN_CAP {
      IN_BASE = heap;
      IN_CAP = n;
      OUT_BASE = (IN_BASE + IN_CAP + 15) & !15;
    }
    if !grow_to(OUT_BASE + n) { return -2; }
    IN_BASE as i32
  }
}

/// 输入已拷到 in 区（px 像素 RGBA）；输出 CMYK 写到 out 区。0 = 成功。
#[no_mangle]
pub extern "C" fn cmyk_run(px: i32) -> i32 {
  unsafe {
    let n = px as usize;
    let inp = IN_BASE;
    let out = OUT_BASE;
    for i in 0..n {
      let o4 = i * 4;
      let a = (*((inp + o4 + 3) as *const u8)) as f64 / 255.0;
      let ia = 255.0 * (1.0 - a);
      let r = ((*((inp + o4) as *const u8)) as f64 * a + ia) / 255.0;
      let g = ((*((inp + o4 + 1) as *const u8)) as f64 * a + ia) / 255.0;
      let b = ((*((inp + o4 + 2) as *const u8)) as f64 * a + ia) / 255.0;
      let mx = if r >= g { if r >= b { r } else { b } } else { if g >= b { g } else { b } };
      let k = 1.0 - mx;
      let ik = 1.0 - k;
      /* 与 JS 完全同式：先除后乘（预乘 1/ik 会引入末位差） */
      *((out + o4) as *mut u8) = js_round((if ik > 1e-6 { (1.0 - r - k) / ik } else { 0.0 }) * 255.0) as u8;
      *((out + o4 + 1) as *mut u8) = js_round((if ik > 1e-6 { (1.0 - g - k) / ik } else { 0.0 }) * 255.0) as u8;
      *((out + o4 + 2) as *mut u8) = js_round((if ik > 1e-6 { (1.0 - b - k) / ik } else { 0.0 }) * 255.0) as u8;
      *((out + o4 + 3) as *mut u8) = js_round(k * 255.0) as u8;
    }
    0
  }
}

#[no_mangle]
pub extern "C" fn cmyk_out_ptr() -> i32 { unsafe { OUT_BASE as i32 } }
