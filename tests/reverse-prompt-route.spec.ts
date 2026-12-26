/**
 * HTTP-level tests for the reverse-prompt route: same-origin gate, method and
 * content-type checks, wire-through of the describer, body limits, and the
 * fail-closed behavior when the describer is missing or broken.
 */
import { afterEach, describe, expect, it } from 'vitest'
import { createServer, type AddressInfo, type Server } from 'node:http'
import { serveReversePrompt } from '../src/reverse-prompt-route.js'
import { describeInstruction } from '../src/reverse-prompt.js'

const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])

function startServer(deps: Parameters<typeof serveReversePrompt>[2]): Promise<{ url: string; close: () => Promise<void> }> {
  return new Promise((resolve, reject) => {
    const server: Server = createServer((req, res) => {
      void serveReversePrompt(req, res, deps).catch(() => { res.statusCode = 500; res.end() })
    })
    server.on('error', reject)
    server.listen(0, '127.0.0.1', () => {
      const address = server.address() as AddressInfo
      resolve({
        url: `http://127.0.0.1:${address.port}`,
        close: () => new Promise<void>(done => server.close(() => done())),
      })
    })
  })
}

const running: Array<{ close: () => Promise<void> }> = []
async function withServer(deps: Parameters<typeof serveReversePrompt>[2]) {
  const instance = await startServer(deps)
  running.push(instance)
  return instance
}

afterEach(async () => {
  while (running.length > 0) {
    const instance = running.pop()!
    await instance.close()
  }
})

/** JSON body for the route; image bytes travel as a base64 string. */
function reverseBody(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    images: [{ data: Buffer.from(PNG).toString('base64'), mediaType: 'image/png' }],
    detail: 'standard',
    language: 'zh',
    ...overrides,
  }
}

describe('serveReversePrompt', () => {
  it('POST with a working describer returns the cleaned prompt', async () => {
    const { url } = await withServer({
      describe: async input => {
        const instruction = describeInstruction({ ...input, imageCount: 1 })
        return { text: '```\n' + 'based on: ' + instruction + '\n```' }
      },
    })
    const response = await fetch(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json', origin: `http://${new URL(url).host}` },
      body: JSON.stringify(reverseBody()),
    })
    expect(response.status).toBe(200)
    const payload = await response.json() as { prompt: string }
    expect(payload.prompt).toContain('based on:')
    expect(payload.prompt).not.toContain('```')
  })

  it('rejects cross-origin callers', async () => {
    const { url } = await withServer({
      describe: async () => ({ text: 'x' }),
    })
    const response = await fetch(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json', origin: 'https://evil.example' },
      body: JSON.stringify(reverseBody()),
    })
    expect(response.status).toBe(403)
  })

  it('rejects non-POST methods', async () => {
    const { url } = await withServer({ describe: async () => ({ text: 'x' }) })
    const response = await fetch(url, { method: 'GET' })
    expect(response.status).toBe(405)
  })

  it('rejects non-JSON content types', async () => {
    const { url } = await withServer({ describe: async () => ({ text: 'x' }) })
    const response = await fetch(url, {
      method: 'POST',
      headers: { 'content-type': 'text/plain', origin: `http://${new URL(url).host}` },
      body: 'hello',
    })
    expect(response.status).toBe(415)
  })

  it('answers 503 when no describer is wired (fail-closed before rollout)', async () => {
    const { url } = await withServer({})
    const response = await fetch(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json', origin: `http://${new URL(url).host}` },
      body: JSON.stringify(reverseBody()),
    })
    expect(response.status).toBe(503)
    const payload = await response.json() as { error: string }
    expect(payload.error).toBe('reverse-prompt-unavailable')
  })

  it('answers 400 for an invalid body', async () => {
    const { url } = await withServer({ describe: async () => ({ text: 'x' }) })
    const response = await fetch(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json', origin: `http://${new URL(url).host}` },
      body: JSON.stringify({ images: [] }),
    })
    expect(response.status).toBe(400)
  })

  it('answers 500 when the describer breaks (fail-closed, no junk)', async () => {
    const { url } = await withServer({
      describe: async () => { throw new Error('model unavailable') },
    })
    const response = await fetch(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json', origin: `http://${new URL(url).host}` },
      body: JSON.stringify(reverseBody()),
    })
    expect(response.status).toBe(500)
    const payload = await response.json() as { error: string }
    expect(payload.error).toContain('model unavailable')
  })
})