import assert from 'node:assert/strict';

const base=process.env.TEST_BASE_URL||'http://127.0.0.1:8787';
const target=new URL(base);
if(target.protocol!=='http:'||!['127.0.0.1','localhost','[::1]'].includes(target.hostname)||target.pathname!=='/'||target.search||target.hash||target.username||target.password)throw Error('Run this suite only against a local preview origin.');
const host=process.env.TEST_HOST_KEY;
if(!host)throw Error('Set TEST_HOST_KEY to the local preview key.');
const results=[];
let room,tv,shortCode,config,round,command;
async function request(path,token,body,expected=200,headers={},method){
  const r=await fetch(base+path,{method:method||(body?'POST':'GET'),headers:{...(token?{Authorization:'Bearer '+token}:{}),...(body?{Origin:base,'Content-Type':'application/json'}:{}),...headers},...(body?{body:Buffer.isBuffer(body)?body:JSON.stringify(body)}:{}),signal:AbortSignal.timeout(15000)});
  const raw=await r.text();let data;try{data=JSON.parse(raw);}catch{data=raw;}
  assert.equal(r.status,expected,JSON.stringify(data));return data;
}
const game=(action,extra={},expected=200,token=host)=>request('/api/game',token,{action,room,...extra},expected);
const state=()=>request('/api/game?room='+room,host);
const display=()=>request('/api/tv?room='+room,tv);
const control=(action,extra={},expected=200,token=host)=>request('/api/tv',token,{action,room,...extra},expected);
const beat=(extra={},expected=200)=>control('heartbeat',{state:'ready',...extra},expected,tv);
const upload=(token=host,mime='audio/wav',expected=201,headers={})=>request('/api/tv/audio?room='+room+'&song=s01&name=test.wav',token,Buffer.from('test audio bytes'),expected,{'Content-Type':mime,...headers},'PUT');
async function test(name,fn){try{await fn();results.push({name,status:'PASS'});console.log('PASS '+name);}catch(e){results.push({name,status:'FAIL',error:e.message});console.log('FAIL '+name+' :: '+e.message);}}

