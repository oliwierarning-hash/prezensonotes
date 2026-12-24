import { useEffect, useState } from 'react'
import type { Client, Meeting } from '../shared/types'
import { useI18n } from './i18n'

/** Who the conversation was with and which one it was. Fields save when you leave them. */
export function ClientBar({ meeting, apply }: { meeting: Meeting; apply: (change: Promise<Meeting[]>) => Promise<void> }) {
  const [clients, setClients] = useState<Client[]>([])
  // Bumped after every change, so a rejected value goes back to the saved one.
  const [version, setVersion] = useState(0)
  const { t } = useI18n()
  const { client, conversationNo } = meeting

  useEffect(() => void window.api.listClients().then(setClients), [client?.id])

  const save = (change: Promise<Meeting[]>) => void apply(change).then(() => setVersion((v) => v + 1))
  const onEnter = (e: React.KeyboardEvent<HTMLInputElement>) => e.key === 'Enter' && e.currentTarget.blur()

  return (
    <div className="client-bar">
      <label>
        {t.client}
        <input
          key={`name-${client?.id}-${version}`} list="clients" defaultValue={client?.name ?? ''} placeholder={t.clientPlaceholder}
          maxLength={120} onKeyDown={onEnter}
          onBlur={(e) => e.target.value.trim() !== (client?.name ?? '') && save(window.api.setMeetingClient(meeting.id, e.target.value))}
        />
        <datalist id="clients">{clients.map((c) => <option key={c.id} value={c.name} />)}</datalist>
      </label>
      {client && (
        <>
          <label>
            {t.conversationNo}
            <input
              key={`no-${client.id}-${conversationNo}-${version}`} className="no" type="number" min={1} defaultValue={conversationNo ?? 1}
              onKeyDown={onEnter}
              onBlur={(e) => Number(e.target.value) !== conversationNo && save(window.api.setConversationNo(meeting.id, Number(e.target.value)))}
            />
          </label>
          <label>
            {t.clientKind}
            <select value={client.kind} onChange={(e) => save(window.api.updateClient(client.id, { kind: e.target.value as Client['kind'] }))}>
              <option value="prospect">{t.kindProspect}</option>
              <option value="client">{t.kindClient}</option>
            </select>
          </label>
          <label>
            {t.clientEmail}
            <input
              key={`email-${client.id}-${version}`} type="email" defaultValue={client.email} onKeyDown={onEnter}
              onBlur={(e) => e.target.value.trim() !== client.email && save(window.api.updateClient(client.id, { email: e.target.value }))}
            />
          </label>
        </>
      )}
    </div>
  )
}
