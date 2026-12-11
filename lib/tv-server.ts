import { env } from 'cloudflare:workers';
import { database, requireHost, hostTokenMatches, bearerToken, roomCode, getRoom, getRound, configFor,
  serializePublicRound, roomAwards, scoreTeams, response, errorResponse, fail, readBody, requireSameOrigin, identifier } from './game-server';
import type { Song } from './game-types';
import type { TvCommand, TvSource, TvStatus } from './tv-types';

type DB=ReturnType<typeof database>;
type Room=Awaited<ReturnType<typeof getRoom>>;
type TvRow={room_code:string;command_json:string;status_json:string;last_seen:number};
type AudioRow={room_code:string;song_id:string;object_key:string;name:string;mime:string;size:number};
async function displayKey(code:string) {
  if(!env.BIBI_HOST_KEY) fail(503,'HOST_KEY_UNAVAILABLE','Host access is not configured.');
  const key=await crypto.subtle.importKey('raw',new TextEncoder().encode(env.BIBI_HOST_KEY),{name:'HMAC',hash:'SHA-256'},false,['sign']);
  return [...new Uint8Array(await crypto.subtle.sign('HMAC',key,new TextEncoder().encode('birthday-tv-v1:'+code)))].map(b=>b.toString(16).padStart(2,'0')).join('');
}
function shortDisplayCode(key:string) {
  const alphabet='23456789ABCDEFGHJKLMNPQRSTUVWXYZ';
  let bits=BigInt('0x'+key.slice(0,15)),code='';
  for(let i=0;i<12;i++){code=alphabet[Number(bits&BigInt(31))]+code;bits>>=BigInt(5);}
  return code;
}
export async function tvLinkPost(request:Request) {
  try {
    const body=await readBody(request);
    const code=typeof body.code==='string'?body.code.replace(/[\s-]/g,'').toUpperCase():'';
    if(!/^[A-HJ-NP-Z2-9]{12}$/.test(code))fail(400,'INVALID_TV_CODE','Enter the 12-character TV code from your host desk.');
    const row=await database().prepare('SELECT room_code FROM game_tv WHERE short_code=?').bind(code).first<{room_code:string}>();
    if(!row)fail(404,'TV_CODE_NOT_FOUND','That TV code was not found. Check the code on your host desk.');
    const key=await displayKey(row.room_code);
    if(shortDisplayCode(key)!==code)fail(404,'TV_CODE_NOT_FOUND','Get a new TV code from your host desk.');
    return response({room:row.room_code,key});
  }catch(e){return errorResponse(e);}
}
async function authorize(request:Request,code:string) {
  const token=bearerToken(request);
  if(!token) fail(401,'TV_ACCESS_REQUIRED','Open the TV link from your host desk.');
  if(await hostTokenMatches(token)) return 'host';
  const expected=await displayKey(code);
  let different=token.length ^ expected.length;
  for(let i=0;i<expected.length;i++) different|=expected.charCodeAt(i)^(token.charCodeAt(i)||0);
  if(different) fail(401,'TV_ACCESS_REQUIRED','This TV link is not valid for this room.');
  return 'tv';
}
async function session(db:DB,code:string) { return db.prepare('SELECT * FROM game_tv WHERE room_code=?').bind(code).first<TvRow>(); }
async function sourceFor(db:DB,room:Room,song:Song):Promise<TvSource> {
  if(song.playback==='youtube' && song.youtubeId) return {songId:song.id,youtubeId:song.youtubeId};
  const asset=await db.prepare('SELECT * FROM game_audio WHERE room_code=? AND song_id=?').bind(room.code,song.id).first<AudioRow>();
  return {songId:song.id,file:true,...(asset?{objectKey:asset.object_key}:{})};
}
async function activeCommand(db:DB,room:Room,row:TvRow|null):Promise<TvCommand|null> {
  const cmd=row?JSON.parse(row.command_json) as TvCommand:null;
  if(!cmd?.id || room.closed) return null;
  if(cmd.mode!=='preview') {
    if(!cmd.roundId || room.current_round_id!==cmd.roundId) return null;
    const round=await getRound(db,room.code,cmd.roundId);
    if(cmd.mode==='live' && !['ready','open'].includes(round.phase) || cmd.mode==='reveal' && round.phase!=='revealed') return null;
  }
  return cmd;
}
export async function tvGet(request:Request) {
  try {
    const db=database(), code=roomCode(new URL(request.url).searchParams.get('room'));
    const role=await authorize(request,code), room=await getRoom(db,code), row=await session(db,code);
    const command=await activeCommand(db,room,row);
    if(role==='host') {
      const assets=await db.prepare('SELECT song_id,name,size FROM game_audio WHERE room_code=?').bind(code).all<AudioRow>();
      return response({connected:!!row && Date.now()-row.last_seen<10000,status:row?JSON.parse(row.status_json):{},command,audio:assets.results.map(a=>({songId:a.song_id,name:a.name,size:a.size}))});
    }
    const config=configFor(room), awards=await roomAwards(db,code);
    const scores=scoreTeams(config.teams,awards);
    const round=room.current_round_id && !room.closed?await getRound(db,code,room.current_round_id):null;
    const counts=await db.prepare('SELECT COUNT(*) AS n FROM game_players WHERE room_code=? AND is_team_session=1 AND revoked_at IS NULL').bind(code).first<{n:number}>();
    const answers=round?await db.prepare('SELECT COUNT(*) AS n FROM game_team_answers WHERE round_id=?').bind(round.id).first<{n:number}>():null;
    const teams=config.teams.map(t=>({id:t.id,name:t.name,color:t.color,points:scores.find(s=>s.teamId===t.id)?.points??0}));
    if(room.closed) teams.sort((a,b)=>b.points-a.points);
    const song=config.songs.find(s=>s.id===(round?.game==='song'?round.item_id:command?.source.songId))??config.songs[0];
    return response({view:{teams,round:round?serializePublicRound(round):null,closed:!!room.closed,joined:counts?.n??0,answered:answers?.n??0},command,cue:song?await sourceFor(db,room,song):null,serverTime:Date.now()});
  } catch(e) {return errorResponse(e);}
}
export async function tvPost(request:Request) {
  try {
    const body=await readBody(request), db=database(), code=roomCode(body.room), role=await authorize(request,code), room=await getRoom(db,code);
    if(body.action==='heartbeat') {
      if(role!=='tv') fail(403,'TV_ONLY','Only the TV can acknowledge playback.');
      const row=await session(db,code);
      if(!row) fail(409,'TV_NOT_CONNECTED','Create the TV link in the host desk first.');
      const states=['ready','playing','ended','error','locked'];
      if(!states.includes(String(body.state))) fail(400,'INVALID_STATE','Unknown TV state.');
      const cmd=await activeCommand(db,room,row);
      const commandId=typeof body.commandId==='string'?body.commandId:'';
      const status:TvStatus={state:body.state as TvStatus['state'],commandId,error:typeof body.error==='string'?body.error.slice(0,240):''};
      // A stale tab must not overwrite a newer command or open a different round.
      if((commandId && commandId!==cmd?.id) || (body.state==='playing' && (!commandId || commandId!==cmd?.id))) {
        // An outdated playback report still proves the authenticated TV is online.
        await db.prepare('UPDATE game_tv SET last_seen=? WHERE room_code=?').bind(Date.now(),code).run();
        return response({stale:true});
      }
      const statements=[db.prepare('UPDATE game_tv SET status_json=?,last_seen=? WHERE room_code=? AND command_json=?').bind(JSON.stringify(status),Date.now(),code,row.command_json)];
      if(body.state==='playing' && cmd?.mode==='live' && cmd.roundId) {
        statements.push(db.prepare("UPDATE game_rounds SET phase='open',updated_at=? WHERE id=? AND room_code=? AND phase='ready' AND EXISTS(SELECT 1 FROM game_rooms WHERE code=? AND current_round_id=? AND closed=0) AND EXISTS(SELECT 1 FROM game_tv WHERE room_code=? AND command_json=?)").bind(Date.now(),cmd.roundId,code,code,cmd.roundId,code,row.command_json));
      }
      await db.batch(statements);
      return response({});
    }
    if(role!=='host') fail(403,'HOST_REQUIRED','Only the host can control the TV.');
    if(body.action==='connect') {
      const key=await displayKey(code),shortCode=shortDisplayCode(key);
      await db.prepare('INSERT INTO game_tv(room_code,short_code) VALUES(?,?) ON CONFLICT(room_code) DO UPDATE SET short_code=excluded.short_code').bind(code,shortCode).run();
      return response({key,code:shortCode,path:'/tv#'+shortCode.toLowerCase()});
    }
    if(body.action==='stop') {
      await db.prepare("UPDATE game_tv SET command_json='{}' WHERE room_code=?").bind(code).run();
      return response({});
    }
    if(body.action!=='play') fail(400,'UNKNOWN_ACTION','Unknown TV action.');
    if(room.closed) fail(409,'ROOM_CLOSED','Reopen the room first.');
    const row=await session(db,code), status=row?JSON.parse(row.status_json) as TvStatus:{};
    if(!row || Date.now()-row.last_seen>10000 || status.state==='locked') fail(409,'TV_NOT_READY','Open the TV link and enable sound on the TV first.');
    if(!['live','preview','reveal'].includes(String(body.mode))) fail(400,'INVALID_MODE','Unknown playback mode.');
    const song=configFor(room).songs.find(s=>s.id===body.songId && s.enabled!==false);
    if(!song) fail(404,'SONG_NOT_FOUND','Choose an available song.');
    const mode=body.mode as TvCommand['mode'];
    let roundId:string|undefined;
    if(mode!=='preview') {
      if(!room.current_round_id) fail(409,'ROUND_REQUIRED','Prepare a song first.');
      const round=await getRound(db,code,room.current_round_id);
      if(round.game!=='song'||round.item_id!==song.id || (mode==='live'?!['ready','open'].includes(round.phase):round.phase!=='revealed')) fail(409,'INVALID_PHASE','This round cannot play that clip now.');
      roundId=round.id;
    }
    const source=await sourceFor(db,room,song);
    if(source.file&&!source.objectKey) fail(409,'AUDIO_REQUIRED','Upload this song for the TV first.');
    const command:TvCommand={id:crypto.randomUUID(),issuedAt:Date.now(),mode,roundId,start:mode==='reveal'?Math.max(0,song.stop-1.5):song.start,stop:mode==='reveal'?song.stop+5:song.stop,source};
    await db.prepare('UPDATE game_tv SET command_json=? WHERE room_code=?').bind(JSON.stringify(command),code).run();
    return response({command});
  } catch(e) {return errorResponse(e);}
}
export async function audioPut(request:Request) {
  try {
    requireSameOrigin(request);
    const db=database(); await requireHost(db,request);
    const url=new URL(request.url),code=roomCode(url.searchParams.get('room')), songId=identifier(url.searchParams.get('song'),'Song ID');
    const room=await getRoom(db,code);
    if(!configFor(room).songs.some(s=>s.id===songId)) fail(404,'SONG_NOT_FOUND','Song not found.');
    const size=Number(request.headers.get('Content-Length')),mime=request.headers.get('Content-Type')?.split(';')[0]??'';
    if(!Number.isSafeInteger(size)||size<=0||size>60*1024*1024) fail(413,'AUDIO_SIZE','Choose a non-empty audio file up to 60 MB.');
    if(!['audio/mpeg','audio/mp3','audio/mp4','audio/x-m4a','audio/wav','audio/x-wav','audio/wave','audio/aac','audio/ogg','audio/flac','audio/webm'].includes(mime)) fail(415,'AUDIO_TYPE','Choose an MP3, M4A or WAV audio file.');
    if(!env.BUCKET) fail(503,'STORAGE_UNAVAILABLE','TV audio storage is not ready.');
    const name=(url.searchParams.get('name')||'Audio file').slice(0,200),objectKey='room-audio/'+code+'/'+songId+'/'+crypto.randomUUID();
    const previous=await db.prepare('SELECT * FROM game_audio WHERE room_code=? AND song_id=?').bind(code,songId).first<AudioRow>();
    await env.BUCKET.put(objectKey,request.body,{httpMetadata:{contentType:mime}});
    try {await db.prepare('INSERT INTO game_audio(room_code,song_id,object_key,name,mime,size) VALUES(?,?,?,?,?,?) ON CONFLICT(room_code,song_id) DO UPDATE SET object_key=excluded.object_key,name=excluded.name,mime=excluded.mime,size=excluded.size').bind(code,songId,objectKey,name,mime,size).run();}
    catch(e){await env.BUCKET.delete(objectKey);throw e;}
    if(previous) await env.BUCKET.delete(previous.object_key);
    return response({name,size},201);
  }catch(e){
    if(request.body&&!request.bodyUsed) {const reader=request.body.getReader();try{while(!(await reader.read()).done){/* drain rejected uploads without buffering */}}finally{reader.releaseLock();}}
    return errorResponse(e);
  }
}
export async function audioGet(request:Request) {
  try {
    const db=database(),url=new URL(request.url),code=roomCode(url.searchParams.get('room')),songId=identifier(url.searchParams.get('song'),'Song ID');
    await authorize(request,code);
    const asset=await db.prepare('SELECT * FROM game_audio WHERE room_code=? AND song_id=?').bind(code,songId).first<AudioRow>();
    if(!asset||!env.BUCKET) fail(404,'AUDIO_NOT_FOUND','Upload this song for the TV first.');
    const file=await env.BUCKET.get(asset.object_key);
    if(!file) fail(404,'AUDIO_NOT_FOUND','Upload this song again.');
    return new Response(file.body,{headers:{'Content-Type':asset.mime,'Content-Length':String(file.size),'Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff'}});
  }catch(e){return errorResponse(e);}
}
