import { DatabaseSync } from 'node:sqlite'
import { randomUUID } from 'node:crypto'
import type { Client, Meeting, Mode, Note, Segment, Source, SpokenLang } from '../shared/types'
import { markEcho } from '../core/echo'
import { slugify } from '../core/conversation'

export interface PendingChunk {
  id: number
  meetingId: string
  source: Source
  startMs: number
  endMs: number
  path: string
  attempts: number
}

export class Db {
  private db: DatabaseSync

  constructor(file: string) {
    this.db = new DatabaseSync(file)
    this.db.exec(`
      PRAGMA journal_mode = WAL;
      PRAGMA foreign_keys = ON;
      CREATE TABLE IF NOT EXISTS meetings (
        id TEXT PRIMARY KEY, title TEXT NOT NULL, created_at TEXT NOT NULL, mode TEXT NOT NULL,
        duration_ms INTEGER NOT NULL DEFAULT 0, my_notes TEXT NOT NULL DEFAULT '', note_json TEXT
      );
      CREATE TABLE IF NOT EXISTS segments (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        meeting_id TEXT NOT NULL REFERENCES meetings(id) ON DELETE CASCADE,
        source TEXT NOT NULL, start_ms INTEGER NOT NULL, end_ms INTEGER NOT NULL,
        text TEXT NOT NULL, low_confidence INTEGER NOT NULL DEFAULT 0
      );
      CREATE TABLE IF NOT EXISTS chunks (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        meeting_id TEXT NOT NULL REFERENCES meetings(id) ON DELETE CASCADE,
        source TEXT NOT NULL, start_ms INTEGER NOT NULL, end_ms INTEGER NOT NULL,
        path TEXT NOT NULL, attempts INTEGER NOT NULL DEFAULT 0
      );
      CREATE TABLE IF NOT EXISTS clients (
        id TEXT PRIMARY KEY, name TEXT NOT NULL, slug TEXT NOT NULL UNIQUE,
        kind TEXT NOT NULL DEFAULT 'prospect', email TEXT NOT NULL DEFAULT '', crm_id TEXT
      );
    `)
    // Added after the first version; existing databases get the column here.
    if (!this.db.prepare('PRAGMA table_info(segments)').all().some((c: any) => c.name === 'kept')) {
      this.db.exec('ALTER TABLE segments ADD COLUMN kept INTEGER NOT NULL DEFAULT 0')
    }
    if (!this.db.prepare('PRAGMA table_info(meetings)').all().some((c: any) => c.name === 'spoken_lang')) {
      this.db.exec("ALTER TABLE meetings ADD COLUMN spoken_lang TEXT NOT NULL DEFAULT 'pl'")
    }
    const columns = this.db.prepare('PRAGMA table_info(meetings)').all().map((c: any) => c.name)
    if (!columns.includes('client_id')) this.db.exec('ALTER TABLE meetings ADD COLUMN client_id TEXT REFERENCES clients(id)')
    if (!columns.includes('conversation_no')) this.db.exec('ALTER TABLE meetings ADD COLUMN conversation_no INTEGER')
    if (!columns.includes('sent_json')) this.db.exec('ALTER TABLE meetings ADD COLUMN sent_json TEXT')
  }

  private toClient(r: any): Client {
    return { id: r.id, name: r.name, slug: r.slug, kind: r.kind, email: r.email, crmId: r.crm_id }
  }

  listClients(): Client[] {
    return this.db.prepare('SELECT * FROM clients').all().map((r) => this.toClient(r))
      .sort((a, b) => a.name.localeCompare(b.name, 'pl'))
  }

