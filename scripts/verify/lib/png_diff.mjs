/**
 * Sango Verification Suite — Pure-JS PNG Decoder, Perceptual Pixel Differ & Heatmap Generator
 * Zero external npm dependencies (uses Node's native node:zlib for inflate/deflate).
 */
import fs from 'node:fs';
import zlib from 'node:zlib';

const PNG_SIG = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);

// Precompute IEEE 802.3 CRC32 table for PNG chunk encoding
const CRC_TABLE = new Uint32Array(256);
for (let n = 0; n < 256; n++) {
  let c = n;
  for (let k = 0; k < 8; k++) {
    c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
  }
  CRC_TABLE[n] = c >>> 0;
}

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function paeth(a, b, c) {
  const p = a + b - c;
  const pa = Math.abs(p - a);
  const pb = Math.abs(p - b);
  const pc = Math.abs(p - c);
  if (pa <= pb && pa <= pc) return a;
  if (pb <= pc) return b;
  return c;
}

/**
 * Decode an 8-bit RGB (colorType 2) or RGBA (colorType 6) non-interlaced PNG to { width, height, data: Uint8Array(RGBA) }.
 */
export function decodePng(filePathOrBuf) {
  const buf = Buffer.isBuffer(filePathOrBuf) ? filePathOrBuf : fs.readFileSync(filePathOrBuf);
  if (buf.length < 24 || !buf.subarray(0, 8).equals(PNG_SIG)) {
    throw new Error('Invalid PNG signature');
  }
  let width = 0, height = 0, bitDepth = 0, colorType = 0, interlace = 0;
  const idatChunks = [];
  let off = 8;
  while (off + 8 <= buf.length) {
    const len = buf.readUInt32BE(off);
    const type = buf.subarray(off + 4, off + 8).toString('ascii');
    const dataStart = off + 8;
    const dataEnd = dataStart + len;
    if (type === 'IHDR') {
      width = buf.readUInt32BE(dataStart);
      height = buf.readUInt32BE(dataStart + 4);
      bitDepth = buf[dataStart + 8];
      colorType = buf[dataStart + 9];
      interlace = buf[dataStart + 12];
    } else if (type === 'IDAT') {
      idatChunks.push(buf.subarray(dataStart, dataEnd));
    } else if (type === 'IEND') {
      break;
    }
    off = dataEnd + 4;
  }
  if (bitDepth !== 8 || interlace !== 0 || (colorType !== 2 && colorType !== 6)) {
    throw new Error(`Unsupported PNG format (bitDepth=${bitDepth}, colorType=${colorType}, interlace=${interlace})`);
  }

  const bpp = colorType === 6 ? 4 : 3;
  const stride = width * bpp;
  const raw = zlib.inflateSync(Buffer.concat(idatChunks));
  const recon = new Uint8Array(height * stride);
  let srcOff = 0;

  for (let y = 0; y < height; y++) {
    const filter = raw[srcOff++];
    const rowOff = y * stride;
    const prevOff = (y - 1) * stride;
    for (let x = 0; x < stride; x++) {
      const val = raw[srcOff++];
      const a = x >= bpp ? recon[rowOff + x - bpp] : 0;
      const b = y > 0 ? recon[prevOff + x] : 0;
      const c = (x >= bpp && y > 0) ? recon[prevOff + x - bpp] : 0;
      let out = val;
      if (filter === 1) out = (val + a) & 0xff;
      else if (filter === 2) out = (val + b) & 0xff;
      else if (filter === 3) out = (val + ((a + b) >> 1)) & 0xff;
      else if (filter === 4) out = (val + paeth(a, b, c)) & 0xff;
      recon[rowOff + x] = out;
    }
  }

  if (bpp === 4) {
    return { width, height, data: recon };
  }
  const rgba = new Uint8Array(width * height * 4);
  for (let i = 0, j = 0; i < recon.length; i += 3, j += 4) {
    rgba[j] = recon[i];
    rgba[j + 1] = recon[i + 1];
    rgba[j + 2] = recon[i + 2];
    rgba[j + 3] = 255;
  }
  return { width, height, data: rgba };
}

function makeChunk(typeStr, dataBuf) {
  const type = Buffer.from(typeStr, 'ascii');
  const lenBuf = Buffer.alloc(4);
  lenBuf.writeUInt32BE(dataBuf.length, 0);
  const body = Buffer.concat([type, dataBuf]);
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(body), 0);
  return Buffer.concat([lenBuf, body, crcBuf]);
}

export function encodePngRgba(width, height, rgba) {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  const stride = width * 4;
  const raw = Buffer.alloc((stride + 1) * height);
  for (let y = 0; y < height; y++) {
    const dst = y * (stride + 1);
    raw[dst] = 0; // None filter (fast)
    raw.set(rgba.subarray(y * stride, (y + 1) * stride), dst + 1);
  }
  const idat = zlib.deflateSync(raw, { level: 3 });
  return Buffer.concat([
    PNG_SIG,
    makeChunk('IHDR', ihdr),
    makeChunk('IDAT', idat),
    makeChunk('IEND', Buffer.alloc(0)),
  ]);
}

