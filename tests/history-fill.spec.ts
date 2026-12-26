/**
 * Unit tests for gallery-level history parameter backfill.
 *
 * Locks the fill rules: remembered model/ratio/size/quality/resolution become
 * request defaults only when present, explicit request fields win, and the
 * prompt falls back to the persisted one when the caller supplied none.
 */
import { describe, expect, it } from 'vitest'
import { backfillStudioRequest, fillEditDefaults, isEditableItem } from '../src/client/history-fill.js'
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

describe('fillEditDefaults', () => {
  it('fills every remembered field', () => {
    const defaults = fillEditDefaults(item({
      aspectRatio: '4:3',
      generationQuality: 'high',
    }))
    expect(defaults).toEqual({
      prompt: '一只橘猫',
      model: 'gemini-3-pro-image',
      ratio: '4:3',
      generationQuality: 'high',
    })
  })

  it('omits empty optional fields', () => {
    const defaults = fillEditDefaults(item({ prompt: '', model: '' }))
    expect(defaults.prompt).toBe('')
    expect(defaults.model).toBeUndefined()
    expect(defaults.ratio).toBeUndefined()
    expect(defaults.generationQuality).toBeUndefined()
  })
})

describe('backfillStudioRequest', () => {
  const defaults = fillEditDefaults(item({ aspectRatio: '1:1', generationQuality: 'high' }))

  it('backfills missing request fields from defaults', () => {
    const request = { mode: 'edit' as const, provider: 'google' as const, model: 'gemini-3-pro-image', prompt: '继续改' }
    const filled = backfillStudioRequest(request as never, defaults)
    expect(filled.ratio).toBe('1:1')
    expect(filled.generationQuality).toBe('high')
    expect(filled.prompt).toBe('继续改') // caller prompt wins
  })

  it('keeps explicit request fields over defaults', () => {
    const request = { mode: 'edit' as const, provider: 'google' as const, model: 'other-model', prompt: '新的', ratio: '16:9' }
    const filled = backfillStudioRequest(request as never, defaults)
    expect(filled.model).toBe('other-model')
    expect(filled.ratio).toBe('16:9')
  })

  it('falls back to the remembered prompt when the request has none', () => {
    const request = { mode: 'edit' as const, provider: 'google' as const, model: 'm', prompt: '   ' }
    const filled = backfillStudioRequest(request as never, defaults)
    expect(filled.prompt).toBe('一只橘猫')
  })
})

describe('isEditableItem', () => {
  it('rejects imports and empty models', () => {
    expect(isEditableItem({ provider: 'import', model: '' })).toBe(false)
    expect(isEditableItem({ provider: 'google', model: '' })).toBe(false)
  })

  it('accepts a generated item with a model', () => {
    expect(isEditableItem({ provider: 'google', model: 'gemini-3-pro-image' })).toBe(true)
  })
})