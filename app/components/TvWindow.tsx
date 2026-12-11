'use client';

import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import type { HostRoomState, PublicRound } from '../../lib/game-types';
import type { TvView } from '../../lib/tv-types';

type Props = { state: HostRoomState; musicPlaying: boolean };
type Tv = { window: Window; mount: HTMLElement };

// Build the audience view explicitly. Only counts, scores and public text go to the display.
function audienceView({ room, scores, currentRound, connectedTeamCount }: HostRoomState) {
  const teams = room.teams.map(({ id, name, color }) => ({
    id, name, color, points: scores.find(score => score.teamId === id)?.points ?? 0,
  }));
  if (room.closed) teams.sort((a, b) => b.points - a.points);
  const active = room.closed ? null : currentRound;
  let round: PublicRound | null = null;
  if (active) {
    round = { id: active.id, game: active.game, phase: active.phase };
    if (active.phase !== 'ready') {
      round.prompt = active.prompt;
      round.options = active.options;
    }
    if (active.phase === 'revealed') {
      round.answer = active.answer;
      round.title = active.title;
      round.artist = active.artist;
    }
  }
  return { teams, round, closed: room.closed, joined: connectedTeamCount, answered: active?.answers.length ?? 0 };
}

export default function TvWindow({ state, musicPlaying }: Props) {
  const [screen, setScreen] = useState<Tv | null>(null);
  const [blocked, setBlocked] = useState(false);
  const current = useRef<Tv | null>(null);
  const [hasOpened, setHasOpened] = useState(false);

  useEffect(() => {
    const dispose = () => {
      const tv = current.current;
      current.current = null;
      if (tv && !tv.window.closed) tv.window.close();
    };
    window.addEventListener('pagehide', dispose);
    return () => { window.removeEventListener('pagehide', dispose); dispose(); };
  }, []);

  useEffect(() => {
    if (!screen) return;
    const detach = () => {
      if (current.current === screen) current.current = null;
      setScreen(value => value === screen ? null : value);
    };
    const check = window.setInterval(() => { if (screen.window.closed) detach(); }, 1000);
    screen.window.addEventListener('pagehide', detach, { once: true });
    return () => {
      window.clearInterval(check);
      try { screen.window.removeEventListener('pagehide', detach); } catch { /* The TV navigated away. */ }
    };
  }, [screen]);

  function openScreen() {
    setBlocked(false);
    if (current.current && !current.current.window.closed) {
      current.current.window.focus();
      return;
    }
    const popup = window.open('', '_blank', 'popup=yes,width=1280,height=720,resizable=yes');
    if (!popup || popup.closed) { setBlocked(true); return; }
    const doc = popup.document;
    popup.opener = null;
    doc.documentElement.lang = 'en';
    doc.title = 'Bibi’s Birthday · TV';
    const viewport = doc.createElement('meta');
    viewport.name = 'viewport';
    viewport.content = 'width=device-width, initial-scale=1';
    const fonts = doc.createElement('link');
    fonts.rel = 'stylesheet';
    fonts.href = 'https://fonts.googleapis.com/css2?family=DM+Sans:wght@400;500;600;700&family=DM+Serif+Display&display=swap';
    fonts.referrerPolicy = 'no-referrer';
    const style = doc.createElement('style');
    style.textContent = tvStyles;
    doc.head.appendChild(viewport);
    doc.head.appendChild(fonts);
    doc.head.appendChild(style);
    const mount = doc.createElement('div');
    doc.body.appendChild(mount);
    current.current = { window: popup, mount };
    setScreen(current.current);
    setHasOpened(true);
  }

  return <>
    <button type="button" className="live-button secondary compact" onClick={openScreen}>
      {screen ? 'Focus connected display' : hasOpened ? 'Reopen connected display' : 'Open connected display'}
    </button>
    {blocked && <span className="live-small" role="alert">Allow pop-ups for this site, then open the TV screen again.</span>}
    {screen && createPortal(<TvStage view={audienceView(state)} musicPlaying={musicPlaying} doc={screen.mount.ownerDocument} />, screen.mount)}
  </>;
}

