'use client';

import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { GameKind, HostRoomState, RoomSummary, Team, HostRound } from '../../lib/game-types';
import ContentEditor from './ContentEditor';
import AudioClip, {type ClipSettings} from './AudioClip';
import TvWindow from './TvWindow';
import { useTvControl, TvConnection, TvAudio } from './TvControl';
import PhraseJudging from './PhraseJudging';
import TeamQRCodes from './TeamQRCodes';
import HostCountdown from './HostCountdown';
import PrivatePrompts from './PrivatePrompts';
import { useHydrated } from './useHydrated';

const HOST_KEY = 'bibi-host-key-v2';
const ROOM_KEY = 'bibi-host-room-v2';
const gameName = (game: GameKind) => game === 'rather' ? 'What would Bibi rather?' : 'Complete the Song';
const phaseName = { ready: 'Ready to open', open: 'Answers open', locked: 'Answers locked', revealed: 'Answer revealed' };
type Pane = 'live' | 'edit' | 'scores' | 'qr' | 'sound';

function TeamName({ team }: { team: Team }) {
  return <span className="live-team-name"><span className="live-team-dot" style={{ background: team.color }} />{team.name}</span>;
}

function displayAnswer(round: HostRound, answer: string | null) {
  if (!answer) return 'Not confirmed';
  return round.game === 'rather' ? round.options?.[answer as 'a' | 'b'] ?? answer : answer;
}

export default function Host() {
  const hydrated = useHydrated();
  return hydrated ? <HostDesk /> : <div className="live-shell"><main className="live-main"><p className="live-muted">Opening the host desk…</p></main></div>;
}

function readHostPreferences() {
  const incoming = new URLSearchParams(location.hash.slice(1)).get('key');
  let key = '', room = new URLSearchParams(location.search).get('room') || '';
  try {
    key = localStorage.getItem(HOST_KEY) || '';
    room ||= localStorage.getItem(ROOM_KEY) || '';
  } catch { /* Browser storage is optional. */ }
  return { key: incoming || key, room, incoming, origin: location.origin };
}

