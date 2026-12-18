import { afterEach, describe, expect, it, vi } from 'vitest'
import { POST } from './answer'

const request = (body: unknown, headers: Record<string, string> = {}) =>
  new Request('https://demo.example/api/answer', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', host: 'demo.example', ...headers },
    body: JSON.stringify(body),
  })

const valid = { question: 'What is recall at k?', passages: [{ source: 'a.txt', text: 'Recall at k measures retrieval.' }] }

afterEach(() => {
  vi.unstubAllEnvs()
  vi.unstubAllGlobals()
})

describe('api/answer', () => {
  it('answers 503 when no key is set', async () => {
    vi.stubEnv('GROQ_API_KEY', '')
    vi.stubEnv('OPENAI_API_KEY', '')
    vi.stubEnv('LLM_API_KEY', '')
    expect((await POST(request(valid))).status).toBe(503)
  })

  it('rejects bad input and other sites', async () => {
    vi.stubEnv('OPENAI_API_KEY', 'sk-test')
    expect((await POST(request({ question: 'hi', passages: [] }))).status).toBe(400)
    expect((await POST(request({ ...valid, passages: Array(9).fill(valid.passages[0]) }))).status).toBe(400)
    expect((await POST(request(valid, { origin: 'https://evil.example' }))).status).toBe(403)
  })

  it('sends numbered passages to the model and returns its JSON', async () => {
    vi.stubEnv('OPENAI_API_KEY', 'sk-test')
    vi.stubEnv('LLM_MODEL', 'gpt-test')
    const fetchMock = vi.fn(async () =>
      new Response(JSON.stringify({ choices: [{ message: { content: '{"answerable":true,"summary":"s","statements":[]}' } }] })),
    )
    vi.stubGlobal('fetch', fetchMock)

    const response = await POST(request(valid, { origin: 'https://demo.example' }))
    expect(response.status).toBe(200)
    expect(await response.json()).toEqual({ model: 'gpt-test', reply: { answerable: true, summary: 's', statements: [] } })

    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit]
    expect(url).toBe('https://api.openai.com/v1/chat/completions')
    expect((init.headers as Record<string, string>).Authorization).toBe('Bearer sk-test')
    const sent = JSON.parse(String(init.body))
    expect(sent.model).toBe('gpt-test')
    expect(sent.messages[1].content).toContain('[1] (source: a.txt)\nRecall at k measures retrieval.')
  })

  it('uses Groq when GROQ_API_KEY is set', async () => {
    vi.stubEnv('OPENAI_API_KEY', 'sk-test')
    vi.stubEnv('GROQ_API_KEY', 'gsk-test')
    vi.stubEnv('LLM_MODEL', '')
    const fetchMock = vi.fn(async () =>
      new Response(JSON.stringify({ choices: [{ message: { content: '{"summary":"s","statements":[]}' } }] })),
    )
    vi.stubGlobal('fetch', fetchMock)
    const body = await (await POST(request(valid))).json()
    expect(body.model).toBe('llama-3.3-70b-versatile')
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit]
    expect(url).toBe('https://api.groq.com/openai/v1/chat/completions')
    expect((init.headers as Record<string, string>).Authorization).toBe('Bearer gsk-test')
  })

  it('moves to the next Groq model when one is not found', async () => {
    vi.stubEnv('GROQ_API_KEY', 'gsk-test')
    vi.stubEnv('LLM_MODEL', '')
    const fetchMock = vi.fn(async (_url: string, init: RequestInit) => {
      const { model } = JSON.parse(String(init.body))
      if (model === 'llama-3.3-70b-versatile') {
        return new Response(JSON.stringify({ error: { code: 'model_not_found' } }), { status: 404 })
      }
      return new Response(JSON.stringify({ choices: [{ message: { content: '{"summary":"s","statements":[]}' } }] }))
    })
    vi.stubGlobal('fetch', fetchMock)
    const body = await (await POST(request(valid))).json()
    expect(body.model).toBe('openai/gpt-oss-120b')
    const sent = JSON.parse(String((fetchMock.mock.calls[1] as unknown as [string, RequestInit])[1].body))
    expect(sent.reasoning_effort).toBe('low')
    expect(sent.max_tokens).toBe(3000)
  })

  it('answers 502 when the model fails or replies with non-JSON', async () => {
    vi.stubEnv('OPENAI_API_KEY', 'sk-test')
    vi.stubGlobal('fetch', vi.fn(async () => new Response('nope', { status: 500 })))
    expect((await POST(request(valid))).status).toBe(502)
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ choices: [{ message: { content: 'hello' } }] }))))
    expect((await POST(request(valid))).status).toBe(502)
  })
})
