/**
 * Unit tests for the continue-edit entry model (client layer 3).
 *
 * Locks the outcome building: editable items produce a file + backfilled
 * params + carried lineage; imports / missing models / unsupported media fail
 * closed; the prompt falls back to the stored one.
 */
import { describe, expect, it } from 'vitest'
import { continueEditOutcome } from '../src/client/continue-edit.js'
import type { GalleryItem } from '../src/client/gallery-store.js'

function item(overrides: Partial<GalleryItem> = {}): GalleryItem {
  return {
    id: 'g-1',
    attachment: { attachmentId: 'att-1' as GalleryItem['attachment']['attachmentId'], mediaType: 'image/png', bytes: 4, width: 2, height: 2 },
    prompt: '一只橘猫',
    provider: 'google',
    model: 'gemini-3-pro-image',
    createdAt: 0,
    ...overrides,
  }
}

/**
 * A minimal Blob polyfill for environments where Blob/File are missing or
 * constructors differ; the module only needs .type and a stable name input.
 */
function makeBlob(type: string): Blob {
  return new Blob([new Uint8Array([1, 2, 3])], { type })
}

describe('continueEditOutcome', () => {
  it('builds a file + prompt + defaults for an editable item', () => {
    const outcome = continueEditOutcome({
      item: item({ aspectRatio: '4:3', generationQuality: 'high' }),
      blob: makeBlob('image/png'),
    })
    expect(outcome.ok).toBe(true)
    expect(outcome.prompt).toBe('一只橘猫')
    expect(outcome.file?.type).toBe('image/png')
    expect(outcome.file?.name).toMatch(/\.png$/)
    expect(outcome.defaults).toMatchObject({ ratio: '4:3', generationQuality: 'high', model: 'gemini-3-pro-image' })
  })

  it('uses an explicit prompt override', () => {
    const outcome = continueEditOutcome({
      item: item(),
      blob: makeBlob('image/jpeg'),
      prompt: '  换一种风格  ',
    })
    expect(outcome.prompt).toBe('换一种风格')
  })

  it('carries lineage forward', () => {
    const outcome = continueEditOutcome({
      item: item({ parentId: 'att-parent', parentImageIndex: 1, threadId: 'thread-9' }),
      blob: makeBlob('image/png'),
    })
    expect(outcome.parentId).toBe('att-parent')
    expect(outcome.parentImageIndex).toBe(1)
    expect(outcome.threadId).toBe('thread-9')
  })

  it('rejects imports', () => {
    const outcome = continueEditOutcome({ item: item({ provider: 'import', model: '' }), blob: makeBlob('image/png') })
    expect(outcome.ok).toBe(false)
    expect(outcome.reason).toBe('not-editable')
    expect(outcome.file).toBeUndefined()
  })

  it('rejects items without a model', () => {
    const outcome = continueEditOutcome({ item: item({ model: '' }), blob: makeBlob('image/png') })
    expect(outcome.ok).toBe(false)
    expect(outcome.reason).toBe('not-editable')
  })

  it('rejects unsupported media types (blob-failed)', () => {
    const outcome = continueEditOutcome({ item: item(), blob: makeBlob('application/pdf') })
    expect(outcome.ok).toBe(false)
    expect(outcome.reason).toBe('blob-failed')
  })

  it('sanitizes the file name from the gallery id', () => {
    const outcome = continueEditOutcome({ item: item({ id: 'sha256:abc/def?x=1' }), blob: makeBlob('image/webp') })
    expect(outcome.file?.name).toMatch(/^sha256_abc_def_x_1\.webp$/)
  })
})