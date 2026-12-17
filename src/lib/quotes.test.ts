import { describe, expect, it } from 'vitest'
import { findQuote, parseModelReply, verifyStatements } from './quotes'

const PASSAGE = 'Relay freight splits a long haul into shorter legs.\nEach driver returns home the same day, which lowers turnover.'

describe('findQuote', () => {
  it('returns the passage text, tolerating whitespace and a final period', () => {
    expect(findQuote('shorter legs. Each driver returns home', PASSAGE)).toBe('shorter legs.\nEach driver returns home')
    expect(findQuote('Relay freight splits a long haul.', PASSAGE)).toBe('Relay freight splits a long haul')
  })

  it('rejects changed words and quotes under three words', () => {
    expect(findQuote('Each driver returns home the next day', PASSAGE)).toBeNull()
    expect(findQuote('Relay freight', PASSAGE)).toBeNull()
    expect(findQuote('', PASSAGE)).toBeNull()
  })

  it('treats regex characters in a quote as plain text', () => {
    expect(findQuote('costs (in $) rose [a lot]', 'Fuel costs (in $) rose [a lot] in May.')).toBe('costs (in $) rose [a lot]')
  })
})

describe('verifyStatements', () => {
  it('keeps found quotes and reports the rest', () => {
    const { verified, unsupported } = verifyStatements(
      [
        { claim: 'Turnover drops', passage: 1, quote: 'which lowers turnover.' },
        { claim: 'Fuel drops 40%', passage: 1, quote: 'Relay cuts fuel use by 40 percent.' },
        { claim: 'Wrong passage', passage: 2, quote: 'Each driver returns home the same day' },
        { claim: 'Same quote again', passage: 1, quote: 'which lowers turnover' },
      ],
      [PASSAGE],
    )
    expect(verified).toEqual(['which lowers turnover'])
    expect(unsupported).toEqual(['Fuel drops 40%', 'Wrong passage'])
  })
})

describe('parseModelReply', () => {
  it('needs a summary and a statements list', () => {
    expect(() => parseModelReply('text')).toThrow()
    expect(() => parseModelReply({ statements: [] })).toThrow()
    expect(() => parseModelReply({ summary: 'x', statements: 5 })).toThrow()
    expect(parseModelReply({ summary: ' ok ', answerable: false })).toEqual({
      answerable: false,
      summary: 'ok',
      statements: [],
    })
  })
})
