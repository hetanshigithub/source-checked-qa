/**
 * Checks a language model's statements against the passages it was given.
 * Same rules as the Python backend (src/llm_generator.py): a quote must appear
 * word for word in the passage it names. Whitespace and a final period may
 * differ; words may not.
 */

export interface ModelStatement {
  claim?: unknown
  passage?: unknown
  quote?: unknown
}

export interface ModelReply {
  answerable: boolean
  summary: string
  statements: ModelStatement[]
}

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

/** The quote exactly as it appears in the passage, or null. */
export function findQuote(quote: string, passage: string): string | null {
  const words = quote.split(/\s+/).filter(Boolean)
  if (words.length && words[words.length - 1].endsWith('.')) {
    words[words.length - 1] = words[words.length - 1].replace(/\.+$/, '')
  }
  if (words.length < 3 || !words[words.length - 1]) return null
  const match = passage.match(new RegExp(words.map(escapeRegExp).join('\\s+')))
  return match ? match[0] : null
}

/** Validate the JSON shape the model was asked for. Throws if it is unusable. */
export function parseModelReply(value: unknown): ModelReply {
  if (!value || typeof value !== 'object') throw new Error('reply is not an object')
  const data = value as Record<string, unknown>
  if (typeof data.summary !== 'string') throw new Error('reply has no summary')
  const statements = data.statements ?? []
  if (!Array.isArray(statements)) throw new Error('statements must be a list')
  return {
    answerable: data.answerable !== false,
    summary: data.summary.trim(),
    statements: statements.filter((s): s is ModelStatement => !!s && typeof s === 'object'),
  }
}

/** Split the model's statements into quotes found in the passages and claims that were not. */
export function verifyStatements(
  statements: ModelStatement[],
  passages: string[],
): { verified: string[]; unsupported: string[] } {
  const verified: string[] = []
  const unsupported: string[] = []
  for (const statement of statements) {
    const quote = typeof statement.quote === 'string' ? statement.quote : ''
    const claim = (typeof statement.claim === 'string' && statement.claim.trim()) || quote.trim()
    const number = Number(statement.passage)
    const found =
      Number.isInteger(number) && number >= 1 && number <= passages.length
        ? findQuote(quote, passages[number - 1])
        : null
    if (found) {
      if (!verified.includes(found)) verified.push(found)
    } else if (claim) {
      unsupported.push(claim)
    }
  }
  return { verified, unsupported }
}
