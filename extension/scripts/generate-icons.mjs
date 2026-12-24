import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";

const CRC_TABLE = new Uint32Array(256);
for (let i = 0; i < 256; i++) {
  let c = i;
  for (let k = 0; k < 8; k++) {
    c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  }
  CRC_TABLE[i] = c >>> 0;
}

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function pngChunk(type, data) {
  const typeBuf = Buffer.from(type, "ascii");
  const lenBuf = Buffer.alloc(4);
  lenBuf.writeUInt32BE(data.length, 0);
  const crcInput = Buffer.concat([typeBuf, data]);
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(crcInput), 0);
  return Buffer.concat([lenBuf, typeBuf, data, crcBuf]);
}

function distToSegment(px, py, x1, y1, x2, y2) {
  const dx = x2 - x1;
  const dy = y2 - y1;
  const lenSq = dx * dx + dy * dy;
  if (lenSq === 0) return Math.hypot(px - x1, py - y1);
  const t = Math.max(0, Math.min(1, ((px - x1) * dx + (py - y1) * dy) / lenSq));
  return Math.hypot(px - (x1 + t * dx), py - (y1 + t * dy));
}

function renderIconPng(size) {
  const raw = Buffer.alloc(size * (1 + size * 4));
  const half = size / 2;
  const radius = size * 0.48;
  const stroke = Math.max(1.2, size * 0.068);

  // Code mark "</>" geometry normalized to icon size
  const cy = size * 0.5;
  const lTipX = size * 0.23;
  const lArmX = size * 0.36;
  const rTipX = size * 0.77;
  const rArmX = size * 0.64;
  const armOffY = size * 0.14;
  const slashTopX = size * 0.54;
  const slashTopY = size * 0.29;
  const slashBotX = size * 0.46;
  const slashBotY = size * 0.71;

  for (let y = 0; y < size; y++) {
    const rowStart = y * (1 + size * 4);
    raw[rowStart] = 0; // None filter
    for (let x = 0; x < size; x++) {
      const px = rowStart + 1 + x * 4;
      const cx = x + 0.5;
      const py = y + 0.5;

      // Soft circular badge mask with anti-aliased edge
      const dCircle = Math.hypot(cx - half, py - half);
      if (dCircle > radius + 0.6) {
        raw[px] = 0;
        raw[px + 1] = 0;
        raw[px + 2] = 0;
        raw[px + 3] = 0;
        continue;
      }

      const edgeAlpha = Math.max(0, Math.min(1, radius + 0.5 - dCircle));
      const tGrad = Math.max(0, Math.min(1, (x + y) / (size * 2)));

      // Background gradient: #e3f1ff -> #9dd2ff
      const bgR = Math.round(0xe3 + (0x9d - 0xe3) * tGrad);
      const bgG = Math.round(0xf1 + (0xd2 - 0xf1) * tGrad);
      const bgB = Math.round(0xff + (0xff - 0xff) * tGrad);

      // Distance to "</>" segments
      const d = Math.min(
        distToSegment(cx, py, lArmX, cy - armOffY, lTipX, cy),
        distToSegment(cx, py, lTipX, cy, lArmX, cy + armOffY),
        distToSegment(cx, py, rArmX, cy - armOffY, rTipX, cy),
        distToSegment(cx, py, rTipX, cy, rArmX, cy + armOffY),
        distToSegment(cx, py, slashTopX, slashTopY, slashBotX, slashBotY),
      );

      const glyphCoverage = Math.max(0, Math.min(1, stroke / 2 + 0.6 - d));

      // Blend Trackwise deep blue (#0b57d0) over sky gradient
      const outR = Math.round(bgR + (0x0b - bgR) * glyphCoverage);
      const outG = Math.round(bgG + (0x57 - bgG) * glyphCoverage);
      const outB = Math.round(bgB + (0xd0 - bgB) * glyphCoverage);

      raw[px] = outR;
      raw[px + 1] = outG;
      raw[px + 2] = outB;
      raw[px + 3] = Math.round(255 * edgeAlpha);
    }
  }

  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  const idat = zlib.deflateSync(raw, { level: 9 });
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    pngChunk("IHDR", ihdr),
    pngChunk("IDAT", idat),
    pngChunk("IEND", Buffer.alloc(0)),
  ]);
}

const outDir = path.resolve(import.meta.dirname, "../public/icons");
fs.mkdirSync(outDir, { recursive: true });
for (const size of [16, 48, 128]) {
  const target = path.join(outDir, `icon-${size}.png`);
  fs.writeFileSync(target, renderIconPng(size));
}
console.log("Generated PNG icons (16, 48, 128) in public/icons/");
