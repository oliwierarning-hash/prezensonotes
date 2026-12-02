import { nativeImage, type NativeImage } from 'electron'
import { iconPixels } from '../core/iconPixels'

/** Tray and window icon: the PrezensoNotes mark, red while recording. */
export function trayIcon(recording: boolean): NativeImage {
  const size = 32
  return nativeImage.createFromBitmap(Buffer.from(iconPixels(size, recording)), { width: size, height: size, scaleFactor: 2 })
}
