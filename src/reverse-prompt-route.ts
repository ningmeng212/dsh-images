/**
 * Same-origin HTTP route for prompt reverse-engineering.
 *
 * The browser sends reference images (bytes + media type) plus detail/language
 * options; the route forwards them to the injected describer and returns the
 * cleaned prompt. Credentials stay in the host; the route only sees image bytes
 * and options, mirroring `serveStudio`'s credential-free pattern.
 */
import type { IncomingMessage, ServerResponse } from 'node:http'
import {
  REVERSE_PROMPT_MAX_BODY_BYTES,
  parseReversePromptRequest,
  reversePromptImages,
  type ImageDescriber,
} from './reverse-prompt.js'
import { json, jsonError, readBody, sameOrigin } from './studio-route.js'

export interface ReversePromptRouteDeps {
  /** The injected model describer; undefined means the feature is disabled. */
  describe?: ImageDescriber['describe']
  maxBodyBytes?: number
}

/** Serve a reverse-prompt request; always 403 on cross-origin callers. */
export async function serveReversePrompt(
  req: IncomingMessage,
  res: ServerResponse,
  deps: ReversePromptRouteDeps,
): Promise<void> {
  if (!sameOrigin(req)) return jsonError(res, 403, 'origin-rejected')
  if (req.method !== 'POST') return jsonError(res, 405, 'method-not-allowed')
  if (!(req.headers['content-type'] ?? '').toLowerCase().startsWith('application/json')) {
    return jsonError(res, 415, 'json-required')
  }
  if (deps.describe === undefined) return jsonError(res, 503, 'reverse-prompt-unavailable')

  const maxBodyBytes = deps.maxBodyBytes ?? REVERSE_PROMPT_MAX_BODY_BYTES
  try {
    let input: unknown
    try {
      input = JSON.parse(await readBody(req, maxBodyBytes))
    } catch (error) {
      return jsonError(res, 400, error instanceof Error && error.message.trim().length > 0 ? error.message : 'invalid-request')
    }
    let parsed
    try {
      parsed = parseReversePromptRequest(input)
    } catch (error) {
      return jsonError(res, 400, error instanceof Error && error.message.trim().length > 0 ? error.message : 'invalid-request')
    }
    const totalBytes = parsed.images.reduce((sum, image) => sum + image.data.byteLength, 0)
    if (totalBytes > 8 * 1024 * 1024) {
      return jsonError(res, 413, 'reference images too large; compress before reverse prompting')
    }
    const result = await reversePromptImages(parsed, deps.describe)
    return json(res, 200, result)
  } catch (error) {
    // A broken model answer must fail loudly instead of returning junk.
    return jsonError(res, 500, error instanceof Error && error.message.trim().length > 0 ? error.message : 'reverse-prompt-failed')
  }
}