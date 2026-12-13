import assert from 'node:assert/strict';
import http from 'node:http';

const base = process.env.TEST_BASE_URL || 'http://127.0.0.1:8787';
const target = new URL(base);
if (target.protocol !== 'http:' || !['127.0.0.1', 'localhost', '[::1]'].includes(target.hostname) || target.pathname !== '/' || target.search || target.hash || target.username || target.password) {
  throw new Error('Run this destructive regression suite only against a local preview origin.');
}
const host = process.env.TEST_HOST_KEY;
if (!host) throw new Error('Set TEST_HOST_KEY to the local preview BIBI_HOST_KEY.');
const results=[];
let room, red, blue, green, yellow, config, questionRound, songRound;
async function req(payload, token, expected=200, overrides={}) {
  const post=typeof payload!=='string';
  const response=await fetch(base+(post?'/api/game':payload),{
    method:post?'POST':'GET',
    headers:{...(post?{'Content-Type':'application/json',Origin:base}:{}),...(token?{Authorization:`Bearer ${token}`} :{}),...overrides},
    ...(post?{body:JSON.stringify(payload)}:{}), signal:AbortSignal.timeout(15000)
  });
  const raw=await response.text();
  let value;try{value=JSON.parse(raw);}catch{throw Error(`HTTP ${response.status}: ${raw}`);}
  assert.equal(response.status,expected,JSON.stringify(value));
  assert.match(response.headers.get('cache-control'),/no-store/);
  return value;
}
const state=(token=host)=>req(`/api/game?room=${room}`,token);
const act=(action,extra={},token=host,expected=200,headers={})=>req({action,room,...extra},token,expected,headers);
async function test(name,fn){try{await fn();results.push({name,status:'PASS'});console.log('PASS '+name);}catch(e){results.push({name,status:'FAIL',error:e.message});console.log('FAIL '+name+' :: '+e.message);}}

