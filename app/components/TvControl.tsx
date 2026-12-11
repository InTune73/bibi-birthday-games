'use client';
import {useCallback,useEffect,useState} from 'react';
import type {RoundPhase,Song} from '../../lib/game-types';
import type {TvHostStatus,TvCommand} from '../../lib/tv-types';

function savedOutput(room:string){try{return localStorage.getItem('bibi-sound-on-tv-'+room)==='yes';}catch{return false;}}
export function useTvControl(room:string,key:string,active:boolean){
  const [status,setStatus]=useState<TvHostStatus|null>(null);
  const [selected,setSelected]=useState(()=>savedOutput(room));
  const [link,setLink]=useState('');
  const [code,setCode]=useState('');
  const [error,setError]=useState('');
  const [scope,setScope]=useState(room);
  if(scope!==room){setScope(room);setStatus(null);setSelected(savedOutput(room));setLink('');setCode('');setError('');}
  function select(value:boolean){setSelected(value);try{localStorage.setItem('bibi-sound-on-tv-'+room,value?'yes':'no');}catch{}}
  const request=useCallback(async<T=TvHostStatus,>(body?:object):Promise<T>=>{
    const r=await fetch('/api/tv'+(body?'':'?room='+room),{method:body?'POST':'GET',headers:{Authorization:'Bearer '+key,...(body?{'Content-Type':'application/json'}:{})},...(body?{body:JSON.stringify({room,...body})}:{}),cache:'no-store',signal:AbortSignal.timeout(15000)});
    const data=await r.json() as T & {error?:string};if(!r.ok)throw Error(data.error||'TV connection failed.');return data;
  },[room,key]);
  useEffect(()=>{
    if(!active||!room)return;
    let alive=true,timer:ReturnType<typeof setTimeout>;
    async function poll(){try{const value=await request();if(alive){setStatus(value);}}catch{if(alive)setStatus(null);}if(alive)timer=setTimeout(poll,1200);}
    void poll();return()=>{alive=false;clearTimeout(timer);};
  },[active,room,request]);
  async function connect(){setError('');try{const result=await request<{code:string;path:string}>({action:'connect'});const url=location.origin+result.path;setLink(url);setCode(result.code);select(true);try{await navigator.clipboard.writeText(url);}catch{}}catch(e){setError(e instanceof Error?e.message:'Could not create the TV link.');}}
  async function choose(value:boolean){setError('');try{if(!value)await request({action:'stop'});select(value);}catch(e){setError(e instanceof Error?e.message:'Could not switch sound output.');}}
  return {room,key,status,selected,link,code,error,connect,choose,request};
}
export type TvControl=ReturnType<typeof useTvControl>;
export function TvConnection({tv}:{tv:TvControl}){
  return <section className="live-card" aria-label="TV connection" style={{marginBottom:'1rem'}}>
    <div className="live-section-heading"><h2>Play on your TV</h2><span className="live-pill">{tv.status?.connected?tv.status.status.state==='locked'?'Enable sound on TV':'TV connected':'Waiting for TV'}</span></div>
    <p className="live-muted">Open the TV link in the TV’s browser and tap Enable TV sound once. Keep this host desk on your phone or laptop.</p>
    <div className="live-actions"><button className="live-button primary" onClick={()=>void tv.connect()}>{tv.link?'Copy TV link again':'Get TV link'}</button>
    <button className="live-button secondary" aria-pressed={!tv.selected} onClick={()=>void tv.choose(false)}>Sound on this device</button>
    <button className="live-button secondary" aria-pressed={tv.selected} onClick={()=>void tv.choose(true)}>Sound on TV</button></div>
    {tv.link&&<label className="live-field">TV link<input className="live-input" readOnly value={tv.link} onFocus={e=>e.target.select()}/></label>}
    {tv.code&&<p className="live-muted">Or open <strong style={{overflowWrap:'anywhere'}}>{tv.link.split('#')[0]}</strong> on the TV and enter <strong style={{whiteSpace:'nowrap',letterSpacing:'.08em'}}>{tv.code.match(/.{1,4}/g)?.join(' ')}</strong>.</p>}
    {tv.error&&<p role="alert" className="live-notice error">{tv.error}</p>}
    {tv.selected&&<p className="live-small">The TV receives the game and audio, without host controls or unrevealed answers. Upload audio files for the TV below when needed.</p>}
  </section>;
}
export function TvAudio({tv,song,phase,rehearsal,disabled}:{tv:TvControl;song:Song;phase:RoundPhase;rehearsal?:boolean;disabled?:boolean}){
  const [error,setError]=useState('');const [busy,setBusy]=useState(false);const [notice,setNotice]=useState('');
  const file=tv.status?.audio.find(a=>a.songId===song.id);
  const command=tv.status?.command;
  const playing=command?.source.songId===song.id && tv.status?.status.commandId===command.id && tv.status?.status.state==='playing';
  const ready=tv.status?.connected && tv.status.status.state!=='locked';
  async function play(mode:TvCommand['mode']){setBusy(true);setError('');try{await tv.request({action:'play',songId:song.id,mode});setNotice('Sent to TV. Waiting for playback confirmation…');}catch(e){setError(e instanceof Error?e.message:'The TV could not play.');}finally{setBusy(false);}}
  async function upload(file:File){
    setBusy(true);setError('');setNotice('Uploading audio for the TV…');
    try{
      if(!file.size||file.size>60*1024*1024)throw Error('Choose a non-empty audio file up to 60 MB.');
      const decoded=await new OfflineAudioContext(2,1,44100).decodeAudioData(await file.arrayBuffer());
      if(!decoded.duration)throw Error('Could not read this audio file.');
      const mime=file.type||(/\.m4a$/i.test(file.name)?'audio/mp4':/\.mp3$/i.test(file.name)?'audio/mpeg':'audio/wav');
      const r=await fetch('/api/tv/audio?room='+tv.room+'&song='+encodeURIComponent(song.id)+'&name='+encodeURIComponent(file.name),{method:'PUT',headers:{Authorization:'Bearer '+tv.key,'Content-Type':mime},body:file,signal:AbortSignal.timeout(120000)});
      const result=await r.json() as {error?:string};if(!r.ok)throw Error(result.error||'Upload failed.');
      setNotice('Audio uploaded for the TV.');
    }catch(e){setError(e instanceof Error?e.message:'Could not upload this audio file.');setNotice('');}finally{setBusy(false);}
  }
  return <section className="song-deck" aria-label="TV song player">
    <h3>{song.title} · TV</h3><p className="live-small">Saved clip: {song.start}s to {song.stop}s. {song.playback==='file'?'Audio file':'YouTube'}</p>
    {song.playback==='file'&&<label className="live-field">Upload audio for TV<input className="live-input" type="file" accept="audio/*,.mp3,.m4a,.wav" disabled={busy||playing} onChange={e=>{const file=e.target.files?.[0];if(file)void upload(file);e.target.value='';}}/><span className="live-small">{file?file.name+' is available on the TV.':'Choose the audio file once to make it available on the TV.'}</span></label>}
    <div className="live-actions">
      <button className="live-button primary" disabled={disabled||busy||!ready||(!rehearsal&&!['ready','open'].includes(phase))} onClick={()=>void play(rehearsal?'preview':'live')}>{rehearsal?'Preview on TV':phase==='ready'?'Start song on TV':'Replay clip on TV'}</button>
      {phase==='revealed'&&!rehearsal&&<button className="live-button secondary" disabled={busy||!ready||disabled} onClick={()=>void play('reveal')}>Play answer on TV</button>}
      <button className="live-button danger" disabled={busy||!command} onClick={()=>void tv.request({action:'stop'}).catch(e=>setError(e.message))}>Stop TV music</button>
    </div>
    <p role="status" className={error||tv.status?.status.state==='error'?'live-notice error':'live-small'}>{error||(tv.status?.status.state==='error'&&command?tv.status.status.error:playing?'Playing on TV':tv.status?.status.state==='ended'&&command?'TV clip finished':!ready?'Open the TV link and enable sound.':command?notice||'TV ready':notice.startsWith('Audio')?notice:'TV ready')}</p>
    {!rehearsal&&phase==='ready'&&<p className="live-small">Answers open only when the TV confirms that music has started.</p>}
  </section>;
}