function HostDesk() {
  const [initial] = useState(readHostPreferences);
  const [key, setKey] = useState(initial.key);
  const [keyInput, setKeyInput] = useState('');
  const [authenticated, setAuthenticated] = useState(false);
  const [rooms, setRooms] = useState<RoomSummary[]>([]);
  const [roomCode, setRoomCode] = useState(initial.room);
  const [state, setState] = useState<HostRoomState | null>(null);
  const [pane, setPane] = useState<Pane>('live');
  const [selectedGame, setSelectedGame] = useState<GameKind>('rather');
  const [selectedItem, setSelectedItem] = useState('');
  const [operation, setBusy] = useState('');
  const busy = key && !authenticated ? 'unlock' : operation;
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [connected, setConnected] = useState(true);
  const origin = initial.origin;
  const [musicPlaying, setMusicPlaying] = useState(false);
  const [soundId, setSoundId] = useState('');
  const tv = useTvControl(roomCode, key, authenticated);
  const sequence = useRef(0);
  const currentScope = useRef('');
  const openedRoom = useRef('');
  useLayoutEffect(() => {
    currentScope.current = `${key}:${roomCode}`;
    return () => { currentScope.current = ''; };
  }, [key, roomCode]);
  const titleRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (initial.incoming) history.replaceState(null, '', location.pathname + location.search);
  }, [initial.incoming]);

  const api = useCallback(async <T,>(payload?: Record<string, unknown>, query = ''): Promise<T> => {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 15000);
    try {
      const response = await fetch(`/api/game${query}`, {
        method: payload ? 'POST' : 'GET',
        headers: { Authorization: `Bearer ${key}`, ...(payload ? { 'Content-Type': 'application/json' } : {}) },
        ...(payload ? { body: JSON.stringify(payload) } : {}), cache: 'no-store', signal: controller.signal,
      });
      const data = await response.json() as { ok: boolean; error?: string };
      if (!response.ok || !data.ok) throw new Error(data.error || 'Could not reach the game. Try again.');
      return data as T;
    } catch (err) {
      if (controller.signal.aborted) throw new Error('The connection timed out. Check the current round before trying again.');
      throw err;
    } finally { clearTimeout(timeout); }
  }, [key]);

  useEffect(() => {
    if (!key) return;
    let active = true;
    api<{ rooms: RoomSummary[] }>(undefined, '?action=rooms').then(data => {
      if (!active) return;
      setRooms(data.rooms); setAuthenticated(true); setError('');
      try { localStorage.setItem(HOST_KEY, key); } catch {}
    }).catch(err => {
      if (active) { setError(err.message); setAuthenticated(false); setKey(''); }
    }).finally(() => { if (active) setBusy(''); });
    return () => { active = false; };
  }, [key, api]);

  const refresh = useCallback(async () => {
    if (!key || !roomCode) return;
    const scope = `${key}:${roomCode}`;
    if (scope !== currentScope.current) return;
    const seq = ++sequence.current;
    try {
      const next = await api<HostRoomState>(undefined, `?room=${encodeURIComponent(roomCode)}`);
      if (seq !== sequence.current || scope !== currentScope.current) return;
      if (next.role !== 'host') throw new Error('Host access is required.');
      if (openedRoom.current !== scope) {
        openedRoom.current = scope;
        setSelectedGame(next.currentRound?.game || 'rather');
        setSelectedItem(next.currentRound?.phase === 'ready' ? next.currentRound.itemId : '');
      }
      setState(next); setConnected(true);
    } catch { if (seq === sequence.current && scope === currentScope.current) setConnected(false); }
  }, [key, roomCode, api]);

  useEffect(() => {
    if (!authenticated || !roomCode) return;
    openedRoom.current = '';
    try { localStorage.setItem(ROOM_KEY, roomCode); } catch {}
    let active = true;
    let timer: ReturnType<typeof setTimeout>;
    const prepared = api<{changed:boolean}>({action:'upgradePhrases',room:roomCode}).then(result => {
      if (active && result.changed) setNotice('Your songs now use full phrases. Preview the new cutoffs in Sound check.');
    }).catch(() => {
      if (active) setError('Couldn’t check for updated song phrases. Refresh to try again.');
    });
    const poll = async () => {
      clearTimeout(timer);
      await prepared;
      if (!active || document.hidden) return;
      await refresh();
      if (active) timer = setTimeout(poll, 1800);
    };
    void poll();
    const visible = () => { clearTimeout(timer); if (!document.hidden) void poll(); };
    document.addEventListener('visibilitychange', visible);
    return () => { active = false; clearTimeout(timer); document.removeEventListener('visibilitychange', visible); };
  }, [authenticated, roomCode, refresh, api]);

  function selectRoom(code: string) {
    sequence.current++;
    setRoomCode(code); setState(null); setSelectedItem(''); setPane('live');
    const url = new URL(location.href);
    if (code) url.searchParams.set('room', code);
    else url.searchParams.delete('room');
    history.replaceState(null, '', url);
  }

  async function action(name: string, extra: Record<string, unknown> = {}) {
    if (busy) return;
    setBusy(name); setError(''); setNotice('');
    sequence.current++;
    try { await api({ action: name, room: roomCode, ...extra }); await refresh(); }
    catch (err) { const message = err instanceof Error ? err.message : 'Please try again.'; setError(message); throw err; }
    finally { setBusy(''); }
  }

  function run(name: string, extra: Record<string, unknown> = {}) { void action(name, extra).catch(() => {}); }

  async function createRoom() {
    if (busy) return;
    setBusy('create'); setError('');
    try {
      const data = await api<{ room: { code: string } }>({ action: 'create', title: titleRef.current?.value.trim() || 'Bibi’s birthday' });
      selectRoom(data.room.code);
      const list = await api<{ rooms: RoomSummary[] }>(undefined, '?action=rooms'); setRooms(list.rooms);
    } catch (err) { setError(err instanceof Error ? err.message : 'Could not create the room.'); }
    finally { setBusy(''); }
  }

  async function copyGuestLink() {
    const url = `${origin}/?room=${roomCode}`;
    try { await navigator.clipboard.writeText(url); setNotice('Room link copied. Teams can choose their colour and join.'); }
    catch { setNotice('Select and copy the guest link below.'); }
  }

  function leaveRoom() {
    if (busy) return;
    selectRoom('');
    try { localStorage.removeItem(ROOM_KEY); } catch {}
    api<{ rooms: RoomSummary[] }>(undefined, '?action=rooms').then(data => setRooms(data.rooms)).catch(() => {});
  }

  const round = state?.currentRound;
  const teams = state?.config.teams || [];
  const items = !state ? [] : selectedGame === 'rather' ? state.config.questions : state.config.songs;
  const eligible = items.filter(item => item.enabled !== false && !!item.answer && !!item.prompt.trim());
  const preparedId = (eligible.some(item => item.id === selectedItem) ? selectedItem : '') || eligible.find(item => !state?.rounds.some(r => r.game === selectedGame && r.itemId === item.id))?.id || eligible[0]?.id || '';
  const pendingCount = state?.config.questions.filter(q => q.enabled !== false && !q.answer).length || 0;
  const song = round?.game === 'song' ? state?.config.songs.find(s => s.id === round.itemId) : null;
  const allDisabled = !!busy || !connected || !!state?.room.closed;
  const soundSong = state?.config.songs.find(s => s.id === soundId) || state?.config.songs[0];
  async function saveClip(id: string, settings: ClipSettings) {
    if (!state || busy) throw new Error('Wait for the current change to finish.');
    await action('config', { config: { ...state.config, songs: state.config.songs.map(s => s.id === id ? { ...s, ...settings } : s) } });
  }

  const header = <header className="live-header">
    <a className="live-brand" href="/host"><span className="live-brand-mark">b.</span><span>Bibi’s birthday<span className="live-brand-caption">Your host desk</span></span></a>
    {authenticated && <div className="live-header-meta"><span className={`live-status ${connected ? 'online' : 'offline'}`}>{connected ? 'Live' : 'Reconnecting'}</span><button className="live-button secondary compact" disabled={!!busy} onClick={() => { setAuthenticated(false); setKey(''); setKeyInput(''); setRoomCode(''); setState(null); try { localStorage.removeItem(HOST_KEY); } catch {} }}>Lock host</button></div>}
  </header>;

  if (!authenticated) return <div className="live-shell">{header}<main className="live-main live-narrow">
    <section className="live-card live-welcome-card"><p className="live-eyebrow">Host access</p><h1 className="live-title">You run the show.</h1><p className="live-muted">Choose the game, open each question and decide the points.</p>
      <form onSubmit={event => { event.preventDefault(); if (keyInput.trim()) setKey(keyInput.trim()); }}>
        <label className="live-field">Private host key<input className="live-input" type="password" autoComplete="current-password" value={keyInput} onChange={event => setKeyInput(event.target.value)} required /></label>
        <button className="live-button primary full" disabled={!!busy}>{busy ? 'Opening…' : 'Open host desk'}</button>
      </form>
      {error && <p className="live-notice error" role="alert">{error}</p>}
      {/* Full-page navigation avoids Vinext's incompatible RSC Link prefetch. */}
      {/* eslint-disable-next-line @next/next/no-html-link-for-pages */}
      <a className="live-text-link" href="/">Joining with your team?</a>
    </section>
  </main></div>;

  if (!roomCode) return <div className="live-shell">{header}<main className="live-main live-host-main">
    <div className="live-host-intro"><p className="live-eyebrow">Ahmed’s host desk</p><h1 className="live-title">A little friendly competition.</h1><p className="live-muted">You choose every game and question. Each team uses one phone to submit its answer.</p></div>
    {error && <p className="live-notice error" role="alert">{error}</p>}
    <div className="live-host-grid">
      <section className="live-card"><h2>Start a birthday room</h2><p className="live-muted">Four teams, one phone per team, and four games to play.</p><label className="live-field">Room name<input className="live-input" ref={titleRef} maxLength={80} defaultValue="Bibi’s birthday" /></label><button className="live-button primary full" disabled={!!busy} onClick={createRoom}>{busy === 'create' ? 'Creating…' : 'Create room'}</button></section>
      <section className="live-card"><h2>Your rooms</h2>{rooms.length ? <div className="live-room-list">{rooms.map(room => <button key={room.code} className="live-room-option" onClick={() => selectRoom(room.code)}><span><strong>{room.title}</strong><small>{room.closed ? 'Ended · can reopen' : 'Ready to resume'}</small></span><span className="live-room-code-small">{room.code}</span></button>)}</div> : <p className="live-muted">Create a room to get a QR code for each team.</p>}</section>
    </div>
  </main></div>;

  if (!state) return <div className="live-shell">{header}<main className="live-main live-narrow"><section className="live-card"><h1 className="live-title">Opening room {roomCode}</h1><p className="live-muted">{connected ? 'Getting your questions and team phones…' : 'Could not connect. Check your connection or return to your rooms.'}</p><button className="live-button secondary" onClick={leaveRoom}>Back to rooms</button></section></main></div>;

  return <div className="live-shell">{header}<main className="live-main live-host-main">
    <div className="host-tv-row">
      <TvWindow state={state} musicPlaying={musicPlaying} />
      <button className="live-button secondary compact" aria-pressed={pane === 'sound'} onClick={() => setPane(pane === 'sound' ? 'live' : 'sound')}>{pane === 'sound' ? 'Back to game' : 'Sound check'}</button>
    </div>
    <section className="live-host-roombar"><div><button className="live-text-link" onClick={leaveRoom}>Your rooms</button><h1>{state.room.title}</h1><p className="live-muted">{state.playerCount}/{teams.length} team phones joined · You control every round</p></div><div className="live-code-block"><span className="live-eyebrow">Room code</span><strong>{roomCode}</strong><div className="live-actions"><button className="live-button primary compact" onClick={() => setPane('qr')}>Show team QR codes</button><button className="live-button secondary compact" onClick={copyGuestLink}>Copy room link</button></div></div></section>
    <TvConnection tv={tv}/>
    <details className="live-share-details"><summary>Guest joining link</summary><input aria-label="Guest joining link" className="live-input" readOnly value={`${origin}/?room=${roomCode}`} onFocus={event => event.target.select()} /><p className="live-small">Each team chooses one phone to scan its QR code, then waits for you. This link also lets a team join by choosing its colour. Keep your private host link to yourself.</p></details>
    <nav className="live-tabs" aria-label="Host views">{([['qr', 'Team QR codes'], ['live', 'Run the games'], ['edit', 'Edit content'], ['scores', 'Scoreboard']] as const).map(([value, label]) => <button key={value} className={pane === value ? 'active' : ''} aria-current={pane === value ? 'page' : undefined} onClick={() => setPane(value)}>{label}</button>)}</nav>
    {!connected && <p className="live-notice error" role="alert">Connection lost. Controls are paused while we reconnect. Teams’ saved answers are kept.</p>}
    {error && <p className="live-notice error" role="alert">{error}</p>}
    {notice && <p className="live-notice success" role="status">{notice}</p>}
    {state.room.closed && <div className="live-notice"><strong>The room has ended.</strong> Guests see the final scoreboard. <button className="live-button secondary" disabled={!!busy} onClick={() => run('reopenRoom')}>Reopen room</button></div>}

    {pane === 'qr' && <TeamQRCodes origin={origin} roomCode={roomCode} teams={teams} />}

    {pane === 'sound' && <section className="live-card sound-check">
      <div className="live-section-heading"><h2>Sound check</h2><span className="live-pill">{state.config.songs.filter(s => s.timingChecked).length} of {state.config.songs.length} clips saved</span></div>
      <p className="live-muted">Set each clip here, then preview it on this device or the connected TV without changing the live round.</p>
      {soundSong ? <div className="sound-check-grid">
        <div className="sound-options" aria-label="Songs to check">
          {state.config.songs.map((s, index) => <button key={s.id} disabled={!!busy} aria-pressed={soundSong.id === s.id} onClick={() => setSoundId(s.id)}>
            <strong>{index + 1}. {s.title}</strong><small>{s.playback === 'youtube' ? 'YouTube' : 'Local audio'} · {s.timingChecked ? 'Saved' : 'Check timing'}</small>
          </button>)}
        </div>
        <div className="sound-check-panel">
          <label className="live-field sound-mobile-select">Choose a song
            <select value={soundSong.id} disabled={!!busy} onChange={event=>setSoundId(event.target.value)}>{state.config.songs.map((s,i)=><option key={s.id} value={s.id}>{i+1}. {s.title} · {s.timingChecked ? 'Saved' : 'Check timing'}</option>)}</select>
          </label>
          <p className="sound-reference"><span>Stop just before the highlighted phrase</span>{soundSong.prompt} <strong>{soundSong.answer}</strong></p>
          <AudioClip key={roomCode + '-check-' + soundSong.id} storageKey={roomCode + '-' + soundSong.id} song={soundSong} phase="ready" rehearsal disabled={!!busy || !connected}
            onSave={settings=>saveClip(soundSong.id, settings)} />
          {tv.selected&&<TvAudio tv={tv} song={soundSong} phase="ready" rehearsal disabled={!!busy||!connected}/>}
        </div>
      </div> : <p>Add songs in Edit content to get started.</p>}
    </section>}

    {pane === 'edit' && <ContentEditor config={state.config} disabled={!!busy || !connected} onSave={async config => { await action('config', { config }); setNotice('Content saved for this room.'); }} />}

    {pane === 'live' && <div className="live-host-grid">
      <div className="live-host-primary">
        <section className="live-card live-controls">
          <div className="live-section-heading"><h2>Choose what happens next</h2><span className="live-pill">Host controlled</span></div>
          <div className="live-game-picker">
            {(['rather', 'song'] as const).map(game => <button key={game} className={`live-game-choice ${selectedGame === game ? 'selected' : ''}`} aria-pressed={selectedGame === game} onClick={() => { setSelectedGame(game); setSelectedItem(''); }}><span aria-hidden="true">{game === 'rather' ? '♡' : '♫'}</span><strong>{gameName(game)}</strong><small>{game === 'rather' ? `${state.config.questions.filter(q => q.answer && q.enabled !== false).length} ready questions` : `${state.config.songs.filter(s => s.enabled !== false).length} songs`}</small></button>)}
            {(['actItOut', 'drawingRelay'] as const).map(game =>
              <PrivatePrompts key={roomCode + game} game={game} room={roomCode} disabled={allDisabled} closed={state.room.closed}
                teams={teams} scores={state.scores}
                onScore={async (teamId, previous, points) => {
                  try { await action('scorePrompt', {game, teamId, previous, points}); }
                  catch (err) { await refresh(); throw err; }
                }}
                loadPrompts={() => api<{prompts: string[]}>(undefined, `?action=${game}&room=${encodeURIComponent(roomCode)}`)} />
            )}
          </div>
          <label className="live-field">{selectedGame === 'rather' ? 'Question to prepare' : 'Song to prepare'}<select className="live-input" value={preparedId} onChange={event => setSelectedItem(event.target.value)}>{eligible.map((item, index) => <option key={item.id} value={item.id}>{index + 1}. {'title' in item ? item.title : `${item.a} / ${item.b}`}{state.rounds.some(r => r.game === selectedGame && r.itemId === item.id && r.phase !== 'ready') ? ' · already played' : ''}</option>)}</select></label>
          <div className="live-actions"><button className="live-button primary" disabled={allDisabled || !preparedId} onClick={() => { if (round?.phase === 'open' && !confirm('Leave this open question? New answers to it will stop being accepted.')) return; run('prepare', { game: selectedGame, itemId: preparedId }); }}>Prepare {selectedGame === 'rather' ? 'question' : 'song'}</button>{round && <button className="live-button secondary" disabled={allDisabled} onClick={() => { if (round.phase === 'open' && !confirm('Return everyone to the waiting screen? This question will stop accepting answers.')) return; run('lobby'); }}>Send to waiting screen</button>}</div>
          <p className="live-small">{selectedGame === 'song' ? 'Prepare a song to check the cut, then tap Start song to play it and open answers.' : 'New questions wait until you tap Open answers.'} Played rounds keep their answers and points.</p>
          {pendingCount > 0 && selectedGame === 'rather' && <p className="live-small">{pendingCount} of Bibi’s answers still need confirming in Edit content.</p>}
        </section>

        {round ? <section className="live-card live-host-round">
          <div className="live-section-heading"><p className="live-eyebrow">{gameName(round.game)}</p><span className={`live-pill phase-${round.phase}`}>{phaseName[round.phase]}</span></div>
          <h2 className="live-question-title">{round.prompt}</h2>
          {round.game === 'rather' ? <div className="live-host-options"><p><b>A</b> {round.options?.a}</p><p><b>B</b> {round.options?.b}</p></div> : <p className="phrase-help">Teams type the whole missing phrase. You decide which answers earn a point.</p>}
          {song && tv.selected && <TvAudio tv={tv} song={song} phase={round.phase} disabled={allDisabled}/>}
          {song && !tv.selected && <AudioClip key={roomCode + '-' + round.id} storageKey={roomCode + '-' + song.id} song={song} phase={round.phase} disabled={allDisabled}
            onPlaying={setMusicPlaying}
            onOpen={() => action('phase', { roundId: round.id, phase: 'open' })}
            onSave={settings => saveClip(song.id, settings)} />}
          <details key={round.id} className="live-secret-answer"><summary>Host answer key</summary><p><strong>{displayAnswer(round, round.answer)}</strong>{round.title && <span className="live-small">{round.title} · {round.artist}</span>}</p></details>
          <div className="live-host-phase-actions">
            {round.phase === 'ready' && <button className={song ? 'live-button secondary full' : 'live-button primary full'} disabled={allDisabled} onClick={() => run('phase', { roundId: round.id, phase: 'open' })}>{song ? 'Open answers without starting music' : 'Open answers on everyone’s phone'}</button>}
            {round.phase === 'open' && <button className="live-button primary full" disabled={allDisabled} onClick={() => run('phase', { roundId: round.id, phase: 'locked' })}>Lock answers · {round.answers.length}/{teams.length} teams answered</button>}
            {round.phase === 'locked' && <div className="live-actions">{round.game === 'song' && <button className="live-button primary" onClick={()=>document.getElementById('phrase-judging')?.scrollIntoView({block:'start'})}>Judge answers</button>}<button className={round.game === 'song' ? 'live-button secondary' : 'live-button primary'} disabled={allDisabled} onClick={() => run('phase', { roundId: round.id, phase: 'revealed' })}>Reveal {round.game === 'rather' ? 'Bibi’s choice' : 'the phrase'}</button><button className="live-button secondary" disabled={allDisabled} onClick={() => run('phase', { roundId: round.id, phase: 'open' })}>Reopen answers</button></div>}
            {round.phase === 'revealed' && <div className="live-notice success"><strong>Revealed to everyone.</strong> Judge the answers below, then choose the next question or game whenever you are ready.</div>}
          </div>
          <HostCountdown key={`${round.id}:${round.phase}`} disabled={allDisabled} />
          <div className="live-round-reset"><button className="live-text-link" disabled={allDisabled} onClick={() => { if (confirm('Reset this round? Its answers and points will be cleared, and current edits will be applied. Other rounds stay unchanged.')) run('resetRound', { roundId: round.id }); }}>Reset this round</button></div>
        </section> : <section className="live-card live-empty-stage"><span className="live-decorative-star" aria-hidden="true">✦</span><h2>Everyone’s waiting for you.</h2><p className="live-muted">Choose a game above and prepare the first question.</p></section>}

        {round?.game === 'song' && <PhraseJudging round={round} teams={teams} disabled={allDisabled} onJudge={(teamId,points) => run('award', {roundId:round.id,teamId,points})} onReveal={()=>run('phase',{roundId:round.id,phase:'revealed'})} />}
        {round?.game === 'rather' && <section className="live-card"><div className="live-section-heading"><h2>Your judging desk</h2><span className="live-pill">Manual points</span></div><p className="live-muted">Each team submits one answer together. Compare the four answers and award whatever points you decide.</p>
          <div className="live-judging-list">{teams.map(team => {
            const teamPhone = state.players.find(player => player.teamId === team.id);
            const answer = round.answers.find(answer => answer.teamId === team.id);
            const points = round.awards[team.id] || 0;
            return <section key={team.id} className="live-judging-team"><div className="live-judging-header"><div><TeamName team={team} /><p className="live-small">{answer ? 'Team answer received' : teamPhone ? 'Waiting for the team’s answer' : 'Team phone has not joined'}</p></div><div className="live-stepper"><button aria-label={`Remove one point from ${team.name}`} disabled={allDisabled || !points || !['locked', 'revealed'].includes(round.phase)} onClick={() => run('award', { roundId: round.id, teamId: team.id, points: points - 1 })}>−</button><output aria-label={`${team.name} points this round`}>{points}</output><button aria-label={`Award one point to ${team.name}`} disabled={allDisabled || points >= 20 || !['locked', 'revealed'].includes(round.phase)} onClick={() => run('award', { roundId: round.id, teamId: team.id, points: points + 1 })}>+</button></div></div>
              <div className="live-response-row"><span>Team answer</span><strong className={!answer ? 'live-muted' : ''}>{answer ? displayAnswer(round, answer.value) : 'Not submitted yet'}</strong></div>
            </section>;
          })}</div>{round.phase === 'open' || round.phase === 'ready' ? <p className="live-small">Lock answers to enable point controls.</p> : <p className="live-small">Points save immediately. Use − to correct an award.</p>}
        </section>}
      </div>

      <aside className="live-host-sidebar"><section className="live-card"><h2>The standings</h2><div className="live-scoreboard">{[...teams].sort((a, b) => (state.scores.find(s => s.teamId === b.id)?.points || 0) - (state.scores.find(s => s.teamId === a.id)?.points || 0)).map(team => <div className="live-score-row" key={team.id}><TeamName team={team} /><strong>{state.scores.find(s => s.teamId === team.id)?.points || 0}<small> pts</small></strong></div>)}</div></section>
        <section className="live-card"><h2>Team phones</h2><p className="live-small">One phone submits for each team. Reset a phone here if a team needs to switch devices.</p>{teams.map(team => <div className="live-roster-team" key={team.id}><TeamName team={team} /><p>{state.players.some(p => p.teamId === team.id) ? 'Team phone joined' : 'Waiting for a team phone'}</p>{state.players.some(p => p.teamId === team.id) && <button className="live-button secondary compact" disabled={allDisabled} onClick={() => { void action('releaseTeam', { teamId: team.id }).then(() => setNotice(`${team.name} can scan its QR code on another phone. Its answers and points are saved.`)).catch(() => {}); }}>Reset {team.name} phone</button>}<details><summary>Team members</summary><p>{team.members.join(', ')}</p></details></div>)}</section>
        {state.rounds.length > 0 && <section className="live-card"><h2>Round history</h2><div className="live-history">{state.rounds.map(r => <button key={r.id} disabled={allDisabled} onClick={() => { if (round?.phase === 'open' && round.id !== r.id && !confirm('Leave this open question and review an earlier round?')) return; run('prepare', { game: r.game, itemId: r.itemId }); }}><span>{r.game === 'song' ? r.title : r.options?.a || r.prompt}</span><small>{phaseName[r.phase]} · {Object.values(r.awards).reduce((a, b) => a + b, 0)} pts</small></button>)}</div></section>}
      </aside>
    </div>}

    {pane === 'scores' && <section className="live-card live-final-scores"><p className="live-eyebrow">Four teams · one birthday</p><h2 className="live-title">The scoreboard</h2><div className="live-scoreboard">{[...teams].sort((a, b) => (state.scores.find(s => s.teamId === b.id)?.points || 0) - (state.scores.find(s => s.teamId === a.id)?.points || 0)).map(team => { const score = state.scores.find(s => s.teamId === team.id); return <div key={team.id} className="live-score-row"><div><TeamName team={team} /><p className="live-small">Bibi {score?.rather || 0} · Songs {score?.song || 0}<br/>Act it out {score?.actItOut || 0} · Drawing relay {score?.drawingRelay || 0}</p></div><strong>{score?.points || 0}<small> pts</small></strong></div>; })}</div><p className="live-muted">To adjust points, open Run the games. Choose Score teams in Act it out or Drawing relay, or revisit a Bibi or song round.</p>{!state.room.closed && <button className="live-button primary" disabled={allDisabled} onClick={() => { if (confirm('End the evening and show everyone the final scoreboard? You can reopen the room later.')) run('end'); }}>End game & show final scores</button>}</section>}
  </main><footer className="live-footer">Made for Bibi. Hosted by you.</footer></div>;
}
