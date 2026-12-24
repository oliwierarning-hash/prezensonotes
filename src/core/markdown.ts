import type { Note, Point, Task } from '../shared/types'
import { dict, type UiLang } from '../shared/i18n'

export function deadlineLabel(task: Task, lang: UiLang = 'pl'): string {
  const t = dict(lang)
  if (task.termin_data) return task.termin_cytat ? t.deadlineDated(task.termin_data, task.termin_cytat) : task.termin_data
  if (task.termin_cytat) return t.deadlineQuote(task.termin_cytat)
  return t.noDeadline
}

export function toMarkdown(meeting: { title: string }, note: Note, lang: UiLang = 'pl'): string {
  const t = dict(lang)
  const flag = (p: { pewnosc: string }) => (p.pewnosc === 'do_weryfikacji' ? ` ⚠ ${t.toVerify}` : '')
  const points = (items: Point[]) => items.map((p) => `- ${p.tresc}${flag(p)}`).join('\n')
  const out = [`# ${meeting.title}`, '', `## ${t.summary}`, '', note.podsumowanie]
  for (const topic of note.tematy) out.push('', ...(topic.tytul ? [`## ${topic.tytul}`, ''] : []), points(topic.podpunkty))
  if (note.decyzje.length) out.push('', `## ${t.decisions}`, '', points(note.decyzje))
  if (note.kwestie_otwarte.length) out.push('', `## ${t.openQuestions}`, '', points(note.kwestie_otwarte))
  if (note.niejasnosci.length) {
    out.push('', `## ${t.unclear}`, '')
    out.push(note.niejasnosci.map((u) => `- [${u.czas}] „${u.cytat}”: ${u.problem}`).join('\n'))
  }
  out.push('', `## ${t.actionPlan}`, '')
  out.push(
    note.action_plan.length
      ? note.action_plan
          .map((task) => `- [${task.done ? 'x' : ' '}] ${task.zadanie} | ${task.wlasciciel ?? t.noOwner} | ${deadlineLabel(task, lang)}${flag(task)}`)
          .join('\n')
      : t.noTasks,
  )
  return out.join('\n') + '\n'
}
