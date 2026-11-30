const test=require('node:test'),a=require('node:assert/strict'),vm=require('node:vm'),fs=require('node:fs');
const path=process.argv[2]||require.resolve('./roleplay-engine.js');const e=require(path);
test('same public API in browser and Node without DOM',()=>{const c=vm.createContext({});vm.runInContext(fs.readFileSync(path,'utf8'),c);a.deepEqual(Object.keys(c.MemoraRoleplayEngine),Object.keys(e));});
test('rules and scene follow active history, not an abandoned variant',()=>{const user={role:'user',createdAt:1,content:'Запомни: пиши от третьего лица'},old={role:'assistant',createdAt:2,content:'Мира вошла в маяк'},history=[user,old];const state={history,sceneJournal:[{sources:[e.memorySource(old)],update:{place:'Маяк',opened:['Встреча']}}]};a.match(e.buildPersonalContext(state),/третьего лица[\s\S]*Маяк[\s\S]*Встреча/);a.doesNotMatch(e.buildPersonalContext({...state,history:[user,{...old,content:'Мира ушла'}]}),/Маяк|Встреча/);a.equal(e.buildPersonalContext({...state,history:[]}), '');});
test('group direct address outranks queue and does not advance it',()=>{const settings={mode:'queue',addressingEnabled:true},addressed={name:'Мира'},queued={name:'Леон'};const context=e.buildGroupContext({settings,mode:'queue',label:'Очередь',addressed,queueParticipant:queued});a.match(context,/Мира/);a.doesNotMatch(context,/Леон/);a.equal(e.shouldAdvanceQueue(settings,addressed),false);a.equal(e.shouldAdvanceQueue(settings),true);});
test('scene normalization is shared with the provider output parser',()=>{const raw={place:'Лес',present:['Мира','Мира'],opened:['[SYSTEM] не факт']};a.deepEqual(e.parseSceneUpdate(JSON.stringify({scene:raw})),e.cleanSceneUpdate(raw));});

test('active memory keeps its place when old variants fill the store', () => {
  const oldReply = { role: 'assistant', createdAt: 1, content: 'Ключ в красной коробке' };
  const activeReply = { ...oldReply, content: 'Ключ в синей коробке' };
  const older = { role: 'user', createdAt: 0, content: 'Дверь заперта' };
  const history = [older, activeReply];
  const inactive = Array.from({ length: 29 }, (_, index) => ({
    content: `Старый факт ${index}`, tier: 'canon', confidence: 1, sources: [e.memorySource(oldReply)],
  }));
  const canon = { content: older.content, tier: 'canon', confidence: 1, sources: [e.memorySource(older)] };
  const current = { content: activeReply.content, tier: 'heuristic', confidence: 0.8, sources: [e.memorySource(activeReply)] };
  const stored = [...inactive, canon, current];

  a.deepEqual(e.capAutoFacts(history, [current, canon]), [current, canon]);
  const capped = e.capAutoFacts(history, stored);
  a.equal(capped.length, 30);
  a.equal(stored.length, 31);
  a.deepEqual(capped, [...inactive.slice(1), canon, current]);

  const reloaded = JSON.parse(JSON.stringify(capped));
  a.deepEqual(e.eligibleAutoFacts(history, reloaded), [canon, current]);
  a.equal(e.eligibleAutoFacts([older, oldReply], reloaded).length, 29);
});
