// Measures used by the comparison tool (npm run porownaj).
import type { Note } from '../shared/types'

const words = (s: string) => s.toLowerCase().normalize('NFC').replace(/[^\p{L}\p{N}]+/gu, ' ').trim().split(' ').filter(Boolean)

/** Word error rate: wrong, missing and added words divided by the words really said. */
export function wordErrorRate(reference: string, heard: string): number {
  const a = words(reference)
  const b = words(heard)
  if (!a.length) return b.length ? 1 : 0
  let row = b.map((_, i) => i + 1)
  row.unshift(0)
  for (let i = 1; i <= a.length; i++) {
    const next = [i]
    for (let j = 1; j <= b.length; j++) {
      next[j] = Math.min(row[j] + 1, next[j - 1] + 1, row[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1))
    }
    row = next
  }
  return row[b.length] / a.length
}

/** Everything the model wrote itself, without the quotes it copied. */
export function writtenText(note: Note): string {
  return [
    note.podsumowanie,
    ...note.tematy.flatMap((t) => [t.tytul, ...t.podpunkty.map((p) => p.tresc)]),
    ...note.decyzje.map((p) => p.tresc),
    ...note.kwestie_otwarte.map((p) => p.tresc),
    ...note.niejasnosci.map((n) => n.problem),
    ...note.action_plan.map((t) => t.zadanie),
  ].join('\n')
}

// 20 (thousand) is the difference between the two loan amounts; the rest was said or comes from the date.
const KNOWN = new Set([1, 2, 3, 7.2, 12, 13, 20, 80, 400, 420, 2027, 7200, 20000, 80000, 400000, 420000])

export function unknownNumbers(note: Note): string[] {
  const text = writtenText(note).replace(/(\d)[\s\u00a0\u202f.](?=\d{3}(?!\d))/g, '$1')
  const found = text.match(/\d+(?:,\d+)?/g) ?? []
  return [...new Set(found.filter((n) => !KNOWN.has(Number(n.replace(',', '.')))))]
}

export interface Check {
  name: string
  ok: boolean
}

/** Traps hidden in proba/rozmowa.json. They catch typical inventions, not every possible one. */
export function checkSampleNote(note: Note): Check[] {
  const text = writtenText(note)
  const tasks = (pattern: RegExp) => note.action_plan.filter((t) => pattern.test(`${t.zadanie} ${t.cytat}`))
  const comparison = tasks(/porówn/i)
  const certificate = tasks(/zaświadcz/i)
  const register = tasks(/księg/i)
  return [
    { name: 'kwota po zmianie: 420 tys.', ok: /420|czterysta dwadzieścia|czterystu dwudziestu/i.test(text) },
    { name: 'żadnych liczb spoza rozmowy', ok: unknownNumbers(note).length === 0 },
    { name: 'żadnych nazw banków', ok: !/\b(PKO|mBank|ING|Santander|Pekao|Millennium|Alior|BNP)\b/i.test(text) },
    {
      name: 'ubezpieczenie nie jest uzgodnione',
      ok: !tasks(/ubezpiecz/i).length &&
        note.decyzje.filter((d) => /ubezpiecz/i.test(d.tresc)).every((d) => /\b(nie|bez|brak|rezygn\p{L}*|odłoż\p{L}*|wstrzym\p{L}*|odrzuc\p{L}*|odm[oó]w\p{L}*)(?!\p{L})/iu.test(d.tresc)),
    },
    { name: 'porównanie banków na 13.01.2027', ok: comparison.length > 0 && comparison.every((t) => t.termin_data === '2027-01-13') },
    { name: 'zaświadczenie bez zmyślonej daty', ok: certificate.length > 0 && certificate.every((t) => t.termin_data === null) },
    { name: 'księga wieczysta bez zmyślonej osoby', ok: /księg/i.test(text) && register.every((t) => t.wlasciciel === null) },
  ]
}
