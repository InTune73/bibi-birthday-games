'use client';
import {useCallback,useEffect,useState,type ReactNode} from 'react';

export type DisplayConnection={room:string;key:string};
async function resolveCode(code:string):Promise<DisplayConnection> {
  const r=await fetch('/api/tv/link',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({code}),cache:'no-store',signal:AbortSignal.timeout(15000)});
  const result=await r.json() as DisplayConnection & {error?:string};
  if(!r.ok)throw Error(result.error||'Could not connect to the TV.');
  return {room:result.room,key:result.key};
}
export default function TvAccess({children}:{children:(connection:DisplayConnection)=>ReactNode}) {
  const [initial]=useState(()=>{
    const room=new URLSearchParams(location.search).get('room')||'';
    const hash=location.hash.slice(1);
    let key=new URLSearchParams(hash).get('key')||'';
    try{key ||= sessionStorage.getItem('bibi-tv-'+room)||'';if(room&&key)sessionStorage.setItem('bibi-tv-'+room,key);}catch{}
    return {connection:room&&key?{room,key}:null,code:hash&&!hash.includes('=')?hash:''};
  });
  const [connection,setConnection]=useState(initial.connection);
  const [code,setCode]=useState(initial.code);
  const [busy,setBusy]=useState(Boolean(initial.code));
  const [error,setError]=useState('');
  const connect=useCallback((value:string)=>{
    return resolveCode(value).then(result=>{
      try{sessionStorage.setItem('bibi-tv-'+result.room,result.key);}catch{}
      history.replaceState(null,'','/tv?room='+encodeURIComponent(result.room));
      setConnection(result);
    }).catch(e=>{setError(e instanceof Error?e.message:'Could not connect. Try again.');})
      .finally(()=>setBusy(false));
  },[]);
  useEffect(()=>{if(initial.code)void connect(initial.code);},[initial.code,connect]);
  if(connection)return children(connection);
  return <main className="live-shell" style={{minHeight:'100dvh',display:'grid',placeItems:'center',padding:'2rem',background:'#0f1c33',color:'#f3f7ff'}}>
    <form onSubmit={e=>{e.preventDefault();setBusy(true);setError('');void connect(code);}} style={{width:'min(100%,560px)',textAlign:'center'}}>
      <p className="live-eyebrow">Bibi’s birthday</p><h1>Connect your TV</h1>
      <p>Enter the TV code shown on your phone’s host desk.</p>
      <label className="live-field" style={{textAlign:'left',marginBlock:'1.5rem'}}>TV code
        <input className="live-input" value={code} onChange={e=>setCode(e.target.value)} placeholder="ABCD EFGH 2345" autoCapitalize="characters" autoComplete="off" spellCheck={false} maxLength={20} disabled={busy} style={{fontSize:'1.5rem',letterSpacing:'.12em',textTransform:'uppercase',textAlign:'center'}}/>
      </label>
      <button className="live-button primary" type="submit" disabled={busy||!code.trim()} style={{fontSize:'1.25rem',minHeight:56}}>{busy?'Connecting…':'Connect TV'}</button>
      {error&&<p role="alert" style={{marginTop:'1.25rem'}}>{error}</p>}
      <p style={{marginTop:'2rem',color:'#bfd2f2'}}>Your phone controls the game. The TV shows the game and plays the sound.</p>
    </form>
  </main>;
}
