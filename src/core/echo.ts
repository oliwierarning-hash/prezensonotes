// With speakers instead of headphones the microphone hears the other side again, so the same
// words show up as "ja" and "oni". This compares the two transcripts. Nothing is deleted.
import type { Segment } from '../shared/types'

export type Echo = 'echo' | 'uncertain'

/** How far apart the two copies of a word may be. Whisper's timing is only approximate. */
const ECHO_DELAY_MS = 2500
const MAYBE_DELAY_MS = 5000
const WINDOW_MS = 6000

export function words(text: string): string[] {
  return text.toLowerCase().normalize('NFD').replace(/\p{M}/gu, '').replace(/ł/g, 'l')
    .split(/[^\p{L}\p{N}]+/u).filter(Boolean)
}

function distance(a: string, b: string): number {
  let row = Array.from({ length: b.length + 1 }, (_, i) => i)
  for (let i = 1; i <= a.length; i++) {
    const next = [i]
    for (let j = 1; j <= b.length; j++) {
      next[j] = Math.min(next[j - 1] + 1, row[j] + 1, row[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1))
    }
    row = next
  }
  return row[b.length]
}

/** The two copies are often transcribed slightly differently, e.g. another word ending. */
function similar(a: string, b: string): boolean {
  if (a === b) return true
  const length = Math.max(a.length, b.length)
  // Numbers must match exactly.
  if (length < 4 || /\d/.test(a + b)) return false
  return distance(a, b) <= (length >= 8 ? 2 : 1)
}

interface Word {
  text: string
  at: number
}

/** Segments only have a start and end, so word times are spread evenly between them. */
function timed(segment: Segment): Word[] {
  const list = words(segment.text)
  return list.map((text, i) => ({ text, at: segment.startMs + ((i + 0.5) / list.length) * (segment.endMs - segment.startMs) }))
}

/** Local alignment (Smith-Waterman): the best matching stretch, keeping word order. */
function align(mine: Word[], theirs: Word[]): [number, number][] {
  const score = mine.map(() => new Array<number>(theirs.length).fill(0))
  const at = (i: number, j: number) => (i < 0 || j < 0 ? 0 : score[i][j])
  const gain = (i: number, j: number) => (similar(mine[i].text, theirs[j].text) ? 2 : -1)
  let best = 0
  let end: [number, number] | null = null
  for (let i = 0; i < mine.length; i++) {
    for (let j = 0; j < theirs.length; j++) {
      score[i][j] = Math.max(0, at(i - 1, j - 1) + gain(i, j), at(i - 1, j) - 1, at(i, j - 1) - 1)
      if (score[i][j] > best) {
        best = score[i][j]
        end = [i, j]
      }
    }
  }
  const pairs: [number, number][] = []
  let [i, j] = end ?? [-1, -1]
  while (i >= 0 && j >= 0 && score[i][j] > 0) {
    if (score[i][j] === at(i - 1, j - 1) + gain(i, j)) {
      if (gain(i, j) > 0) pairs.push([i, j])
      i--
      j--
    } else if (score[i][j] === at(i - 1, j) - 1) i--
    else j--
  }
  return pairs.reverse()
}

function longestUnmatched(total: number, matched: Set<number>): number {
  let longest = 0
  let run = 0
  for (let i = 0; i < total; i++) {
    run = matched.has(i) ? 0 : run + 1
    longest = Math.max(longest, run)
  }
  return longest
}

export function classifyEcho(mine: Segment, others: Segment[]): Echo | null {
  const own = timed(mine)
  if (!own.length) return null
  const theirs = others
    .filter((s) => s.startMs < mine.endMs + WINDOW_MS && s.endMs > mine.startMs - WINDOW_MS)
    .sort((a, b) => a.startMs - b.startMs)
    .flatMap(timed)
  const pairs = align(own, theirs)
  if (!pairs.length) return null

  const delays = pairs.map(([i, j]) => Math.abs(own[i].at - theirs[j].at)).sort((a, b) => a - b)
  const delay = delays[Math.floor(delays.length / 2)]
  if (delay > MAYBE_DELAY_MS) return null

  const coverage = pairs.length / own.length
  // "Tak, dobrze" may well be said by both sides: never hide short fragments.
  if (own.length < 4) return own.length >= 2 && coverage === 1 && delay <= ECHO_DELAY_MS ? 'uncertain' : null

  // Three or more words in a row without a match may be the user's own speech.
  const unmatched = longestUnmatched(own.length, new Set(pairs.map(([i]) => i)))
  if (coverage >= 0.75 && unmatched <= 2 && delay <= ECHO_DELAY_MS) return 'echo'
  return coverage >= 0.4 && pairs.length >= 3 ? 'uncertain' : null
}

/** Adds the `echo` field to "ja" segments, except those the user confirmed as their own. */
export function markEcho(segments: Segment[]): Segment[] {
  const others = segments.filter((s) => s.source === 'oni')
  return segments.map((s) => {
    if (s.source !== 'ja' || s.kept || !others.length) return s
    const echo = classifyEcho(s, others)
    return echo ? { ...s, echo } : s
  })
}
