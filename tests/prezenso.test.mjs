import test from 'node:test'
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'

const require = createRequire(import.meta.url)
const { Db } = require('../dist/main/main/db.js')
const { dict } = require('../dist/main/shared/i18n.js')
const { planSend, sendToGitHub, GhError } = require('../dist/main/main/prezensoSync.js')
const { changedSinceSent, slugify } = require('../dist/main/core/conversation.js')
const t = dict('pl')

const note = (podsumowanie = 'S') => ({
  podsumowanie, tematy: [], kwestie_otwarte: [], niejasnosci: [],
  decyzje: [{ tresc: 'Kwota 420 tys.', pewnosc: 'pewne', pochodzenie: 'transkrypcja', zrodla: ['s1'], cytat: 'c' }],
  action_plan: [{ zadanie: 'Wysłać porównanie', wlasciciel: 'Ja', termin_cytat: 'jutro', termin_data: '2027-01-13', pewnosc: 'pewne', pochodzenie: 'transkrypcja', zrodla: ['s1'], cytat: 'c' }],
})
async function meetings(db, count) {
  const out = []
  for (let i = 0; i < count; i++) {
    out.push(db.createMeeting('spotkanie').id)
    db.updateMeeting(out[i], { note: note(`Rozmowa ${i}`) })
    await new Promise((r) => setTimeout(r, 3)) // the order comes from the creation time
  }
  return out
}
const numbers = (db, ids) => ids.map((id) => db.getMeeting(id).conversationNo)
const markAll = (db, plan) => plan.sent.forEach((s) => db.markSent(s.id, { ...s, at: '2027-01-12T10:00:00Z' }))

test('conversations are numbered per client, in the order they took place', async () => {
  const db = new Db(':memory:')
  const [a, b, c, other] = await meetings(db, 4)
  db.setMeetingClient(b, 'Jan Łoś')
  db.setMeetingClient(c, '  jan   łoś ')
  db.setMeetingClient(other, 'Ewa Nowak')
  assert.equal(db.listClients().length, 2)
  assert.deepEqual(numbers(db, [b, c, other]), [1, 2, 1])
  db.setMeetingClient(a, 'Jan Łoś') // an older one added late moves the rest
  assert.deepEqual(numbers(db, [a, b, c]), [1, 2, 3])
  assert.equal(db.setConversationNo(a, 4), true) // three talks before the app
  assert.deepEqual(numbers(db, [a, b, c]), [4, 5, 6])
  assert.equal(db.setConversationNo(b, 4), false)
  db.deleteMeeting(b)
  assert.deepEqual(numbers(db, [a, c]), [4, 6])
  db.setMeetingClient(other, 'Ewa Nowakowska') // the mistyped client disappears
  assert.deepEqual(db.listClients().map((x) => x.name), ['Ewa Nowakowska', 'Jan Łoś'])
  db.close()
})

test('different people with the same folder name do not share a folder', async () => {
  const db = new Db(':memory:')
  const [a, b] = await meetings(db, 2)
  db.setMeetingClient(a, 'Jan Łoś')
  db.setMeetingClient(b, 'Jan Los')
  assert.deepEqual(db.listClients().map((c) => c.slug).sort(), ['jan-los', 'jan-los-2'])
  assert.equal(slugify('../../'), 'klient')
  db.close()
})

