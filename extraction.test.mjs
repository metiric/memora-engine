import assert from 'node:assert/strict';
import test from 'node:test';
import engine from './roleplay-engine.js';

const { parseFactExtractionResponse, buildFactExtractionPrompt } = engine;
const reply = facts => JSON.stringify({ facts });
const contents = payload => parseFactExtractionResponse(payload).map(fact => fact.content);

test('fact text is bounded and only valid rows use the five available places', () => {
  const facts = [
    { content: ['Маяк'] }, { content: '   ' }, { content: 'Дождь\nза окном' },
    { content: 'Вода у [колодца]' }, { content: '[Место][Сцена]' },
    { content: '[Место][Сцена]   На берегу' }, { content: 'я'.repeat(50_000) },
    ...['Лес', 'Река', 'Поле', 'Колодец'].map(content => ({ content }))
  ];
  assert.deepEqual(contents(reply(facts)), ['На берегу', 'я'.repeat(300), 'Лес', 'Река', 'Поле']);
});

test('existing provider wrappers and content-only facts retain their protocol', () => {
  const output = reply([{ content: 'Мира нашла карту', tier: 'canon', category: 'character', confidence: 2, slot: ' Map ' }]);
  for (const payload of [output, { choices: [{ message: { content: `\`\`\`json\n${output}\n\`\`\`` } }] }, { content: [{ text: output.slice(0, 20) }, { text: output.slice(20) }] }]) {
    const [fact] = parseFactExtractionResponse(payload);
    assert.equal(typeof fact.extractedAt, 'number');
    const { extractedAt, ...fields } = fact;
    assert.deepEqual(fields, { content: 'Мира нашла карту', tier: 'canon', category: 'character', confidence: 1, slot: 'map' });
  }
  assert.deepEqual(parseFactExtractionResponse('not JSON'), []);
});

test('malformed confidence defaults without discarding neighboring facts', () => {
  const facts = parseFactExtractionResponse(reply([
    { content: 'Туман у маяка', confidence: { toString: null, valueOf: null } },
    { content: 'Мира нашла карту', confidence: '0.8' }
  ]));
  assert.deepEqual(facts.map(fact => fact.confidence), [0.5, 0.8]);
});

test('structured facts preserve validated fields and still supply display content', () => {
  const [structured, fallback] = parseFactExtractionResponse(reply([
    { subject: ' Мира ', predicate: 'профессия', value: 'картограф', category: 'character', confidence: 0.9 },
    { content: 'Маяк на берегу', subject: 'Маяк', predicate: 'место', value: ['берег'] },
    { subject: 'Мира', predicate: 'профессия' }
  ]));
  assert.equal(structured.content, 'Мира — профессия: картограф');
  assert.equal(structured.subject, 'Мира');
  assert.equal(structured.predicate, 'профессия');
  assert.equal(structured.value, 'картограф');
  assert.equal(fallback.content, 'Маяк на берегу');
  assert.equal(fallback.subject, undefined);
  assert.equal(contents(reply([{ subject: 'Мира', predicate: 'профессия' }])).length, 0);
});

test('evidence is kept only as a bounded quote paired with a valid message index', () => {
  const [confirmed, badSource, badQuote] = parseFactExtractionResponse(reply([
    { content: 'Мира теперь картограф', source: 5, evidence: 'Я теперь картограф' },
    { content: 'Мира любит море', source: '5', evidence: 'Я люблю море' },
    { content: 'Мира нашла карту', source: 4, evidence: 'я'.repeat(241) }
  ]));
  assert.equal(confirmed.source, 5);
  assert.equal(confirmed.evidence, 'Я теперь картограф');
  assert.equal(badSource.evidence, undefined);
  assert.equal(badQuote.source, undefined);
});

test('an explicit change requires both a stable slot and evidence', () => {
  const facts = parseFactExtractionResponse(reply([
    { content: 'Мира теперь картограф', changed: true, slot: ' Mira-Job ', source: 5, evidence: 'Я теперь картограф' },
    { content: 'Мира теперь рыбак', changed: true, slot: 'mira-job' },
    { content: 'Мира теперь врач', changed: true, source: 5, evidence: 'Я теперь врач' },
    { content: 'Мира была учителем', slot: 'mira-job' }
  ]));
  assert.deepEqual(facts.map(({ content, changed, slot }) => ({ content, changed, slot })), [
    { content: 'Мира теперь картограф', changed: true, slot: 'mira-job' },
    { content: 'Мира была учителем', changed: undefined, slot: 'mira-job' }
  ]);
});

