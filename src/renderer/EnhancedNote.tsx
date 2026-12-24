import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { flushSync } from 'react-dom'
import { deadlineLabel } from '../core/markdown'
import { fromLines, joinWithNext, joinWithPrevious, replaceText, setTask, toLines, type Caret, type Edit, type Line, type Place } from '../core/noteText'
import type { Note, Point, Task, Unclear } from '../shared/types'
import { useI18n } from './i18n'

interface Props {
  note: Note
  /** Called on every change, so leaving the note never loses text. */
  onChange: (note: Note) => void
  onUndo: () => void
  onRedo: () => void
  onShowSources: (keys: string[]) => void
  /** While a correction is being applied. */
  locked?: boolean
}

function Evidence({ item, onShow }: { item: Point | Task; onShow: (keys: string[]) => void }) {
  const { t } = useI18n()
  return (
    <>
      {item.pewnosc === 'do_weryfikacji' && (
        <span className="verify" title={item.ostrzezenia?.join('\n') ?? t.modelUnsure}>{t.toVerify}</span>
      )}
      {item.zrodla.length > 0 ? (
        <button className="source" title={`„${item.cytat}”`} onClick={() => onShow(item.zrodla)}>{t.source}</button>
      ) : (
        item.pochodzenie === 'notatki' && item.cytat && <span className="source" title={`„${item.cytat}”`}>{t.fromYourNotes}</span>
      )}
      {item.edycja === 'glosowa' && <span className="source">{t.editedByVoice}</span>}
      {item.ostrzezenia && <small className="warnings">{item.ostrzezenia.join(' ')}</small>}
    </>
  )
}

function Deadline({ task, disabled, onPick }: { task: Task | undefined; disabled?: boolean; onPick: (date: string | null) => void }) {
  const { lang, t } = useI18n()
  const input = useRef<HTMLInputElement>(null)
  return (
    <span className="deadline">
      <button className="plain" disabled={disabled} title={t.taskDate} onClick={() => input.current?.showPicker()}>
        {task ? deadlineLabel(task, lang) : t.noDeadline}
      </button>
      <input
        ref={input} type="date" tabIndex={-1} aria-label={t.taskDate} value={task?.termin_data ?? ''}
        onChange={(e) => onPick(e.target.value || null)}
      />
    </span>
  )
}

const without = ({ edytowano, ...note }: Note) => JSON.stringify(note)

