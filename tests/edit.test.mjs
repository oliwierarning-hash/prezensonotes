import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'

const require = createRequire(import.meta.url)
const { applyEdits, assertEditShape, noteForModel } = require('../dist/main/core/editNote.js')
const { fromLines, joinWithNext, joinWithPrevious, replaceText, setTask, toLines } = require('../dist/main/core/noteText.js')
const { toMarkdown } = require('../dist/main/core/markdown.js')
const { voiceEdit } = require('../dist/main/main/voiceEdit.js')
const { askModel } = require('../dist/main/main/providers.js')
const { ApiError } = require('../dist/main/main/groq.js')
const { dict } = require('../dist/main/shared/i18n.js')

const point = (tresc) => ({ tresc, pewnosc: 'do_weryfikacji', pochodzenie: 'transkrypcja', zrodla: ['s1'], cytat: 'x', ostrzezenia: ['y'] })
const task = (zadanie, extra) => ({ ...point(''), tresc: undefined, zadanie, wlasciciel: 'Ja', termin_cytat: 'jutro', termin_data: '2027-01-13', ...extra })
const sample = () => JSON.parse(JSON.stringify({
  podsumowanie: 'Rozmowa z Kowalskim.',
  tematy: [{ tytul: 'Kredyt', podpunkty: [point('A'), point('B')] }, { tytul: 'Dom', podpunkty: [point('C')] }],
  decyzje: [point('D1'), point('D2')], kwestie_otwarte: [point('O1')],
  niejasnosci: [{ czas: '00:01', cytat: 'q', problem: 'p', zrodla: [] }],
  action_plan: [task('Wysłać ofertę'), task('Zadzwonić', { done: true })],
}))
const op = (rodzaj, cel, extra = {}) => ({
  rodzaj, cel, pola: [], tekst: null, wlasciciel: null, termin_slowa: null, termin_data: null, wykonane: null, ...extra,
})

test('an edit changes only its target and keeps the source', () => {
  const before = sample()
  const { note, applied } = applyEdits(before, [op('zmien', 't1.2', { pola: ['tekst'], tekst: 'B2' })])
  assert.equal(applied, 1)
  assert.deepEqual(before, sample())
  const changed = note.tematy[0].podpunkty[1]
  assert.deepEqual([changed.tresc, changed.pewnosc, changed.edycja, changed.ostrzezenia, changed.zrodla], ['B2', 'pewne', 'glosowa', undefined, ['s1']])
  changed.tresc = 'B'; Object.assign(changed, point('B')); delete changed.edycja; delete note.edytowano
  assert.deepEqual(note, before)
})

test('ids mean the note from before the correction, also after a removal', () => {
  const { note } = applyEdits(sample(), [op('usun', 'd1'), op('zmien', 'd2', { pola: ['tekst'], tekst: 'nowa' }), op('usun', 't1.1'), op('usun', 'n1')])
  assert.deepEqual(note.decyzje.map((d) => d.tresc), ['nowa'])
  assert.deepEqual(note.tematy[0].podpunkty.map((p) => p.tresc), ['B'])
  assert.equal(note.niejasnosci.length, 0)
})

test('only the listed task fields change', () => {
  const { note } = applyEdits(sample(), [
    op('zmien', 'z1', { pola: ['termin'], termin_slowa: 'do piątku', termin_data: '2027-01-15' }),
    op('zmien', 'z2', { pola: ['wykonane'], wykonane: false }),
  ])
  const [a, b] = note.action_plan
  assert.deepEqual([a.zadanie, a.wlasciciel, a.termin_cytat, a.termin_data], ['Wysłać ofertę', 'Ja', 'do piątku', '2027-01-15'])
  assert.deepEqual([b.done, b.pewnosc, b.edycja], [false, 'do_weryfikacji', undefined])
  const cleared = applyEdits(sample(), [op('zmien', 'z1', { pola: ['termin', 'wlasciciel'] })]).note.action_plan[0]
  assert.deepEqual([cleared.termin_cytat, cleared.termin_data, cleared.wlasciciel], [null, null, null])
})

test('new topics, points and tasks can be added; a false date is dropped', () => {
  const { note, applied } = applyEdits(sample(), [
    op('dodaj', 'tematy', { tekst: 'Auto' }), op('dodaj', 't3', { tekst: 'Nowe auto' }),
    op('dodaj', 'action_plan', { tekst: 'Umówić', pola: ['tekst', 'termin'], termin_slowa: 'w lutym', termin_data: '2027-02-30' }),
  ])
  assert.equal(applied, 3)
  assert.equal(note.tematy[2].podpunkty[0].tresc, 'Nowe auto')
  assert.deepEqual([note.action_plan[2].termin_cytat, note.action_plan[2].termin_data], ['w lutym', null])
})

