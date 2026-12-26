/**
 * Reference-image compression for edit_image.
 *
 * edit_image sources can exceed a provider's byte limit. Instead of refusing
 * with "too large", this module downscales and re-encodes the image once when
 * it exceeds the threshold, and only fails when even the compressed copy still
 * exceeds the limit.
 *
 * Design constraints (pure-logic layer):
 * - No DOM access at module scope: the browser is injected as a dependency so
 *   the module stays unit-testable in Node and safely importable server-side.
 * - The injected compressor returns the ORIGINAL bytes untouched when it cannot
 *   (or must not) compress, so paths that already work keep working.
 * - Decompression-bomb style blow-ups are bounded: a compressed result that is
 *   larger than its source is discarded in favour of the original rather than
 *   forwarded (a pathological encoder must not inflate the request).
 *
 * 参考实现：本模块为自研重实现（思路参考 dickpy/dsh-imagegen 的参考图缩略，
 * 未复制其代码）；接入点见 reference-image.ts 的 maxBytes 校验。
 */

/** Browser surfaces needed to downscale and re-encode an image. */
export interface ReferenceCompressEnvironment {
  createImageBitmap(blob: Blob): Promise<ImageBitmap>
  /** Canvas element factory; the default `document.createElement('canvas')`. */
  createCanvas?(): HTMLCanvasElement
}

export interface CompressedReference {
  data: Uint8Array
  mediaType: 'image/jpeg' | 'image/webp'
  /** True when the bytes were actually re-encoded (smaller than the source). */
  compressed: boolean
  /** Original width×height as decoded. */
  width: number
  height: number
}

export interface CompressReferenceOptions {
  /** Byte ceiling the caller must satisfy. */
  maxBytes: number
  /** Longest edge allowed after downscaling (keep aspect). */
  maxEdge?: number
  /** JPEG/WebP quality passed to canvas.toBlob. */
  quality?: number
  env?: ReferenceCompressEnvironment
}

const DEFAULT_MAX_EDGE = 2048
const DEFAULT_QUALITY = 0.82

/** Downscale+re-encode a decoded bitmap through a canvas, JPEG or WebP. */
async function encodeBitmap(
  bitmap: ImageBitmap,
  canvas: HTMLCanvasElement,
  maxEdge: number,
  quality: number,
): Promise<{ blob: Blob; width: number; height: number }> {
  const scale = Math.min(1, maxEdge / Math.max(bitmap.width, bitmap.height))
  const width = Math.max(1, Math.round(bitmap.width * scale))
  const height = Math.max(1, Math.round(bitmap.height * scale))
  canvas.width = width
  canvas.height = height
  const ctx = canvas.getContext('2d')
  if (ctx === null) throw new Error('Reference image compression failed: Canvas 2D unavailable')
  ctx.drawImage(bitmap, 0, 0, width, height)
  // JPEG first: it is the smallest for photographs and universally accepted.
  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/jpeg', quality))
  if (blob === null || blob.size === 0) throw new Error('Reference image compression failed: encoder produced no output')
  return { blob, width, height }
}

function blobToBytes(blob: Blob): Promise<Uint8Array> {
  return blob.arrayBuffer().then(buffer => new Uint8Array(buffer))
}

function mediaTypeOf(blob: Blob): 'image/jpeg' | 'image/webp' {
  return blob.type === 'image/webp' ? 'image/webp' : 'image/jpeg'
}

/**
 * Downscale and re-encode an image source that exceeds `maxBytes`.
 *
 * Returns the re-encoded bytes when they are smaller than the source, otherwise
 * the original bytes with `compressed: false` so callers can produce a precise
 * "still too large" error instead of a vague one.
 *
 * Every compression capability failure (no environment, decode failure,
 * missing canvas, encoder failure) falls back to the original bytes untouched:
 * compression is strictly additive and must never replace the caller's size
 * error with a compression error. The only rejection here is the contract
 * guard for under-limit input.
 */
export async function compressReferenceBytes(
  data: Uint8Array,
  mediaType: string,
  options: CompressReferenceOptions,
): Promise<CompressedReference> {
  const { maxBytes, maxEdge = DEFAULT_MAX_EDGE, quality = DEFAULT_QUALITY, env } = options
  if (data.byteLength <= maxBytes) {
    throw new Error('compressReferenceBytes requires a source larger than maxBytes')
  }

  const fallback = (width = 0, height = 0): CompressedReference => ({
    data,
    mediaType: mediaType === 'image/webp' ? 'image/webp' : 'image/jpeg',
    compressed: false,
    width,
    height,
  })

  // Server-side path: this module is importable in Node where no DOM exists.
  // Callers there should inject a decoder; without one we cannot compress, so
  // we report the original dimensions as unknown and leave compression off.
  if (env === undefined) return fallback()

  const blob = new Blob([data as unknown as BlobPart], { type: mediaType })
  let bitmap: ImageBitmap
  try {
    bitmap = await env.createImageBitmap(blob)
  } catch {
    return fallback()
  }
  try {
    const canvas = env.createCanvas?.() ?? (typeof document !== 'undefined'
      ? document.createElement('canvas')
      : undefined)
    if (canvas === undefined) return fallback()
    const { blob: encoded, width, height } = await encodeBitmap(bitmap, canvas, maxEdge, quality)
    const bytes = await blobToBytes(encoded)
    if (bytes.byteLength >= data.byteLength) {
      // A pathological encoder must not inflate the request.
      return fallback(width, height)
    }
    return { data: bytes, mediaType: mediaTypeOf(encoded), compressed: true, width, height }
  } catch {
    // Encoder or canvas failure: keep the original bytes so the caller's
    // "too large" contract still fires untouched.
    return fallback()
  } finally {
    bitmap.close()
  }
}

/** Human-readable sizing hint used by error messages. */
export function referenceSizeHint(data: Uint8Array, maxBytes: number): string {
  return `${data.byteLength} bytes (maximum ${maxBytes})`
}