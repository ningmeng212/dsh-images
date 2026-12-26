/**
 * Continue-edit entry model (client layer 3).
 *
 * "Continue editing" starts from a gallery item: the item's stored prompt and
 * parameters become the new edit's defaults (via history-fill), the item's
 * bytes become the reference image, and lineage is carried forward so the new
 * result stays in the same thread.
 *
 * This module stays pure and browsable: it turns a gallery item + blob into a
 * ready-to-apply studio state without touching React or the store. The
 * 参考实现 of the entry point is a re-implementation on top of the baseline's
 * existing `initialPrompt`/`initialReference` studio seam; only the button
 * placement in gallery-view is UI work.
 */

import { fillEditDefaults, isEditableItem, type EditDefaults } from './history-fill.js'
import type { GalleryItem } from './gallery-store.js'

export interface ContinueEditOutcome {
  /** False when the item cannot feed an edit (import or missing model). */
  ok: boolean
  reason?: 'not-editable' | 'blob-failed' | undefined
  prompt: string
  /** Backfilled edit defaults (model/ratio/quality…). */
  defaults: EditDefaults | undefined
  /** The reference image as a File, ready for the studio reference input. */
  file?: File | undefined
  /** Lineage carried forward so the new result stays in the same thread. */
  parentId?: string | undefined
  parentImageIndex?: number | undefined
  threadId?: string | undefined
}

export interface ContinueEditInput {
  item: GalleryItem
  /** Bytes of the item (vault original or normalized attachment). */
  blob: Blob
  /** Optional override; falls back to the item's stored prompt. */
  prompt?: string | undefined
}

/**
 * Build the studio state for continuing an edit from a gallery item.
 *
 * The blob must be resolved by the caller (gallery originals prefer the vault
 * copy; see fetchGalleryItemBlob). The returned `file` is named from the item
 * so studio previews and the subsequent generation carry a readable name.
 */
export function continueEditOutcome(input: ContinueEditInput): ContinueEditOutcome {
  const { item, blob } = input
  if (!isEditableItem(item)) {
    return { ok: false, reason: 'not-editable', prompt: '', defaults: undefined }
  }
  const extension = extensionOf(blob.type)
  if (extension === undefined) {
    return { ok: false, reason: 'blob-failed', prompt: '', defaults: undefined }
  }
  const name = `${safeName(item.id)}.${extension}`
  const file = new File([blob], name, { type: blob.type })
  const prompt = (input.prompt ?? item.prompt).trim()
  return {
    ok: true,
    prompt,
    defaults: fillEditDefaults(item),
    file,
    ...(item.parentId === undefined ? {} : { parentId: item.parentId }),
    ...(item.parentImageIndex === undefined ? {} : { parentImageIndex: item.parentImageIndex }),
    ...(item.threadId === undefined ? {} : { threadId: item.threadId }),
  }
}

function extensionOf(mediaType: string): string | undefined {
  switch (mediaType) {
    case 'image/png': return 'png'
    case 'image/jpeg': return 'jpg'
    case 'image/webp': return 'webp'
    case 'image/gif': return 'gif'
    default: return undefined
  }
}

function safeName(id: string): string {
  const cleaned = id.replace(/[^A-Za-z0-9_-]/g, '_').slice(0, 80)
  return cleaned.length > 0 ? cleaned : 'image'
}