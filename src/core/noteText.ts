// The note as one text: a list of lines the user types in. Section headings are fixed lines, because
// the CRM needs to know what is a decision and what is a task. Everything else is plain text.
import type { Note, Point, Task, Unclear } from '../shared/types'
import { markEdited, newPoint, newTask } from './editNote'

export type Section = 'podsumowanie' | 'decyzje' | 'kwestie_otwarte' | 'niejasnosci' | 'action_plan'

export interface Line {
  id: number
  kind: 'head' | 'summary' | 'topic' | 'point' | 'unclear' | 'task'
  text: string
  section?: Section
  /** Where the text came from. A line typed by the user has none. */
  item?: Point | Task | Unclear
}

export interface Caret { id: number; offset: number }
export interface Place { line: number; offset: number }
/** null means there is nothing to change. */
export type Edit = { lines: Line[]; caret: Caret } | null

let lastId = 0
const line = (kind: Line['kind'], text: string, item?: Line['item']): Line => ({ id: ++lastId, kind, text, item })
const head = (section: Section): Line => ({ id: ++lastId, kind: 'head', text: '', section })

export function toLines(note: Note): Line[] {
  const points = (items: Point[]) => items.map((p) => line('point', p.tresc, p))
  return tidy([
    head('podsumowanie'), ...note.podsumowanie.split('\n').map((s) => line('summary', s)),
    ...note.tematy.flatMap((t) => [...(t.tytul ? [line('topic', t.tytul)] : []), ...points(t.podpunkty)]),
    head('decyzje'), ...points(note.decyzje),
    head('kwestie_otwarte'), ...points(note.kwestie_otwarte),
    head('niejasnosci'), ...note.niejasnosci.map((u) => line('unclear', u.problem, u)),
    head('action_plan'), ...note.action_plan.map((t) => line('task', t.zadanie, t)),
  ])
}

/** Empty lines stay on screen while typing, but are not saved. */
export function fromLines(lines: Line[]): Note {
  const note: Note = { podsumowanie: '', tematy: [], decyzje: [], kwestie_otwarte: [], niejasnosci: [], action_plan: [], edytowano: true }
  const summary: string[] = []
  let section: Section = 'podsumowanie'
  for (const l of lines) {
    if (l.kind === 'head') section = l.section!
    else if (l.kind === 'summary') summary.push(l.text)
    else if (!l.text.trim()) continue
    else if (l.kind === 'topic') note.tematy.push({ tytul: l.text, podpunkty: [] })
    else if (l.kind === 'unclear') note.niejasnosci.push({ ...(l.item as Unclear), problem: l.text })
    else if (l.kind === 'task') note.action_plan.push({ ...((l.item as Task) ?? newTask('', 'reczna')), zadanie: l.text })
    else {
      const point = { ...((l.item as Point) ?? newPoint('', 'reczna')), tresc: l.text }
      if (section === 'decyzje' || section === 'kwestie_otwarte') note[section].push(point)
      else {
        // The user removed the heading above these points.
        if (!note.tematy.length) note.tematy.push({ tytul: '', podpunkty: [] })
        note.tematy[note.tematy.length - 1].podpunkty.push(point)
      }
    }
  }
  note.podsumowanie = summary.join('\n').trim()
  return note
}

/** Drops headings with nothing under them; the summary and the plan always have a line to type in. */
function tidy(lines: Line[]): Line[] {
  return lines.flatMap((l, i) => {
    if (l.kind !== 'head') return [l]
    const next = lines[i + 1]
    if (l.section === 'podsumowanie') return next?.kind === 'summary' ? [l] : [l, line('summary', '')]
    if (l.section === 'action_plan') return next ? [l] : [l, line('task', '')]
    return next && next.kind !== 'head' ? [l] : []
  })
}

function withText(l: Line, text: string): Line {
  if (text === l.text) return l
  return { ...l, text, item: l.item && l.kind !== 'unclear' ? markEdited(l.item as Point | Task, 'reczna') : l.item }
}

const isText = (l: Line | undefined): l is Line => !!l && l.kind !== 'head'