  /** Finds the client by name or adds a new one. An empty name removes the client from the meeting. */
  setMeetingClient(meetingId: string, rawName: string): void {
    const meeting = this.getMeeting(meetingId)
    if (!meeting) return
    const name = rawName.replace(/\s+/g, ' ').trim()
    const key = name.toLocaleLowerCase('pl')
    const clients = this.listClients()
    let client = name ? clients.find((c) => c.name.toLocaleLowerCase('pl') === key) : undefined
    if (meeting.client && meeting.client.id === client?.id) return
    this.transaction(() => {
      if (name && !client) {
        const base = slugify(name)
        let slug = base
        for (let i = 2; clients.some((c) => c.slug === slug); i++) slug = `${base}-${i}`
        const id = randomUUID()
        this.db.prepare('INSERT INTO clients (id, name, slug) VALUES (?, ?, ?)').run(id, name, slug)
        client = { id, name, slug, kind: 'prospect', email: '', crmId: null }
      }
      this.db.prepare('UPDATE meetings SET client_id = NULL, conversation_no = NULL WHERE id = ?').run(meetingId)
      if (client) {
        const { before, after } = this.neighbours(client.id, meeting.createdAt)
        const no = before === null && after !== null && after > 1 ? after - 1 : (before ?? 0) + 1
        if (after !== null && after <= no) this.shiftLater(client.id, meeting.createdAt, no - after + 1)
        this.db.prepare('UPDATE meetings SET client_id = ?, conversation_no = ? WHERE id = ?').run(client.id, no, meetingId)
      }
      // A mistyped name should not stay on the list.
      if (meeting.client && !meeting.client.crmId) {
        this.db.prepare('DELETE FROM clients WHERE id = ? AND NOT EXISTS (SELECT 1 FROM meetings WHERE client_id = clients.id)')
          .run(meeting.client.id)
      }
    })
  }

  private neighbours(clientId: string, createdAt: string): { before: number | null; after: number | null } {
    const get = (sql: string) => (this.db.prepare(sql).get(clientId, createdAt) as any).n as number | null
    return {
      before: get('SELECT MAX(conversation_no) AS n FROM meetings WHERE client_id = ? AND created_at < ?'),
      after: get('SELECT MIN(conversation_no) AS n FROM meetings WHERE client_id = ? AND created_at > ?'),
    }
  }

  private shiftLater(clientId: string, createdAt: string, by: number): void {
    this.db.prepare('UPDATE meetings SET conversation_no = conversation_no + ? WHERE client_id = ? AND created_at > ?')
      .run(by, clientId, createdAt)
  }

  /** Corrects a number, e.g. when earlier conversations were not recorded. Later ones move with it. */
  setConversationNo(meetingId: string, no: number): boolean {
    const meeting = this.getMeeting(meetingId)
    if (!meeting?.client || !Number.isInteger(no) || no < 1 || no > 9999) return false
    if (no <= (this.neighbours(meeting.client.id, meeting.createdAt).before ?? 0)) return false
    this.transaction(() => {
      this.shiftLater(meeting.client!.id, meeting.createdAt, no - meeting.conversationNo!)
      this.db.prepare('UPDATE meetings SET conversation_no = ? WHERE id = ?').run(no, meetingId)
    })
    return true
  }

  updateClient(id: string, patch: { kind?: Client['kind']; email?: string }): void {
    if (patch.kind === 'client' || patch.kind === 'prospect') {
      this.db.prepare('UPDATE clients SET kind = ? WHERE id = ?').run(patch.kind, id)
    }
    if (typeof patch.email === 'string') {
      this.db.prepare('UPDATE clients SET email = ? WHERE id = ?').run(patch.email.trim().toLowerCase(), id)
    }
  }

  markSent(meetingId: string, sent: { path: string; at: string; payload: string }): void {
    this.db.prepare('UPDATE meetings SET sent_json = ? WHERE id = ?').run(JSON.stringify(sent), meetingId)
  }

  private transaction(run: () => void): void {
    this.db.exec('BEGIN')
    try {
      run()
      this.db.exec('COMMIT')
    } catch (error) {
      this.db.exec('ROLLBACK')
      throw error
    }
  }

  private toMeeting(r: any, clients = this.listClients()): Meeting {
    return {
      client: clients.find((c) => c.id === r.client_id) ?? null, conversationNo: r.conversation_no ?? null,
      sent: r.sent_json ? JSON.parse(r.sent_json) : null,
      id: r.id, title: r.title, createdAt: r.created_at, mode: r.mode, durationMs: r.duration_ms,
      spokenLang: r.spoken_lang, myNotes: r.my_notes, note: r.note_json ? JSON.parse(r.note_json) : null,
    }
  }

  listMeetings(): Meeting[] {
    const clients = this.listClients()
    return this.db.prepare('SELECT * FROM meetings ORDER BY created_at DESC').all().map((r) => this.toMeeting(r, clients))
  }

  getMeeting(id: string): Meeting | null {
    const row = this.db.prepare('SELECT * FROM meetings WHERE id = ?').get(id)
    return row ? this.toMeeting(row) : null
  }

