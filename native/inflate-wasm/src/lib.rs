/* DEFLATE / zlib 整流式解压内核 —— core/inflate.js 的可选后端（setInflateBackend 钩子）。
 * inflate 是无损解码：正确性 = 与 JS 实现输出**逐字节一致**（tools/test/inflate-wasm-parity.mjs 对拍）。
 * 覆盖 stored(00) / fixed(01) / dynamic(10)；zlib 包装由 raw=0 表示（跳 2 字节头，不做
 * Adler 校验——校验与错误人话由 JS 层兜底：内核出错返回负值，JS 自动退回纯 JS 实现并抛准确错误）。
 * 堆与 jpeg-wasm 同法：初始页之上 bump 分配，输出区按需 memory.grow（线性地址稳定，JS 取结果安全）。 */
#![no_std]
#![allow(static_mut_refs)]

use core::arch::wasm32::{memory_grow, unreachable};

#[panic_handler]
fn ph(_: &core::panic::PanicInfo) -> ! { unreachable() }

static mut IN_BASE: usize = 0;
static mut IN_LEN: usize = 0;
static mut IN_CAP: usize = 0;
static mut OUT_BASE: usize = 0;
static mut OUT_LEN: usize = 0;
static mut OUT_CAP: usize = 0;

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

/* ---------- 位读取（LSB-first） ----------
 * 64 位缓冲：refill 每次最多补 32 位，进入循环时 bitcnt ≤ 31，因此最多 63 位，
 * 不会像 32 位版本那样在高位丢弃预取数据。 */
struct BitReader { pos: usize, bitbuf: u64, bitcnt: u32 }
impl BitReader {
  fn need(&mut self, n: u32) -> bool {
    while self.bitcnt < n {
      unsafe {
        if self.pos >= IN_LEN { return false; }
        self.bitbuf |= ((*((IN_BASE + self.pos) as *const u8)) as u64) << self.bitcnt;
      }
      self.pos += 1; self.bitcnt += 8;
    }
    true
  }
  fn bits(&mut self, n: u32) -> u32 {
    let v = (self.bitbuf & ((1u64 << n) - 1)) as u32;
    self.bitbuf >>= n; self.bitcnt -= n; v
  }
  fn peek(&self, n: u32) -> u32 { (self.bitbuf & ((1u64 << n) - 1)) as u32 }
  fn drop(&mut self, n: u32) { self.bitbuf >>= n; self.bitcnt -= n; }
}

/* ---------- 规范 Huffman：一级平表（码长 ≤ 15，反转位序铺表） ---------- */
struct Huff { table: [u16; 1 << 15], bits: u32 }
/* 表项：低 9 位符号，高 4 位码长；len=0 = 空槽（非法码） */
fn build_huff(lens: &[u8], n: usize) -> Option<Huff> {
  let mut counts = [0u16; 16];
  for i in 0..n { if lens[i] as usize > 15 { return None; } counts[lens[i] as usize] += 1; }
  if counts[0] as usize == n { return None; }              // 没有符号
  /* 过满码表直接判错（与 core/inflate.js 的 buildTable 同口径）；欠满允许（单距离码等）。 */
  let mut left = 1i32;
  for b in 1..16 { left <<= 1; left -= counts[b] as i32; if left < 0 { return None; } }
  let mut maxb = 0u32; for b in 1..16 { if counts[b] > 0 { maxb = b as u32; } }
  let mut next = [0u16; 16];
  let mut code = 0u32;
  for b in 1..=15usize {
    code = (code + counts[b - 1] as u32) << 1;
    next[b] = code as u16;
  }
  let mut h = Huff { table: [0; 1 << 15], bits: maxb };
  for sym in 0..n {
    let len = lens[sym] as usize;
    if len == 0 { continue; }
    let c = next[len]; next[len] += 1;
    /* 反转低 len 位（DEFLATE 码字 MSB-first，位流 LSB-first） */
    let mut rev = 0u32;
    for i in 0..len { rev |= (((c >> i) & 1) as u32) << (len - 1 - i); }
    let step = 1u32 << len;
    let size = 1u32 << maxb;
    let mut idx = rev;
    while idx < size {
      h.table[idx as usize] = (sym as u16) | ((len as u16) << 9);
      idx += step;
    }
  }
  Some(h)
}
fn decode(br: &mut BitReader, h: &Huff) -> Option<u16> {
  /* 尾部可能不足 maxb 位（合法流末尾剩的是填充）：用现有位补零查表，再按码长校验。 */
  let _ = br.need(h.bits);
  let idx = br.peek(h.bits);
  let e = h.table[idx as usize];
  let len = (e >> 9) as u32;
  if len == 0 || len > br.bitcnt { return None; }
  br.drop(len);
  Some(e & 0x1ff)
}

