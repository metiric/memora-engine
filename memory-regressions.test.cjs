const test = require('node:test');
const assert = require('node:assert/strict');
const engine = require('./roleplay-engine.js');

const message = (content, createdAt, role = 'user') => ({ content, createdAt, role });

test('a full active memory keeps the newest equally ranked fact after repeated caps', () => {
  const history = [message('Мира перебирает вещи', 1)];
  const sources = [engine.memorySource(history[0])];
  const fact = number => ({ content: `Предмет ${number}`, tier: 'canon', confidence: 1, sources });
  const first = engine.capAutoFacts(history, Array.from({ length: 31 }, (_, index) => fact(index + 1)));
  const second = engine.capAutoFacts(history, [...first, fact(32)]);
  assert.equal(second.length, 30);
  assert.deepEqual(second.map(entry => entry.content), Array.from({ length: 30 }, (_, index) => `Предмет ${index + 3}`));
});

test('branch changes do not alter recency across storage caps and reloads', () => {
  const olderSource = message('Старая реплика', 1);
  const newerSource = message('Новая реплика', 2);
  const older = { content: 'Старый факт', tier: 'heuristic', confidence: 1, sources: [engine.memorySource(olderSource)] };
  const newer = { ...older, content: 'Новый факт', sources: [engine.memorySource(newerSource)] };
  const newest = { ...newer, content: 'Последний факт' };
  const canon = Array.from({ length: 28 }, (_, index) => ({ content: `Канон ${index}`, tier: 'canon', confidence: 1 }));
  const first = engine.capAutoFacts([newerSource], [...canon, older, newer, { content: 'Временная деталь', tier: 'reflex', sources: [] }]);
  const reloaded = JSON.parse(JSON.stringify(first));
  const second = engine.capAutoFacts([olderSource, newerSource], [...reloaded, newest]);
  assert.deepEqual(second.slice(-2), [newer, newest]);
});

test('replacing the narrative perspective refreshes its position in the rule limit', () => {
  const history = [message('Запомни: пиши от первого лица', 1)];
  for (let index = 0; index < 10; index++) history.push(message(`Запомни: деталь ${index}`, index + 2));
  history.push(message('Запомни: пиши от третьего лица', 12));
  const context = engine.buildPersonalContext({ history });
  assert.match(context, /пиши от третьего лица/);
  assert.doesNotMatch(context, /пиши от первого лица|деталь 0/);
});

test('scene details follow the active location and branch, with explicit clearing', () => {
  const arrival = message('Мира вошла в дом', 1, 'assistant');
  const exit = message('Мира вышла на улицу', 2, 'assistant');
  const fog = message('Туман рассеялся', 3, 'assistant');
  const update = (source, scene) => ({ sources: [engine.memorySource(source)], update: engine.parseSceneUpdate(JSON.stringify({ scene })) });
  const journal = [
    update(arrival, { place: 'Дом', present: ['Сторож'], details: ['Горит камин', 'Горит камин'], opened: ['Найти ключ'] }),
    update(exit, { place: 'Улица', details: ['Туман'] }),
    update(fog, { place: 'улица', details: [] }),
  ];
  assert.deepEqual(engine.sceneSnapshot([arrival], journal).details, ['Горит камин']);
  assert.match(engine.sceneContext([arrival], journal), /Горит камин/);
  assert.deepEqual(engine.sceneSnapshot([arrival, exit], journal), { place: 'Улица', present: [], threads: ['Найти ключ'], details: ['Туман'] });
  assert.deepEqual(engine.sceneSnapshot([arrival, exit, fog], journal).details, []);
  assert.doesNotMatch(engine.sceneContext([arrival, exit, fog], journal), /Туман|Камин|камин|Сторож/);
  assert.match(engine.buildFactExtractionPrompt({ includeScene: true }), /"details"/);
});
