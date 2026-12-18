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

function renderIconPng(size) {
  const raw = Buffer.alloc(size * (1 + size * 4));
  const corner = Math.max(2, Math.floor(size * 0.18));
  const pad = Math.max(2, Math.floor(size * 0.2));
  const barThickness = Math.max(2, Math.round(size * 0.15));

  for (let y = 0; y < size; y++) {
    const rowStart = y * (1 + size * 4);
    raw[rowStart] = 0; // None filter
    for (let x = 0; x < size; x++) {
      const px = rowStart + 1 + x * 4;
      // Rounded square mask
      let inside = true;
      if (x < corner && y < corner) {
        inside = Math.hypot(corner - x, corner - y) <= corner;
      } else if (x >= size - corner && y < corner) {
        inside = Math.hypot(x - (size - 1 - corner), corner - y) <= corner;
      } else if (x < corner && y >= size - corner) {
        inside = Math.hypot(corner - x, y - (size - 1 - corner)) <= corner;
      } else if (x >= size - corner && y >= size - corner) {
        inside = Math.hypot(x - (size - 1 - corner), y - (size - 1 - corner)) <= corner;
      }

      if (!inside) {
        raw[px] = 0;
        raw[px + 1] = 0;
        raw[px + 2] = 0;
        raw[px + 3] = 0;
        continue;
      }

      // Draw crisp geometric "T" glyph in Trackwise accent (#ea580c) over Obsidian (#0b0f17)
      const inTopBar =
        y >= pad && y < pad + barThickness && x >= pad && x < size - pad;
      const centerMin = Math.floor((size - barThickness) / 2);
      const centerMax = centerMin + barThickness;
      const inStem = y >= pad && y < size - pad && x >= centerMin && x < centerMax;

      if (inTopBar || inStem) {
        raw[px] = 0xfb;
        raw[px + 1] = 0x92;
        raw[px + 2] = 0x3c;
        raw[px + 3] = 0xff;
      } else {
        raw[px] = 0x0b;
        raw[px + 1] = 0x0f;
        raw[px + 2] = 0x17;
        raw[px + 3] = 0xff;
      }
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
