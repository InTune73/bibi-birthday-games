'use client';
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { TvStage, tvStyles } from './TvWindow';
import { useLocalClip } from './useLocalClip';
import { useYouTubeClip } from './useYouTubeClip';
import { useHydrated } from './useHydrated';
import type { TvState, TvStatus } from '../../lib/tv-types';

export default function RemoteTv() {
  return useHydrated()?<ConnectedTv/>:<p>Opening the TV…</p>;
}
function ConnectedTv() {
  const [connection]=useState(()=>{
    const room=new URLSearchParams(location.search).get('room')||'';
    const incoming=new URLSearchParams(location.hash.slice(1)).get('key')||'';
    let key=incoming;
    try{key ||= sessionStorage.getItem('bibi-tv-'+room)||'';if(key)sessionStorage.setItem('bibi-tv-'+room,key);}catch{}
    return {room,key};
  });
  const [data,setData]=useState<TvState|null>(null);
  const [enabled,setEnabled]=useState(false);
  const [enabling,setEnabling]=useState(false);
  const unlocking=useRef(false);
  const [error,setError]=useState('');
  const [connected,setConnected]=useState(false);
  const [loadedKey,setLoadedKey]=useState('');
  const [playError,setPlayError]=useState('');
  const [playState,setPlayState]=useState('Waiting for the host');
  const seen=useRef('');
  const initialized=useRef(false);
  const liveStatus=useRef<TvStatus>({state:'locked'});
  const latest=useRef(data);
  const latestEnabled=useRef(enabled);
  const latestConnected=useRef(connected);
  const mount=useRef<HTMLDivElement>(null);
  const source=data?.command?.source??data?.cue;
  const youtube=useYouTubeClip(mount,source?.youtubeId??'',0,86400,true);
  const local=useLocalClip('tv-'+connection.room+'-current',true);
  const audio=source?.file?local:youtube;
  const {stop:stopLocal,upload:uploadLocal}=local;
  const {stop:stopYoutube}=youtube;
  const {play,error:audioError}=audio;
  const ready=source?.file?local.ready&&loadedKey===source.objectKey:youtube.ready;
  const showPlayer=Boolean(source?.youtubeId)&&(!enabled||Boolean(playError));
  const stopAll=useCallback(()=>{stopLocal();stopYoutube();},[stopLocal,stopYoutube]);
  useLayoutEffect(()=>{latest.current=data;latestEnabled.current=enabled;latestConnected.current=connected;},[data,enabled,connected]);
  const api=useCallback(async(body?:object)=>{
    const r=await fetch('/api/tv'+(body?'':'?room='+connection.room),{method:body?'POST':'GET',headers:{Authorization:'Bearer '+connection.key,...(body?{'Content-Type':'application/json'}:{})},...(body?{body:JSON.stringify({room:connection.room,...body})}:{}),cache:'no-store',signal:AbortSignal.timeout(8000)});
    const value=await r.json() as TvState & {error?:string};if(!r.ok)throw Error(value.error||'Could not connect to the host.');return value;
  },[connection]);
  useEffect(()=>{history.replaceState(null,'',location.pathname+location.search);},[]);
  useEffect(()=>{
    if(!connection.key)return;
    let alive=true,timer:ReturnType<typeof setTimeout>;
    async function poll(){
      try{
        const value=await api() as TvState;
        if(!alive)return;
        if(!initialized.current){seen.current=value.command?.id||'';initialized.current=true;}
        setData(value);setConnected(true);setError('');
        await api({action:'heartbeat',...liveStatus.current});
      }catch(e){if(alive){setConnected(false);setError(e instanceof Error?e.message:'Connection lost');stopAll();}}
      if(alive)timer=setTimeout(poll,900);
    }
    void poll();return()=>{alive=false;clearTimeout(timer);stopAll();};
  },[api,connection.key,stopAll]);
  useEffect(()=>{
    if(!source?.file||!source.objectKey)return;
    const objectKey=source.objectKey;
    const controller=new AbortController();let alive=true;
    void fetch('/api/tv/audio?room='+connection.room+'&song='+encodeURIComponent(source.songId),{headers:{Authorization:'Bearer '+connection.key},cache:'no-store',signal:controller.signal}).then(async r=>{
      if(!r.ok)throw Error('The TV could not load this audio file. Upload it again in the host desk.');
      const blob=await r.blob();if(!alive)return;
      await uploadLocal(new File([blob],'TV audio',{type:blob.type}));
      if(alive){setLoadedKey(objectKey);setPlayError('');}
    }).catch(e=>{if(alive)setPlayError(e instanceof Error?e.message:'Audio could not load.');});
    return()=>{alive=false;controller.abort();};
  },[source?.objectKey,source?.file,source?.songId,connection,uploadLocal]);
  const cmdId=data?.command?.id??'';
  useEffect(()=>{
    if(unlocking.current)return;
    const cmd=latest.current?.command;
    if(!cmd){stopAll();setPlayState('Waiting for the host');setPlayError('');liveStatus.current={state:latestEnabled.current?'ready':'locked'};return;}
    if(!enabled||!connected||seen.current===cmd.id)return;
    if(cmd.source.file)stopYoutube();else stopLocal();
    liveStatus.current={state:'ready',commandId:cmd.id};
    setPlayState('Starting music…');setPlayError('');
    const reportError=(message:string)=>{
      seen.current=cmd.id;stopAll();setPlayError(message);setPlayState('Music could not start');
      liveStatus.current={state:'error',commandId:cmd.id,error:message};
      void api({action:'heartbeat',...liveStatus.current}).catch(()=>{});
    };
    if(!ready){
      if(audioError){reportError(audioError);return;}
      const timeout=setTimeout(()=>reportError('Audio is not ready. Wait for it to load, then ask the host to try again.'),15000);
      return()=>clearTimeout(timeout);
    }
    seen.current=cmd.id;
    if((latest.current?.serverTime??Date.now())-cmd.issuedAt>15000){reportError('Clip expired. Ask the host to play it again.');return;}
    // Audio state updates must not cancel the acknowledgment for this command.
    const isCurrent=()=>latest.current?.command?.id===cmd.id&&latestEnabled.current&&latestConnected.current;
    void (async()=>{
      try{
        if(cmd.source.file&&cmd.mode!=='reveal'&&cmd.stop>local.duration+0.05)throw Error('This audio file is shorter than the saved clip. Adjust its stop time on the host.');
        await play(cmd.start,cmd.stop);
        if(!isCurrent())return;
        liveStatus.current={state:'playing',commandId:cmd.id};
        await api({action:'heartbeat',...liveStatus.current});
        if(isCurrent())setPlayState('Playing');
      }catch(e){if(isCurrent()){stopAll();const message=e instanceof Error?e.message:'Music did not start.';setPlayError(message);setPlayState('Music could not start');liveStatus.current={state:'error',commandId:cmd.id,error:message};void api({action:'heartbeat',...liveStatus.current}).catch(()=>{});}}
    })();
  },[cmdId,enabled,connected,ready,play,audioError,api,local.duration,stopAll,stopYoutube,stopLocal]);
  useEffect(()=>{
    if(!audio.playing&&liveStatus.current.state==='playing'){
      liveStatus.current={...liveStatus.current,state:'ended'};setPlayState('Music stopped');
      void api({action:'heartbeat',...liveStatus.current}).catch(()=>{});
    }
  },[audio.playing,api]);
  async function enableSound(){
    unlocking.current=true;setEnabling(true);
    try{
      const unlocked=local.unlock();
      // Finish the gesture-started playback before the waiting-state effect can stop it.
      const youtubeUnlocked=source?.youtubeId?youtube.play(0,.15):Promise.resolve();
      await Promise.all([unlocked,youtubeUnlocked]);
      setEnabled(true);setPlayError('');liveStatus.current={state:'ready'};
      await api({action:'heartbeat',state:'ready'});
    }catch(e){setPlayError(e instanceof Error?e.message:'Tap again to enable TV sound.');}
    finally{unlocking.current=false;setEnabling(false);}
  }
  return <>
    <style>{tvStyles+` .tv-connection{position:fixed;z-index:10;left:50%;top:12vh;transform:translateX(-50%);max-width:90vw;padding:1rem 1.4rem;background:#142644;border:1px solid #c7d7f3;border-radius:1rem;text-align:center}.tv-connection button{margin:.5rem auto}.tv-player{position:fixed;width:210px;height:210px;left:-1000px;top:0}.tv-status{position:fixed;bottom:5px;left:0;right:0;text-align:center;font-size:12px;color:#bfd2f2} `}</style>
    {data?<TvStage view={data.view} musicPlaying={audio.playing} doc={document}/>:<main><h1>Bibi’s birthday TV</h1><p>{connection.key?'Connecting to the host…':'Open the TV link from your host desk.'}</p></main>}
    <div className="tv-player" ref={mount} aria-hidden={!showPlayer}
      style={showPlayer?{left:'50%',top:'45vh',transform:'translateX(-50%)',width:'min(480px,90vw)',height:'270px',zIndex:11}:undefined}/>
    {(!enabled||!connected||playError)&&<div className="tv-connection" role="status">
      <p>{error||playError||'Enable sound once, then your host controls the game and music.'}</p>
      {source?.youtubeId&&<p>If YouTube stays paused, tap Play in the player below once.</p>}
      {connection.key&&<button onClick={()=>void enableSound()} disabled={!connected||enabling||Boolean(source?.youtubeId&&!youtube.ready)}>{enabling?'Enabling sound…':source?.youtubeId&&!youtube.ready?'Loading TV sound…':enabled?'Enable sound again':'Enable TV sound'}</button>}
    </div>}
    <div className="tv-status" role="status">{connected?'Connected to host':'Reconnecting'} · {enabled?playState:'Sound not enabled'}</div>
  </>;
}
