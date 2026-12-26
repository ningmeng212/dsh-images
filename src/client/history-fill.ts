/**
 * History parameter backfill: turn a persisted gallery item back into the
 * defaults for a new edit/generation request.
 *
 * The conversation-level regenerate path already remembers ratio/quality for a
 * fresh prompt (`conversationRegenerateRequest`). This module fills the
 * gallery-level hole: when a user continues editing or regenerates from the
 * gallery, the item's stored model, ratio, size, quality and prompt become the
 * request defaults, so the new call starts where the old one left off instead
 * of guessing.
 *
 * 参考实现：重实现（思路参考 dickpy/dsh-imagegen 的历史参数回填），贴合本
 * 仓库 GalleryItem 与 StudioGenerateRequest 类型。
 */

import type { GalleryItem } from './gallery-store.js'
import type { StudioGenerateRequest } from '../shared.js'

export interface EditDefaults {
  prompt: string
  model?: string | undefined
  ratio?: string | undefined
  quality?: string | undefined
  resolution?: string | undefined
  generationQuality?: string | undefined
}

/** Construct edit defaults from a gallery item; unknown/empty fields stay undefined. */
export function fillEditDefaults(item: Pick<GalleryItem, 'prompt' | 'model' | 'aspectRatio' | 'generationQuality' | 'watermark' | 'output'>): EditDefaults {
  return {
    prompt: item.prompt,
    ...(item.model && item.model.length > 0 ? { model: item.model } : {}),
    ...(item.aspectRatio && item.aspectRatio.length > 0 ? { ratio: item.aspectRatio } : {}),
    ...(item.generationQuality && item.generationQuality.length > 0 ? { generationQuality: item.generationQuality } : {}),
  }
}

/**
 * Merge edit defaults into a studio request. Explicit request fields win over
 * the remembered defaults; only missing request fields are backfilled.
 *
 * Built field-by-field (not a spread) so `exactOptionalPropertyTypes` stays
 * satisfied: an explicit `request.resolution` is a real string, while an
 * absent field is omitted rather than `undefined`.
 */
export function backfillStudioRequest(
  request: StudioGenerateRequest,
  defaults: EditDefaults,
): StudioGenerateRequest {
  // StudioGenerateRequest.model/ratio/quality are required; request wins,
  // remembered defaults fill in, and an empty string is the last resort so the
  // result always satisfies the interface shape.
  const model = request.model !== undefined && request.model.length > 0
    ? request.model
    : defaults.model ?? ''
  const ratio = request.ratio !== undefined && request.ratio.length > 0
    ? request.ratio
    : defaults.ratio ?? ''
  const quality = request.quality !== undefined && request.quality.length > 0
    ? request.quality
    : defaults.quality ?? ''
  return {
    mode: request.mode,
    provider: request.provider,
    ...(request.channel === undefined ? {} : { channel: request.channel }),
    model,
    ratio,
    quality,
    ...(request.resolution === undefined && defaults.resolution !== undefined ? { resolution: defaults.resolution } : request.resolution === undefined ? {} : { resolution: request.resolution }),
    ...(request.generationQuality === undefined && defaults.generationQuality !== undefined ? { generationQuality: defaults.generationQuality } : request.generationQuality === undefined ? {} : { generationQuality: request.generationQuality }),
    ...(request.watermark === undefined ? {} : { watermark: request.watermark }),
    ...(request.output === undefined ? {} : { output: request.output }),
    ...(request.reference === undefined ? {} : { reference: request.reference }),
    ...(request.references === undefined ? {} : { references: request.references }),
    ...(request.count === undefined ? {} : { count: request.count }),
    ...(request.workspaceRoot === undefined ? {} : { workspaceRoot: request.workspaceRoot }),
    // The remembered prompt is the starting point; a caller-provided prompt
    // (e.g. user typed something new) wins.
    prompt: request.prompt.trim().length > 0 ? request.prompt : defaults.prompt,
  }
}

/** Whether the item looks like it can feed an edit (has a prompt the model can start from). */
export function isEditableItem(item: Pick<GalleryItem, 'provider' | 'model'>): boolean {
  return item.provider !== 'import' && item.model.length > 0
}