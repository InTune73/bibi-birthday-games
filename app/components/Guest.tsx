'use client';

import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type FormEvent } from 'react';
import { useHydrated } from './useHydrated';
import type { TeamScore as Score } from '../../lib/game-types';

type Team = { id: string; name: string; color: string; members: string[] };
type Player = { id: string; name: string; teamId: string };
type Round = {
  id: string;
  game: 'rather' | 'song';
  phase: 'ready' | 'open' | 'locked' | 'revealed';
  prompt?: string;
  options?: { a: string; b: string };
  answer?: string;
  title?: string;
  artist?: string;
};
type RoomState = {
  ok: boolean;
  role: 'anonymous' | 'player';
  room: { code: string; title: string; closed: boolean; teams: Team[]; answerMode?: 'team'; updatedAt?: number; currentRoundId?: string | null };
  currentRound?: Round | null;
  scores?: Score[];
  playerCount?: number;
  connectedTeamCount?: number;
  player?: Player;
  ownAnswer?: { value: string; submittedAt: number } | null;
};
type Session = { room: string; token: string; playerId: string; teamName: string; teamId: string };
type ApiError = { ok?: false; error?: string; code?: string };
type ApiResponse<T> = ({ ok: true; error?: never; code?: never } & T) | ApiError;
type JoinResult = { token: string; playerId: string; teamId: string; teamName: string; room: { code: string; title: string } };
type AnswerResult = { roomCode: string; roundId: string };
type Connection = 'connecting' | 'online' | 'reconnecting';

const sessionKey = (room: string, team: string) => `bibi.live.team.v2.${room}.${team}`;
const lastTeamKey = (room: string) => `bibi.live.team.v2.${room}.selected`;
const cleanCode = (code: string) => code.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 6);
const cleanTeamId = (value: string) => /^[a-zA-Z0-9_-]{1,60}$/.test(value) ? value : '';
const teamStyle = (team?: Team) => ({ '--live-team': team?.color || '#2563eb' }) as CSSProperties;

function rememberedTeam(room: string): string {
  try { return cleanTeamId(localStorage.getItem(lastTeamKey(room)) || ''); }
  catch { return ''; }
}

function rememberedSession(room: string, team: string): Session | null {
  if (!team) return null;
  try {
    const raw = localStorage.getItem(sessionKey(room, team));
    if (!raw) return null;
    const value = JSON.parse(raw);
    return value.room === room && value.teamId === team && typeof value.token === 'string' && typeof value.playerId === 'string'
      ? value as Session
      : null;
  } catch {
    return null;
  }
}

function rememberSession(session: Session | null, room: string, team: string) {
  try {
    if (session) {
      localStorage.setItem(sessionKey(room, team), JSON.stringify(session));
      localStorage.setItem(lastTeamKey(room), team);
    } else localStorage.removeItem(sessionKey(room, team));
  } catch {
    // The active session remains usable when browser storage is unavailable.
  }
}

async function jsonBody<T>(response: Response): Promise<T> {
  try {
    return await response.json() as T;
  } catch {
    throw new Error('The game could not be reached. Please try again.');
  }
}

async function postGame<T>(payload: Record<string, unknown>, token?: string) {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 15000);
  try {
    const response = await fetch('/api/game', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      body: JSON.stringify(payload),
      signal: controller.signal,
    });
    return { response, body: await jsonBody<ApiResponse<T>>(response) };
  } catch (cause) {
    if (controller.signal.aborted) throw new Error('The connection timed out. Check your team’s saved answer before trying again.');
    throw cause;
  } finally {
    clearTimeout(timeout);
  }
}

function TeamScoreboard({ teams, scores }: { teams: Team[]; scores: Score[] }) {
  const rows = teams.map(team => ({ team, score: scores.find(score => score.teamId === team.id) }))
    .sort((left, right) => (right.score?.points || 0) - (left.score?.points || 0));
  return (
    <section className="live-scoreboard" aria-labelledby="guest-scores-title">
      <div className="live-section-heading"><h2 id="guest-scores-title">Team scores</h2><span className="live-muted">All four games</span></div>
      <div className="live-score-list">
        {rows.map(({ team, score }) => (
          <div className="live-score-row" key={team.id} style={teamStyle(team)}>
            <span className="live-team-dot" aria-hidden="true" />
            <div className="live-score-name"><strong>{team.name}</strong>
              <small>Bibi {score?.rather || 0} · Songs {score?.song || 0}</small>
              <small>Acting {score?.actItOut || 0} · Drawing {score?.drawingRelay || 0}</small>
            </div>
            <strong className="live-score-value">{score?.points || 0}<span className="live-sr-only"> points</span></strong>
          </div>
        ))}
      </div>
    </section>
  );
}

