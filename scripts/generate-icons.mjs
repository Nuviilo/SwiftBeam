import fs from 'fs';
import path from 'path';
import zlib from 'zlib';

// CRC32 table for valid PNG chunks
const crcTable = new Uint32Array(256);
for (let n = 0; n < 256; n++) {
  let c = n;
  for (let k = 0; k < 8; k++) {
    c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  }
  crcTable[n] = c >>> 0;
}

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c = crcTable[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function makeChunk(type, data) {
  const typeBuf = Buffer.from(type, 'ascii');
  const lenBuf = Buffer.alloc(4);
  lenBuf.writeUInt32BE(data.length, 0);
  const crcInput = Buffer.concat([typeBuf, data]);
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(crcInput), 0);
  return Buffer.concat([lenBuf, typeBuf, data, crcBuf]);
}

function encodePng(width, height, rgba) {
  const signature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);

  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  const stride = width * 4 + 1;
  const raw = Buffer.alloc(stride * height);
  for (let y = 0; y < height; y++) {
    raw[y * stride] = 0; // filter None
    rgba.copy(raw, y * stride + 1, y * width * 4, (y + 1) * width * 4);
  }

  const idatData = zlib.deflateSync(raw, { level: 9 });
  return Buffer.concat([
    signature,
    makeChunk('IHDR', ihdr),
    makeChunk('IDAT', idatData),
    makeChunk('IEND', Buffer.alloc(0)),
  ]);
}

function encodeIcoDib(size, rgba) {
  // Windows ICO DIB entry: 40-byte BITMAPINFOHEADER + bottom-up BGRA XOR mask + 1-bpp AND mask
  const headerSize = 40;
  const xorSize = size * size * 4;
  const andStride = Math.ceil(size / 32) * 4;
  const andSize = andStride * size;
  const buf = Buffer.alloc(headerSize + xorSize + andSize);

  buf.writeUInt32LE(headerSize, 0); // biSize
  buf.writeInt32LE(size, 4); // biWidth
  buf.writeInt32LE(size * 2, 8); // biHeight (XOR + AND)
  buf.writeUInt16LE(1, 12); // biPlanes
  buf.writeUInt16LE(32, 14); // biBitCount
  buf.writeUInt32LE(0, 16); // biCompression = BI_RGB
  buf.writeUInt32LE(xorSize + andSize, 20); // biSizeImage

  // Bottom-up BGRA rows + 1-bpp AND transparency mask
  for (let y = 0; y < size; y++) {
    const srcY = size - 1 - y;
    for (let x = 0; x < size; x++) {
      const srcIdx = (srcY * size + x) * 4;
      const dstIdx = headerSize + (y * size + x) * 4;
      buf[dstIdx] = rgba[srcIdx + 2]; // B
      buf[dstIdx + 1] = rgba[srcIdx + 1]; // G
      buf[dstIdx + 2] = rgba[srcIdx]; // R
      buf[dstIdx + 3] = rgba[srcIdx + 3]; // A

      if (rgba[srcIdx + 3] < 128) {
        const andByte = headerSize + xorSize + y * andStride + (x >> 3);
        buf[andByte] |= 1 << (7 - (x & 7));
      }
    }
  }

  return buf;
}

function encodeIco(entries) {
  // entries: [{ size, buffer }]
  const count = entries.length;
  const header = Buffer.alloc(6);
  header.writeUInt16LE(0, 0); // reserved
  header.writeUInt16LE(1, 2); // type 1 = ICO
  header.writeUInt16LE(count, 4);

  let offset = 6 + count * 16;
  const dirEntries = [];
  const dataBuffers = [];

  for (const entry of entries) {
    const dir = Buffer.alloc(16);
    dir[0] = entry.size >= 256 ? 0 : entry.size;
    dir[1] = entry.size >= 256 ? 0 : entry.size;
    dir[2] = 0;
    dir[3] = 0;
    dir.writeUInt16LE(1, 4); // planes
    dir.writeUInt16LE(32, 6); // bpp
    dir.writeUInt32LE(entry.buffer.length, 8);
    dir.writeUInt32LE(offset, 12);
    offset += entry.buffer.length;
    dirEntries.push(dir);
    dataBuffers.push(entry.buffer);
  }

  return Buffer.concat([header, ...dirEntries, ...dataBuffers]);
}

