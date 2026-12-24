// Checks the model's answer against the source material. A prompt alone cannot prevent
// invented content, so anything that cannot be traced back is marked "do_weryfikacji".
import type { Note, Point, Segment, Task } from '../shared/types'
import { dict, type UiLang } from '../shared/i18n'

const normalize = (s: string) => s.normalize('NFC').replace(/\s+/g, ' ').trim()

export function segmentKey(id: number): string {
  return `s${id}`
}

function fail(message: string): never {
  throw new Error(`Odpowiedź modelu ma zły format: ${message}`)
}

const isString = (v: unknown): v is string => typeof v === 'string'
const isStringOrNull = (v: unknown) => v === null || isString(v)
const isStrings = (v: unknown) => Array.isArray(v) && v.every(isString)

function list(value: unknown, name: string): any[] {
  if (!Array.isArray(value)) fail(`brak listy ${name}`)
  return value as any[]
}

function checkEvidence(item: any, textField: string, name: string): void {
  if (!item || !isString(item[textField]) || !isString(item.cytat) || !isStrings(item.zrodla)) fail(name)
  if (item.pewnosc !== 'pewne' && item.pewnosc !== 'do_weryfikacji') fail(`${name}.pewnosc`)
  if (item.pochodzenie !== 'transkrypcja' && item.pochodzenie !== 'notatki') fail(`${name}.pochodzenie`)
}

export function assertNoteShape(value: any): Note {
  if (!value || !isString(value.podsumowanie)) fail('brak podsumowania')
  for (const topic of list(value.tematy, 'tematy')) {
    if (!topic || !isString(topic.tytul)) fail('temat bez tytułu')
    for (const p of list(topic.podpunkty, 'podpunkty')) checkEvidence(p, 'tresc', 'podpunkt')
  }
  for (const key of ['decyzje', 'kwestie_otwarte']) {
    for (const p of list(value[key], key)) checkEvidence(p, 'tresc', key)
  }
  for (const u of list(value.niejasnosci, 'niejasnosci')) {
    if (!u || !isString(u.czas) || !isString(u.cytat) || !isString(u.problem) || !isStrings(u.zrodla)) fail('niejasnosci')
  }
  for (const t of list(value.action_plan, 'action_plan')) {
    checkEvidence(t, 'zadanie', 'action_plan')
    if (![t.wlasciciel, t.termin_cytat, t.termin_data].every(isStringOrNull)) fail('action_plan: właściciel lub termin')
  }
  return value as Note
}

export function isRealDate(s: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return false
  const d = new Date(`${s}T00:00:00Z`)
  return !Number.isNaN(d.getTime()) && d.toISOString().startsWith(s)
}

export function verifyNote(note: Note, segments: Segment[], myNotes: string, lang: UiLang = 'pl'): Note {
  const t = dict(lang)
  const byKey = new Map(segments.map((s) => [segmentKey(s.id), s]))
  const notes = normalize(myNotes)

  const check = <T extends Point | Task>(item: T): T => {
    const warnings: string[] = []
    const quote = normalize(item.cytat)
    const found = item.zrodla.map((k) => byKey.get(k)).filter((s): s is Segment => !!s)
    if (found.length < item.zrodla.length) warnings.push(t.warnMissingFragment)
    const zrodla = item.zrodla.filter((k) => byKey.has(k))

    if (!quote) {
      warnings.push(t.warnNoQuote)
    } else if (item.pochodzenie === 'notatki') {
      if (!notes.includes(quote)) warnings.push(t.warnQuoteNotInNotes)
    } else {
      // A quote may run across neighbouring segments, so also look at them joined in time order.
      const ordered = [...found].sort((a, b) => a.startMs - b.startMs)
      const inOne = ordered.some((s) => normalize(s.text).includes(quote))
      const acrossSameSpeaker = (['ja', 'oni'] as const).some((source) =>
        normalize(ordered.filter((s) => s.source === source).map((s) => s.text).join(' ')).includes(quote),
      )
      if (!inOne && !acrossSameSpeaker) warnings.push(t.warnQuoteNotInSource)
    }

    if (item.pochodzenie === 'transkrypcja' && found.length && found.every((s) => s.lowConfidence)) {
      warnings.push(t.warnLowConfidence)
    }

    const unsureSpeaker = item.pochodzenie === 'transkrypcja' && found.length > 0 &&
      found.every((s) => s.echo === 'uncertain')
    if (unsureSpeaker) warnings.push(t.warnMaybeEcho)

    const result: T = { ...item, zrodla }
    if ('zadanie' in result) {
      const task = result as Task
      if (unsureSpeaker) task.wlasciciel = null
      if (task.termin_cytat !== null) {
        const term = normalize(task.termin_cytat)
        const supported = !!term && (notes.includes(term) || found.some((s) => normalize(s.text).includes(term)))
        if (!supported) {
          warnings.push(t.warnDeadlineQuote(task.termin_cytat))
          task.termin_cytat = null
          task.termin_data = null
        }
      }
      if (task.termin_data !== null) {
        if (task.termin_cytat === null) {
          warnings.push(t.warnDateWithoutWords)
          task.termin_data = null
        } else if (!isRealDate(task.termin_data)) {
          warnings.push(t.warnBadDate)
          task.termin_data = null
        }
      }
    }

    if (warnings.length) {
      result.pewnosc = 'do_weryfikacji'
      result.ostrzezenia = warnings
    } else {
      delete result.ostrzezenia
    }
    return result
  }

  const tasks = note.action_plan.map(check)
  tasks.sort((a, b) => (a.termin_data ?? '9999').localeCompare(b.termin_data ?? '9999'))

  return {
    ...note,
    tematy: note.tematy.map((t) => ({ ...t, podpunkty: t.podpunkty.map(check) })),
    decyzje: note.decyzje.map(check),
    kwestie_otwarte: note.kwestie_otwarte.map(check),
    action_plan: tasks,
  }
}