/** The note as one text that can always be typed in. Every change goes through core/noteText. */
export function EnhancedNote({ note, onChange, onUndo, onRedo, onShowSources, locked }: Props) {
  const { t } = useI18n()
  const root = useRef<HTMLElement>(null)
  const [lines, setLines] = useState(() => toLines(note))
  const current = useRef(lines)
  const shown = useRef(note)
  const caret = useRef<Caret | null>(null)
  /** Text typed with an IME or the emoji panel is put in by the browser, so that line is redrawn after. */
  const [redraw, setRedraw] = useState(0)

  const show = (next: Line[], at: Caret | null) => {
    current.current = next
    caret.current = at
    setLines(next)
  }

  /** Lines cover the elements of the text one to one. */
  const place = (node: Node, offset: number): Place | null => {
    const el = root.current!
    if (node === el) return offset < el.children.length ? { line: offset, offset: 0 } : { line: el.children.length - 1, offset: Infinity }
    let row: Node | null = node
    while (row && row.parentNode !== el) row = row.parentNode
    if (!row) return null
    const line = [...el.children].indexOf(row as Element)
    const text = (row as Element).querySelector('.txt')
    if (!text) return { line, offset: 0 }
    const range = document.createRange()
    range.selectNodeContents(text)
    if (range.comparePoint(node, offset) < 0) return { line, offset: 0 }
    if (range.comparePoint(node, offset) > 0) return { line, offset: text.textContent!.length }
    range.setEnd(node, offset)
    return { line, offset: range.toString().length }
  }

  const commit = (next: Line[], at: Caret | null) => {
    const saved = fromLines(next)
    flushSync(() => {
      show(next, at)
      if (without(saved) === without(shown.current)) return
      shown.current = saved
      onChange(saved)
    })
  }
  const apply = (edit: Edit) => edit && commit(edit.lines, edit.caret)

  // The note was changed elsewhere: undo, dictation or generating again.
  useLayoutEffect(() => {
    if (note === shown.current) return
    const same = without(note) === without(shown.current)
    shown.current = note
    if (same) return
    const selection = window.getSelection()
    const at = document.activeElement === root.current && selection?.focusNode ? place(selection.focusNode, selection.focusOffset) : null
    const next = toLines(note)
    const target = at && next[Math.min(at.line, next.length - 1)]
    show(next, target ? { id: target.id, offset: at.offset } : null)
  }, [note])

  useLayoutEffect(() => {
    const at = caret.current
    caret.current = null
    const text = at && root.current!.querySelector(`[data-line="${at.id}"] .txt`)
    if (!text) return
    const node = text.firstChild?.nodeType === Node.TEXT_NODE ? text.firstChild : text
    window.getSelection()!.collapse(node, node === text ? 0 : Math.min(at.offset, node.textContent!.length))
    text.scrollIntoView({ block: 'nearest' })
  }, [lines, redraw])

  const actions = { apply, commit, place, onUndo, onRedo }
  const latest = useRef(actions)
  latest.current = actions

  // React has no real beforeinput event, so these are attached by hand.
  useEffect(() => {
    const el = root.current!
    const inField = (e: Event) => e.target !== el
    let composing: { line: number; id: number } | null = null

    const beforeInput = (e: InputEvent) => {
      if (inField(e) || e.isComposing || e.inputType === 'insertCompositionText') return
      e.preventDefault()
      const { apply, place } = latest.current
      const all = current.current
      const range = e.getTargetRanges()[0]
      const selection = window.getSelection()
      if (!selection?.rangeCount) return
      const selected = selection.getRangeAt(0)
      const from = place(selected.startContainer, selected.startOffset)
      let to = place(selected.endContainer, selected.endOffset)
      if (!from || !to) return
      // A triple click selects up to the start of the next line. That line is not meant.
      if (to.line > from.line && to.offset === 0) to = { line: to.line - 1, offset: all[to.line - 1].text.length }

      if (e.inputType.startsWith('delete')) {
        if (e.inputType === 'deleteByDrag') return
        if (!selected.collapsed) return apply(replaceText(all, from, to, ''))
        const forward = e.inputType.endsWith('Forward')
        if (!forward && from.offset === 0) return apply(joinWithPrevious(all, from.line))
        if (forward && from.offset >= all[from.line].text.length) return apply(joinWithNext(all, from.line))
        const start = range && place(range.startContainer, range.startOffset)
        const end = range && place(range.endContainer, range.endOffset)
        // Never past the line the caret is in.
        return apply(replaceText(all,
          { line: from.line, offset: start?.line === from.line ? start.offset : 0 },
          { line: from.line, offset: end?.line === from.line ? end.offset : all[from.line].text.length }, ''))
      }
      if (e.inputType === 'insertFromDrop' || !e.inputType.startsWith('insert')) return
      const text = e.inputType === 'insertParagraph' || e.inputType === 'insertLineBreak' ? '\n'
        : e.data ?? e.dataTransfer?.getData('text/plain') ?? ''
      // Spelling corrections replace a word that is not selected.
      if (e.inputType === 'insertReplacementText' && range) {
        const start = place(range.startContainer, range.startOffset)
        const end = place(range.endContainer, range.endOffset)
        return start && end && apply(replaceText(all, start, end, text))
      }
      if (text) apply(replaceText(all, from, to, text))
    }

    const compositionStart = (e: Event) => {
      const selection = window.getSelection()
      if (inField(e) || !selection?.rangeCount) return
      const { apply, place } = latest.current
      const range = selection.getRangeAt(0)
      const from = place(range.startContainer, range.startOffset)
      const to = place(range.endContainer, range.endOffset)
      if (from && to && !range.collapsed) apply(replaceText(current.current, from, to, ''))
      const at = window.getSelection()!.focusNode
      const line = at && place(at, 0)?.line
      composing = line != null && current.current[line] ? { line, id: current.current[line].id } : null
    }
    const compositionEnd = (e: Event) => {
      if (inField(e) || !composing) return
      const { line, id } = composing
      composing = null
      const all = current.current
      const text = el.querySelector(`[data-line="${id}"] .txt`)?.textContent ?? ''
      const selection = window.getSelection()!
      const offset = selection.focusNode ? latest.current.place(selection.focusNode, selection.focusOffset)?.offset ?? text.length : text.length
      if (all[line]?.id !== id) return
      const edit = replaceText(all, { line, offset: 0 }, { line, offset: all[line].text.length }, text)
      setRedraw((n) => n + 1)
      if (edit) latest.current.commit(edit.lines, { id, offset })
    }
    const keyDown = (e: KeyboardEvent) => {
      if (inField(e) || !(e.ctrlKey || e.metaKey) || e.altKey) return
      const key = e.key.toLowerCase()
      if (key !== 'z' && key !== 'y') return
      e.preventDefault()
      if (key === 'y' || e.shiftKey) latest.current.onRedo()
      else latest.current.onUndo()
    }
    const noDrag = (e: Event) => e.preventDefault()

    el.addEventListener('beforeinput', beforeInput)
    el.addEventListener('compositionstart', compositionStart)
    el.addEventListener('compositionend', compositionEnd)
    el.addEventListener('keydown', keyDown)
    el.addEventListener('dragstart', noDrag)
    return () => {
      el.removeEventListener('beforeinput', beforeInput)
      el.removeEventListener('compositionstart', compositionStart)
      el.removeEventListener('compositionend', compositionEnd)
      el.removeEventListener('keydown', keyDown)
      el.removeEventListener('dragstart', noDrag)
    }
  }, [])

  const headings = {
    podsumowanie: t.summary, decyzje: t.decisions, kwestie_otwarte: t.openQuestions, niejasnosci: t.unclear, action_plan: t.actionPlan,
  }
  const patchTask = (id: number, patch: Partial<Task>) => commit(setTask(current.current, id, patch), null)
  const oneTask = lines.filter((l) => l.kind === 'task').length === 1

  return (
    <article
      ref={root} className="enhanced" role="textbox" aria-multiline="true" aria-label={t.enhanced}
      contentEditable={!locked} suppressContentEditableWarning spellCheck={false}
    >
      {lines.map((l) => {
        if (l.kind === 'head') return <h2 key={l.id} contentEditable={false}>{headings[l.section!]}</h2>
        const task = l.kind === 'task' ? (l.item as Task | undefined) : undefined
        const unclear = l.kind === 'unclear' ? (l.item as Unclear) : undefined
        const text = (
          <span className="txt" key={`t${redraw}`} data-hint={l.kind === 'task' && oneTask && !l.text ? t.taskHint : undefined}>
            {l.text || <br />}
          </span>
        )
        return (
          <div key={l.id} data-line={l.id} className={`line ${l.kind} ${task?.done ? 'done' : ''}`}>
            {l.kind === 'task' && (
              <span contentEditable={false} className="tick">
                <input type="checkbox" checked={!!task?.done} disabled={locked || !l.text} aria-label={l.text} onChange={() => patchTask(l.id, { done: !task?.done })} />
              </span>
            )}
            {unclear && <span contentEditable={false}><b>{unclear.czas}</b> „{unclear.cytat}”: </span>}
            {text}
            {l.kind === 'task' && l.text && (
              <span contentEditable={false} className="task-meta">
                <input
                  type="text" className="plain" value={task?.wlasciciel ?? ''} placeholder={t.noOwner} aria-label={t.taskOwner} disabled={locked}
                  onChange={(e) => patchTask(l.id, { wlasciciel: e.target.value || null })}
                />
                {/* Words like "by Friday" described the old date. */}
                <Deadline task={task} disabled={locked} onPick={(date) => patchTask(l.id, { termin_data: date, termin_cytat: null })} />
                {task && <Evidence item={task} onShow={onShowSources} />}
              </span>
            )}
            {l.kind === 'point' && l.item && <span contentEditable={false}><Evidence item={l.item as Point} onShow={onShowSources} /></span>}
            {unclear && unclear.zrodla.length > 0 && (
              <span contentEditable={false}><button className="source" onClick={() => onShowSources(unclear.zrodla)}>{t.source}</button></span>
            )}
          </div>
        )
      })}
    </article>
  )
}