  createMeeting(mode: Mode, spokenLang: SpokenLang = 'pl', title = mode === 'mikrofon' ? 'Notatka głosowa' : 'Nowe spotkanie'): Meeting {
    const id = randomUUID()
    this.db.prepare('INSERT INTO meetings (id, title, created_at, mode, spoken_lang) VALUES (?, ?, ?, ?, ?)')
      .run(id, title, new Date().toISOString(), mode, spokenLang)
    return this.getMeeting(id)!
  }

  updateMeeting(
    id: string,
    patch: { title?: string; myNotes?: string; note?: Note; durationMs?: number; spokenLang?: SpokenLang },
  ): void {
    if (patch.spokenLang !== undefined) {
      this.db.prepare('UPDATE meetings SET spoken_lang = ? WHERE id = ?').run(patch.spokenLang, id)
    }
    const set = (column: string, value: string | number) =>
      this.db.prepare(`UPDATE meetings SET ${column} = ? WHERE id = ?`).run(value, id)
    if (patch.title !== undefined) set('title', patch.title)
    if (patch.myNotes !== undefined) set('my_notes', patch.myNotes)
    if (patch.note !== undefined) set('note_json', JSON.stringify(patch.note))
    if (patch.durationMs !== undefined) set('duration_ms', Math.round(patch.durationMs))
  }

  deleteMeeting(id: string): void {
    this.db.prepare('DELETE FROM meetings WHERE id = ?').run(id)
  }

  listSegments(meetingId: string): Segment[] {
    const rows = this.db.prepare('SELECT * FROM segments WHERE meeting_id = ? ORDER BY start_ms, id').all(meetingId)
    return markEcho(rows.map((r: any) => ({
      id: r.id, source: r.source, startMs: r.start_ms, endMs: r.end_ms, text: r.text,
      lowConfidence: !!r.low_confidence, kept: !!r.kept,
    })))
  }

  keepSegment(id: number): void {
    this.db.prepare('UPDATE segments SET kept = 1 WHERE id = ?').run(id)
  }

  deleteSegment(id: number): void {
    this.db.prepare('DELETE FROM segments WHERE id = ?').run(id)
  }

  addChunk(c: Omit<PendingChunk, 'id' | 'attempts'>): void {
    this.db.prepare('INSERT INTO chunks (meeting_id, source, start_ms, end_ms, path) VALUES (?, ?, ?, ?, ?)')
      .run(c.meetingId, c.source, c.startMs, c.endMs, c.path)
  }

  private toChunk(r: any): PendingChunk {
    return {
      id: r.id, meetingId: r.meeting_id, source: r.source, startMs: r.start_ms, endMs: r.end_ms,
      path: r.path, attempts: r.attempts,
    }
  }

  /** Oldest chunk that has not been given up on. */
  nextChunk(maxAttempts: number): PendingChunk | null {
    const row = this.db.prepare('SELECT * FROM chunks WHERE attempts < ? ORDER BY id LIMIT 1').get(maxAttempts)
    return row ? this.toChunk(row) : null
  }

  chunksOf(meetingId: string): PendingChunk[] {
    return this.db.prepare('SELECT * FROM chunks WHERE meeting_id = ?').all(meetingId).map((r) => this.toChunk(r))
  }

  pendingCounts(): Record<string, number> {
    const rows = this.db.prepare('SELECT meeting_id, COUNT(*) AS n FROM chunks GROUP BY meeting_id').all() as any[]
    return Object.fromEntries(rows.map((r) => [r.meeting_id, r.n]))
  }

  failChunk(id: number): void {
    this.db.prepare('UPDATE chunks SET attempts = attempts + 1 WHERE id = ?').run(id)
  }

  resetAttempts(): void {
    this.db.exec('UPDATE chunks SET attempts = 0')
  }

  /** Stores the transcript of a chunk and removes the chunk in one transaction. */
  completeChunk(chunk: PendingChunk, segments: Omit<Segment, 'id'>[]): void {
    this.db.exec('BEGIN')
    try {
      const insert = this.db.prepare(
        'INSERT INTO segments (meeting_id, source, start_ms, end_ms, text, low_confidence) VALUES (?, ?, ?, ?, ?, ?)',
      )
      for (const s of segments) {
        insert.run(chunk.meetingId, s.source, s.startMs, s.endMs, s.text, s.lowConfidence ? 1 : 0)
      }
      this.db.prepare('DELETE FROM chunks WHERE id = ?').run(chunk.id)
      this.db.exec('COMMIT')
    } catch (error) {
      this.db.exec('ROLLBACK')
      throw error
    }
  }

  close(): void {
    this.db.close()
  }
}
