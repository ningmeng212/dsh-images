/**
 * Prompt reverse-engineering: turn one or more reference images into a
 * generation prompt (text-to-image → image-to-prompt).
 *
 * This is the pure-logic layer of the feature:
 * - `describeImages` runs the model call through an injected descriptor (the
 *   profile's chat channel), mirroring how `test-route.ts` injects provider
 *   probes. The host keeps model/credentials out of this module.
 * - Contract is locked by tests: detail level and output language reach the
 *   model; the answer is trimmed, de-fenced and validated; a broken answer
 *   fails instead of returning junk (fail-closed).
 *
 * 参考实现：本模块为重实现（思路参考 dickpy/dsh-imagegen 的 reversePrompt 契约，
 * 未复制其代码）。输出只在用户显式触发时产生，且不隐式调用模型。
 */

/** How detailed the reverse-engineered prompt should be. */
export type ReversePromptDetail = 'brief' | 'standard' | 'detailed'

/** Output language for the reverse-engineered prompt. */
export type ReversePromptLanguage = 'zh' | 'en'

/** One reference image: bytes plus a media type for the model. */
export interface ReversePromptImage {
  data: Uint8Array
  mediaType: string
}

export interface ReversePromptRequest {
  images: ReversePromptImage[]
  /** Lightweight description (brief) vs full generation prompt (detailed). */
  detail: ReversePromptDetail
  /** Output prompt language. */
  language: ReversePromptLanguage
  /** Extra instruction appended to the request (style focus, keep hints). */
  instruction?: string
}

export interface ReversePromptResult {
  prompt: string
  detail: ReversePromptDetail
  language: ReversePromptLanguage
}

/** Injected model descriptor; the host supplies the real channel. */
export interface ImageDescriber {
  describe(input: {
    imageCount: number
    mediaTypes: readonly string[]
    detail: ReversePromptDetail
    language: ReversePromptLanguage
    instruction?: string
  }): Promise<{ text: string }>
}

const DETAIL_LABEL: Record<ReversePromptDetail, string> = {
  brief: 'a brief description',
  standard: 'a standard image-generation prompt',
  detailed: 'a detailed, highly specific image-generation prompt',
}

const LANGUAGE_HINT: Record<ReversePromptLanguage, string> = {
  zh: 'Write the prompt in Simplified Chinese.',
  en: 'Write the prompt in English.',
}

/** Build the model-facing instruction from a normalized request. */
export function describeInstruction(input: {
  imageCount: number
  detail: ReversePromptDetail
  language: ReversePromptLanguage
  instruction?: string
}): string {
  const detail = DETAIL_LABEL[input.detail] ?? DETAIL_LABEL.standard
  const count = input.imageCount === 1 ? 'one image' : `${input.imageCount} images`
  const extra = input.instruction === undefined || input.instruction.trim().length === 0
    ? ''
    : `\nExtra requirement: ${input.instruction.trim()}`
  return [
    `Look at the attached ${count} and write ${detail} that could reproduce it.`,
    `Focus on subject, composition, lighting, colors, style and medium.`,
    `Answer with the prompt only, in one paragraph, no markdown code fences, no numbering.`,
    LANGUAGE_HINT[input.language] ?? LANGUAGE_HINT.en,
    extra,
  ].filter(line => line.trim().length > 0).join('\n')
}

/** Remove markdown fences and surrounding whitespace from a model answer. */
export function cleanReversePrompt(answer: string): string {
  const withoutFences = answer
    .trim()
    .replace(/^```[a-zA-Z0-9_-]*\s*/u, '')
    .replace(/\s*```$/u, '')
    .trim()
  // Collapse blank lines to a single space; keep single line breaks.
  return withoutFences.replace(/\n{2,}/gu, '\n')
}

/**
 * Run the reverse-prompt pipeline.
 *
 * Throws when the descriptor fails or returns an empty answer (fail-closed);
 * never fabricates a prompt on a broken model call.
 */
export async function reversePromptImages(
  request: ReversePromptRequest,
  describe: ImageDescriber['describe'],
): Promise<ReversePromptResult> {
  if (request.images.length === 0) throw new Error('reverse prompt requires at least one reference image')
  const detail = request.detail
  const language = request.language
  const instruction = request.instruction
  const outcome = await describe({
    imageCount: request.images.length,
    mediaTypes: request.images.map(image => image.mediaType),
    detail,
    language,
    ...(instruction === undefined ? {} : { instruction }),
  })
  const prompt = cleanReversePrompt(outcome.text)
  if (prompt.length === 0) throw new Error('reverse prompt returned an empty answer')
  return { prompt, detail, language }
}

/** Parse a request body into a validated ReversePromptRequest. */
export function parseReversePromptRequest(value: unknown): ReversePromptRequest {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new Error('invalid reverse-prompt request')
  }
  const record = value as Record<string, unknown>
  const images = Array.isArray(record.images) ? record.images : []
  if (images.length === 0) throw new Error('reverse prompt requires at least one reference image')
  const parsedImages = images.map(parseReversePromptImage)
  const detail = parseDetail(record.detail)
  const language = parseLanguage(record.language)
  const instruction = typeof record.instruction === 'string' && record.instruction.trim().length > 0
    ? record.instruction.trim()
    : undefined
  return { images: parsedImages, detail, language, ...(instruction === undefined ? {} : { instruction }) }
}

function parseReversePromptImage(value: unknown): ReversePromptImage {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) throw new Error('invalid reference image')
  const record = value as Record<string, unknown>
  const data = record.data
  const mediaType = record.mediaType
  if (typeof mediaType !== 'string' || !/^image\//u.test(mediaType)) throw new Error('reference image has no media type')
  // Bytes arrive as a base64 string over HTTP; accept a Uint8Array too for
  // in-process callers.
  const bytes = typeof data === 'string'
    ? base64ToBytes(data)
    : data instanceof Uint8Array
      ? data
      : undefined
  if (bytes === undefined || bytes.byteLength === 0) throw new Error('reference image has no bytes')
  return { data: bytes, mediaType }
}

function base64ToBytes(value: string): Uint8Array | undefined {
  try {
    const buffer = Buffer.from(value, 'base64')
    if (buffer.length === 0 && value.trim().length > 0) return undefined
    return new Uint8Array(buffer)
  } catch {
    return undefined
  }
}

function parseDetail(value: unknown): ReversePromptDetail {
  return value === 'brief' || value === 'standard' || value === 'detailed' ? value : 'standard'
}

function parseLanguage(value: unknown): ReversePromptLanguage {
  return value === 'zh' || value === 'en' ? value : 'zh'
}

/** Maximum request body bytes for the reverse-prompt route. */
export const REVERSE_PROMPT_MAX_BODY_BYTES = 32 * 1024 * 1024

/** Cap the total reference bytes a single reverse-prompt request may carry. */
export const REVERSE_PROMPT_MAX_IMAGE_BYTES = 8 * 1024 * 1024