function sdRoundedBox(x, y, bx, by, r) {
  const dx = Math.abs(x) - bx + r;
  const dy = Math.abs(y) - by + r;
  const out = Math.hypot(Math.max(dx, 0), Math.max(dy, 0));
  const inside = Math.min(Math.max(dx, dy), 0);
  return out + inside - r;
}

function sdSegment(px, py, ax, ay, bx, by) {
  const pax = px - ax;
  const pay = py - ay;
  const bax = bx - ax;
  const bay = by - ay;
  const h = Math.max(0, Math.min(1, (pax * bax + pay * bay) / (bax * bax + bay * bay)));
  return Math.hypot(pax - bax * h, pay - bay * h);
}

function mix(a, b, t) {
  return a + (b - a) * Math.max(0, Math.min(1, t));
}

function blendOver(dst, srcR, srcG, srcB, srcA) {
  const a = Math.max(0, Math.min(1, srcA));
  dst[0] = mix(dst[0], srcR, a);
  dst[1] = mix(dst[1], srcG, a);
  dst[2] = mix(dst[2], srcB, a);
  dst[3] = dst[3] + a * (1 - dst[3]);
}

// Render 4x supersampled SwiftBeam logo in normalized coordinates [-1, 1]
function renderLogoRgba(size, shape = 'squircle') {
  const rgba = Buffer.alloc(size * size * 4);
  const ss = size <= 64 ? 4 : 3;
  const aa = 1.6 / size;

  for (let py = 0; py < size; py++) {
    for (let px = 0; px < size; px++) {
      let accR = 0;
      let accG = 0;
      let accB = 0;
      let accA = 0;

      for (let sy = 0; sy < ss; sy++) {
        for (let sx = 0; sx < ss; sx++) {
          const u = ((px + (sx + 0.5) / ss) / size) * 2 - 1;
          const v = ((py + (sy + 0.5) / ss) / size) * 2 - 1;

          // 1. Container shape SDF
          let dShape;
          if (shape === 'circle') {
            dShape = Math.hypot(u, v) - 0.94;
          } else if (shape === 'square') {
            dShape = Math.max(Math.abs(u), Math.abs(v)) - 1.0;
          } else {
            dShape = sdRoundedBox(u, v, 0.92, 0.92, 0.42);
          }

          if (dShape > aa) {
            continue;
          }

          const shapeAlpha = Math.max(0, Math.min(1, 0.5 - dShape / aa));

          // Deep carbon obsidian radial backdrop with soft cobalt glow
          const rDist = Math.hypot(u, v + 0.15);
          const bgGlow = Math.exp(-rDist * rDist * 2.2);
          const col = [
            mix(11, 24, bgGlow),
            mix(13, 35, bgGlow),
            mix(19, 64, bgGlow),
            shapeAlpha,
          ];

          // Subtle inner rim highlight
          if (shape !== 'square') {
            const rimDist = Math.abs(dShape + 0.018);
            if (rimDist < 0.014) {
              const rimAlpha = (1 - rimDist / 0.014) * 0.24 * shapeAlpha;
              blendOver(col, 96, 165, 250, rimAlpha);
            }
          }

          // 2. Outer subtle precision dashed ring
          const distCenter = Math.hypot(u, v);
          const angle = Math.atan2(v, u);
          const dOuterRing = Math.abs(distCenter - 0.68) - 0.012;
          const dashPhase = ((angle + Math.PI) / (2 * Math.PI)) * 24;
          const dashMask = dashPhase - Math.floor(dashPhase) < 0.48 ? 1 : 0;
          if (dOuterRing < aa && dashMask) {
            const alpha = Math.max(0, Math.min(1, 0.5 - dOuterRing / aa)) * 0.34;
            blendOver(col, 96, 165, 250, alpha);
          }

          // 3. Dual orbital signal arcs (top & bottom) via exact capsule-arc SDF
          const arcR = 0.54;
          const arcHalfThick = 0.036;
          const thetaMax = (54 * Math.PI) / 180; // 54 deg each side of vertical axis
          const theta = Math.atan2(Math.abs(u), Math.abs(v));
          let dArc;
          if (theta <= thetaMax) {
            dArc = Math.abs(distCenter - arcR) - arcHalfThick;
          } else {
            const endX = (u >= 0 ? 1 : -1) * arcR * Math.sin(thetaMax);
            const endY = (v >= 0 ? 1 : -1) * arcR * Math.cos(thetaMax);
            dArc = Math.hypot(u - endX, v - endY) - arcHalfThick;
          }
          if (dArc < aa) {
            const alpha = Math.max(0, Math.min(1, 0.5 - dArc / aa)) * 0.94;
            blendOver(col, 96, 165, 250, alpha);
          }

          // 4. Rotated diamond squircle core
          const ru = (u + v) * 0.70710678;
          const rv = (v - u) * 0.70710678;
          const dCore = sdRoundedBox(ru, rv, 0.28, 0.28, 0.10);
          if (dCore < aa) {
            const alpha = Math.max(0, Math.min(1, 0.5 - dCore / aa));
            const gradT = (0.28 - v) / 0.56;
            const cR = mix(37, 59, gradT);
            const cG = mix(99, 130, gradT);
            const cB = mix(235, 246, gradT);
            blendOver(col, cR, cG, cB, alpha);
          }

          // 5. Crisp white upward beam chevron inside core
          const dLeftWing = sdSegment(u, v, -0.11, 0.055, 0.0, -0.075) - 0.028;
          const dRightWing = sdSegment(u, v, 0.0, -0.075, 0.11, 0.055) - 0.028;
          const dChevron = Math.min(dLeftWing, dRightWing);
          if (dChevron < aa) {
            const alpha = Math.max(0, Math.min(1, 0.5 - dChevron / aa));
            blendOver(col, 255, 255, 255, alpha);
          }

          accR += col[0] * col[3];
          accG += col[1] * col[3];
          accB += col[2] * col[3];
          accA += col[3];
        }
      }

      const samples = ss * ss;
      const outA = accA / samples;
      const idx = (py * size + px) * 4;
      if (outA > 0.0001) {
        rgba[idx] = Math.min(255, Math.round(accR / accA));
        rgba[idx + 1] = Math.min(255, Math.round(accG / accA));
        rgba[idx + 2] = Math.min(255, Math.round(accB / accA));
        rgba[idx + 3] = Math.min(255, Math.round(outA * 255));
      }
    }
  }

  return rgba;
}