/* ---------- 长度 / 距离基表 ---------- */
const LEN_BASE: [u16; 29] = [3,4,5,6,7,8,9,10,11,13,15,17,19,23,27,31,35,43,51,59,67,83,99,115,131,163,195,227,258];
const LEN_EXTRA: [u8; 29] = [0,0,0,0,0,0,0,0,1,1,1,1,2,2,2,2,3,3,3,3,4,4,4,4,5,5,5,5,0];
const DIST_BASE: [u16; 30] = [1,2,3,4,5,7,9,13,17,25,33,49,65,97,129,193,257,385,513,769,1025,1537,2049,3073,4097,6145,8193,12289,16385,24577];
const DIST_EXTRA: [u8; 30] = [0,0,0,0,1,1,2,2,3,3,4,4,5,5,6,6,7,7,8,8,9,9,10,10,11,11,12,12,13,13];
const CL_ORDER: [usize; 19] = [16,17,18,0,8,7,9,6,10,5,11,4,12,3,13,2,14,1,15];

fn fixed_tables() -> (Huff, Huff) {
  let mut ll = [0u8; 288];
  for i in 0..144 { ll[i] = 8; }
  for i in 144..256 { ll[i] = 9; }
  for i in 256..280 { ll[i] = 7; }
  for i in 280..288 { ll[i] = 8; }
  let dl = [5u8; 30];
  (build_huff(&ll, 288).unwrap(), build_huff(&dl, 30).unwrap())
}

