/**
 * Unit tests for prompt reverse-engineering (pure-logic layer).
 *
 * The descriptor is stubbed, so these tests lock the contract that matters:
 * the detail/language/instruction options must reach the describe call, the
 * answer must be trimmed and de-fenced, and a broken/empty answer must fail
 * instead of returning junk.
 */
import { describe, expect, it } from 'vitest'
import {
  cleanReversePrompt,
  describeInstruction,
  parseReversePromptRequest,
  reversePromptImages,
  type ImageDescriber,
} from '../src/reverse-prompt.js'

const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])

function recordingDescribe(calls: Array<Parameters<ImageDescriber['describe']>[0]>, reply: string | Error): ImageDescriber['describe'] {
  return async input => {
    calls.push(input)
    if (reply instanceof Error) throw reply
    return { text: reply }
  }
}

describe('describeInstruction', () => {
  it('writes a generation-prompt instruction with detail and language', () => {
    const text = describeInstruction({ imageCount: 1, detail: 'detailed', language: 'en' })
    expect(text).toContain('detailed, highly specific image-generation prompt')
    expect(text).toContain('Write the prompt in English.')
    expect(text).toContain('one image')
  })

  it('pluralizes the image count', () => {
    const text = describeInstruction({ imageCount: 3, detail: 'brief', language: 'zh' })
    expect(text).toContain('3 images')
    expect(text).toContain('Simplified Chinese')
  })

  it('appends an extra requirement when present', () => {
    const text = describeInstruction({ imageCount: 1, detail: 'standard', language: 'zh', instruction: '保持赛博朋克风格' })
    expect(text).toContain('Extra requirement: 保持赛博朋克风格')
  })

  it('omits the requirement line when absent', () => {
    const text = describeInstruction({ imageCount: 1, detail: 'standard', language: 'zh' })
    expect(text).not.toContain('Extra requirement')
  })
})

describe('cleanReversePrompt', () => {
  it('strips markdown fences and trims', () => {
    expect(cleanReversePrompt('```\n85mm 定焦，浅景深，浅金色晨光。\n```')).toBe('85mm 定焦，浅景深，浅金色晨光。')
  })

  it('strips a fenced block with a language tag', () => {
    expect(cleanReversePrompt('```text\nA red apple on a table\n```')).toBe('A red apple on a table')
  })

  it('collapses blank lines but keeps single line breaks', () => {
    expect(cleanReversePrompt('line one\n\n\nline two')).toBe('line one\nline two')
  })

  it('returns an empty string for blank answers', () => {
    expect(cleanReversePrompt('   \n  ')).toBe('')
  })
})

describe('reversePromptImages', () => {
  it('passes options to the describe call and returns the cleaned prompt', async () => {
    const calls: Array<Parameters<ImageDescriber['describe']>[0]> = []
    const describe = recordingDescribe(calls, '```\n一只橘猫趴在窗台上。\n```')
    const result = await reversePromptImages({
      images: [{ data: PNG, mediaType: 'image/png' }],
      detail: 'standard',
      language: 'zh',
    }, describe)
    expect(result).toEqual({ prompt: '一只橘猫趴在窗台上。', detail: 'standard', language: 'zh' })
    expect(calls).toHaveLength(1)
    expect(calls[0]).toMatchObject({
      imageCount: 1,
      mediaTypes: ['image/png'],
      detail: 'standard',
      language: 'zh',
    })
  })

  it('threads an extra instruction through', async () => {
    const calls: Array<Parameters<ImageDescriber['describe']>[0]> = []
    const describe = recordingDescribe(calls, 'answer')
    await reversePromptImages({
      images: [{ data: PNG, mediaType: 'image/png' }, { data: PNG, mediaType: 'image/jpeg' }],
      detail: 'detailed',
      language: 'en',
      instruction: 'keep the pose',
    }, describe)
    expect(calls[0]).toMatchObject({ imageCount: 2, mediaTypes: ['image/png', 'image/jpeg'], instruction: 'keep the pose' })
  })

  it('rejects empty image lists up front', async () => {
    await expect(reversePromptImages({ images: [], detail: 'standard', language: 'zh' }, async () => ({ text: 'x' })))
      .rejects.toThrow(/at least one reference image/)
  })

  it('fails closed on a broken describe call', async () => {
    await expect(reversePromptImages({
      images: [{ data: PNG, mediaType: 'image/png' }],
      detail: 'standard',
      language: 'zh',
    }, async () => { throw new Error('model unavailable') }))
      .rejects.toThrow(/model unavailable/)
  })

  it('fails closed on an empty answer instead of returning junk', async () => {
    await expect(reversePromptImages({
      images: [{ data: PNG, mediaType: 'image/png' }],
      detail: 'standard',
      language: 'zh',
    }, async () => ({ text: '```\n   \n```' })))
      .rejects.toThrow(/empty answer/)
  })
})

describe('parseReversePromptRequest', () => {
  it('parses a valid body and defaults detail/language', () => {
    const parsed = parseReversePromptRequest({
      images: [{ data: PNG, mediaType: 'image/png' }],
    })
    expect(parsed.detail).toBe('standard')
    expect(parsed.language).toBe('zh')
    expect(parsed.images).toHaveLength(1)
    expect(parsed.instruction).toBeUndefined()
  })

  it('accepts explicit detail, language and instruction', () => {
    const parsed = parseReversePromptRequest({
      images: [{ data: PNG, mediaType: 'image/png' }],
      detail: 'detailed',
      language: 'en',
      instruction: '  keep it short  ',
    })
    expect(parsed.detail).toBe('detailed')
    expect(parsed.language).toBe('en')
    expect(parsed.instruction).toBe('keep it short')
  })

  it('rejects a request without images', () => {
    expect(() => parseReversePromptRequest({ images: [] })).toThrow(/at least one reference image/)
    expect(() => parseReversePromptRequest({})).toThrow(/at least one reference image/)
  })
})