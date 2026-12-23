const LIMIT = 480_000 // The server accepts 500 KB.

/** Makes a camera photo small enough for a weak connection. Drawing it again also removes the hidden location data. */
export async function compressPhoto(file: Blob, maxSide = 1280): Promise<string> {
  const bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' }).catch(() => null)
  if (!bitmap) throw new Error('This file is not a photo that the app can read')
  try {
    for (let side = maxSide, quality = 0.8; side >= 320; side = Math.round(side * 0.8), quality = Math.max(0.5, quality - 0.1)) {
      const scale = Math.min(1, side / Math.max(bitmap.width, bitmap.height))
      const canvas = document.createElement('canvas')
      canvas.width = Math.max(1, Math.round(bitmap.width * scale))
      canvas.height = Math.max(1, Math.round(bitmap.height * scale))
      canvas.getContext('2d')!.drawImage(bitmap, 0, 0, canvas.width, canvas.height)
      const url = canvas.toDataURL('image/jpeg', quality)
      if ((url.length - url.indexOf(',')) * 0.75 < LIMIT) return url
    }
  } finally {
    bitmap.close()
  }
  throw new Error('This photo is too large')
}
