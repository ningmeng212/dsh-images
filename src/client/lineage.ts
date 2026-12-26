/**
 * Structured image lineage helpers (pure logic).
 *
 * Gallery lineage is a tree of derivations: an edit result records the gallery
 * item it was made from (`parentId`), which source image within a multi-source
 * edit (`parentImageIndex`), and the thread shared by the whole chain
 * (`threadId`). These helpers derive and query that tree without touching the
 * store, so every branch is unit-testable.
 *
 * 参考实现：字段语义参考 dickpy/dsh-imagegen 的 history-store（parentId /
 * parentImageIndex / threadId 三名），代码为贴合本仓库 GalleryItem 的重实现。
 */

export interface LineageFields {
  parentId?: string | undefined
  parentImageIndex?: number | undefined
  threadId?: string | undefined
}

export interface LineageItem extends LineageFields {
  id: string
  /** Attachment id of the source this edit used, when derivable. */
  sourceAttachmentIds?: readonly string[] | undefined
}

/** The thread id a new derivation should carry: its parent's thread, else its parent's id, else its own id. */
export function threadFor(name: string, parent: LineageItem | undefined): string {
  return parent?.threadId ?? parent?.id ?? name
}

/**
 * Build the lineage fields for an edit result.
 *
 * - The parent is the gallery item whose attachment id appears in the edit's
 *   `sourceAttachmentIds` (the first match wins).
 * - `parentImageIndex` is the source position within that list.
 * - `threadId` continues the parent's thread, or becomes the result's own id
 *   for a parentless (or unknown-parent) generation.
 */
export function attachLineage(
  result: {
    id: string
    sourceAttachmentIds?: readonly string[] | undefined
  },
  all: readonly LineageItem[],
): LineageFields {
  const sourceIds = result.sourceAttachmentIds ?? []
  const sourceIndex = sourceIds.findIndex(sourceId => all.some(item => sameAttachment(item, sourceId)))
  if (sourceIndex < 0) {
    return { threadId: result.id }
  }
  const parentId = sourceIds[sourceIndex]!
  const parent = all.find(item => sameAttachment(item, parentId))
  if (parent === undefined) {
    return { threadId: result.id }
  }
  return {
    parentId: parent.id,
    parentImageIndex: sourceIndex,
    threadId: threadFor(result.id, parent),
  }
}

function sameAttachment(item: LineageItem, sourceId: string): boolean {
  return (item.sourceAttachmentIds ?? []).includes(sourceId) || item.id === sourceId
}

/** The derivation chain from `item` back to its oldest ancestor, oldest first. */
export function lineagePath(
  item: LineageItem,
  all: readonly LineageItem[],
): LineageItem[] {
  const path: LineageItem[] = []
  const seen = new Set<string>()
  let current: LineageItem | undefined = item
  while (current !== undefined && !seen.has(current.id)) {
    seen.add(current.id)
    path.unshift(current)
    current = current.parentId === undefined
      ? undefined
      : all.find(candidate => candidate.id === current!.parentId)
  }
  return path
}

/** Every item sharing the thread, oldest first; items without a thread group by themselves. */
export function threadOf(
  item: LineageItem,
  all: readonly LineageItem[],
): LineageItem[] {
  const threadId = item.threadId ?? item.id
  const matches = all.filter(candidate => candidate.threadId === threadId || (candidate.threadId === undefined && candidate.id === threadId))
  return sortOldestFirst(matches)
}

function sortOldestFirst(items: LineageItem[]): LineageItem[] {
  return [...items].sort((left, right) => {
    const leftPath = lineagePath(left, items)
    const rightPath = lineagePath(right, items)
    if (leftPath.length !== rightPath.length) return leftPath.length - rightPath.length
    return left.id.localeCompare(right.id)
  })
}

/** Whether `candidate` is any ancestor (or the item itself) of `item`. */
export function isAncestor(item: LineageItem, candidate: LineageItem, all: readonly LineageItem[]): boolean {
  return lineagePath(item, all).some(ancestor => ancestor.id === candidate.id)
}

/** Render a compact human label for a lineage edge. */
export function lineageEdgeLabel(source: LineageItem, target: LineageItem): string {
  const parentIndex = target.parentImageIndex
  return parentIndex === undefined || parentIndex === 0
    ? `${source.id} → ${target.id}`
    : `${source.id}[${parentIndex}] → ${target.id}`
}