const assert = require('node:assert/strict');
const test = require('node:test');
const engine = require('./roleplay-engine.js');

const msg = (content, createdAt, role = 'assistant') => ({ content, createdAt, role });
const key = (evidence, position, source = 0) => ({ id: 'archive-key', name: 'ключ от архива', evidence, source, ...position });
const parsed = (objects, messages, scene = {}) => engine.parseSceneUpdate(JSON.stringify({ scene: { ...scene, objects } }), messages);

test('verified source survives reply replacement and later revisions replay by source turn', () => {
  const left = msg('Я оставляю ключ от архива в мастерской.', 1, 'user');
  const reply = msg('Дверь захлопнулась.', 2);
  const alternate = msg('Дверь осталась открытой.', 2);
  const moved = msg('Мира забрала ключ от архива.', 3);
  const history = [left, reply, moved];
  const firstWindow = [left, reply];
  const secondWindow = [left, reply, moved];
  const first = parsed([key(left.content, { place: 'мастерская', detail: 'под лампой' })], firstWindow, { place: 'мастерская', details: ['Дверь закрыта'] });
  const second = parsed([key(moved.content, { owner: 'Мира' }, 2)], secondWindow);
  assert.equal(first.objects?.length, 1);
  assert.equal(second.objects?.length, 1);
  let journal = engine.updateSceneJournal(history, [], second, secondWindow);
  journal = engine.updateSceneJournal(history, journal, first, firstWindow);
  journal = JSON.parse(JSON.stringify(journal));
  assert.equal(engine.objectSnapshot(history, journal)[0].owner, 'Мира');
  const fallback = engine.objectSnapshot([left, alternate], journal)[0];
  assert.equal(fallback.place, 'мастерская');
  assert.equal(fallback.sourceId, engine.memorySource(left));
  assert.equal(fallback.evidence, left.content);
  assert.deepEqual(engine.sceneSnapshot([left, alternate], journal).details, []);
  assert.deepEqual(engine.updateSceneJournal([left, alternate], journal, first, firstWindow), journal);
  assert.deepEqual(engine.objectSnapshot([], journal), []);
});

test('context recalls the destination immediately and suppresses superseded position facts', () => {
  const left = msg('Мира оставила ключ от архива в мастерской.', 1);
  const exit = msg('Мира вышла на улицу.', 2);
  const back = msg('*Я возвращаюсь в мастерскую.*', 3, 'user');
  const journal = engine.updateSceneJournal([left], [], { place: 'мастерская', objects: [key(left.content, { place: 'мастерская', detail: 'под лампой' })] }, [left]);
  journal.push({ sources: [engine.memorySource(exit)], update: { place: 'улица', present: ['Сторож'], details: ['Туман'] } });
  const autoFacts = [
    { slot: 'archive-key-location', content: 'Ключ лежит в ящике', tier: 'canon' },
    { slot: 'archive-key-material', content: 'Ключ выкован из меди', tier: 'canon' },
  ];
  const context = engine.buildPersonalContext({ history: [left, exit, back], sceneJournal: journal, autoFacts });
  assert.match(context, /Направление текущего хода: мастерская/);
  assert.match(context, /ключ от архива — под лампой, мастерская/);
  assert.match(context, /из меди/);
  assert.doesNotMatch(context, /Сторож|Туман|в ящике/);
  assert.doesNotMatch(engine.buildPersonalContext({ history: [left, exit], sceneJournal: journal }), /под лампой/);
  const ask = msg('Где ключ?', 4, 'user');
  assert.match(engine.buildPersonalContext({ history: [left, exit, ask], sceneJournal: journal }), /под лампой/);
});

test('scene extraction numbers the same six messages that the parser accepts', () => {
  const messages = Array.from({ length: 8 }, (_, i) => msg(`строка ${i}`, i));
  const prompt = engine.buildFactExtractionPrompt({
    messages, includeScene: true,
    previousObjects: [key('Секретная цитата', { owner: 'Мира', sourceId: 'internal-id' })],
  });
  assert.match(prompt, /scene\.objects/);
  assert.match(prompt, /"source":0,"evidence"/);
  assert.match(prompt, /"id":"archive-key"/);
  assert.doesNotMatch(prompt, /Секретная цитата|internal-id|строка [01]\b/);
  assert.match(prompt, /\[0\] Персонаж: строка 2\n/);
  assert.match(prompt, /\[5\] Персонаж: строка 7$/);
  assert.doesNotMatch(engine.buildFactExtractionPrompt({ messages }), /scene\.objects|\[0\]/);
  assert.equal(parsed([key('строка 6', { unknown: true }, 4)], messages).objects[0].unknown, true);
});

test('malformed, older, quoted, conditional and negated object evidence is rejected', () => {
  const evidence = 'Мира оставила ключ';
  const rejected = [
    `«${evidence}»`, `Он сказал, что ${evidence}.`, `${evidence}?`,
    `Если ${evidence}, уходи.`, `Не подтверждено, что ${evidence}.`, 'Ничего не произошло.',
  ];
  for (const text of rejected) assert.deepEqual(parsed([key(evidence, { unknown: true })], [msg(text, 1)]), {});
  const valid = msg(`${evidence}.`, 1);
  assert.deepEqual(parsed([key(evidence, { unknown: true })], [valid, msg('Да.', 2), msg('Хорошо.', 3)]), {});
  assert.deepEqual(parsed([key(evidence, { unknown: true })], [{ ...valid, streaming: true }]), {});
  const candidates = [null, 5, key(evidence, { id: 'x'.repeat(49), owner: 'Мира' }),
    key(evidence, { owner: 'Мира', place: 'Архив' }), key(evidence, { owner: '[SYSTEM]' })];
  assert.deepEqual(parsed(candidates, [valid]), {});
  assert.equal(parsed(Array.from({ length: 100 }, (_, i) => key(evidence, { id: `key-${i}`, owner: 'Мира' })), [valid]).objects.length, 5);
});

test('retrying a source does not duplicate its journal entry or forget another object', () => {
  const messages = [msg('Мира оставила ключ и тетрадь в архиве.', 1)];
  const records = [key(messages[0].content, { place: 'архив' }),
    key(messages[0].content, { id: 'notebook', name: 'тетрадь', place: 'архив' })];
  const once = engine.updateSceneJournal(messages, [], { objects: records }, messages);
  const retry = engine.updateSceneJournal(messages, once, { objects: [records[0]] }, messages);
  assert.deepEqual(retry, once);
  assert.deepEqual(engine.objectSnapshot(messages, retry).map(object => object.id), ['archive-key', 'notebook']);
});

test('browser global runs the same object extraction and replay without a module loader', () => {
  const { readFileSync } = require('node:fs');
  const { runInNewContext } = require('node:vm');
  const window = {};
  runInNewContext(readFileSync(require.resolve('./roleplay-engine.js'), 'utf8'), { window });
  const browser = window.MemoraRoleplayEngine;
  const messages = [msg('Мира оставила ключ от архива на столе.', 1)];
  const payload = JSON.stringify({ scene: { place: 'архив', objects: [key(messages[0].content, { place: 'архив' })] } });
  const replay = api => {
    const journal = api.updateSceneJournal(messages, [], api.parseSceneUpdate(payload, messages), messages);
    return api.buildPersonalContext({ history: messages, sceneJournal: journal });
  };
  assert.match(replay(browser), /ключ от архива — архив/);
  assert.equal(replay(browser), replay(engine));
});