await test('Guest and host pages serve production HTML',async()=>{
  for(const path of ['/','/host']){const r=await fetch(base+path,{signal:AbortSignal.timeout(15000)});assert.equal(r.status,200);assert.match(await r.text(),/Bibi/);}
});
await test('Unauthenticated host room listing rejected',()=>req('/api/game?action=rooms',undefined,403));
await test('Invalid host key rejected',()=>req('/api/game?action=rooms','a'.repeat(64),401));
await test('Host can list rooms',()=>req('/api/game?action=rooms',host));
await test('Create room with defaults',async()=>{const d=await req({action:'create',title:'Isolated QA game'},host,201);room=d.room.code;assert.match(room,/^[A-Z2-9]{6}$/);});
if(!room)process.exit(1);
await test('Anonymous response omits config, rounds, answer keys and scores',async()=>{const d=await state(null);assert.equal(d.role,'anonymous');for(const k of ['config','currentRound','rounds','scores','players'])assert.equal(d[k],undefined);});
await test('Default content: four teams, 21 questions, eight songs',async()=>{const d=await state();config=d.config;assert.equal(config.teams.length,4);assert.equal(config.questions.length,21);assert.equal(config.songs.length,8);});
await test('Invalid room code rejected',()=>req('/api/game?room=abc',null,400));
await test('Unknown room rejected',()=>req('/api/game?room=ZZZZZZ',null,404));
await test('Invalid team rejected',()=>act('join',{teamId:'missing'},null,400));
await test('Four teams can join',async()=>{[red,blue,green,yellow]=await Promise.all(config.teams.map(t=>act('join',{teamId:t.id},null,201)));assert.equal((await state()).connectedTeamCount,4);});
await test('Duplicate answering phone rejected',()=>act('join',{teamId:'red'},null,409));
const decks = ['actItOut', 'drawingRelay'];
const deckPath = game => '/api/game?action=' + game + '&room=' + room;
for (const game of decks) {
  await test(game + ' requires a host',async()=>{
    for (const [token,status] of [[null,403],[red.token,401]]) {
      assert.equal((await req(deckPath(game),token,status)).prompts,undefined);
    }
  });
  await test(game + ' prompts leave the entire room unchanged',async()=>{
    const before=await state();
    const {prompts}=await req(deckPath(game),host);
    assert.equal(prompts.length,48);
    assert.equal(new Set(prompts).size,prompts.length);
    assert.ok(prompts.every(text=>typeof text==='string' && text.trim().length>0));
    assert.deepEqual(await state(),before);
    const player=JSON.stringify(await state(red.token));
    assert.ok(prompts.every(text=>!player.includes(text)));
  });
}
await test('Drawing relay and acting use distinct prompts',async()=>{
  const [acting,drawing]=await Promise.all(decks.map(game=>req(deckPath(game),host)));
  assert.ok(drawing.prompts.every(prompt=>!acting.prompts.includes(prompt)));
});
await test('Player cannot change host configuration',()=>act('config',{config},red.token,401));
await test('Player cannot prepare rounds',()=>act('prepare',{game:'rather',itemId:'q02'},red.token,401));
await test('Unconfirmed question rejected',()=>act('prepare',{game:'rather',itemId:'q01'},host,409));
await test('Prepare confirmed Bibi question',async()=>{questionRound=(await act('prepare',{game:'rather',itemId:'q02'})).roundId;assert.equal((await state()).currentRound.phase,'ready');});
await test('Ready round hides prompt and answer from players',async()=>{const d=await state(red.token);assert.equal(d.currentRound.phase,'ready');assert.equal(d.currentRound.prompt,undefined);assert.equal(d.currentRound.answer,undefined);});
await test('Answer before opening rejected',()=>act('answer',{roundId:questionRound,value:'a'},red.token,409));
await test('Reveal before locking rejected',()=>act('phase',{roundId:questionRound,phase:'revealed'},host,409));
await test('Open round exposes options but hides answer',async()=>{await act('phase',{roundId:questionRound,phase:'open'});const d=await state(red.token);assert.equal(d.currentRound.options.a,config.questions[1].a);assert.equal(d.currentRound.answer,undefined);});
await test('Invalid A/B answer rejected',()=>act('answer',{roundId:questionRound,value:'c'},red.token,400));
await test('Four team answers persist',async()=>{await Promise.all([red,blue,green,yellow].map((t,i)=>act('answer',{roundId:questionRound,value:i%2?'b':'a'},t.token)));assert.equal((await state()).currentRound.answers.length,4);});
await test('Player cannot view another team answer',async()=>{const d=await state(red.token);assert.equal(d.ownAnswer.value,'a');assert.equal(d.currentRound.answers,undefined);assert.equal(d.players,undefined);});
await test('Answer update replaces rather than duplicates submission',async()=>{await act('answer',{roundId:questionRound,value:'b'},red.token);const d=await state();assert.equal(d.currentRound.answers.length,4);assert.equal((await state(red.token)).ownAnswer.value,'b');});
await test('Lock round rejects late submissions',async()=>{await act('phase',{roundId:questionRound,phase:'locked'});await act('answer',{roundId:questionRound,value:'a'},red.token,409);});
await test('Reopen accepts updated answer',async()=>{await act('phase',{roundId:questionRound,phase:'open'});await act('answer',{roundId:questionRound,value:'a'},red.token);await act('phase',{roundId:questionRound,phase:'locked'});});
await test('Manual scoring is idempotent',async()=>{await act('award',{roundId:questionRound,teamId:'red',points:1});await act('award',{roundId:questionRound,teamId:'red',points:1});assert.equal((await state(red.token)).scores.find(t=>t.teamId==='red').points,1);});
await test('Invalid score and unknown team rejected',async()=>{for(const points of [-1,21,1.5])await act('award',{roundId:questionRound,teamId:'red',points},host,400);await act('award',{roundId:questionRound,teamId:'missing',points:1},host,400);});
await test('Reveal exposes correct Bibi answer',async()=>{await act('phase',{roundId:questionRound,phase:'revealed'});assert.equal((await state(red.token)).currentRound.answer,'a');});
await test('Revealed round cannot reopen',()=>act('phase',{roundId:questionRound,phase:'open'},host,409));
await test('Release old team phone revokes access',async()=>{await act('releaseTeam',{teamId:'red'});await req(`/api/game?room=${room}`,red.token,401);});
await test('Replacement phone retains team answers and scores',async()=>{red=await act('join',{teamId:'red'},null,201);const d=await state(red.token);assert.equal(d.ownAnswer.value,'a');assert.equal(d.scores.find(t=>t.teamId==='red').points,1);});
await test('Concurrent joins allow exactly one team phone',async()=>{await act('releaseTeam',{teamId:'blue'});const replies=await Promise.all(Array.from({length:4},async()=>{const r=await fetch(base+'/api/game',{method:'POST',headers:{'Content-Type':'application/json',Origin:base},body:JSON.stringify({action:'join',room,teamId:'blue'})});return {status:r.status,body:await r.json()};}));assert.equal(replies.filter(r=>r.status===201).length,1);assert.equal(replies.filter(r=>r.status===409).length,3);blue=replies.find(r=>r.status===201).body;});
await test('Configuration changes preserve played snapshot',async()=>{const changed=structuredClone(config);changed.questions[1].answer='b';await act('config',{config:changed});assert.equal((await state()).currentRound.answer,'a');await act('config',{config});});
await test('Team IDs are immutable',async()=>{const changed=structuredClone(config);changed.teams[0].id='pink';await act('config',{config:changed},host,400);});
await test('Invalid song timing and duplicate IDs rejected',async()=>{let changed=structuredClone(config);changed.songs[0].stop=changed.songs[0].start;await act('config',{config:changed},host,400);changed=structuredClone(config);changed.questions[1].id=changed.questions[0].id;await act('config',{config:changed},host,400);});
await test('Prepare song',async()=>{songRound=(await act('prepare',{game:'song',itemId:'s01'})).roundId;assert.equal((await state()).currentRound.phase,'ready');});
await test('Song points cannot be awarded before locking',()=>act('award',{roundId:songRound,teamId:'red',points:1},host,409));
await test('Song prompt appears while title and answer stay hidden',async()=>{await act('phase',{roundId:songRound,phase:'open'});const d=await state(red.token);assert.equal(d.currentRound.prompt,config.songs[0].prompt);for(const k of ['answer','title','artist','snapshot'])assert.equal(d.currentRound[k],undefined);});
await test('Song phrase saves and trims whitespace',async()=>{await act('answer',{roundId:songRound,value:'  QA phrase  '},red.token);assert.equal((await state(red.token)).ownAnswer.value,'QA phrase');});
await test('Empty and oversized song answers rejected',async()=>{for(const value of [' ','x'.repeat(1001)])await act('answer',{roundId:songRound,value},red.token,400);});
await test('Song judging accepts 0/1 only',async()=>{await act('phase',{roundId:songRound,phase:'locked'});await act('award',{roundId:songRound,teamId:'red',points:2},host,400);await act('award',{roundId:songRound,teamId:'red',points:1});});
const promptScore = (game, previous, points, teamId='red', expected=200, token=host) =>
  act('scorePrompt',{game,teamId,previous,points},token,expected);
