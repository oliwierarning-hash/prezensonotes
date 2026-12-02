/**
 * PrezensoNotes app mark: a rounded square with four sound bars, the same shape as the
 * recording pill. Dark forest with mint bars normally; red with white bars while recording.
 * Returns premultiplied BGRA pixels (what Electron's createFromBitmap expects).
 */
type Rgb = [number, number, number]

const IDLE: { bg: Rgb; fg: Rgb } = { bg: [23, 48, 43], fg: [95, 194, 143] }
const RECORDING: { bg: Rgb; fg: Rgb } = { bg: [184, 58, 42], fg: [255, 255, 255] }

// Geometry in a 32-unit square; scaled to the requested size.
const BARS = [
  { x: 9.5, half: 4 },
  { x: 13.83, half: 8 },
  { x: 18.17, half: 5.5 },
  { x: 22.5, half: 7 },
]
const BAR_RADIUS = 1.75

function roundedSquare(x: number, y: number): number {
  const half = 15, radius = 8
  const qx = Math.abs(x - 16) - (half - radius)
  const qy = Math.abs(y - 16) - (half - radius)
  return Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) + Math.min(Math.max(qx, qy), 0) - radius
}

function bars(x: number, y: number): number {
  let best = Infinity
  for (const bar of BARS) {
    const dy = Math.max(Math.abs(y - 16) - bar.half, 0)
    best = Math.min(best, Math.hypot(x - bar.x, dy) - BAR_RADIUS)
  }
  return best
}

export function iconPixels(size: number, recording: boolean): Uint8Array {
  const { bg, fg } = recording ? RECORDING : IDLE
  const scale = 32 / size
  const pixels = new Uint8Array(size * size * 4)
  for (let py = 0; py < size; py++) {
    for (let px = 0; px < size; px++) {
      const x = (px + 0.5) * scale
      const y = (py + 0.5) * scale
      // Signed distances in units, turned into pixel coverage for anti-aliasing.
      const shape = Math.max(0, Math.min(1, 0.5 - roundedSquare(x, y) / scale))
      const mark = Math.max(0, Math.min(1, 0.5 - bars(x, y) / scale))
      const at = (py * size + px) * 4
      const mix = (i: number) => (bg[i] * (1 - mark) + fg[i] * mark) * shape
      pixels[at] = mix(2)
      pixels[at + 1] = mix(1)
      pixels[at + 2] = mix(0)
      pixels[at + 3] = 255 * shape
    }
  }
  return pixels
}
