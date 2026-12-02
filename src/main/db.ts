import { DatabaseSync } from 'node:sqlite'
import { randomUUID } from 'node:crypto'
import type { Meeting, Mode, Note, Segment, Source, SpokenLang } from '../shared/types'
import { markEcho } from '../core/echo'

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
    `)
    // Added after the first version; existing databases get the column here.
    if (!this.db.prepare('PRAGMA table_info(segments)').all().some((c: any) => c.name === 'kept')) {
      this.db.exec('ALTER TABLE segments ADD COLUMN kept INTEGER NOT NULL DEFAULT 0')
    }
    if (!this.db.prepare('PRAGMA table_info(meetings)').all().some((c: any) => c.name === 'spoken_lang')) {
      this.db.exec("ALTER TABLE meetings ADD COLUMN spoken_lang TEXT NOT NULL DEFAULT 'pl'")
    }
  }

  private toMeeting(r: any): Meeting {
    return {
      id: r.id, title: r.title, createdAt: r.created_at, mode: r.mode, durationMs: r.duration_ms,
      spokenLang: r.spoken_lang, myNotes: r.my_notes, note: r.note_json ? JSON.parse(r.note_json) : null,
    }
  }

  listMeetings(): Meeting[] {
    return this.db.prepare('SELECT * FROM meetings ORDER BY created_at DESC').all().map((r) => this.toMeeting(r))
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