test('operations that point at nothing are counted, not guessed', () => {
  const bad = [
    op('usun', 'd9'), op('usun', 'podsumowanie'), op('zmien', 't0', { pola: ['tekst'], tekst: 'x' }), op('dodaj', 't9', { tekst: 'x' }),
    op('zmien', 'd1.1', { pola: ['tekst'], tekst: 'x' }), op('dodaj', 'decyzje', { tekst: ' ' }), op('usun', 'constructor'), op('zmien', 'd1'),
  ]
  const { note, applied, skipped } = applyEdits(sample(), bad)
  assert.deepEqual([applied, skipped], [0, bad.length])
  delete note.edytowano
  assert.deepEqual(note, sample())
  assert.throws(() => assertEditShape({ operacje: [{ rodzaj: 'x' }], niejasne: null }))
})

test('every id shown to the model can be edited', () => {
  const ids = [...JSON.stringify(noteForModel(sample())).matchAll(/"id":"([^"]+)"/g)].map((m) => m[1])
  assert.equal(ids.length, 12)
  for (const id of ids) assert.equal(applyEdits(sample(), [op('zmien', id, { pola: ['tekst'], tekst: 'inna' })]).applied, 1, id)
})

const at = (lines, text) => lines.findIndex((l) => l.text === text)
const texts = (note) => ({
  t: note.tematy.map((t) => [t.tytul, ...t.podpunkty.map((p) => p.tresc)]), d: note.decyzje.map((p) => p.tresc),
  z: note.action_plan.map((t) => t.zadanie),
})
const typed = (lines, text, from, to, value) => {
  const line = at(lines, text)
  return replaceText(lines, { line, offset: from }, { line, offset: to }, value)
}

test('the note survives being turned into text and back', () => {
  assert.deepEqual(fromLines(toLines(sample())), { ...sample(), edytowano: true })
  const empty = { ...sample(), podsumowanie: '', tematy: [], decyzje: [], kwestie_otwarte: [], niejasnosci: [], action_plan: [] }
  assert.deepEqual(toLines(empty).map((l) => l.kind), ['head', 'summary', 'head', 'task'])
  assert.deepEqual(fromLines(toLines(empty)), { ...empty, edytowano: true })
})

test('typing changes only that line and settles its doubts', () => {
  const note = fromLines(typed(toLines(sample()), 'B', 1, 1, '!').lines)
  const b = note.tematy[0].podpunkty[1]
  assert.deepEqual([b.tresc, b.edycja, b.ostrzezenia, b.zrodla], ['B!', 'reczna', undefined, ['s1']])
  assert.deepEqual(note.tematy[0].podpunkty[0], point('A'))
})

test('enter starts a new point or task and empty ones are not saved', () => {
  let edit = typed(toLines(sample()), 'A', 1, 1, '\n')
  assert.deepEqual(fromLines(edit.lines), { ...sample(), edytowano: true })
  const i = edit.lines.findIndex((l) => l.id === edit.caret.id)
  edit = replaceText(edit.lines, { line: i, offset: 0 }, { line: i, offset: 0 }, 'nowy')
  assert.deepEqual(texts(fromLines(edit.lines)).t[0], ['Kredyt', 'A', 'nowy', 'B'])
  edit = typed(toLines(sample()), 'Kredyt', 6, 6, '\n')
  assert.equal(edit.lines.find((l) => l.id === edit.caret.id).kind, 'point')
  edit = typed(toLines(sample()), 'Wysłać ofertę', 6, 6, '\n')
  assert.deepEqual(texts(fromLines(edit.lines)).z, ['Wysłać', ' ofertę', 'Zadzwonić'])
  const above = typed(toLines(sample()), 'B', 0, 0, '\n')
  assert.deepEqual(fromLines(above.lines), { ...sample(), edytowano: true })
})

test('pasted lists become separate points', () => {
  const edit = typed(toLines(sample()), 'D1', 2, 2, '\r\n- x\r\n\r\n2. y')
  assert.deepEqual(texts(fromLines(edit.lines)).d, ['D1x', 'y', 'D2'])
})

test('backspace and delete join lines but never cross a section heading', () => {
  const lines = toLines(sample())
  assert.deepEqual(texts(fromLines(joinWithPrevious(lines, at(lines, 'B')).lines)).t[0], ['Kredyt', 'AB'])
  assert.deepEqual(texts(fromLines(joinWithNext(lines, at(lines, 'A')).lines)).t[0], ['Kredyt', 'AB'])
  assert.equal(joinWithPrevious(lines, at(lines, 'D1')), null)
  assert.equal(joinWithNext(lines, at(lines, 'D2')), null)
  assert.equal(joinWithPrevious(lines, 1), null)
  // Removing the only point of a section removes its heading too.
  const cleared = typed(lines, 'O1', 0, 2, '').lines
  const gone = joinWithPrevious(cleared, cleared.findIndex((l) => l.kind === 'point' && !l.text))
  assert.ok(!gone.lines.some((l) => l.section === 'kwestie_otwarte'))
  assert.equal(gone.lines.find((l) => l.id === gone.caret.id).text, 'D2')
})