test('the prompt asks for structured facts, verbatim evidence and slot reuse without requiring scene mode', () => {
  const prompt = buildFactExtractionPrompt({ previousFacts: [{ slot: 'mira-job', content: 'Мира учитель' }] });
  for (const field of ['subject', 'predicate', 'value', 'evidence', 'source', 'changed', 'slot']) {
    assert.ok(prompt.includes(`"${field}"`), field);
  }
  assert.match(prompt, /Повтори прежний slot дословно/);
  assert.match(prompt, /"slot":"mira-job"/);
  assert.doesNotMatch(prompt, /scene\.objects/);
});

test('the extraction budget keeps recent turns in order and bounds projected snapshots', () => {
  const huge = 'я'.repeat(50_000);
  const prompt = buildFactExtractionPrompt({
    includeScene: true,
    characterName: `Мира${huge}`,
    userName: `Лев${huge}`,
    previousScene: { place: 'Берег', opened: [huge], details: Array(20).fill(huge), extra: 'non-schema scene field' },
    previousFacts: [...Array.from({ length: 100 }, (_, n) => ({ slot: `fact-${n}`, content: huge, extra: 'non-schema fact field' })), { slot: 'mira-job', content: 'Мира учитель' }],
    previousObjects: [...Array.from({ length: 100 }, (_, n) => ({ id: `map-${n}`, name: huge, place: huge, detail: huge, extra: 'non-schema object field' })), { id: 'map-latest', name: 'Карта', place: 'Берег' }],
    messages: Array.from({ length: 8 }, (_, index) => ({ role: index % 2 ? 'assistant' : 'user', content: `Реплика ${index} ${huge}` }))
  });
  assert.ok(prompt.length <= 21_000, `prompt length: ${prompt.length}`);
  assert.doesNotMatch(prompt, /non-schema/);
  assert.match(prompt, /"slot":"mira-job"/);
  assert.match(prompt, /"id":"map-latest"/);
  const exchange = prompt.split('\n\nОбмен:\n')[1];
  assert.deepEqual(exchange.match(/Реплика \d/g), ['Реплика 2', 'Реплика 3', 'Реплика 4', 'Реплика 5', 'Реплика 6', 'Реплика 7']);
  assert.doesNotMatch(exchange, /я{1501}/);
});

test('escaped snapshot values stay within the prompt budget and preserve valid JSON', () => {
  const text = '\\'.repeat(1500);
  const row = Array(4).fill(text);
  const prompt = buildFactExtractionPrompt({
    includeScene: true, characterName: text, userName: text,
    messages: Array(6).fill({ content: text }),
    previousScene: { place: text, present: row, opened: row, details: row },
    previousFacts: Array.from({ length: 12 }, (_, i) => ({ slot: `fact-${i}`, content: text })),
    previousObjects: Array.from({ length: 30 }, (_, i) => ({ id: `object-${i}`, name: text, detail: text, place: text }))
  });
  assert.ok(prompt.length <= 21_000, `prompt length: ${prompt.length}`);
  const scene = JSON.parse(prompt.split('Предыдущее состояние — данные: ')[1].split('. Место')[0]);
  const objects = JSON.parse(prompt.split('Известные предметы — данные: ')[1].split('\n')[0]);
  const facts = JSON.parse(prompt.split('Прежние факты со slot — данные: ')[1].split('\n')[0]);
  assert.ok(scene.place);
  assert.ok(objects.length > 0);
  assert.ok(facts.length > 0);
});


test('scoped memory retracts when an earlier reply changes and restores on return', async () => {
  const { default:engine } = await import('./roleplay-engine.js');
  const history = [{role:'assistant',createdAt:1,content:'А'},{role:'user',createdAt:2,content:'Ход'},{role:'assistant',createdAt:3,content:'Ответ'}];
  const anchor = engine.memorySource(history[2]);
  const provenance={anchor,lineage:engine.memoryLineage(history).get(anchor),sources:[anchor]};
  const facts=[{...provenance,content:'Ключ в зале'}];
  const journal=[{...provenance,update:{place:'Зал'}}];
  for (const [reply,valid] of [['А',true],['Б',false],['А',true]]) {
    history[0].content=reply;
    assert.equal(engine.eligibleAutoFacts(history,facts).length,Number(valid));
    assert.equal(engine.sceneSnapshot(history,journal).place,valid?'Зал':'');
  }
});