/**
 * Compare two PNGs pixel-by-pixel with perceptual color delta threshold & optional ignore masks.
 * ignoreRects: array of { x0, y0, x1, y1 } in normalized [0..1] viewport coordinates.
 * Returns { width, height, totalPixels, diffPixels, diffPct, meanDelta, sizeMismatch, blankSuspect, diffPngBuf }.
 */
export function diffPngs(baselinePath, currentPath, opts = {}) {
  const a = decodePng(baselinePath);
  const b = decodePng(currentPath);
  const colorTol = opts.colorTol ?? 14; // Per-pixel Manhattan RGB tolerance (ignores AA/WebGL dither)
  const ignoreRects = opts.ignoreRects || [];
  const step = opts.stride ?? 1;

  // Quick blank/black screen check on current image
  let lumaSum = 0;
  let lumaCount = 0;
  let minLuma = 255, maxLuma = 0;
  for (let i = 0; i < b.data.length; i += 4 * 17) {
    const l = (b.data[i] * 77 + b.data[i + 1] * 150 + b.data[i + 2] * 29) >> 8;
    lumaSum += l;
    lumaCount++;
    if (l < minLuma) minLuma = l;
    if (l > maxLuma) maxLuma = l;
  }
  const blankSuspect = (maxLuma - minLuma) < 12;

  if (a.width !== b.width || a.height !== b.height) {
    return {
      width: b.width,
      height: b.height,
      totalPixels: b.width * b.height,
      diffPixels: b.width * b.height,
      diffPct: 100,
      meanDelta: 255,
      sizeMismatch: `${a.width}x${a.height} vs ${b.width}x${b.height}`,
      blankSuspect,
      diffPngBuf: null,
    };
  }

  const w = a.width, h = a.height;
  const pxRects = ignoreRects.map(r => ({
    x0: Math.floor(r.x0 * w),
    y0: Math.floor(r.y0 * h),
    x1: Math.ceil(r.x1 * w),
    y1: Math.ceil(r.y1 * h),
  }));

  const diffOut = opts.generateDiff ? new Uint8Array(w * h * 4) : null;
  let total = 0;
  let diffPixels = 0;
  let deltaSum = 0;

  for (let y = 0; y < h; y += step) {
    for (let x = 0; x < w; x += step) {
      let masked = false;
      for (let m = 0; m < pxRects.length; m++) {
        const r = pxRects[m];
        if (x >= r.x0 && x <= r.x1 && y >= r.y0 && y <= r.y1) {
          masked = true;
          break;
        }
      }
      const idx = (y * w + x) * 4;
      const dr = Math.abs(a.data[idx] - b.data[idx]);
      const dg = Math.abs(a.data[idx + 1] - b.data[idx + 1]);
      const db = Math.abs(a.data[idx + 2] - b.data[idx + 2]);
      const maxC = dr > dg ? (dr > db ? dr : db) : (dg > db ? dg : db);

      if (masked) {
        if (diffOut) {
          // Subtle blue-tinted mask region
          diffOut[idx] = (b.data[idx] >> 2);
          diffOut[idx + 1] = (b.data[idx + 1] >> 2);
          diffOut[idx + 2] = Math.min(255, (b.data[idx + 2] >> 1) + 45);
          diffOut[idx + 3] = 255;
        }
        continue;
      }

      total++;
      deltaSum += (dr + dg + db) / 3;
      if (maxC > colorTol) {
        diffPixels++;
        if (diffOut) {
          diffOut[idx] = 255;
          diffOut[idx + 1] = Math.min(255, 40 + (maxC >> 1));
          diffOut[idx + 2] = 68;
          diffOut[idx + 3] = 255;
        }
      } else if (diffOut) {
        // Dimmed grayscale context of current image
        const g = ((b.data[idx] * 77 + b.data[idx + 1] * 150 + b.data[idx + 2] * 29) >> 8) >> 1;
        diffOut[idx] = g;
        diffOut[idx + 1] = g;
        diffOut[idx + 2] = g;
        diffOut[idx + 3] = 255;
      }
    }
  }

  const diffPct = total > 0 ? +((diffPixels / total) * 100).toFixed(3) : 0;
  const meanDelta = total > 0 ? +(deltaSum / total).toFixed(2) : 0;
  return {
    width: w,
    height: h,
    totalPixels: total,
    diffPixels,
    diffPct,
    meanDelta,
    sizeMismatch: null,
    blankSuspect,
    diffPngBuf: diffOut && diffPixels > 0 ? encodePngRgba(w, h, diffOut) : null,
  };
}

/**
 * Sanity check a single screenshot without a baseline (ensures non-blank, non-corrupt PNG).
 */
export function inspectPngSanity(pngPath) {
  const img = decodePng(pngPath);
  let minL = 255, maxL = 0, sumL = 0, n = 0;
  for (let i = 0; i < img.data.length; i += 4 * 19) {
    const l = (img.data[i] * 77 + img.data[i + 1] * 150 + img.data[i + 2] * 29) >> 8;
    if (l < minL) minL = l;
    if (l > maxL) maxL = l;
    sumL += l;
    n++;
  }
  return {
    width: img.width,
    height: img.height,
    contrast: maxL - minL,
    meanLuma: +(sumL / Math.max(1, n)).toFixed(1),
    ok: img.width >= 300 && img.height >= 300 && (maxL - minL) >= 16,
  };
}