export default function Guest() {
  const hydrated = useHydrated();
  return hydrated ? <TeamPhone /> : <div className="live-shell"><main className="live-main"><p className="live-muted">Opening the game…</p></main></div>;
}

function readInitialRoom() {
  const params = new URLSearchParams(location.search);
  const code = cleanCode(params.get('room') || '');
  const room = code.length === 6 ? code : '';
  const team = room ? (params.has('team') ? cleanTeamId(params.get('team') || '') : rememberedTeam(room)) : '';
  return { code, room, team, session: rememberedSession(room, team) };
}

function TeamPhone() {
  const [initial] = useState(readInitialRoom);
  const [roomInput, setRoomInput] = useState(initial.code);
  const [roomCode, setRoomCode] = useState(initial.room);
  const [session, setSession] = useState<Session | null>(initial.session);
  const [state, setState] = useState<RoomState | null>(null);
  const [teamId, setTeamId] = useState(initial.team);
  const [showTeamPicker, setShowTeamPicker] = useState(!initial.team);
  const [joining, setJoining] = useState(false);
  const [error, setError] = useState('');
  const [joinError, setJoinError] = useState('');
  const [connection, setConnection] = useState<Connection>('connecting');
  const [refresh, setRefresh] = useState(0);
  const [draft, setDraft] = useState('');
  const [submitted, setSubmitted] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [submitError, setSubmitError] = useState('');

  const stateRef = useRef<RoomState | null>(null);
  const sessionRef = useRef<Session | null>(null);
  const roundRef = useRef<string | null>(null);
  const draftRef = useRef('');
  const dirtyRef = useRef(false);
  const draftRoundRef = useRef<string | null>(null);
  const mutationEpoch = useRef(0);
  const saveSequence = useRef(0);
  const joinSequence = useRef(0);
  const teamRef = useRef(teamId);
  useLayoutEffect(() => {
    stateRef.current = state;
    sessionRef.current = session;
    roundRef.current = state?.currentRound?.id || null;
    draftRef.current = draft;
    teamRef.current = teamId;
  }, [state, session, draft, teamId]);

  // A single visible-page polling loop keeps phones in the host's current round.
  useEffect(() => {
    if (!roomCode) return;
    let active = true;
    let requestSequence = 0;
    let pollTimer: ReturnType<typeof setTimeout> | undefined;
    let controller: AbortController | undefined;
    const token = session?.token;
    const sessionTeam = session?.teamId || '';

    async function readState() {
      clearTimeout(pollTimer);
      controller?.abort();
      if (!active || document.hidden) return;
      const request = ++requestSequence;
      const epoch = mutationEpoch.current;
      controller = new AbortController();
      const requestController = controller;
      let timedOut = false;
      const timeout = setTimeout(() => { timedOut = true; requestController.abort(); }, 12000);
      try {
        const response = await fetch(`/api/game?room=${encodeURIComponent(roomCode)}`, {
          headers: token ? { Authorization: `Bearer ${token}` } : {},
          cache: 'no-store',
          signal: requestController.signal,
        });
        const body = await jsonBody<ApiResponse<RoomState>>(response);
        if (!active || request !== requestSequence || epoch !== mutationEpoch.current) return;
        if (response.status === 401 && token) {
          rememberSession(null, roomCode, sessionTeam);
          setSession(null);
          setState(null);
          setJoinError('This phone is no longer connected for your team. Tap Join again, or use the phone your team is already playing on.');
          return;
        }
        if (!response.ok || !body.ok) throw new Error((body as ApiError).error || 'This room could not be loaded.');
        if (body.room?.code !== roomCode) return;
        const nextRoundId = body.currentRound?.id || null;
        const savedValue = body.ownAnswer?.value;
        if (draftRoundRef.current !== nextRoundId || (body.currentRound?.phase === 'ready' && savedValue === undefined)) {
          draftRoundRef.current = nextRoundId;
          dirtyRef.current = false;
          setDraft(savedValue || '');
          setSubmitted(savedValue ?? null);
          setSaving(false);
          setSubmitError('');
          ++saveSequence.current;
        } else if (savedValue !== undefined) {
          setSubmitted(savedValue);
          if (!dirtyRef.current) setDraft(savedValue);
        }
        if (body.role === 'anonymous' && teamRef.current && !body.room.teams.some(team => team.id === teamRef.current)) {
          setTeamId(''); setShowTeamPicker(true);
          setJoinError('That team is not in this room. Choose your team below.');
        }
        setState(body as RoomState);
        setConnection('online');
        setError('');
      } catch (cause) {
        if (!active || request !== requestSequence) return;
        if (requestController.signal.aborted && !timedOut) return;
        setConnection('reconnecting');
        if (!stateRef.current) setError(cause instanceof Error ? cause.message : 'Unable to reach the game. Trying again…');
      } finally {
        clearTimeout(timeout);
        if (active && request === requestSequence && !document.hidden) pollTimer = setTimeout(readState, 1500);
      }
    }

    function visibilityChanged() {
      clearTimeout(pollTimer);
      controller?.abort();
      ++requestSequence;
      if (!document.hidden) void readState();
    }

    function online() { void readState(); }
    void readState();
    document.addEventListener('visibilitychange', visibilityChanged);
    window.addEventListener('online', online);
    return () => {
      active = false;
      clearTimeout(pollTimer);
      controller?.abort();
      document.removeEventListener('visibilitychange', visibilityChanged);
      window.removeEventListener('online', online);
    };
  }, [roomCode, session?.token, session?.teamId, refresh]);

  const round = state?.currentRound;
  const roundId = round?.id || null;

  function openRoom(event: FormEvent) {
    event.preventDefault();
    if (joining) return;
    const code = cleanCode(roomInput);
    if (code.length !== 6) { setError('Enter the six-character room code from your host.'); return; }
    const selected = rememberedTeam(code);
    const saved = rememberedSession(code, selected);
    ++mutationEpoch.current;
    ++joinSequence.current;
    setSession(saved);
    setTeamId(selected);
    setShowTeamPicker(!selected);
    setState(null);
    setError('');
    setJoinError('');
    setRoomCode(code);
    setConnection('connecting');
    setRefresh(value => value + 1);
    const url = new URL(window.location.href);
    url.searchParams.set('room', code);
    if (selected) url.searchParams.set('team', selected);
    else url.searchParams.delete('team');
    window.history.replaceState({}, '', url);
  }

  async function joinRoom(event: FormEvent) {
    event.preventDefault();
    const team = state?.room.teams.find(item => item.id === teamId);
    if (!team || !roomCode || state?.room.closed || joining) return;
    const request = ++joinSequence.current;
    setJoining(true);
    setJoinError('');
    try {
      const { response, body } = await postGame<JoinResult>({ action: 'join', room: roomCode, teamId });
      if (request !== joinSequence.current) return;
      if (!response.ok || !body.ok) {
        if (body.code === 'TEAM_ALREADY_CONNECTED') throw new Error(`${team.name} already has a phone connected. Use that phone, or ask the host to reset your team phone before joining here. Your team’s saved answers and points will stay.`);
        throw new Error(body.error || 'Unable to join your team. Please try again.');
      }
      const nextSession: Session = { room: roomCode, token: body.token, playerId: body.playerId, teamName: body.teamName || team.name, teamId: body.teamId };
      rememberSession(nextSession, roomCode, body.teamId);
      ++mutationEpoch.current;
      setSession(nextSession);
      setConnection('connecting');
      const url = new URL(window.location.href);
      url.searchParams.set('room', roomCode);
      url.searchParams.set('team', body.teamId);
      window.history.replaceState({}, '', url);
    } catch (cause) {
      if (request === joinSequence.current) setJoinError(cause instanceof Error ? cause.message : 'Unable to join your team. Please try again.');
    } finally {
      if (request === joinSequence.current) setJoining(false);
    }
  }

  function selectTeam(id: string) {
    if (joining) return;
    setTeamId(id);
    setJoinError('');
    const saved = rememberedSession(roomCode, id);
    if (saved) {
      ++mutationEpoch.current;
      setSession(saved);
      setConnection('connecting');
    }
    const url = new URL(window.location.href);
    url.searchParams.set('room', roomCode);
    url.searchParams.set('team', id);
    window.history.replaceState({}, '', url);
  }

  function changeDraft(value: string) {
    dirtyRef.current = true;
    setDraft(value);
    setSubmitError('');
  }

  async function submitAnswer(event: FormEvent) {
    event.preventDefault();
    const current = stateRef.current;
    const currentSession = sessionRef.current;
    const currentRound = current?.currentRound;
    const value = draftRef.current.trim();
    if (!currentSession || !currentRound || currentRound.phase !== 'open' || current?.room.closed || !value || saving) return;
    const activeRoundId = currentRound.id;
    const activeToken = currentSession.token;
    const request = ++saveSequence.current;
    setSaving(true);
    setSubmitError('');
    try {
      const { response, body } = await postGame<AnswerResult>({ action: 'answer', room: currentSession.room, roundId: activeRoundId, value }, activeToken);
      if (request !== saveSequence.current || roundRef.current !== activeRoundId || sessionRef.current?.token !== activeToken) return;
      if (!response.ok || !body.ok) {
        if (response.status === 401) {
          rememberSession(null, currentSession.room, currentSession.teamId);
          setSession(null);
          setState(null);
          setJoinError('This phone is no longer connected for your team. Tap Join again, or use the phone your team is already playing on.');
          return;
        }
        setRefresh(previous => previous + 1);
        throw new Error(body.error || 'The answer could not be saved. Please try again.');
      }
      if (body.roundId !== activeRoundId) return;
      ++mutationEpoch.current;
      setSubmitted(value);
      dirtyRef.current = draftRef.current.trim() !== value;
      setRefresh(previous => previous + 1);
    } catch (cause) {
      if (request === saveSequence.current && roundRef.current === activeRoundId) {
        setSubmitError(cause instanceof Error ? cause.message : 'Your team’s answer has not been saved. Please try again.');
      }
    } finally {
      if (request === saveSequence.current) setSaving(false);
    }
  }

  const teams = state?.room.teams || [];
  const player = state?.role === 'player' ? state.player : undefined;
  const ownTeam = teams.find(team => team.id === player?.teamId);
  const selectedTeam = teams.find(team => team.id === teamId);
  const isPlaying = !!session && !!player;
  const answersOpen = isPlaying && round?.phase === 'open' && !state?.room.closed;
  const hasChange = draft.trim() !== (submitted ?? '');
  const chosenValue = answersOpen ? draft : submitted;
  const answerLabel = (value: string) => round?.game === 'rather' ? `${value.toUpperCase()} · ${round.options?.[value as 'a' | 'b'] || value}` : value;
  const displayAnswer = round?.game === 'rather' ? round.options?.[round.answer as 'a' | 'b'] || round.answer : round?.answer;

  useEffect(() => {
    if (isPlaying) window.scrollTo({ top: 0, left: 0, behavior: 'auto' });
  }, [isPlaying, roundId]);

  const roomFinder = (
    <form className="live-room-form" onSubmit={openRoom}>
      <label className="live-field" htmlFor="join-room"><span>Room code</span><input id="join-room" className="live-input live-code-input" value={roomInput} onChange={event => setRoomInput(cleanCode(event.target.value))} placeholder="ABCDEF" maxLength={6} autoComplete="off" autoCapitalize="characters" spellCheck={false} disabled={joining} required /></label>
      <button type="submit" className="live-button secondary" disabled={roomInput.length !== 6 || joining}>Find room</button>
    </form>
  );

  return (
    <div className={`live-shell live-guest-shell${answersOpen ? ' live-has-answer-dock' : ''}`}>
      <header className="live-header">
        <a className="live-brand" href={roomCode ? `/?room=${encodeURIComponent(roomCode)}${teamId ? `&team=${encodeURIComponent(teamId)}` : ''}` : '/'} aria-label="Bibi's birthday game home"><span className="live-brand-mark" aria-hidden="true">b.</span><span><strong>Bibi’s birthday</strong><small>LET’S PLAY</small></span></a>
        {roomCode && <div className="live-header-status"><span className="live-room-label">Room <strong>{roomCode}</strong></span><span className={`live-status ${connection === 'online' ? 'online' : 'pending'}`} role="status">{connection === 'online' ? 'Connected' : connection === 'connecting' ? 'Connecting…' : 'Reconnecting…'}</span></div>}
      </header>

      <main className="live-main live-guest">
        {!isPlaying && (
          <section className={`live-card live-join-card${state ? ' live-join-compact' : ''}`}>
            {state ? <>
              <h1 className="live-title">Join your team</h1>
              <p className="live-muted live-room-title">{state.room.title}</p>
            </> : <>
              <p className="live-eyebrow">You’re invited to play</p>
              <h1 className="live-title">A little birthday competition.</h1>
              <p className="live-muted">Scan your team’s QR code, or enter the room code. Choose one phone for your team.</p>
              {roomFinder}
            </>}
            {error && <p className="live-notice error" role="alert">{error}</p>}
            {joinError && <p className="live-notice error" role="alert">{joinError}</p>}
            {roomCode && !state && !error && <p className="live-muted" role="status">Opening your game…</p>}
            {state?.room.closed && <p className="live-notice">This game has ended. Ask your host for a new room code.</p>}
            {state && !state.room.closed && (
              <form onSubmit={joinRoom} className="live-join-details">
                {selectedTeam && !showTeamPicker ? <div className="live-team-join-summary" style={teamStyle(selectedTeam)}>
                  <div className="live-team-join-name"><span className="live-team-dot" aria-hidden="true" /><h2>{selectedTeam.name}</h2></div>
                  {selectedTeam.members.length > 0 && <p className="live-team-members">{selectedTeam.members.join(' · ')}</p>}
                  <button className="live-text-link" type="button" disabled={joining || !!session} onClick={() => setShowTeamPicker(true)}>Choose a different team</button>
                </div> : <fieldset className="live-team-picker" disabled={joining || !!session}><legend>Your team</legend><div className="live-team-grid">
                  {teams.map(team => <button key={team.id} type="button" className={`live-team-option${teamId === team.id ? ' selected' : ''}`} style={teamStyle(team)} onClick={() => selectTeam(team.id)} aria-pressed={teamId === team.id}><span className="live-team-dot" aria-hidden="true" /><span>{team.name}</span>{teamId === team.id && <span className="live-selection-mark" aria-hidden="true">✓</span>}</button>)}
                </div></fieldset>}
                <p className="live-muted live-team-intro">Use one phone for your whole team. Discuss each question together, then submit one answer.</p>
                <button className="live-button primary live-full-width" type="submit" disabled={joining || !selectedTeam || !!session}>{joining || session ? 'Connecting your team…' : selectedTeam ? `Join ${selectedTeam.name}` : 'Choose a team to join'}</button>
              </form>
            )}
            {state && <details className="live-room-switch"><summary>Use a different room code</summary>{roomFinder}</details>}
          </section>
        )}

        {isPlaying && state && player && (
          <>
            <div className="live-player-bar live-team-phone-bar" style={teamStyle(ownTeam)}><div><span className="live-team-dot" aria-hidden="true" /><strong>{ownTeam?.name || player.name}</strong><span className="live-muted">Team phone</span></div><span className="live-player-count">{state.connectedTeamCount ?? state.playerCount ?? 1}/{teams.length} teams joined</span></div>
            {connection === 'reconnecting' && <p className="live-notice" role="status">Reconnecting to the host. Your team’s last saved answer is kept.</p>}

            {state.room.closed ? (
              <section className="live-card live-waiting"><div className="live-wait-symbol" aria-hidden="true">✦</div><p className="live-eyebrow">That’s a wrap</p><h1 className="live-title">Thanks for playing!</h1><p className="live-muted">Happy birthday, Bibi. The final team scores are below.</p></section>
            ) : !round || round.phase === 'ready' ? (
              <section className="live-card live-waiting"><div className="live-wait-symbol" aria-hidden="true">✦</div><p className="live-eyebrow">Your team is in</p><h1 className="live-title">Get your game face on.</h1><p className="live-muted">Waiting for the host to open {round?.game === 'rather' ? 'Bibi’s next question' : round?.game === 'song' ? 'the next song' : 'the first question'}.</p><span className="live-phase-badge">Waiting for the host</span></section>
            ) : (
              <form onSubmit={submitAnswer} className="live-game-form">
                <section className="live-card live-stage">
                  <div className="live-stage-top"><p className="live-eyebrow">{round.game === 'rather' ? 'What Would Bibi Rather?' : 'Complete the Song'}</p><span className={`live-phase-badge ${round.phase}`}>{round.phase === 'open' ? 'Answers open' : round.phase === 'locked' ? 'Answers locked' : 'Answer reveal'}</span></div>
                  {round.game === 'song' ? (
                    <div aria-live="polite">
                      <h1 className="live-question live-lyric" style={{ marginBottom: 12 }}>
                        {round.prompt || 'What comes next?'}{' '}
                        {round.phase === 'revealed' ? (
                          <span style={{ color: 'var(--live-accent)' }}>{displayAnswer}</span>
                        ) : (
                          <span aria-label="Missing phrase" role="img" style={{ display: 'inline-block', width: '3.2em', maxWidth: '100%', borderBottom: '0.065em solid #60a5fa', borderRadius: 4 }} />
                        )}
                      </h1>
                      {round.phase === 'revealed' && round.title && <p className="live-muted">{round.title}{round.artist ? ` · ${round.artist}` : ''}</p>}
                    </div>
                  ) : <h1 className="live-question">{round.prompt || 'Make your prediction.'}</h1>}
                  {answersOpen && <p className="live-muted live-team-answer-note">{round.game === 'song' ? 'When the music stops, finish the whole phrase together.' : 'Talk it through together, then send your team’s answer.'}</p>}
                  {round.game === 'rather' && round.options ? (
                    <div className="live-choice-grid">
                      {(['a', 'b'] as const).map(option => <button key={option} className={`live-choice${chosenValue === option ? ' selected' : ''}${round.phase === 'revealed' && round.answer === option ? ' correct' : ''}`} type="button" disabled={!answersOpen} aria-pressed={chosenValue === option} onClick={() => changeDraft(option)}><span className="live-choice-letter">{option.toUpperCase()}</span><span>{round.options?.[option]}</span>{chosenValue === option && <span className="live-selection-mark" aria-hidden="true">✓</span>}</button>)}
                    </div>
                  ) : round.game === 'song' && answersOpen ? (
                    <label className="live-field" htmlFor="lyric-answer">
                      <span>Your team’s phrase</span>
                      <textarea id="lyric-answer" className="live-textarea" value={draft} onChange={event => changeDraft(event.target.value)} maxLength={1000} placeholder="Type the full missing phrase…" autoComplete="off" spellCheck={false} rows={4} style={{ fontSize: '1.125rem', scrollMarginBottom: 155 }} />
                      <small>Send one answer for your team. The host decides who gets a point.</small>
                    </label>
                  ) : null}

                  {submitted !== null && <div className="live-receipt" role="status"><span className="live-receipt-icon" aria-hidden="true">✓</span><div><strong>{answersOpen && hasChange ? 'Previous team answer saved' : 'Your team’s answer is saved'}</strong><p>{answerLabel(submitted)}</p>{answersOpen && !hasChange && <small>Your team can update it while answers are open.</small>}</div></div>}
                  {round.phase === 'locked' && <p className="live-notice">{submitted === null ? 'This round is locked. Wait for the host’s reveal.' : 'Your team’s answer is locked in. The reveal is coming.'}</p>}

                  {round.phase === 'revealed' && round.game === 'rather' && <div className="live-reveal"><p className="live-eyebrow">Bibi would rather…</p><h2>{displayAnswer || 'The host is checking this answer.'}</h2>{submitted !== null && <span className="live-result-note">{submitted === round.answer ? 'Your team matched Bibi’s choice!' : 'Now your team knows her a little better.'}</span>}</div>}
                  {round.phase === 'revealed' && <p className="live-wait-note">The host will open the next question.</p>}
                  {submitError && <p className="live-notice error" role="alert">{submitError}</p>}
                </section>
                {answersOpen && <div className="live-answer-dock"><div className="live-dock-copy"><strong>{saving ? 'Saving your team’s answer…' : submitted !== null && !hasChange ? 'Team answer submitted' : submitted !== null ? 'Changed your team’s mind?' : 'Team ready?'}</strong><span>{saving ? 'Keep this page open.' : submitted !== null && !hasChange ? 'Waiting for the host.' : 'One answer for your whole team.'}</span></div><button type="submit" className="live-button primary" disabled={saving || !draft.trim() || !hasChange || connection !== 'online'}>{saving ? 'Saving…' : submitted !== null && !hasChange ? 'Submitted ✓' : submitted !== null ? 'Update team answer' : 'Submit team answer'}</button></div>}
              </form>
            )}
            <TeamScoreboard teams={teams} scores={state.scores || []} />
          </>
        )}
        <footer className="live-footer">Made for Bibi · A little friendly competition</footer>
      </main>
    </div>
  );
}