function Fullscreen({ doc }: { doc: Document }) {
  const [expanded, setExpanded] = useState(false);
  const [help, setHelp] = useState(false);
  useEffect(() => {
    const update = () => setExpanded(Boolean(doc.fullscreenElement));
    doc.addEventListener('fullscreenchange', update);
    return () => doc.removeEventListener('fullscreenchange', update);
  }, [doc]);
  async function toggle() {
    try {
      setHelp(false);
      if (doc.fullscreenElement) await doc.exitFullscreen();
      else await doc.documentElement.requestFullscreen();
    } catch { setHelp(true); }
  }
  return <div className="tv-action">
    {help && <span role="status">Maximise this window to fill the TV.</span>}
    <button type="button" onClick={toggle} aria-label={expanded ? 'Exit fullscreen' : 'Fullscreen'} title={expanded ? 'Exit fullscreen' : 'Fullscreen'}>
      <svg width="21" height="21" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <path d={expanded ? 'M3 9h6V3M15 3v6h6M21 15h-6v6M9 21v-6H3' : 'M3 9V3h6M15 3h6v6M21 15v6h-6M9 21H3v-6'} />
      </svg>
      {!expanded && <span>Fullscreen</span>}
    </button>
  </div>;
}

function Wave({ playing }: { playing: boolean }) {
  return <div className={playing ? 'wave playing' : 'wave'} aria-hidden="true">
    {[18, 36, 24, 60, 82, 47, 28, 72, 100, 68, 31, 50, 78, 42, 25, 34, 18].map((h, i) =>
      <i key={i} style={{ height: h + '%', animationDelay: (-i * .17) + 's' }} />)}
  </div>;
}

export function TvStage({ view, musicPlaying, doc }: { view: TvView; musicPlaying: boolean; doc: Document }) {
  const { round, teams, closed, joined, answered } = view;
  const song = round?.game === 'song';
  const revealed = round?.phase === 'revealed';
  const waiting = !round || round.phase === 'ready';
  const leaders = teams.filter(team => team.points === teams[0]?.points);
  const game = song ? 'Complete the Song' : 'What Would Bibi Rather?';
  const phase = closed ? 'Final scores' : !round ? 'Waiting for the host' : ({
    ready: 'Get ready', open: 'Answers open', locked: 'Answers locked', revealed: 'Answer revealed',
  })[round.phase];
  const count = waiting ? joined : answered;
  const contentLength = (round?.prompt?.length ?? 0) + (round?.answer?.length ?? 0);
  return <main>
    <div className="stars" aria-hidden="true"><i/><i/><i/><i/><i/><i/></div>
    <header>
      <div className="brand"><b>b.</b><span>Bibi’s birthday</span></div>
      <div className="phase">{phase}</div>
      <Fullscreen doc={doc}/>
    </header>
    <section className="stage" aria-live="polite" key={closed ? 'end' : round?.id || 'lobby'}>
      {closed ? <>
        <div className="kicker">{!teams[0]?.points ? 'Final scores' : leaders.length > 1 ? 'It’s a tie!' : 'Tonight’s winners'}</div>
        <h1 className={leaders.length > 1 ? 'medium' : ''}>{teams[0]?.points ? leaders.map(t => t.name).join(' & ') : 'Happy birthday, Bibi!'}</h1>
        <p>Thanks for celebrating with Bibi.</p>
      </> : waiting ? <>
        {round && song ? <Wave playing={musicPlaying} /> : <div className="ornament" aria-hidden="true">✦</div>}
        <div className="kicker">{!round ? 'Birthday game night' : song && musicPlaying ? 'Listen closely' : 'Up next'}</div>
        <h1>{round ? game : <>Happy birthday, <em>Bibi!</em></>}</h1>
        <p>{!round ? 'Choose one phone per team and scan your team’s QR code.' : song ? 'When the music stops, finish the whole phrase.' : 'Which one would she pick?'}</p>
      </> : <>
        {song && <Wave playing={musicPlaying}/>}
        <div className="kicker">{game}</div>
        <h1 className={contentLength > 120 ? 'small' : contentLength > 48 || !song ? 'medium' : ''}>
          {round.prompt}{song && <>{' '}{revealed ? <em>{round.answer}</em> : <span className="gap" role="img" aria-label="Missing phrase"/>}</>}
        </h1>
        {song ? <p>{revealed ? [round.title, round.artist].filter(Boolean).join(' · ') :
          musicPlaying ? 'Listen closely…' : round.phase === 'locked' ? 'The host will judge each team’s phrase.' : 'Type the full missing phrase on your team phone.'}</p> :
          <div className="options">
            {(['a', 'b'] as const).map(choice => <div key={choice} className={revealed && round.answer === choice ? 'chosen' : ''}>
              <b>{choice.toUpperCase()}</b><span>{round.options?.[choice]}</span>
              {revealed && round.answer === choice && <strong aria-label="Bibi’s choice">✓</strong>}
            </div>)}
          </div>}
      </>}
    </section>
    <footer>
      <div className="score-label"><span>{closed ? 'Final standings' : 'Team scores'}</span><i/>
        {!closed && <span>{count} of {teams.length} teams {waiting ? 'joined' : 'answered'}</span>}
      </div>
      <div className="scores">{teams.map(team => <div key={team.id}>
        <i style={{ backgroundColor: team.color }}/><span>{team.name}</span><strong>{team.points}</strong>
      </div>)}</div>
    </footer>
  </main>;
}

