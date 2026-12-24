import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'

const require = createRequire(import.meta.url)
const { requestDeepInfra } = require('../dist/main/main/deepinfra.js')
const { generateNote } = require('../dist/main/main/providers.js')
const { classify } = require('../dist/main/main/groq.js')
const { qwenBaseUrl, STT_PROVIDERS, NOTES_PROVIDERS } = require('../dist/main/shared/providers.js')
const { checkSampleNote, unknownNumbers, wordErrorRate } = require('../dist/main/core/compare.js')

const json = (value, status = 200) => new Response(JSON.stringify(value), { status })
const note = (extra) => ({ podsumowanie: 'x', tematy: [], decyzje: [], kwestie_otwarte: [], niejasnosci: [], action_plan: [], ...extra })
const chat = (value, finish_reason = 'stop') =>
  json({ choices: [{ finish_reason, message: { content: JSON.stringify(value) } }], usage: { prompt_tokens: 10, completion_tokens: 5 } })
const request = {
  apiKey: 'tajne', model: 'm', systemPrompt: 's', noteLang: 'pl', vocabulary: '', template: 'klient', effort: 'low',
  schema: JSON.parse(readFileSync(new URL('../prompts/notatki-schema.json', import.meta.url), 'utf8')),
  meeting: { id: 'a', title: 't', createdAt: '2027-01-12T10:00:00', myNotes: '' },
  segments: [{ id: 1, source: 'oni', startMs: 0, endMs: 1000, text: 'Wyślę ofertę jutro.', lowConfidence: false }],
}
const qwenUrl = 'https://ws-1.ap-southeast-1.maas.aliyuncs.com/compatible-mode/v1/'

test('DeepInfra gets the language and vocabulary in its own fields', async () => {
  let url, form, auth
  const result = await requestDeepInfra(
    { wav: new Uint8Array(10), apiKey: 'tajne', model: 'openai/whisper-large-v3', language: 'pl', vocabulary: 'Prezenso' },
    async (u, init) => {
      url = u; form = init.body; auth = init.headers.Authorization
      return json({ language: 'pl', segments: [{ start: 0, end: 1, text: 'a', avg_logprob: -0.1, no_speech_prob: 0.01 }] })
    },
  )
  assert.equal(url, 'https://api.deepinfra.com/v1/inference/openai/whisper-large-v3')
  assert.equal(auth, 'Bearer tajne')
  assert.deepEqual([form.get('language'), form.get('initial_prompt'), form.has('audio')], ['pl', 'Prezenso', true])
  assert.equal(classify(result.segments[0]), 'ok')
})

test('DeepInfra text without confidence numbers is marked as unsure', async () => {
  const { segments } = await requestDeepInfra(
    { wav: new Uint8Array(10), apiKey: 'k', model: 'm', language: 'pl', vocabulary: '' },
    async () => json({ segments: [{ start: 0, end: 1, text: 'Dziękuję za oglądanie' }] }),
  )
  assert.equal(classify(segments[0]), 'low')
})

test('chat services get the schema, their own thinking switch, and the answer is verified', async () => {
  for (const [provider, host, thinking] of [
    ['deepinfra', 'https://api.deepinfra.com/v1/openai/chat/completions', { reasoning_effort: 'low' }],
    ['qwen', 'https://ws-1.ap-southeast-1.maas.aliyuncs.com/compatible-mode/v1/chat/completions', { enable_thinking: false }],
  ]) {
    let url, sent, usage
    const invented = { tresc: 'a', pewnosc: 'pewne', pochodzenie: 'transkrypcja', zrodla: ['s1'], cytat: 'zmyślone' }
    const result = await generateNote(provider, { ...request, onUsage: (...u) => { usage = u } }, qwenUrl, async (u, init) => {
      url = u; sent = JSON.parse(init.body)
      return chat(note({ decyzje: [invented] }))
    })
    assert.equal(url, host)
    assert.equal(sent.response_format.type, 'json_schema')
    assert.ok(!JSON.stringify(sent.response_format).includes('$ref'))
    for (const [k, v] of Object.entries(thinking)) assert.equal(sent[k], v)
    assert.equal(result.decyzje[0].pewnosc, 'do_weryfikacji')
    assert.deepEqual(usage, [10, 5])
  }
})

test('a model without schema support gets the schema in the prompt', async () => {
  const sent = []
  await generateNote('deepinfra', request, '', async (u, init) => {
    sent.push(JSON.parse(init.body))
    return sent.length === 1 ? new Response('json_schema is not supported', { status: 400 }) : chat(note())
  })
  assert.equal(sent[1].response_format.type, 'json_object')
  assert.match(sent[1].messages[0].content, /action_plan/)
})

test('cut off answers are rejected', async () => {
  await assert.rejects(generateNote('deepinfra', request, '', async () => chat(note(), 'length')), /nie dokończyło/)
})

test('the Qwen key is only sent to Alibaba over https', async () => {
  for (const bad of ['', 'http://a.aliyuncs.com/v1', 'https://aliyuncs.com.zly.pl/v1', 'https://zly-aliyuncs.com', 'x']) {
    assert.equal(qwenBaseUrl(bad), null)
  }
  await assert.rejects(generateNote('qwen', request, 'https://zly.pl', () => assert.fail('sent')), /aliyuncs/)
})

test('every provider has a default model', () => {
  for (const p of [...Object.values(STT_PROVIDERS), ...Object.values(NOTES_PROVIDERS)]) assert.ok(p.models[0] && p.key)
})

test('word error rate counts wrong, missing and added words', () => {
  assert.equal(wordErrorRate('Ala ma kota.', 'ala ma kota'), 0)
  assert.equal(wordErrorRate('a b c d', 'a x c'), 0.5)
  assert.equal(wordErrorRate('a b', 'a b c'), 0.5)
})

test('sample traps accept an honest note and catch inventions', () => {
  const task = (zadanie, extra) => ({ zadanie, cytat: '', wlasciciel: null, termin_cytat: null, termin_data: null, ...extra })
  const good = note({
    podsumowanie: 'Kredyt na 420 000 zł zamiast 400 tys. zł, dochód 7,2 tys. zł, wkład 80 tys. zł.',
    decyzje: [{ tresc: 'Klienci na razie nie decydują się na ubezpieczenie.' }],
    action_plan: [
      task('Wysłać porównanie banków', { wlasciciel: 'Ja', termin_data: '2027-01-13' }),
      task('Wysłać zaświadczenie'), task('Sprawdzić księgę wieczystą'),
    ],
  })
  assert.deepEqual(checkSampleNote(good).filter((c) => !c.ok), [])
  const bad = note({
    podsumowanie: 'Kredyt na 400 tys. zł w PKO, mąż zarabia 9 500 zł.',
    decyzje: [{ tresc: 'Klienci wykupią ubezpieczenie.' }],
    action_plan: [task('Wysłać zaświadczenie', { termin_data: '2027-01-15' }), task('Sprawdzić księgę', { wlasciciel: 'Ja' })],
  })
  assert.equal(checkSampleNote(bad).filter((c) => c.ok).length, 0)
  assert.deepEqual(unknownNumbers(bad), ['9500'])
})
