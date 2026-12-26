/**
 * Unit tests for reference-image compression (pure-logic layer).
 *
 * The browser canvas is injected as a dependency, so every branch can be
 * exercised in Node: unavailable env (server-side), decode failure, encoder
 * producing a smaller copy, and a pathological encoder that must not inflate.
 */
import { describe, expect, it, vi } from 'vitest'
import {
  compressReferenceBytes,
  referenceSizeHint,
  type ReferenceCompressEnvironment,
} from '../src/reference-compress.js'

/** Decodable fake PNG bytes (signature only; decode path is mocked anyway). */
const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3])
const JPGBYTES = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 9, 9, 9])

function blobOf(bytes: Uint8Array, type: string): Blob {
  return new Blob([bytes as unknown as BlobPart], { type })
}

function canvasEnv(overrides: {
  bitmapWidth?: number
  bitmapHeight?: number
  encoded?: Uint8Array
  encodeType?: string
  decodeError?: boolean
  toBlobError?: boolean
} = {}): ReferenceCompressEnvironment {
  const bitmap = {
    width: overrides.bitmapWidth ?? 4000,
    height: overrides.bitmapHeight ?? 3000,
    close: vi.fn(),
  }
  const ctx = { drawImage: vi.fn() }
  const canvas = {
    width: 0,
    height: 0,
    getContext: () => (overrides.toBlobError === true ? null : ctx),
    toBlob: (callback: (blob: Blob | null) => void, type: string) => {
      const bytes = overrides.encoded ?? JPGBYTES
      callback(blobOf(bytes, overrides.encodeType ?? type))
    },
  }
  return {
    createImageBitmap: overrides.decodeError === true
      ? async () => { throw new Error('decode failed') }
      : async () => bitmap as unknown as ImageBitmap,
    createCanvas: () => canvas as unknown as HTMLCanvasElement,
  }
}

describe('compressReferenceBytes', () => {
  it('compresses only over-limit sources; an under-limit input is left untouched (caller gate)', async () => {
    // The function's contract is "compress something that already exceeds
    // maxBytes". An under-limit input must not be re-encoded at all.
    const env = canvasEnv()
    await expect(compressReferenceBytes(PNG, 'image/png', { maxBytes: 1000, env }))
      .rejects.toThrow(/larger than maxBytes/)
  })

  it('returns the original untouched when no browser env is present (server path)', async () => {
    const result = await compressReferenceBytes(PNG, 'image/png', { maxBytes: 2 })
    expect(result.compressed).toBe(false)
    expect(result.data).toBe(PNG)
    expect(result.width).toBe(0)
  })

  it('returns the original untouched when decode fails', async () => {
    const result = await compressReferenceBytes(PNG, 'image/png', { maxBytes: 2, env: canvasEnv({ decodeError: true }) })
    expect(result.compressed).toBe(false)
    expect(result.data).toBe(PNG)
  })

  it('returns the original untouched when Canvas 2D is unavailable', async () => {
    // encodeBitmap throws on a null 2D context; the module must catch that and
    // fall back to the original bytes instead of surfacing a compression error.
    const result = await compressReferenceBytes(PNG, 'image/png', { maxBytes: 2, env: canvasEnv({ toBlobError: true }) })
    expect(result.compressed).toBe(false)
    expect(result.data).toBe(PNG)
  })

  it('returns the original untouched when the encoder fails', async () => {
    // toBlob resolving null (or an empty blob) throws in encodeBitmap; the
    // module must fall back to the original bytes.
    const env: ReferenceCompressEnvironment = {
      createImageBitmap: async () => ({ width: 100, height: 100, close: vi.fn() }) as unknown as ImageBitmap,
      createCanvas: () => ({
        width: 0,
        height: 0,
        getContext: () => ({ drawImage: vi.fn() }),
        toBlob: (callback: (blob: Blob | null) => void) => callback(null),
      }) as unknown as HTMLCanvasElement,
    }
    const result = await compressReferenceBytes(PNG, 'image/png', { maxBytes: 2, env })
    expect(result.compressed).toBe(false)
    expect(result.data).toBe(PNG)
  })

  it('downscales and re-encodes to a smaller JPEG when available', async () => {
    const env = canvasEnv({ bitmapWidth: 4000, bitmapHeight: 3000, encoded: new Uint8Array([9, 9]) })
    const result = await compressReferenceBytes(PNG, 'image/png', { maxBytes: 2, env })
    expect(result.compressed).toBe(true)
    expect(result.mediaType).toBe('image/jpeg')
    expect(result.width).toBeGreaterThan(0)
    expect(result.height).toBeGreaterThan(0)
    expect(result.data.byteLength).toBeLessThan(PNG.byteLength)
  })

  it('keeps the original when the encoder cannot beat the source (no inflation)', async () => {
    // Encoder output (6 bytes) is larger than the 3-byte source: must not inflate.
    const env = canvasEnv({ encoded: new Uint8Array([1, 2, 3, 4, 5, 6]) })
    const result = await compressReferenceBytes(new Uint8Array([1, 2, 3]), 'image/png', { maxBytes: 2, env })
    expect(result.compressed).toBe(false)
    expect(result.data).toEqual(new Uint8Array([1, 2, 3]))
  })

  it('honours the media type of the original for the untouched fallback', async () => {
    const result = await compressReferenceBytes(JPGBYTES, 'image/jpeg', { maxBytes: 2 })
    expect(result.mediaType).toBe('image/jpeg')
    const webpResult = await compressReferenceBytes(JPGBYTES, 'image/webp', { maxBytes: 2 })
    expect(webpResult.mediaType).toBe('image/webp')
  })
})

describe('referenceSizeHint', () => {
  it('formats a human-readable sizing message', () => {
    expect(referenceSizeHint(new Uint8Array(1024), 512)).toBe('1024 bytes (maximum 512)')
  })
})