const redScore = async (token=host) => (await state(token)).scores.find(s=>s.teamId==='red');
await test('Existing rounds have zero prompt scores by default',async()=>{
  assert.deepEqual(await redScore(red.token),{teamId:'red',points:2,rather:1,song:1,actItOut:0,drawingRelay:0});
});
await test('Only the host can award acting and drawing points',async()=>{
  for (const name of decks) {
    await promptScore(name,0,1,'red',403,null);
    await promptScore(name,0,1,'red',401,red.token);
  }
});
await test('Reject invalid game, team, score and negative points',async()=>{
  await promptScore('song',0,1,'red',400);
  await promptScore('drawingRelay',0,1,'missing',400);
  for(const points of [-1,0.5,2,'1',null]) await promptScore('actItOut',0,points,'red',400);
  await promptScore('actItOut',-1,0,'red',400);
});
await test('All four game totals reach the team phone without changing the current round',async()=>{
  const before=await state();
  await promptScore('actItOut',0,1);
  await promptScore('drawingRelay',0,1);
  await promptScore('drawingRelay',1,2);
  const after=await state();
  for(const key of ['config','players','rounds','currentRound']) assert.deepEqual(after[key],before[key]);
  const total={teamId:'red',points:5,rather:1,song:1,actItOut:1,drawingRelay:2};
  assert.deepEqual(await redScore(),total);
  assert.deepEqual(await redScore(red.token),total);
});
await test('Concurrent awards cannot count twice or overwrite a newer total',async()=>{
  const data={action:'scorePrompt',room,game:'actItOut',teamId:'red',previous:1,points:2};
  const results=await Promise.all([0,1].map(()=>fetch(base+'/api/game',{method:'POST',
    headers:{Origin:base,Authorization:'Bearer '+host,'Content-Type':'application/json'},body:JSON.stringify(data)})));
  assert.deepEqual(results.map(r=>r.status).sort(),[200,409]);
  await Promise.all(results.map(r=>r.json()));
  await promptScore('actItOut',1,0,'red',409);
  assert.equal((await redScore()).points,6);
});
await test('Points can be corrected for any team and game independently',async()=>{
  for(const name of decks) for(const team of config.teams.filter(t=>t.id!=='red')){
    await promptScore(name,0,1,team.id);
    assert.equal((await state()).scores.find(s=>s.teamId===team.id)[name],1);
    await promptScore(name,1,0,team.id);
  }
  await promptScore('actItOut',2,1);
  assert.equal((await redScore()).drawingRelay,2);
  await promptScore('drawingRelay',2,1);
});
await test('Song reveal includes title, artist, and complete answer',async()=>{await act('phase',{roundId:songRound,phase:'revealed'});const d=await state(red.token);assert.equal(d.currentRound.answer,config.songs[0].answer);assert.equal(d.currentRound.title,config.songs[0].title);assert.equal(d.currentRound.artist,config.songs[0].artist);});
await test('Reset clears only selected round answers and awards',async()=>{await act('resetRound',{roundId:songRound});const d=await state();assert.equal(d.currentRound.phase,'ready');assert.equal(d.currentRound.answers.length,0);assert.deepEqual(d.currentRound.awards,{});assert.deepEqual(await redScore(),{teamId:'red',points:3,rather:1,song:0,actItOut:1,drawingRelay:1});});
await test('Switching rounds locks former open round',async()=>{await act('phase',{roundId:songRound,phase:'open'});await act('prepare',{game:'rather',itemId:'q03'});const d=await state();assert.equal(d.rounds.find(r=>r.id===songRound).phase,'locked');await act('answer',{roundId:songRound,value:'late'},red.token,409);});
await test('Lobby clears current round for players',async()=>{await act('lobby');assert.equal((await state(red.token)).currentRound,null);});
await test('End game preserves scores and prevents joins',async()=>{await act('end');const d=await state(red.token);assert.equal(d.room.closed,true);assert.equal(d.scores.find(s=>s.teamId==='red').points,3);await act('join',{teamId:'red'},null,409);await act('prepare',{game:'song',itemId:'s02'},host,409);});
await test('Closed room prevents prompt score changes',async()=>{for(const name of decks) await promptScore(name,1,2,'red',409);});
await test('Reopen room retains existing sessions and scores',async()=>{await act('reopenRoom');const d=await state(red.token);assert.equal(d.room.closed,false);assert.equal(d.scores.find(s=>s.teamId==='red').points,3);});
await test('Returning points to zero leaves the Bibi score intact',async()=>{
  for(const name of decks) await promptScore(name,1,0);
  assert.deepEqual(await redScore(red.token),{teamId:'red',points:1,rather:1,song:0,actItOut:0,drawingRelay:0});
});
await test('Phrase upgrade is a no-op for current defaults',async()=>{assert.equal((await act('upgradePhrases')).changed,false);});
await test('Remove player revokes the specified device',async()=>{await act('removePlayer',{playerId:yellow.playerId});await req(`/api/game?room=${room}`,yellow.token,401);});
await test('Unknown action rejected',()=>act('notAnAction',{},host,400));
await test('Missing Origin rejected',()=>req({action:'create'},host,403,{Origin:''}));
await test('Cross-origin mutation rejected',()=>req({action:'create'},host,403,{Origin:'https://example.invalid'}));
await test('Non-JSON request rejected',()=>req({action:'create'},host,415,{'Content-Type':'text/plain'}));

