/**
 * Unit tests for structured image lineage (pure logic).
 *
 * Locks the derivation rules: parent lookup by source attachment id, index
 * within a multi-source edit, thread continuation, ancestor/thread queries and
 * edge labels.
 */
import { describe, expect, it } from 'vitest'
import {
  attachLineage,
  isAncestor,
  lineageEdgeLabel,
  lineagePath,
  threadFor,
  threadOf,
  type LineageItem,
} from '../src/client/lineage.js'

function item(id: string, overrides: Partial<LineageItem> = {}): LineageItem {
  return { id, ...overrides }
}

describe('attachLineage', () => {
  it('derives parent and thread from the source attachment id', () => {
    const parent = item('gallery-parent', { sourceAttachmentIds: ['att-parent'] })
    const result = attachLineage({ id: 'gallery-child', sourceAttachmentIds: ['att-parent'] }, [parent])
    expect(result).toEqual({ parentId: 'gallery-parent', parentImageIndex: 0, threadId: 'gallery-parent' })
  })

  it('keeps the parent index when the source is not the first one', () => {
    const parent = item('gallery-parent', { sourceAttachmentIds: ['att-a', 'att-b'] })
    const result = attachLineage({ id: 'gallery-child', sourceAttachmentIds: ['att-x', 'att-b'] }, [parent])
    expect(result).toEqual({ parentId: 'gallery-parent', parentImageIndex: 1, threadId: 'gallery-parent' })
  })

  it('starts a new thread when no parent matches', () => {
    const result = attachLineage({ id: 'orphan', sourceAttachmentIds: ['att-unknown'] }, [])
    expect(result).toEqual({ threadId: 'orphan' })
  })

  it('continues the parent thread when the parent already has one', () => {
    const parent = item('att-parent', { sourceAttachmentIds: ['att-grandparent'] })
    const child = attachLineage({ id: 'att-child', sourceAttachmentIds: ['att-parent'] }, [parent])
    expect(child.threadId).toBe('att-parent')

    // ids double as attachment ids for plain (non-GIF) gallery items, so the
    // grandchild referencing att-child must resolve to the child item.
    const grandchild = attachLineage({ id: 'att-grandchild', sourceAttachmentIds: ['att-child'] }, [
      parent,
      item('att-child', { sourceAttachmentIds: ['att-parent'], threadId: 'att-parent' }),
    ])
    expect(grandchild).toEqual({ parentId: 'att-child', parentImageIndex: 0, threadId: 'att-parent' })
  })
})

describe('threadFor', () => {
  it('uses the parent thread, otherwise its own id', () => {
    expect(threadFor('new', item('parent', { threadId: 't' }))).toBe('t')
    expect(threadFor('new', undefined)).toBe('new')
  })
})

describe('lineagePath', () => {
  it('returns oldest-first derivation chain', () => {
    const root = item('root', { sourceAttachmentIds: [] })
    const mid = item('mid', { parentId: 'root', threadId: 'root' })
    const leaf = item('leaf', { parentId: 'mid', threadId: 'root' })
    const path = lineagePath(leaf, [root, mid, leaf])
    expect(path.map(entry => entry.id)).toEqual(['root', 'mid', 'leaf'])
  })

  it('tolerates a broken parent pointer without infinite loops', () => {
    const b = item('b', { parentId: 'missing' })
    const path = lineagePath(b, [b])
    expect(path.map(entry => entry.id)).toEqual(['b'])
  })
})

describe('threadOf', () => {
  it('collects every item sharing the thread, oldest first', () => {
    const root = item('root', { threadId: 't1' })
    const child = item('child', { parentId: 'root', threadId: 't1' })
    const unrelated = item('other', { threadId: 't9' })
    const items = [child, root, unrelated]
    const thread = threadOf(child, items)
    expect(thread.map(entry => entry.id)).toEqual(['root', 'child'])
  })
})

describe('isAncestor', () => {
  it('reports true for direct and transitive ancestors', () => {
    const root = item('root')
    const mid = item('mid', { parentId: 'root' })
    const leaf = item('leaf', { parentId: 'mid' })
    const all = [root, mid, leaf]
    expect(isAncestor(leaf, root, all)).toBe(true)
    expect(isAncestor(leaf, mid, all)).toBe(true)
    expect(isAncestor(leaf, leaf, all)).toBe(true)
    expect(isAncestor(mid, leaf, all)).toBe(false)
  })
})

describe('lineageEdgeLabel', () => {
  it('labels a direct and an indexed derivation', () => {
    expect(lineageEdgeLabel(item('a'), item('b'))).toBe('a → b')
    expect(lineageEdgeLabel(item('a'), item('b', { parentImageIndex: 2 }))).toBe('a[2] → b')
  })
})