/* 热路径：位缓冲/输出游标全部局部化，64 位批量补位；符号解码内联（一次查表）。 */
fn inflate_blocks(br: &mut BitReader, max_out: usize) -> i32 {
  unsafe {
    let in_base = IN_BASE;
    let in_len = IN_LEN;
    let mut out_base = OUT_BASE;
    let mut out_len = OUT_LEN;
    let mut out_cap = OUT_CAP;
    let mut pos = br.pos;
    let mut bitbuf = br.bitbuf;
    let mut bitcnt = br.bitcnt;

    macro_rules! grow { ($need:expr) => {{
      if out_len + ($need) > out_cap {
        out_cap = (out_cap * 2).max(out_len + ($need) + (1 << 16));
        if !grow_to(out_base + out_cap) { OUT_LEN = out_len; OUT_CAP = out_cap; return -4; }
        out_base = OUT_BASE;
      }
    }} }
    /* 补位时 bitcnt ≤ 31，最多加到 63；输入耗尽只 break，不直接失败：
     * 合法流末尾可能只剩 EOB 的几位 + 字节填充。 */
    macro_rules! refill { ($n:expr) => {{
      while bitcnt < ($n) {
        if pos + 4 <= in_len {
          let w = *((in_base + pos) as *const u32) as u64;
          bitbuf |= w << bitcnt;
          pos += 4; bitcnt += 32;
          continue;
        }
        if pos >= in_len { break; }
        bitbuf |= (*((in_base + pos) as *const u8) as u64) << bitcnt;
        pos += 1; bitcnt += 8;
      }
    }} }

    'outer: loop {
      refill!(3);
      if bitcnt < 3 { OUT_LEN = out_len; OUT_CAP = out_cap; return -1; }
      let bfinal = bitbuf & 1; bitbuf >>= 1; bitcnt -= 1;
      let btype = bitbuf & 3; bitbuf >>= 2; bitcnt -= 2;
      if btype == 0 {
        /* stored：对齐后把预取但未消费的整字节退回 pos，直接从输入读 LEN/NLEN。 */
        let r = bitcnt % 8; bitcnt -= r;
        pos -= (bitcnt / 8) as usize;
        bitbuf = 0; bitcnt = 0;
        if pos + 4 > in_len { OUT_LEN = out_len; OUT_CAP = out_cap; return -1; }
        let len = (*((in_base + pos) as *const u16)) as usize;
        let nlen = (*((in_base + pos + 2) as *const u16)) as usize;
        if len != (!nlen & 0xffff) { OUT_LEN = out_len; OUT_CAP = out_cap; return -2; }
        pos += 4;
        if pos + len > in_len { OUT_LEN = out_len; OUT_CAP = out_cap; return -1; }
        if out_len + len > max_out { OUT_LEN = out_len; OUT_CAP = out_cap; return -3; }
        grow!(len);
        let srcp = in_base + pos;
        let dstp = out_base + out_len;
        for i in 0..len { *(dstp as *mut u8).add(i) = *(srcp as *const u8).add(i); }
        out_len += len; pos += len;
      } else {
        let (lt, dt) = if btype == 1 {
          fixed_tables()
        } else if btype == 2 {
          let mut dtmp = BitReader { pos, bitbuf, bitcnt };
          match dynamic_tables(&mut dtmp) {
            Some(x) => { pos = dtmp.pos; bitbuf = dtmp.bitbuf; bitcnt = dtmp.bitcnt; x }
            None => { OUT_LEN = out_len; OUT_CAP = out_cap; return -2; }
          }
        } else { OUT_LEN = out_len; OUT_CAP = out_cap; return -2; };

        let lbits = lt.bits; let dbits = dt.bits;
        loop {
          refill!(15);
          let mut e = lt.table[(bitbuf & ((1u64 << lbits) - 1)) as usize];
          let mut l = (e >> 9) as u32;
          if l == 0 || l > bitcnt { OUT_LEN = out_len; OUT_CAP = out_cap; return -2; }
          bitbuf >>= l; bitcnt -= l;
          let sym = e & 0x1ff;
          if sym < 256 {
            if out_len >= max_out { OUT_LEN = out_len; OUT_CAP = out_cap; return -3; }
            grow!(1);
            *((out_base + out_len) as *mut u8) = sym as u8;
            out_len += 1;
          } else if sym == 256 { break; }
          else {
            let li = (sym - 257) as usize;
            if li >= 29 { OUT_LEN = out_len; OUT_CAP = out_cap; return -2; }
            let lex = LEN_EXTRA[li] as u32;
            if bitcnt < lex + 15 { refill!(lex + 15); }
            if bitcnt < lex { OUT_LEN = out_len; OUT_CAP = out_cap; return -1; }
            let len = LEN_BASE[li] as usize + (bitbuf & ((1u64 << lex) - 1)) as usize;
            bitbuf >>= lex; bitcnt -= lex;
            refill!(dbits);
            e = dt.table[(bitbuf & ((1u64 << dbits) - 1)) as usize];
            l = (e >> 9) as u32;
            if l == 0 || l > bitcnt { OUT_LEN = out_len; OUT_CAP = out_cap; return -2; }
            bitbuf >>= l; bitcnt -= l;
            let dsym = (e & 0x1ff) as usize;
            if dsym >= 30 { OUT_LEN = out_len; OUT_CAP = out_cap; return -2; }
            let dex = DIST_EXTRA[dsym] as u32;
            if bitcnt < dex { refill!(dex); }
            if bitcnt < dex { OUT_LEN = out_len; OUT_CAP = out_cap; return -1; }
            let dist = DIST_BASE[dsym] as usize + (bitbuf & ((1u64 << dex) - 1)) as usize;
            bitbuf >>= dex; bitcnt -= dex;
            if dist > out_len { OUT_LEN = out_len; OUT_CAP = out_cap; return -2; }
            if out_len + len > max_out { OUT_LEN = out_len; OUT_CAP = out_cap; return -3; }
            grow!(len);
            let srcp = out_base + out_len - dist;
            let dstp = out_base + out_len;
            /* dist ≥ len 时源/目标不重叠，走 memcpy；dist < len 时是 LZ77 的
             * 重叠复制（要求逐字节前向复制出重复模式），不能交给 memmove/memcpy。 */
            if dist >= len {
              core::ptr::copy_nonoverlapping(srcp as *const u8, dstp as *mut u8, len);
            } else {
              let mut i = 0usize;
              while i < len { *((dstp + i) as *mut u8) = *((srcp + i) as *const u8); i += 1; }
            }
            out_len += len;
          }
        }
      }
      if bfinal == 1 { break 'outer; }
    }
    OUT_LEN = out_len; OUT_CAP = out_cap;
    br.pos = pos; br.bitbuf = bitbuf; br.bitcnt = bitcnt;
    0
  }
}