// One socket makes the regression deterministic: an unread rejected body must not
// cause the next legitimate POST to fail in the Worker preview runtime.
const agent = new http.Agent({keepAlive: true, maxSockets: 1});
function rawPost(body, headers = {}, chunked = false) {
  return new Promise((resolve, reject) => {
    const request = http.request(new URL('/api/game', base), {
      method: 'POST', agent,
      headers: {
        'Content-Type': 'application/json', Origin: base,
        Authorization: 'Bearer ' + host,
        ...(!chunked ? {'Content-Length': Buffer.byteLength(body)} : {}),
        ...headers,
      },
    }, response => {
      let text = '';
      response.setEncoding('utf8');
      response.on('data', chunk => { text += chunk; });
      response.on('end', () => resolve({status: response.statusCode, text, reused: request.reusedSocket}));
      response.on('error', reject);
    });
    request.setTimeout(15000, () => request.destroy(new Error('Request timed out')));
    request.on('error', reject);
    if (chunked) {
      request.write(body.slice(0, 1024));
      request.end(body.slice(1024));
    } else request.end(body);
  });
}
try {
  const cases = [
    ['wrong origin', '{}', {Origin: 'https://example.invalid'}, 403],
    ['missing origin', '{}', {Origin: ''}, 403],
    ['wrong content type', '{}', {'Content-Type': 'text/plain'}, 415],
    ['missing content type', '{}', {'Content-Type': ''}, 415],
    ['malformed JSON', '{', {}, 400],
    ['empty body', '', {}, 400],
    ['oversized body', JSON.stringify({padding: 'x'.repeat(256 * 1024)}), {}, 413],
    ['oversized chunked body', JSON.stringify({padding: 'x'.repeat(256 * 1024)}), {}, 413, true],
  ];
  for (const [name, body, headers, status, chunked] of cases) {
    await test('Valid POST works on the same connection after ' + name, async () => {
      const rejected = await rawPost(body, headers, chunked);
      assert.equal(rejected.status, status, rejected.text);
      const accepted = await rawPost(JSON.stringify({action: 'lobby', room}));
      assert.equal(accepted.status, 200, accepted.text);
      assert.equal(accepted.reused, true, 'Regression must exercise the same connection');
    });
  }
} finally {
  agent.destroy();
}
await test('Close the disposable test room', () => act('end'));
for (const game of decks) await test('Closed rooms cannot start ' + game,()=>req(deckPath(game),host,409));
console.log(JSON.stringify({room,passed:results.filter(r=>r.status==='PASS').length,failed:results.filter(r=>r.status==='FAIL').length}));
process.exitCode=results.some(r=>r.status==='FAIL')?1:0;
