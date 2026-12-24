// The record of one conversation as Prezenso receives it. The same JSON goes to GitHub today and
// can go to the CRM later, so change VERSION whenever a field changes its meaning.
import type { Client, Meeting, Note } from '../shared/types'
import { toMarkdown } from './markdown'

export const VERSION = 1
export const ROOT = 'notatki/klienci'

export interface Conversation {
  version: number
  /** Id of the meeting in PrezensoNotes. Never changes, so the CRM can ignore repeats. */
  external_id: string
  source: 'meeting' | 'voice'
  happened_at: string
  duration_s: number
  title: string
  conversation_number: number
  client: { id: string; name: string; kind: Client['kind']; email: string; crm_id: string | null }
  note: Note
}

export function toConversation(m: Meeting): Conversation | null {
  if (!m.client || !m.note || !m.conversationNo) return null
  const { id, name, kind, email, crmId } = m.client
  return {
    version: VERSION, external_id: m.id, source: m.mode === 'mikrofon' ? 'voice' : 'meeting',
    happened_at: m.createdAt, duration_s: Math.round(m.durationMs / 1000), title: m.title,
    conversation_number: m.conversationNo, client: { id, name, kind, email, crm_id: crmId }, note: m.note,
  }
}

/** True when what was sent is no longer what the app shows. */
export function changedSinceSent(m: Meeting): boolean {
  return !!m.sent && m.sent.payload !== JSON.stringify(toConversation(m))
}

export function slugify(name: string): string {
  return name.replace(/ł/g, 'l').replace(/Ł/g, 'L').normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 60).replace(/^-+|-+$/g, '') || 'klient'
}

const day = (iso: string) => new Date(iso).toLocaleDateString('sv-SE', { timeZone: 'Europe/Warsaw' })

/** Path without the extension. It has no number in it, because numbers can be corrected later. */
export function conversationPath(c: Conversation, slug: string): string {
  return `${ROOT}/${slug}/${day(c.happened_at)}_${c.external_id.slice(0, 8)}`
}

export function conversationMarkdown(c: Conversation): string {
  const head = `> ${c.client.name} · rozmowa nr ${c.conversation_number} · ${day(c.happened_at)} · ${Math.round(c.duration_s / 60)} min\n\n`
  return head + toMarkdown(c, c.note)
}

const cell = (text: string) => text.replace(/\s+/g, ' ').replace(/\|/g, '\\|')

/** Overview of one client: every conversation with what was agreed and what is still to do. */
export function clientIndex(items: { conversation: Conversation; path: string }[]): string {
  const sorted = [...items].sort((a, b) => b.conversation.conversation_number - a.conversation.conversation_number)
  const { client } = sorted[0].conversation
  const out = [
    `# ${client.name}`, '', `${client.kind === 'client' ? 'Klient' : 'Potencjalny klient'}. Plik tworzy PrezensoNotes, nie edytuj go ręcznie.`,
    '', '| Nr | Data | Rozmowa |', '|---|---|---|',
    ...sorted.map(({ conversation: c, path }) =>
      `| ${c.conversation_number} | ${day(c.happened_at)} | [${cell(c.title).replace(/[[\]]/g, '')}](${path.split('/').pop()}.md) |`),
  ]
  for (const { conversation: c } of sorted) {
    const tasks = c.note.action_plan.filter((t) => !t.done)
    out.push('', `## Rozmowa nr ${c.conversation_number}, ${day(c.happened_at)}`, '', c.note.podsumowanie)
    if (c.note.decyzje.length) out.push('', '**Ustalenia**', '', ...c.note.decyzje.map((d) => `- ${d.tresc}${d.pewnosc === 'do_weryfikacji' ? ' ⚠ do weryfikacji' : ''}`))
    if (tasks.length) out.push('', '**Otwarte zadania**', '', ...tasks.map((t) => `- ${t.zadanie} (${t.wlasciciel ?? 'właściciel nie ustalony'}, ${t.termin_data ?? t.termin_cytat ?? 'bez terminu'})`))
  }
  return out.join('\n') + '\n'
}