fn dynamic_tables(br: &mut BitReader) -> Option<(Huff, Huff)> {
  if !br.need(14) { return None; }
  let hlit = br.bits(5) as usize + 257;
  let hdist = br.bits(5) as usize + 1;
  let hclen = br.bits(4) as usize + 4;
  if hlit > 286 || hdist > 30 { return None; }
  let mut cl_lens = [0u8; 19];
  if !br.need((hclen * 3) as u32) { return None; }
  for i in 0..hclen { cl_lens[CL_ORDER[i]] = br.bits(3) as u8; }
  let clt = build_huff(&cl_lens, 19)?;
  let mut lens = [0u8; 288 + 32];
  let n = hlit + hdist;
  let mut i = 0usize;
  while i < n {
    let sym = decode(br, &clt)?;
    match sym {
      0..=15 => { lens[i] = sym as u8; i += 1; }
      16 => {
        if i == 0 { return None; }
        if !br.need(2) { return None; }
        let rep = 3 + br.bits(2) as usize;
        if i + rep > n { return None; }
        for _ in 0..rep { lens[i] = lens[i - 1]; i += 1; }
      }
      17 => {
        if !br.need(3) { return None; }
        let rep = 3 + br.bits(3) as usize;
        if i + rep > n { return None; }
        i += rep;                                    // 保持 0
      }
      18 => {
        if !br.need(7) { return None; }
        let rep = 11 + br.bits(7) as usize;
        if i + rep > n { return None; }
        i += rep;
      }
      _ => return None,
    }
  }
  if lens[256] == 0 { return None; }                 // 必须有 EOB 码
  let lt = build_huff(&lens[..hlit], hlit)?;
  let mut dlens = [0u8; 30];
  dlens[..hdist].copy_from_slice(&lens[hlit..hlit + hdist]);
  /* 单距离码且为 0：合法（无匹配数据）——build_huff 拒绝全零，给一个 1 位码占位 */
  let dt = if hdist == 1 && dlens[0] == 0 {
    dlens[0] = 1;
    build_huff(&dlens, 1).unwrap_or_else(|| build_huff(&dlens, 1).unwrap())
  } else {
    build_huff(&dlens, hdist)?
  };
  Some((lt, dt))
}

#[no_mangle]
pub extern "C" fn inf_reset(in_len: i32, out_hint: i32) -> i32 {
  if in_len < 0 { return -1; }
  let in_len = in_len as usize;
  unsafe {
    let heap = if IN_BASE == 0 {
      let cur = pages_now();
      ((cur * 65536 + 15) & !15) as usize
    } else { IN_BASE };
    if in_len > IN_CAP {
      IN_BASE = heap; IN_CAP = in_len;
    }
    IN_LEN = in_len;
    let out_base = (IN_BASE + IN_CAP + 15) & !15;
    let cap = if out_hint > 0 { out_hint as usize + (1 << 16) } else { 1 << 20 };
    if !grow_to(out_base + cap) { return -2; }
    OUT_BASE = out_base; OUT_LEN = 0; OUT_CAP = cap;
    IN_BASE as i32
  }
}

/// 解压 IN 区（inf_reset 已拷入 in_len 字节）。raw=1 → raw deflate；raw=0 → zlib（跳 2 字节头）。
/// max_out：输出上限（防恶意膨胀）。返回输出长度；<0 = 错误（JS 退回纯 JS 实现并给出准确人话）。
#[no_mangle]
pub extern "C" fn inf_run(raw: i32, max_out: i32) -> i32 {
  unsafe {
    let max_out = if max_out > 0 { max_out as usize } else { 1 << 30 };
    let mut br = BitReader { pos: 0, bitbuf: 0, bitcnt: 0 };
    if raw == 0 {
      if IN_LEN < 6 { return -1; }
      let cmf = *((IN_BASE) as *const u8);
      let flg = *((IN_BASE + 1) as *const u8);
      if (cmf & 0x0f) != 8 || ((((cmf as u32) << 8) | flg as u32) % 31) != 0 || (flg & 0x20) != 0 { return -1; }
      br.pos = 2;
    }
    match inflate_blocks(&mut br, max_out) {
      0 => OUT_LEN as i32,
      e => e,
    }
  }
}

#[no_mangle]
pub extern "C" fn inf_out_base() -> i32 { unsafe { OUT_BASE as i32 } }
#[no_mangle]
pub extern "C" fn inf_out_len() -> i32 { unsafe { OUT_LEN as i32 } }
