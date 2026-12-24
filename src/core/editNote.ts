// Corrections made after the note was written: by hand or dictated. For a dictated one the model
// only returns a list of operations, so points the user did not mention cannot change by accident.
import type { Note, NoteOrigin, Point, Task } from '../shared/types'
import { isRealDate } from './verify'

export type EditField = 'tekst' | 'wlasciciel' | 'termin' | 'wykonane'

export interface EditOperation {
  rodzaj: 'zmien' | 'usun' | 'dodaj'
  /** Id from noteForModel, or the section a new item goes to. */
  cel: string
  /** Fields to change. Everything else stays as it was. */
  pola: EditField[]
  tekst: string | null
  wlasciciel: string | null
  termin_slowa: string | null
  termin_data: string | null
  wykonane: boolean | null
}

export interface EditAnswer {
  operacje: EditOperation[]
  /** What could not be understood, in words for the user. */
  niejasne: string | null
}

/** The user has checked this item, so earlier doubts no longer apply. */
export function markEdited<T extends Point | Task>(item: T, by: NoteOrigin): T {
  const { ostrzezenia, ...rest } = item
  return { ...rest, pewnosc: 'pewne', edycja: by } as T
}

export function newPoint(tresc: string, by: NoteOrigin): Point {
  return { tresc, pewnosc: 'pewne', pochodzenie: 'notatki', zrodla: [], cytat: '', edycja: by }
}

export function newTask(zadanie: string, by: NoteOrigin): Task {
  return {
    zadanie, wlasciciel: null, termin_cytat: null, termin_data: null,
    pewnosc: 'pewne', pochodzenie: 'notatki', zrodla: [], cytat: '', edycja: by,
  }
}

/** The note as the model sees it: short ids to point at, no evidence. */
export function noteForModel(note: Note): unknown {
  const points = (items: Point[], prefix: string) => items.map((p, i) => ({ id: `${prefix}${i + 1}`, tekst: p.tresc }))
  return {
    podsumowanie: { id: 'podsumowanie', tekst: note.podsumowanie },
    tematy: note.tematy.map((t, i) => ({ id: `t${i + 1}`, tytul: t.tytul, podpunkty: points(t.podpunkty, `t${i + 1}.`) })),
    decyzje: points(note.decyzje, 'd'),
    kwestie_otwarte: points(note.kwestie_otwarte, 'o'),
    niejasnosci: note.niejasnosci.map((u, i) => ({ id: `n${i + 1}`, cytat: u.cytat, tekst: u.problem })),
    action_plan: note.action_plan.map((t, i) => ({
      id: `z${i + 1}`, tekst: t.zadanie, wlasciciel: t.wlasciciel, termin_slowa: t.termin_cytat,
      termin_data: t.termin_data, wykonane: !!t.done,
    })),
  }
}

const FIELDS = ['tekst', 'wlasciciel', 'termin', 'wykonane']

export function assertEditShape(value: any): EditAnswer {
  const text = (v: unknown) => v === null || typeof v === 'string'
  const ok = value && Array.isArray(value.operacje) && text(value.niejasne) && value.operacje.every((o: any) =>
    o && ['zmien', 'usun', 'dodaj'].includes(o.rodzaj) && typeof o.cel === 'string' &&
    Array.isArray(o.pola) && o.pola.every((p: unknown) => FIELDS.includes(p as string)) &&
    [o.tekst, o.wlasciciel, o.termin_slowa, o.termin_data].every(text) &&
    (o.wykonane === null || typeof o.wykonane === 'boolean'))
  if (!ok) throw new Error('Odpowiedź modelu ma zły format: poprawki')
  return value as EditAnswer
}

/** Applies the operations to a copy. Ids always mean the note from before the correction. */
export function applyEdits(note: Note, operations: EditOperation[]): { note: Note; applied: number; skipped: number } {
  const next = structuredClone(note)
  const removed = new Set<unknown>()
  const find = (items: any[], number: string) => items[Number(number) - 1]
  let applied = 0

  const setTask = (task: Task, o: EditOperation) => {
    if (o.pola.includes('wlasciciel')) task.wlasciciel = o.wlasciciel?.trim() || null
    if (o.pola.includes('termin')) {
      task.termin_cytat = o.termin_slowa?.trim() || null
      task.termin_data = o.termin_data && isRealDate(o.termin_data) ? o.termin_data : null
    }
    if (o.pola.includes('wykonane') && o.wykonane !== null) task.done = o.wykonane
  }

  const add = (o: EditOperation): boolean => {
    const text = o.tekst?.trim()
    if (!text) return false
    if (o.cel === 'tematy') next.tematy.push({ tytul: text, podpunkty: [] })
    else if (o.cel === 'decyzje') next.decyzje.push(newPoint(text, 'glosowa'))
    else if (o.cel === 'kwestie_otwarte') next.kwestie_otwarte.push(newPoint(text, 'glosowa'))
    else if (o.cel === 'action_plan') {
      const task = newTask(text, 'glosowa')
      setTask(task, o)
      next.action_plan.push(task)
    } else {
      const topic = /^t\d+$/.test(o.cel) ? find(next.tematy, o.cel.slice(1)) : undefined
      if (!topic) return false
      topic.podpunkty.push(newPoint(text, 'glosowa'))
    }
    return true
  }

  const change = (o: EditOperation): boolean => {
    const text = o.pola.includes('tekst') ? o.tekst?.trim() : undefined
    if (o.cel === 'podsumowanie') {
      if (o.rodzaj === 'usun' || !text || text === next.podsumowanie) return false
      next.podsumowanie = text
      return true
    }
    const [, kind, first, second] = /^([tdonz])(\d+)(?:\.(\d+))?$/.exec(o.cel) ?? []
    if (!kind || (second && kind !== 't')) return false
    const lists: Record<string, any[]> = {
      t: next.tematy, d: next.decyzje, o: next.kwestie_otwarte, n: next.niejasnosci, z: next.action_plan,
    }
    const list = second ? next.tematy[Number(first) - 1]?.podpunkty ?? [] : lists[kind]
    const item = find(list, second ?? first)
    if (!item || removed.has(item)) return false
    if (o.rodzaj === 'usun') {
      removed.add(item)
      return true
    }
    const before = JSON.stringify(item)
    const field = kind === 'z' ? 'zadanie' : kind === 'n' ? 'problem' : kind === 't' && !second ? 'tytul' : 'tresc'
    if (text) item[field] = text
    if (kind === 'z') setTask(item, o)
    if (JSON.stringify(item) === before) return false
    // Ticking a task off says nothing about whether its text is right.
    const onlyTicked = kind === 'z' && o.pola.every((p) => p === 'wykonane')
    if (field !== 'tytul' && field !== 'problem' && !onlyTicked) {
      delete item.ostrzezenia
      Object.assign(item, markEdited(item, 'glosowa'))
    }
    return true
  }

  for (const o of operations) if (o.rodzaj === 'dodaj' ? add(o) : change(o)) applied++
  const kept = <T>(items: T[]) => items.filter((i) => !removed.has(i))
  return {
    note: {
      ...next,
      edytowano: true,
      tematy: kept(next.tematy).map((t) => ({ ...t, podpunkty: kept(t.podpunkty) })),
      decyzje: kept(next.decyzje),
      kwestie_otwarte: kept(next.kwestie_otwarte),
      niejasnosci: kept(next.niejasnosci),
      action_plan: kept(next.action_plan),
    },
    applied,
    skipped: operations.length - applied,
  }
}