await test('TV route serves',async()=>{const r=await fetch(base+'/tv');assert.equal(r.status,200);});
await test('Create isolated TV room',async()=>{room=(await game('create',{title:'Isolated TV API QA'},201)).room.code;config=(await state()).config;});
if(!room)process.exit(1);
await test('TV rejects missing and invalid credentials',async()=>{await request('/api/tv?room='+room,null,null,401);await request('/api/tv?room='+room,'wrong',null,401);});
await test('Host creates stable short and legacy TV links',async()=>{const result=await control('connect');tv=result.key;shortCode=result.code;assert.match(tv,/^[a-f0-9]{64}$/);assert.notEqual(tv,host);assert.match(shortCode,/^[A-HJ-NP-Z2-9]{12}$/);assert.equal(result.path,'/tv#'+shortCode.toLowerCase());assert.deepEqual(await control('connect'),result);});
await test('Short TV code resolves with lowercase and grouped input',async()=>{const result=await request('/api/tv/link',null,{code:shortCode.toLowerCase().match(/.{4}/g).join(' - ')});assert.equal(result.room,room);assert.equal(result.key,tv);assert.notEqual(result.key,host);});
await test('Short TV lookup rejects room codes, unknown codes and wrong origins',async()=>{await request('/api/tv/link',null,{code:room},400);await request('/api/tv/link',null,{code:'222222222222'},404);await request('/api/tv/link',null,{code:shortCode},403,{Origin:'https://example.invalid'});});
await test('TV credentials cannot list host rooms or write game settings',async()=>{await request('/api/game?action=rooms',tv,null,401);await game('config',{config},401,tv);await control('stop',{},403,tv);});
await test('TV credential cannot access another room',()=>request('/api/tv?room=ZZZZZZ',tv,null,401));
for (const gameName of ['actItOut','drawingRelay']) await test(gameName+' prompts stay off the TV',async()=>{
  const path='/api/game?action='+gameName+'&room='+room;
  assert.equal((await request(path,tv,null,401)).prompts,undefined);
  const {prompts}=await request(path,host);
  const view=JSON.stringify(await display());
  assert.ok(prompts.every(text=>!view.includes(text)));
});
await test('Host cannot impersonate TV acknowledgment',()=>control('heartbeat',{state:'ready'},403));
await test('No audio until TV connected and unlocked',async()=>{await control('play',{songId:'s01',mode:'preview'},409);await beat({state:'locked'});await control('play',{songId:'s01',mode:'preview'},409);await beat();});
await test('Host sees live TV connection',async()=>{const d=await request('/api/tv?room='+room,host);assert.equal(d.connected,true);assert.equal(d.status.state,'ready');});
await test('TV state contains only public display data',async()=>{const d=await display();assert.deepEqual(Object.keys(d.view).sort(),['answered','closed','joined','round','teams']);assert.equal(d.config,undefined);assert.equal(d.view.teams.length,4);assert.equal(d.view.round,null);});
await test('TV shows updated totals but cannot award prompt points or see clues',async()=>{
  for(const name of ['actItOut','drawingRelay']){
    const data={game:name,teamId:config.teams[0].id,previous:0,points:1};
    await game('scorePrompt',data,401,tv);
    await game('scorePrompt',data);
    const d=await display();
    assert.equal(d.view.teams[0].points,1);
    assert.equal(d.view.round,null);
    assert.equal(d.prompts,undefined);
    await game('scorePrompt',{...data,previous:1,points:0});
    assert.equal((await display()).view.teams[0].points,0);
  }
});
await test('TV and guests cannot upload audio',async()=>{await upload(tv,'audio/wav',401);await upload(null,'audio/wav',403);});
await test('Uploads reject wrong type and origin',async()=>{await upload(host,'text/plain',415);await upload(host,'audio/wav',403,{Origin:'https://example.invalid'});});
await test('Host uploads private audio and can replace it',async()=>{await upload();await upload();const d=await request('/api/tv?room='+room,host);assert.equal(d.audio.length,1);assert.equal(d.audio[0].name,'test.wav');});
await test('TV downloads exact bytes with no-store protection',async()=>{const r=await fetch(base+'/api/tv/audio?room='+room+'&song=s01',{headers:{Authorization:'Bearer '+tv}});assert.equal(r.status,200);assert.match(r.headers.get('cache-control'),/no-store/);assert.equal(await r.text(),'test audio bytes');});
await test('Audio rejects anonymous and cross-room access',async()=>{await request('/api/tv/audio?room='+room+'&song=s01',null,null,401);await request('/api/tv/audio?room=ZZZZZZ&song=s01',tv,null,401);});
await test('Prepare file song with saved clip times',async()=>{config.songs[0]={...config.songs[0],playback:'file',start:0,stop:3,timingChecked:true};await game('config',{config});round=(await game('prepare',{game:'song',itemId:'s01'})).roundId;const d=await display();assert.equal(d.view.round.phase,'ready');assert.equal(d.view.round.prompt,undefined);assert.equal(d.view.round.answer,undefined);assert.ok(d.cue.objectKey);});
await test('Playback command preserves ready until exact acknowledgment',async()=>{await beat();command=(await control('play',{songId:'s01',mode:'live'})).command;assert.equal(command.start,0);assert.equal(command.stop,3);assert.equal((await state()).currentRound.phase,'ready');await beat({state:'playing'});await beat({state:'playing',commandId:'stale-id'});assert.equal((await state()).currentRound.phase,'ready');});
await test('Failed playback keeps answers closed',async()=>{await beat({state:'error',commandId:command.id,error:'Audio blocked'});assert.equal((await state()).currentRound.phase,'ready');});
await test('Delayed stale playback keeps TV online without replacing status or opening answers',async()=>{
  const previous=(await request('/api/tv?room='+room,host)).status;
  await new Promise(resolve=>setTimeout(resolve,10500));
  assert.equal((await request('/api/tv?room='+room,host)).connected,false);
  assert.equal((await beat({state:'playing',commandId:'previous-song'})).stale,true);
  const current=await request('/api/tv?room='+room,host);
  assert.equal(current.connected,true);assert.deepEqual(current.status,previous);
  assert.equal((await state()).currentRound.phase,'ready');
});
await test('Matching playing acknowledgment opens current song',async()=>{await beat({state:'playing',commandId:command.id});assert.equal((await state()).currentRound.phase,'open');const d=await display();assert.ok(d.view.round.prompt);assert.equal(d.view.round.answer,undefined);});
await test('Locking round invalidates active playback',async()=>{await game('phase',{roundId:round,phase:'locked'});assert.equal((await display()).command,null);await beat({state:'playing',commandId:command.id});assert.equal((await state()).currentRound.phase,'locked');});
await test('Reveal publishes answer and permits answer audio',async()=>{await game('phase',{roundId:round,phase:'revealed'});const d=await display();assert.equal(d.view.round.answer,config.songs[0].answer);assert.equal(d.view.round.title,config.songs[0].title);await beat();assert.equal((await control('play',{songId:'s01',mode:'reveal'})).command.mode,'reveal');});
await test('Stop clears TV command',async()=>{await control('stop');assert.equal((await display()).command,null);});
await test('Preview never opens a prepared round',async()=>{await game('resetRound',{roundId:round});await beat();command=(await control('play',{songId:'s01',mode:'preview'})).command;await beat({state:'playing',commandId:command.id});assert.equal((await state()).currentRound.phase,'ready');});
await test('Old acknowledgment cannot open the next round',async()=>{await control('stop');await beat();command=(await control('play',{songId:'s01',mode:'live'})).command;await game('prepare',{game:'rather',itemId:'q02'});await beat({state:'playing',commandId:command.id});assert.equal((await state()).currentRound.phase,'ready');assert.equal((await display()).command,null);});
await test('Closed room stops music and shows final scores',async()=>{await game('end');const d=await display();assert.equal(d.command,null);assert.equal(d.view.closed,true);assert.equal(d.view.round,null);await control('play',{songId:'s01',mode:'preview'},409);});
console.log(JSON.stringify({room,passed:results.filter(r=>r.status==='PASS').length,failed:results.filter(r=>r.status==='FAIL').length}));
process.exitCode=results.some(r=>r.status==='FAIL')?1:0;