export const tvStyles = `
  * { box-sizing: border-box; }
  :root { --paper: #f4f9ff; --sky: #c7d7f3; --muted: #bfd2f2; --serif: "DM Serif Display", Georgia, serif; color-scheme: dark; }
  body { margin: 0; background: #0f1c33; color: var(--paper); font: 500 16px/1.4 "DM Sans", system-ui, sans-serif; }
  main {
    position: relative; isolation: isolate; min-height: 100vh; min-height: 100dvh; padding: 4.2vh 5vw 5vh;
    display: grid; grid-template-rows: auto 1fr auto; gap: 2.5vh; overflow: hidden;
    background: radial-gradient(ellipse at 14% 0%, #2e497980, transparent 55%),
      radial-gradient(ellipse at 89% 68%, #36568e66, transparent 58%), linear-gradient(145deg,#112039,#0d1a2f 74%);
  }
  header, footer, section { min-width: 0; }
  header { display: grid; grid-template-columns: 1fr auto 1fr; align-items: center; gap: 1vw; }
  .brand, .tv-action, .phase, .scores > div, .options > div, .wave, .score-label, button { display: flex; align-items: center; }
  .brand { gap: 1vw; font-weight: 700; font-size: clamp(18px,1.75vw,4vh); letter-spacing: -.035em; }
  .brand b { display: grid; place-items: center; width: 1.36em; height: 1.36em; font: 400 clamp(28px,3vw,6vh)/1 var(--serif);
    background: var(--sky); color: #182d51; padding-bottom: .08em; border-radius: 30%; }
  .phase { color: var(--muted); letter-spacing: .02em; font-size: clamp(16px,1.4vw,3.2vh); }
  .tv-action { justify-self: end; gap: .6em; font-size: 14px; }
  button { gap: .65em; min-height: 44px; min-width: 44px; justify-content: center; color: var(--muted); font: inherit;
    padding: .55em .95em; background: transparent; border-radius: 100px; border: 1px solid #ffffff40; cursor: pointer; }
  button:hover, button:focus-visible { color: var(--paper); background: #ffffff10; }
  :fullscreen button { opacity: .28; border-color: transparent; }
  :fullscreen button:hover, :fullscreen button:focus-visible { opacity: 1; }
  .stage { display: flex; flex-direction: column; align-items: center; justify-content: center; text-align: center;
    gap: clamp(8px,2.8vh,3vw); overflow-wrap: anywhere; animation: arrive .48s ease both; }
  .ornament { font-size: min(5vw,8.5vh); color: var(--sky); line-height: 1; }
  .kicker { font-weight: 700; font-size: clamp(15px,1.54vw,3.2vh); text-transform: uppercase; letter-spacing: .18em; color: var(--sky); }
  .stage h1 { margin: 0; font: 400 clamp(38px,min(7.45vw,12.5vh),200px)/1.065 var(--serif); letter-spacing: -.035em;
    text-wrap: balance; max-width: 86vw; }
  .stage h1.medium { font-size: clamp(30px,min(5.25vw,9vh),160px); }
  .stage h1.small { font-size: clamp(23px,min(3.25vw,5.6vh),98px); }
  em { color: var(--sky); font-style: normal; }
  .gap { display: inline-block; width: 3.3em; max-width: 100%; border-bottom: .055em solid var(--sky); border-radius: 1em; }
  .stage p { color: var(--muted); margin: 0; font-size: clamp(17px,2vw,4vh); max-width: 77vw; text-wrap: balance; }
  .options { width: 92%; display: grid; grid-template-columns: 1fr 1fr; gap: 1.6vw; margin-top: 1.4vh; }
  .options > div { gap: .7em; padding: .8em; font-size: clamp(18px,min(2.25vw,4vh),65px); text-align: left;
    border: 1px solid #ffffff38; border-radius: .85em; background: #ffffff0c; line-height: 1.2; text-wrap: pretty; }
  .options b { flex-shrink: 0; display: grid; place-items: center; background: #ffffff12; color: var(--sky); width: 1.95em;
    aspect-ratio: 1; border-radius: 50%; font-size: .85em; }
  .options strong { margin-left: auto; }
  .options .chosen { background: var(--sky); color: #12223e; }
  .chosen b { color: var(--paper); background: #12223e; }
  .score-label { gap: 1.25em; color: var(--muted); font-size: clamp(15px,1.4vw,3.15vh); margin-bottom: 1.5vh; }
  .score-label i { height: 1px; flex: 1; background: #ffffff30; }
  .scores { display: grid; grid-template-columns: repeat(4,minmax(0,1fr)); gap: 1.1vw; }
  .scores > div { gap: .6em; font-weight: 600; font-size: clamp(16px,1.67vw,3.9vh); padding: .7em .85em; border-radius: .9em;
    overflow-wrap: anywhere; border: 1px solid #ffffff1c; background: #ffffff0d; }
  .scores i { flex: 0 0 .7em; aspect-ratio: 1; border-radius: 50%; border: 1px solid #ffffff40; }
  .scores strong { font: 400 1.75em/1 var(--serif); margin-left: auto; font-variant-numeric: tabular-nums; }
  .stars { pointer-events: none; position: absolute; inset: 0; z-index: -1; }
  .stars i { position: absolute; background: #ffcbcd; width: 1vw; aspect-ratio: 1; opacity: .45;
    clip-path: polygon(50% 0,61% 38%,100% 50%,61% 62%,50% 100%,39% 62%,0 50%,39% 38%); }
  .stars i:nth-child(1) { left: 11%; top: 27%; width: 2.4vw; }
  .stars i:nth-child(2) { left: 14%; top: 24%; }
  .stars i:nth-child(3) { right: 8%; top: 60%; width: 2vw; }
  .stars i:nth-child(4) { right: 6.5%; top: 57%; width: .85vw; }
  .stars i:nth-child(5) { right: 21%; top: 24%; }
  .stars i:nth-child(6) { left: 6%; top: 64%; }
  .wave { gap: min(.42vw,.85vh); color: var(--sky); height: clamp(30px,7.5vh,130px); }
  .wave i { width: clamp(3px,.47vw,12px); background: currentColor; border-radius: 99px; }
  .playing i { animation: groove .66s ease-in-out infinite alternate; }
  @keyframes groove { from { transform: scaleY(.32); } to { transform: scaleY(1.15); } }
  @keyframes arrive { from { opacity: 0; transform: translateY(.6rem); } to { opacity: 1; transform: none; } }
  @media (max-aspect-ratio: 6/5), (max-width: 760px) {
    .scores { grid-template-columns: 1fr 1fr; gap: .6em; }
    .options { grid-template-columns: 1fr; }
    .scores > div { font-size: clamp(14px,2.45vw,25px); padding: .55em .7em; }
    .brand span, .tv-action button span { display: none; }
    .stage h1 { font-size: 9vw; }
    .stage h1.medium { font-size: 6vw; }
    main { padding: 3vh 4vw; }
  }
  @media (prefers-reduced-motion: reduce) { .playing i, .stage { animation: none; } }
`;