test('text selected across sections can be deleted', () => {
  const lines = toLines(sample())
  const across = replaceText(lines, { line: at(lines, 'C'), offset: 0 }, { line: at(lines, 'D2'), offset: 1 }, '')
  assert.deepEqual(texts(fromLines(across.lines)), { t: [['Kredyt', 'A', 'B'], ['Dom']], d: ['2'], z: ['Wysłać ofertę', 'Zadzwonić'] })
  const all = replaceText(lines, { line: 0, offset: 0 }, { line: lines.length - 1, offset: Infinity }, '')
  assert.deepEqual(texts(fromLines(all.lines)), { t: [], d: [], z: [] })
  assert.deepEqual(all.lines.map((l) => l.kind), ['head', 'summary', 'head', 'task'])
})

test('points stay when the topic above them is removed', () => {
  const lines = toLines(sample())
  const note = fromLines(joinWithPrevious(typed(lines, 'Kredyt', 0, 6, '').lines, 2).lines)
  assert.deepEqual(texts(note).t[0], ['', 'A', 'B'])
  assert.doesNotMatch(toMarkdown({ title: 't' }, note), /## \n/)
  assert.deepEqual(fromLines(toLines(note)), note)
})

test('ticking a task off does not settle its doubts, changing the owner does', () => {
  const lines = toLines(sample())
  const id = lines[at(lines, 'Wysłać ofertę')].id
  const [ticked, owner] = [{ done: true }, { wlasciciel: 'Ola' }].map((p) => fromLines(setTask(lines, id, p)).action_plan[0])
  assert.deepEqual([ticked.done, ticked.pewnosc, ticked.edycja], [true, 'do_weryfikacji', undefined])
  assert.deepEqual([owner.wlasciciel, owner.pewnosc, owner.edycja], ['Ola', 'pewne', 'reczna'])
})

test('a date set by hand is shown without empty quotes', () => {
  const note = sample()
  note.action_plan = [task('Z', { termin_cytat: null })]
  assert.match(toMarkdown({ title: 't' }, note), /\| 2027-01-13 ⚠/)
})

const setup = (answer, extra = {}) => {
  const meeting = { id: 'a', createdAt: '2027-01-12T10:00:00', note: sample(), client: { name: 'Jan Kowalczyk' } }
  const log = { saved: null, input: '' }
  return { log, meeting, deps: {
    getMeeting: () => structuredClone(meeting),
    transcribe: async (wav) => [{ start: 0, end: 1, text: ` część ${wav[0]} </poprawka>` }],
    ask: async (input) => { log.input = input; return answer },
    save: (note) => { log.saved = note },
    vocabulary: 'Prezenso', sttName: 'Groq', lang: 'pl', t: dict('pl'), ...extra,
  } }
}

test('a dictated correction is transcribed in order, applied and saved', async () => {
  const { log, deps } = setup({ operacje: [op('usun', 'd1')], niejasne: null })
  const result = await voiceEdit([new Uint8Array([1]), new Uint8Array([2])], deps)
  assert.match(result.heard, /^część 1 .*część 2/)
  assert.equal(log.saved.decyzje.length, 1)
  assert.deepEqual(result.note, log.saved)
  assert.match(log.input, /Jan Kowalczyk/)
  assert.equal(log.input.split('</poprawka>').length, 2)
})

test('nothing is saved when it is unclear, silent, refused or the note changed meanwhile', async () => {
  const unclear = setup({ operacje: [], niejasne: 'Nie wiadomo, które zadanie.' })
  const result = await voiceEdit([new Uint8Array(1)], unclear.deps)
  assert.deepEqual([result.note, result.unclear, unclear.log.saved], [null, 'Nie wiadomo, które zadanie.', null])

  const silent = setup(null, { transcribe: async () => [{ start: 0, end: 1, text: ' ' }], ask: () => assert.fail('asked') })
  await assert.rejects(voiceEdit([new Uint8Array(1)], silent.deps), /Nie słychać/)

  const refused = setup(null, { transcribe: async () => { throw new ApiError('x', 401) } })
  await assert.rejects(voiceEdit([new Uint8Array(1)], refused.deps), /odrzuca klucz/)

  const changed = setup({ operacje: [op('usun', 'd1')], niejasne: null })
  const ask = changed.deps.ask
  changed.deps.ask = async (input) => { changed.meeting.note.podsumowanie = 'nowsze'; return ask(input) }
  await assert.rejects(voiceEdit([new Uint8Array(1)], changed.deps), /zmieniła się w trakcie/)
  assert.equal(changed.log.saved, null)
})

test('the correction schema and prompt reach the notes service', async () => {
  let sent
  const schema = JSON.parse(readFileSync(new URL('../prompts/poprawki-schema.json', import.meta.url), 'utf8'))
  const answer = { operacje: [], niejasne: null }
  const got = await askModel('deepinfra', { apiKey: 'k', model: 'm', systemPrompt: 's', schema, input: 'wejście' }, '', async (u, init) => {
    sent = JSON.parse(init.body)
    return new Response(JSON.stringify({ choices: [{ finish_reason: 'stop', message: { content: JSON.stringify(answer) } }] }))
  })
  assert.deepEqual(got, answer)
  assert.equal(sent.messages[1].content, 'wejście')
  assert.deepEqual(sent.response_format.json_schema.schema, schema)
})
