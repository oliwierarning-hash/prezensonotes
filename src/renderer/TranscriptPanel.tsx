import { useEffect, useRef, useState } from 'react'
import type { Segment } from '../shared/types'
import { useI18n } from './i18n'

export function formatTime(ms: number): string {
  const total = Math.floor(ms / 1000)
  return `${String(Math.floor(total / 60)).padStart(2, '0')}:${String(total % 60).padStart(2, '0')}`
}

interface Props {
  segments: Segment[]
  pending: number
  highlight: string[]
  onDelete: (id: number) => void
  onKeep: (id: number) => void
  onClose: () => void
}

export function TranscriptPanel({ segments, pending, highlight, onDelete, onKeep, onClose }: Props) {
  const [query, setQuery] = useState('')
  const { t } = useI18n()
  const [showEcho, setShowEcho] = useState(false)
  const list = useRef<HTMLDivElement>(null)
  const needle = query.trim().toLowerCase()
  const echoes = segments.filter((s) => s.echo === 'echo').length
  const visible = showEcho ? segments : segments.filter((s) => s.echo !== 'echo')
  const shown = needle ? visible.filter((s) => s.text.toLowerCase().includes(needle)) : visible

  useEffect(() => {
    if (highlight.length) {
      list.current?.querySelector(`[data-key="${CSS.escape(highlight[0])}"]`)?.scrollIntoView({ block: 'center' })
    } else if (list.current) {
      list.current.scrollTop = list.current.scrollHeight
    }
  }, [highlight, segments.length])

  return (
    <section className="transcript" aria-label={t.transcript}>
      <header>
        <input placeholder={t.searchTranscript} aria-label={t.searchTranscript} value={query} onChange={(e) => setQuery(e.target.value)} />
        {echoes > 0 && (
          <button onClick={() => setShowEcho(!showEcho)} aria-pressed={showEcho}>
            {showEcho ? t.hideEcho : t.showEcho(echoes)}
          </button>
        )}
        <button onClick={onClose}>{t.close}</button>
      </header>
      <div className="bubbles" ref={list}>
        {shown.length === 0 && <p className="empty">{needle ? t.noResults : t.transcriptEmpty}</p>}
        {shown.map((s) => (
          <div
            key={s.id}
            data-key={`s${s.id}`}
            className={`bubble ${s.source} ${s.echo ?? ''} ${highlight.includes(`s${s.id}`) ? 'highlight' : ''}`}
          >
            <p>{s.text}</p>
            <footer>
              {s.source === 'ja' ? t.me : t.themShort} · {formatTime(s.startMs)}
              {s.lowConfidence && ` · ${t.lowConfidence}`}
              {s.echo === 'echo' && ` · ${t.echoLabel}`}
              {s.echo === 'uncertain' && ` · ${t.maybeEcho}`}
              {s.echo && <button className="keep" onClick={() => onKeep(s.id)}>{t.myWords}</button>}
              <button onClick={() => onDelete(s.id)}>{t.deleteLower}</button>
            </footer>
          </div>
        ))}
        {pending > 0 && <p className="empty">{t.waitingTranscription(pending)}</p>}
      </div>
    </section>
  )
}
