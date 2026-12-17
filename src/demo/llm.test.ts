import { describe, expect, it, vi } from 'vitest'
import { createDemoApi } from './engine'
import { sampleTexts } from './samples'

const QUESTION = 'Why can an inner-product index be used for cosine similarity?'

function endpoint(respond: (body: { question: string; passages: { source: string; text: string }[] }) => Response) {
  return vi.fn(async (_url: RequestInfo | URL, init?: RequestInit) => respond(JSON.parse(String(init?.body))))
}

const ok = (body: unknown) => new Response(JSON.stringify(body), { status: 200 })

describe('demo answers from a language model', () => {
  it('shows the model summary and only the quotes found in the passages', async () => {
    const fetchFn = endpoint(({ passages }) => {
      const quote = passages[0].text.split('. ')[0]
      return ok({
        model: 'gpt-test',
        reply: {
          answerable: true,
          summary: 'Normalized vectors make inner product equal cosine.',
          statements: [
            { claim: 'from passage 1', passage: 1, quote },
            { claim: 'invented', passage: 1, quote: 'This sentence appears in no document at all.' },
          ],
        },
      })
    })
    const api = createDemoApi(sampleTexts, { llmEndpoint: '/api/answer', fetchFn })
    const result = await api.query(QUESTION, 4)

    expect(fetchFn).toHaveBeenCalledOnce()
    const sent = JSON.parse(String(fetchFn.mock.calls[0][1]?.body))
    expect(sent.question).toBe(QUESTION)
    expect(sent.passages).toHaveLength(4)

    expect(result.answer.generator).toBe('llm (gpt-test)')
    expect(result.answer.summary).toBe('Normalized vectors make inner product equal cosine.')
    expect(result.answer.unsupported_claims).toEqual(['invented'])
    expect(result.answer.citations).toHaveLength(1)
    const citation = result.answer.citations[0]
    expect(citation.found).toBe(true)
    const chunk = result.retrieved.find((r) => r.rank === citation.rank)!
    expect(chunk.text!.slice(citation.start!, citation.end!)).toBe(citation.statement)
    expect(result.answerable).toBe(true)
  })

  it('is not answerable when no quote is found', async () => {
    const fetchFn = endpoint(() =>
      ok({ model: 'm', reply: { answerable: true, summary: 'x', statements: [{ claim: 'c', passage: 1, quote: 'not in the text at all' }] } }),
    )
    const result = await createDemoApi(sampleTexts, { llmEndpoint: '/api/answer', fetchFn }).query(QUESTION, 4)
    expect(result.answerable).toBe(false)
    expect(result.answer.summary).toMatch(/not shown/)
  })

  it('keeps the extractive answer and stops asking when no model is configured', async () => {
    const fetchFn = endpoint(() => new Response('{}', { status: 503 }))
    const api = createDemoApi(sampleTexts, { llmEndpoint: '/api/answer', fetchFn })
    const first = await api.query(QUESTION, 4)
    await api.query(QUESTION, 4)
    expect(first.answer.generator).toBe('extractive')
    expect(first.answer.citations.length).toBeGreaterThan(0)
    expect(fetchFn).toHaveBeenCalledOnce()
  })

  it('falls back and says so when the model call fails', async () => {
    const fetchFn = endpoint(() => new Response('{}', { status: 502 }))
    const result = await createDemoApi(sampleTexts, { llmEndpoint: '/api/answer', fetchFn }).query(QUESTION, 4)
    expect(result.answer.generator).toBe('extractive (LLM unavailable)')
    expect(result.answerable).toBe(true)
  })

  it('does not call anything without an endpoint', async () => {
    const fetchFn = vi.fn()
    await createDemoApi(sampleTexts, { fetchFn }).query(QUESTION, 4)
    expect(fetchFn).not.toHaveBeenCalled()
  })
})
