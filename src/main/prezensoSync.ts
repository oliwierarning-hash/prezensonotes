// Sends conversations to a private GitHub repository through the GitHub CLI, so the app stores no
// GitHub token. Everything for one click goes in one commit. When the CRM has its own endpoint,
// send the same Conversation there instead of (or next to) sendToGitHub.
import { execFile } from 'node:child_process'
import type { Meeting } from '../shared/types'
import type { Dict } from '../shared/i18n'
import type { Db } from './db'
import {
  clientIndex, conversationMarkdown, conversationPath, ROOT, toConversation, type Conversation,
} from '../core/conversation'

/** Separate from main, because a push to main deploys prezenso.pl. */
export const BRANCH = 'notatki'
export type Gh = (args: string[], input?: unknown) => Promise<any>

export class GhError extends Error {
  constructor(message: string, public status: number) {
    super(message)
  }
}

export const runGh: Gh = (args, input) => new Promise((resolve, reject) => {
  const child = execFile(
    'gh', ['api', ...args, ...(input === undefined ? [] : ['--input', '-'])],
    { windowsHide: true, timeout: 60_000, maxBuffer: 32 * 1024 * 1024, env: { ...process.env, GH_PROMPT_DISABLED: '1' } },
    (error, stdout, stderr) => {
      if (!error) return resolve(stdout ? JSON.parse(stdout) : null)
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return reject(new GhError('gh', -1))
      const status = Number(/HTTP (\d{3})/.exec(stderr)?.[1] ?? (/gh auth login/.test(stderr) ? 401 : 0))
      reject(new GhError(stderr.trim().split('\n')[0] || error.message, status))
    },
  )
  child.stdin?.on('error', () => {}) // gh may exit before reading; the callback above reports it
  child.stdin?.end(input === undefined ? '' : JSON.stringify(input))
})

export interface Plan {
  files: Record<string, string>
  remove: string[]
  sent: { id: string; path: string; payload: string }[]
}

/** What has to change in the repository so that it shows this meeting. */
export function planSend(db: Db, meeting: Meeting): Plan {
  const files: Record<string, string> = {}
  const remove: string[] = []
  const sent: Plan['sent'] = []
  const slug = meeting.client!.slug
  const all = db.listMeetings()
  const parse = (m: Meeting) => JSON.parse(m.sent!.payload) as Conversation
  const index = new Map<string, { conversation: Conversation; path: string }>()

  for (const m of all.filter((x) => x.client?.id === meeting.client!.id)) {
    // A corrected number moves later conversations too, so those already sent are refreshed.
    const renumbered = !!m.sent && parse(m).conversation_number !== m.conversationNo
    if (m.id !== meeting.id && !renumbered) continue
    const conversation = toConversation(m)
    if (!conversation) continue
    const path = conversationPath(conversation, slug)
    files[`${path}.json`] = JSON.stringify(conversation, null, 2) + '\n'
    files[`${path}.md`] = conversationMarkdown(conversation)
    if (m.sent && m.sent.path !== path) remove.push(`${m.sent.path}.json`, `${m.sent.path}.md`)
    sent.push({ id: m.id, path, payload: JSON.stringify(conversation) })
    index.set(m.id, { conversation, path })
  }
  const folder = (path: string) => path.slice(0, path.lastIndexOf('/'))
  const inFolder = (dir: string) => all
    .filter((m) => m.sent && folder(m.sent.path) === dir && !index.has(m.id))
    .map((m) => ({ conversation: parse(m), path: m.sent!.path }))

  const dir = `${ROOT}/${slug}`
  files[`${dir}/README.md`] = clientIndex([...inFolder(dir), ...index.values()])
  files[`${dir}/klient.json`] = JSON.stringify(toConversation(meeting)!.client, null, 2) + '\n'

  // The meeting used to belong to someone else: clean up that folder.
  for (const old of new Set(remove.map(folder))) {
    if (old === dir) continue
    const left = inFolder(old)
    if (left.length) files[`${old}/README.md`] = clientIndex(left)
    else remove.push(`${old}/README.md`, `${old}/klient.json`)
  }
  return { files, remove, sent }
}

export async function sendToGitHub(repo: string, plan: Plan, message: string, t: Dict, gh: Gh = runGh): Promise<void> {
  const base = `repos/${repo}`
  try {
    // Client data must never land in a public repository.
    if ((await gh([base])).private !== true) throw new Error(t.sendRepoPublic(repo))
    for (let attempt = 1; ; attempt++) {
      const parent = (await gh([`${base}/git/ref/heads/${BRANCH}`])).object.sha
      const tree = (await gh([`${base}/git/commits/${parent}`])).tree.sha
      const existing = new Set((await gh([`${base}/git/trees/${tree}?recursive=1`])).tree.map((e: any) => e.path))
      const entry = { mode: '100644', type: 'blob' }
      const next = await gh(['-X', 'POST', `${base}/git/trees`], {
        base_tree: tree,
        tree: [
          ...Object.entries(plan.files).map(([path, content]) => ({ path, ...entry, content })),
          ...plan.remove.filter((path) => existing.has(path)).map((path) => ({ path, ...entry, sha: null })),
        ],
      })
      if (next.sha === tree) return
      const commit = await gh(['-X', 'POST', `${base}/git/commits`], { message, tree: next.sha, parents: [parent] })
      try {
        await gh(['-X', 'PATCH', `${base}/git/refs/heads/${BRANCH}`], { sha: commit.sha, force: false })
        return
      } catch (error) {
        // Someone else saved in the meantime: start again from the new state.
        if (attempt >= 3 || !(error instanceof GhError) || ![409, 422].includes(error.status)) throw error
      }
    }
  } catch (error) {
    if (!(error instanceof GhError)) throw error
    if (error.status === -1) throw new Error(t.sendNoGh)
    if (error.status === 401) throw new Error(t.sendNoLogin)
    if (error.status === 404) throw new Error(t.sendNoAccess(repo, BRANCH))
    throw new Error(t.sendFailed(error.message))
  }
}