/** Replaces the text between two places. A line break in the new text starts a new line. */
export function replaceText(lines: Line[], from: Place, to: Place, text: string): Edit {
  let { line: a, offset: start } = from
  let { line: b, offset: end } = to
  if (!isText(lines[a])) { while (lines[a] && !isText(lines[a])) a++; start = 0 }
  if (!isText(lines[b])) { while (b >= 0 && !isText(lines[b])) b--; end = lines[b]?.text.length ?? 0 }
  if (!lines[a] || !lines[b] || a > b || (a === b && start > end)) return null
  const first = lines[a]
  const last = lines[b]
  const before = first.text.slice(0, start)
  const after = last.text.slice(end)
  let parts = text.split(/\r\n|\r|\n/)

  // Enter at the start of a line makes room above it, so the text keeps its source.
  if (text === '\n' && a === b && !before && after && first.kind !== 'unclear') {
    const kind = first.kind !== 'topic' ? first.kind : isText(lines[a - 1]) && lines[a - 1].kind === 'summary' ? 'summary' : 'point'
    return { lines: [...lines.slice(0, a), line(kind, ''), withText(first, after), ...lines.slice(a + 1)], caret: { id: first.id, offset: 0 } }
  }
  const between = lines.slice(a + 1, b).filter((l) => l.kind === 'head')
  // Whole lines were removed, so what is left belongs to the last one.
  if (a < b && !before && !text && after) {
    return { lines: tidy([...lines.slice(0, a), ...between, withText(last, after), ...lines.slice(b + 1)]), caret: { id: last.id, offset: 0 } }
  }
  if (parts.length > 1 && first.kind === 'unclear') parts = [parts.join(' ').trim()]
  // Pasted lists come with their own bullets and blank lines.
  if (parts.length > 2 || (parts.length === 2 && text !== '\n' && parts.every(Boolean))) {
    parts = parts.map((p) => p.replace(/^\s*(?:[-•*]|\d+[.)])\s+/, '')).filter((p) => p.trim())
    if (!parts.length) parts = ['']
  }
  const kind = first.kind === 'topic' ? 'point' : first.kind
  const added = parts.slice(1).map((p, i, all) => {
    const isLast = i === all.length - 1
    const source = isLast && after && last.kind === kind ? last.item : undefined
    return line(kind, isLast ? p + after : p, source && kind !== 'unclear' ? markEdited(source as Point | Task, 'reczna') : undefined)
  })
  const top = withText(first, before + parts[0] + (added.length ? '' : after))
  const caretLine = added[added.length - 1] ?? top
  return {
    lines: tidy([...lines.slice(0, a), top, ...added, ...between, ...lines.slice(b + 1)]),
    caret: { id: caretLine.id, offset: caretLine.text.length - after.length },
  }
}

/** Backspace at the start of a line. */
export function joinWithPrevious(lines: Line[], i: number): Edit {
  const cur = lines[i]
  const prev = lines[i - 1]
  if (!isText(cur)) return null
  const without = (n: number) => tidy(lines.filter((_, k) => k !== n))
  if (!cur.text) {
    const target = lines.slice(0, i).reverse().find(isText)
    return target ? { lines: without(i), caret: { id: target.id, offset: target.text.length } } : null
  }
  if (!isText(prev)) return null
  if (!prev.text) return { lines: without(i - 1), caret: { id: cur.id, offset: 0 } }
  if (cur.kind === 'unclear') return null
  const joined = withText(prev, prev.text + cur.text)
  if (joined.item && cur.item) joined.item = { ...joined.item, zrodla: [...new Set([...joined.item.zrodla, ...cur.item.zrodla])] }
  return { lines: tidy([...lines.slice(0, i - 1), joined, ...lines.slice(i + 1)]), caret: { id: prev.id, offset: prev.text.length } }
}

/** Delete at the end of a line. */
export function joinWithNext(lines: Line[], i: number): Edit {
  const next = lines[i + 1]
  if (!isText(lines[i]) || !isText(next)) return null
  if (!lines[i].text) return { lines: tidy(lines.filter((_, k) => k !== i)), caret: { id: next.id, offset: 0 } }
  if (!next.text) return { lines: tidy(lines.filter((_, k) => k !== i + 1)), caret: { id: lines[i].id, offset: lines[i].text.length } }
  return joinWithPrevious(lines, i + 1)
}

/** Owner and deadline of a task; ticking it off says nothing about whether the rest is right. */
export function setTask(lines: Line[], id: number, patch: Partial<Task>): Line[] {
  return lines.map((l) => {
    if (l.id !== id || l.kind !== 'task') return l
    const task = { ...((l.item as Task) ?? newTask(l.text, 'reczna')), ...patch }
    return { ...l, item: Object.keys(patch).join() === 'done' ? task : markEdited(task, 'reczna') }
  })
}
