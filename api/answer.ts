/**
 * Vercel function: asks a language model to answer from the passages the demo
 * retrieved. The API key stays on the server (set OPENAI_API_KEY in the Vercel
 * project). The browser checks every quote in the reply before showing it.
 *
 * Without a key it answers 503, and the demo keeps its extractive answers.
 */

const SYSTEM_PROMPT = `You answer questions using only the numbered passages you are given.

Reply with one JSON object and nothing else:
{
  "answerable": true or false,
  "summary": "2-3 sentence answer in your own words",
  "statements": [
    {"claim": "one fact the answer relies on", "passage": 1, "quote": "sentence copied exactly from that passage"}
  ]
}

Rules:
- Every claim needs a quote copied character for character from the passage number you give.
- Use at most 4 statements. Do not use knowledge from outside the passages.
- If the passages do not answer the question, set "answerable" to false, explain that in
  "summary", and return an empty "statements" list.`

const MAX_PASSAGES = 8
const MAX_PASSAGE_CHARS = 3000
const MAX_QUESTION_CHARS = 1000

interface Passage {
  source: string
  text: string
}

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
  })
}

function readBody(body: unknown): { question: string; passages: Passage[] } | null {
  if (!body || typeof body !== 'object') return null
  const { question, passages } = body as Record<string, unknown>
  if (typeof question !== 'string' || question.trim().length < 3 || question.length > MAX_QUESTION_CHARS) return null
  if (!Array.isArray(passages) || passages.length < 1 || passages.length > MAX_PASSAGES) return null
  const clean: Passage[] = []
  for (const p of passages) {
    if (!p || typeof p !== 'object') return null
    const { source, text } = p as Record<string, unknown>
    if (typeof source !== 'string' || typeof text !== 'string') return null
    if (!text.trim() || text.length > MAX_PASSAGE_CHARS || source.length > 200) return null
    clean.push({ source, text })
  }
  return { question: question.trim(), passages: clean }
}

export function buildMessages(question: string, passages: Passage[]) {
  const numbered = passages.map((p, i) => `[${i + 1}] (source: ${p.source})\n${p.text}`).join('\n\n')
  return [
    { role: 'system', content: SYSTEM_PROMPT },
    { role: 'user', content: `Passages:\n\n${numbered}\n\nQuestion: ${question}` },
  ]
}

/** Groq (free tier, open models) when GROQ_API_KEY is set, otherwise OpenAI or LLM_BASE_URL. */
// Tried in order on Groq; a model the account can't use (404) moves on to the next.
const GROQ_MODELS = ['llama-3.3-70b-versatile', 'openai/gpt-oss-120b', 'openai/gpt-oss-20b', 'llama-3.1-8b-instant']

function modelSettings(): { apiKey: string | undefined; baseUrl: string; models: string[] } {
  if (process.env.GROQ_API_KEY) {
    return {
      apiKey: process.env.GROQ_API_KEY,
      baseUrl: 'https://api.groq.com/openai/v1',
      models: process.env.LLM_MODEL ? [process.env.LLM_MODEL] : GROQ_MODELS,
    }
  }
  return {
    apiKey: process.env.LLM_API_KEY || process.env.OPENAI_API_KEY,
    baseUrl: (process.env.LLM_BASE_URL || 'https://api.openai.com/v1').replace(/\/+$/, ''),
    models: [process.env.LLM_MODEL || 'gpt-4.1-mini'],
  }
}

// The first model that worked, reused while this server instance is warm.
let workingModel: string | null = null

function requestBody(model: string, messages: ReturnType<typeof buildMessages>) {
  const reasoning = model.startsWith('openai/gpt-oss')
  return {
    model,
    messages,
    temperature: 0,
    // Reasoning models spend tokens thinking before they answer.
    max_tokens: reasoning ? 3000 : 700,
    ...(reasoning ? { reasoning_effort: 'low' } : {}),
    response_format: { type: 'json_object' },
  }
}

function errorCode(detail: string): string | undefined {
  try {
    return (JSON.parse(detail) as { error?: { code?: string } }).error?.code ?? undefined
  } catch {
    return undefined
  }
}

export async function POST(request: Request): Promise<Response> {
  const { apiKey, baseUrl, models } = modelSettings()
  if (!apiKey) return json({ error: 'The language model is not configured.' }, 503)

  // Only this site's own pages may call it from a browser.
  const origin = request.headers.get('origin')
  if (origin && new URL(origin).host !== request.headers.get('host')) {
    return json({ error: 'Cross-site requests are not allowed.' }, 403)
  }

  let input: { question: string; passages: Passage[] } | null = null
  try {
    input = readBody(await request.json())
  } catch {
    input = null
  }
  if (!input) return json({ error: 'Send a question and 1 to 8 passages.' }, 400)

  const messages = buildMessages(input.question, input.passages)
  const candidates = workingModel && models.includes(workingModel)
    ? [workingModel, ...models.filter((m) => m !== workingModel)]
    : models
  let last: { status: number; code?: string } = { status: 0 }
  try {
    for (const model of candidates) {
      const response = await fetch(`${baseUrl}/chat/completions`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${apiKey}` },
        body: JSON.stringify(requestBody(model, messages)),
        signal: AbortSignal.timeout(25_000),
      })
      if (!response.ok) {
        const detail = await response.text()
        console.error('model call failed', model, response.status, detail)
        last = { status: response.status, code: errorCode(detail) }
        // Model missing or not enabled for this account: try the next one.
        if (response.status === 404 || last.code === 'model_not_found' || last.code === 'model_decommissioned') continue
        break
      }
      const payload = (await response.json()) as { choices?: { message?: { content?: string } }[] }
      const content = payload.choices?.[0]?.message?.content ?? ''
      const reply = JSON.parse(content)
      workingModel = model
      return json({ model, reply })
    }
    // The status and the provider's error code (for example insufficient_quota) say what to fix.
    return json({ error: 'The language model call failed.', upstream_status: last.status, code: last.code }, 502)
  } catch (error) {
    console.error('model call failed', error)
    return json({ error: 'The language model call failed.' }, 502)
  }
}
