// 生成应用图标：深色圆角方块 + 三根长短不一的"用量柱"。
// 不依赖任何图片库：自己逐像素画，再手动编码成 PNG 和 ICO。
// 运行：npm run icons
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import zlib from 'node:zlib'

// 注意：不能直接用 URL 的 pathname，中文和空格会被编码成 %E6%96%87 这种样子
const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)))

// 图形在 256×256 坐标系里的定义：[x, y, 宽, 高, 圆角, 颜色]
const SHAPES = [
  [8, 8, 240, 240, 56, [28, 28, 30]],
  [54, 126, 36, 70, 10, [142, 142, 147]],
  [110, 60, 36, 136, 10, [79, 140, 255]],
  [166, 98, 36, 98, 10, [229, 229, 234]]
]

function inRoundRect(px, py, [x, y, w, h, r]) {
  if (px < x || py < y || px > x + w || py > y + h) return false
  const cx = Math.min(Math.max(px, x + r), x + w - r)
  const cy = Math.min(Math.max(py, y + r), y + h - r)
  return (px - cx) ** 2 + (py - cy) ** 2 <= r * r
}

/** 画一张 size×size 的图，每个像素取 4×4 个采样点做抗锯齿 */
function render(size) {
  const data = Buffer.alloc(size * size * 4)
  const scale = 256 / size
  const S = 4
  for (let py = 0; py < size; py++) {
    for (let px = 0; px < size; px++) {
      let r = 0, g = 0, b = 0, a = 0
      for (let sy = 0; sy < S; sy++) {
        for (let sx = 0; sx < S; sx++) {
          const x = (px + (sx + 0.5) / S) * scale
          const y = (py + (sy + 0.5) / S) * scale
          let color = null
          for (const shape of SHAPES) if (inRoundRect(x, y, shape)) color = shape[5]
          if (color) {
            r += color[0]; g += color[1]; b += color[2]; a += 255
          }
        }
      }
      const n = S * S
      const i = (py * size + px) * 4
      const coverage = a / n
      // 存"非预乘"的颜色：只在覆盖到的采样点里求平均
      const hits = a / 255
      data[i] = hits ? Math.round(r / hits) : 0
      data[i + 1] = hits ? Math.round(g / hits) : 0
      data[i + 2] = hits ? Math.round(b / hits) : 0
      data[i + 3] = Math.round(coverage)
    }
  }
  return data
}

// ── PNG 编码 ──
const CRC_TABLE = Array.from({ length: 256 }, (_, n) => {
  let c = n
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
  return c >>> 0
})
function crc32(buf) {
  let c = 0xffffffff
  for (const byte of buf) c = CRC_TABLE[(c ^ byte) & 0xff] ^ (c >>> 8)
  return (c ^ 0xffffffff) >>> 0
}
function chunk(type, body) {
  const len = Buffer.alloc(4)
  len.writeUInt32BE(body.length)
  const typed = Buffer.concat([Buffer.from(type, 'ascii'), body])
  const crc = Buffer.alloc(4)
  crc.writeUInt32BE(crc32(typed))
  return Buffer.concat([len, typed, crc])
}
function encodePng(size, rgba) {
  const header = Buffer.alloc(13)
  header.writeUInt32BE(size, 0)
  header.writeUInt32BE(size, 4)
  header[8] = 8 // 每通道 8 位
  header[9] = 6 // RGBA
  const rows = []
  for (let y = 0; y < size; y++) {
    rows.push(Buffer.from([0]), rgba.subarray(y * size * 4, (y + 1) * size * 4))
  }
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', header),
    chunk('IDAT', zlib.deflateSync(Buffer.concat(rows))),
    chunk('IEND', Buffer.alloc(0))
  ])
}

// ── ICO 编码（里面直接装 PNG，Windows Vista 以后都支持） ──
function encodeIco(images) {
  const header = Buffer.alloc(6)
  header.writeUInt16LE(0, 0)
  header.writeUInt16LE(1, 2)
  header.writeUInt16LE(images.length, 4)
  let offset = 6 + 16 * images.length
  const entries = images.map(({ size, png }) => {
    const e = Buffer.alloc(16)
    e[0] = size >= 256 ? 0 : size
    e[1] = size >= 256 ? 0 : size
    e.writeUInt16LE(1, 4)
    e.writeUInt16LE(32, 6)
    e.writeUInt32LE(png.length, 8)
    e.writeUInt32LE(offset, 12)
    offset += png.length
    return e
  })
  return Buffer.concat([header, ...entries, ...images.map((i) => i.png)])
}

const png = (size) => encodePng(size, render(size))
const iconsDir = path.join(root, 'resources', 'icons')
const buildDir = path.join(root, 'build')
fs.mkdirSync(iconsDir, { recursive: true })
fs.mkdirSync(buildDir, { recursive: true })

fs.writeFileSync(path.join(iconsDir, 'icon.png'), png(256))
fs.writeFileSync(path.join(iconsDir, 'tray.png'), png(16))
fs.writeFileSync(path.join(iconsDir, 'tray@2x.png'), png(32))
fs.writeFileSync(
  path.join(buildDir, 'icon.ico'),
  encodeIco([16, 24, 32, 48, 64, 128, 256].map((size) => ({ size, png: png(size) })))
)
console.log('Icons written to resources/icons and build/icon.ico')
