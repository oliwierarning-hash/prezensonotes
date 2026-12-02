import { deadlineLabel } from '../core/markdown'
import type { Note, Point, Task } from '../shared/types'
import { useI18n } from './i18n'

interface Props {
  note: Note
  onShowSources: (keys: string[]) => void
  onToggleTask: (index: number) => void
}

function Evidence({ item, onShow }: { item: Point | Task; onShow: (keys: string[]) => void }) {
  const { t } = useI18n()
  return (
    <>
      {item.pewnosc === 'do_weryfikacji' && (
        <span className="verify" title={item.ostrzezenia?.join('\n') ?? t.modelUnsure}>
          {t.toVerify}
        </span>
      )}
      {item.zrodla.length > 0 ? (
        <button className="source" title={`„${item.cytat}”`} onClick={() => onShow(item.zrodla)}>
          {t.source}
        </button>
      ) : (
        item.pochodzenie === 'notatki' && <span className="source" title={`„${item.cytat}”`}>{t.fromYourNotes}</span>
      )}
      {item.ostrzezenia && <small className="warnings">{item.ostrzezenia.join(' ')}</small>}
    </>
  )
}

export function EnhancedNote({ note, onShowSources, onToggleTask }: Props) {
  const { lang, t } = useI18n()
  const points = (items: Point[]) => (
    <ul>
      {items.map((p, i) => (
        <li key={i} className={p.pochodzenie === 'notatki' ? 'mine' : ''}>
          {p.tresc} <Evidence item={p} onShow={onShowSources} />
        </li>
      ))}
    </ul>
  )

  return (
    <article className="enhanced">
      <h2>{t.summary}</h2>
      <p>{note.podsumowanie}</p>

      {note.tematy.map((topic, i) => (
        <section key={i}>
          <h2>{topic.tytul}</h2>
          {points(topic.podpunkty)}
        </section>
      ))}

      {note.decyzje.length > 0 && (<><h2>{t.decisions}</h2>{points(note.decyzje)}</>)}
      {note.kwestie_otwarte.length > 0 && (<><h2>{t.openQuestions}</h2>{points(note.kwestie_otwarte)}</>)}

      {note.niejasnosci.length > 0 && (
        <>
          <h2>{t.unclear}</h2>
          <ul>
            {note.niejasnosci.map((u, i) => (
              <li key={i}>
                <b>{u.czas}</b> „{u.cytat}”: {u.problem}{' '}
                {u.zrodla.length > 0 && <button className="source" onClick={() => onShowSources(u.zrodla)}>{t.source}</button>}
              </li>
            ))}
          </ul>
        </>
      )}

      <h2>{t.actionPlan}</h2>
      {note.action_plan.length === 0 && <p>{t.noTasks}</p>}
      <ul className="tasks">
        {note.action_plan.map((task, i) => (
          <li key={i} className={task.done ? 'done' : ''}>
            <input type="checkbox" checked={!!task.done} onChange={() => onToggleTask(i)} aria-label={task.zadanie} />
            <div>
              <span className="task-text">{task.zadanie}</span>
              <div className="task-meta">
                <span>{task.wlasciciel ?? t.noOwner}</span>
                <span>{deadlineLabel(task, lang)}</span>
                <Evidence item={task} onShow={onShowSources} />
              </div>
            </div>
          </li>
        ))}
      </ul>
    </article>
  )
}