function writePngFile(filePath, size, shape = 'squircle') {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  const rgba = renderLogoRgba(size, shape);
  const png = encodePng(size, size, rgba);
  fs.writeFileSync(filePath, png);
  return { png, rgba };
}

// 1. Desktop & Linux icons (build/ + build/icons/)
writePngFile('build/icon.png', 512, 'squircle');

const linuxSizes = [16, 32, 48, 64, 128, 256, 512];
const icoEntries = [];
for (const size of linuxSizes) {
  const { png, rgba } = writePngFile(`build/icons/${size}x${size}.png`, size, 'squircle');
  if (size < 256) {
    icoEntries.push({ size, buffer: encodeIcoDib(size, rgba) });
  } else if (size === 256) {
    icoEntries.push({ size, buffer: png });
  }
}

// 2. Multi-resolution Windows ICO (16, 32, 48, 64, 128 DIB + 256 PNG)
fs.writeFileSync('build/icon.ico', encodeIco(icoEntries));

// 3. Web favicon PNG
writePngFile('public/favicon.png', 192, 'squircle');

// 4. Android mipmap launcher PNGs (legacy API < 26 fallback + launcher icon)
const androidDensities = [
  { dir: 'mipmap-mdpi', size: 48 },
  { dir: 'mipmap-hdpi', size: 72 },
  { dir: 'mipmap-xhdpi', size: 96 },
  { dir: 'mipmap-xxhdpi', size: 144 },
  { dir: 'mipmap-xxxhdpi', size: 192 },
];

for (const { dir, size } of androidDensities) {
  writePngFile(`android/app/src/main/res/${dir}/ic_launcher.png`, size, 'squircle');
  writePngFile(`android/app/src/main/res/${dir}/ic_launcher_round.png`, size, 'circle');
}

console.log('Generated all SwiftBeam icons for Windows (.ico), Linux (.png set), Android (mipmaps), and Web (favicon).');