test('a sent conversation has everything the CRM needs and no transcript', async () => {
  const db = new Db(':memory:')
  const [a, b] = await meetings(db, 2)
  for (const id of [a, b]) db.setMeetingClient(id, 'Jan Łoś')
  db.updateMeeting(a, { myNotes: 'PRYWATNE' })
  const first = planSend(db, db.getMeeting(a))
  markAll(db, first)
  const plan = planSend(db, db.getMeeting(b))
  const path = Object.keys(plan.files).find((p) => p.endsWith(`_${b.slice(0, 8)}.json`))
  assert.match(path, /^notatki\/klienci\/jan-los\/\d{4}-\d\d-\d\d_/)
  const json = JSON.parse(plan.files[path])
  assert.equal(json.external_id, b)
  assert.equal(json.conversation_number, 2)
  assert.deepEqual([json.client.name, json.client.kind, json.client.crm_id], ['Jan Łoś', 'prospect', null])
  assert.doesNotMatch(JSON.stringify([first, plan]), /PRYWATNE/)
  const index = plan.files['notatki/klienci/jan-los/README.md']
  assert.match(index, /Rozmowa nr 2[\s\S]*Rozmowa nr 1/)
  assert.match(index, /Kwota 420 tys\.[\s\S]*Wysłać porównanie \(Ja, 2027-01-13\)/)
  assert.equal(plan.sent.length, 1)
  db.close()
})

test('a changed number or client also corrects what was sent before', async () => {
  const db = new Db(':memory:')
  const [a, b] = await meetings(db, 2)
  for (const id of [a, b]) {
    db.setMeetingClient(id, 'Jan Łoś')
    markAll(db, planSend(db, db.getMeeting(id)))
  }
  assert.equal(changedSinceSent(db.getMeeting(a)), false)
  db.setConversationNo(a, 3)
  assert.equal(changedSinceSent(db.getMeeting(b)), true)
  const renumbered = planSend(db, db.getMeeting(a))
  assert.equal(renumbered.sent.length, 2)
  assert.deepEqual(renumbered.remove, [])
  markAll(db, renumbered)

  const old = db.getMeeting(b).sent.path
  db.setMeetingClient(b, 'Ewa Nowak')
  const moved = planSend(db, db.getMeeting(b))
  assert.deepEqual(moved.remove, [`${old}.json`, `${old}.md`])
  assert.doesNotMatch(moved.files['notatki/klienci/jan-los/README.md'], /Rozmowa nr 4/)
  markAll(db, moved)
  db.setMeetingClient(a, 'Ewa Nowak')
  assert.ok(planSend(db, db.getMeeting(a)).remove.includes('notatki/klienci/jan-los/klient.json'))
  db.close()
})

function fakeGh({ isPrivate = true, conflicts = 0 } = {}) {
  const calls = []
  const gh = async (args, input) => {
    const url = args.at(-1)
    calls.push([args[1] === 'POST' || args[1] === 'PATCH' ? args[1] : 'GET', url, input])
    if (url === 'repos/o/r') return { private: isPrivate }
    if (args[1] === 'PATCH' && conflicts-- > 0) throw new GhError('Update is not a fast forward', 422)
    if (url.includes('/git/ref/')) return { object: { sha: 'c1' } }
    if (url.includes('/git/commits/')) return { tree: { sha: 't1' } }
    if (url.includes('recursive')) return { tree: [{ path: 'old.md' }] }
    return { sha: 'new' }
  }
  return { gh, calls }
}
const plan = { files: { 'a.md': 'x' }, remove: ['old.md', 'missing.md'], sent: [] }

test('nothing is sent to a public repository', async () => {
  const { gh, calls } = fakeGh({ isPrivate: false })
  await assert.rejects(sendToGitHub('o/r', plan, 'm', t, gh), /publiczne/)
  assert.equal(calls.length, 1)
})

test('one commit on the notes branch, retried when someone else was faster', async () => {
  const { gh, calls } = fakeGh({ conflicts: 1 })
  await sendToGitHub('o/r', plan, 'm', t, gh)
  const patches = calls.filter(([method]) => method === 'PATCH')
  assert.equal(patches.length, 2)
  assert.ok(patches.every(([, url, body]) => url.endsWith('heads/notatki') && body.force === false))
  const tree = calls.find(([, url]) => url.endsWith('/git/trees'))[2].tree
  assert.deepEqual(tree.map((e) => [e.path, e.sha]), [['a.md', undefined], ['old.md', null]])
  await assert.rejects(sendToGitHub('o/r', plan, 'm', t, async () => { throw new GhError('x', 404) }), /gałęzi/)
})
