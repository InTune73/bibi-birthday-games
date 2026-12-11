'use client';

import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Monitor, Play, RotateCcw, SlidersHorizontal, Square, Volume2 } from 'lucide-react';
import type { RoundPhase, Song } from '../../lib/game-types';
import { videoId, videoUrl } from '../../lib/song-video';
import { useLocalClip } from './useLocalClip';
import { useYouTubeClip } from './useYouTubeClip';
import './player.css';

export type ClipSettings = Pick<Song, 'start' | 'stop' | 'youtubeId' | 'playback' | 'timingChecked'>;
type Mode = 'live' | 'preview' | 'tail' | 'find' | 'reveal';
type Props = {
  song: Song; storageKey: string; phase: RoundPhase; disabled?: boolean;
  onSave: (settings: ClipSettings) => Promise<void>;
  rehearsal?: boolean; onOpen?: () => Promise<void>; onPlaying?: (value: boolean) => void;
};

function stamp(time: number) {
  const value = Number.isFinite(time) ? Math.max(0, Math.round(time * 10)) : 0;
  return Math.floor(value / 600) + ':' + String(Math.floor(value / 10) % 60).padStart(2,'0') + '.' + value % 10;
}

export default function AudioClip({song, storageKey, phase, disabled, onSave, onOpen, onPlaying, rehearsal}: Props) {
  const [source, setSource] = useState<'youtube'|'file'>(song.playback || (song.youtubeId ? 'youtube' : 'file'));
  const [link, setLink] = useState(videoUrl(song.youtubeId));
  const [start, setStart] = useState(String(song.start));
  const [stop, setStop] = useState(String(song.stop));
  const [mode, setMode] = useState<Mode | null>(null);
  const [starting, setStarting] = useState(false);
  const [note, setNote] = useState('');
  const [problem, setProblem] = useState('');
  const [edited, setEdited] = useState(false);
  const [ran, setRan] = useState(false);
  const generation = useRef(0);
  const phaseRef = useRef(phase);
  useLayoutEffect(() => { phaseRef.current = phase; }, [phase]);
  const id = videoId(link);
  const a = Number(start), b = Number(stop);
  const valid = !!start.trim() && !!stop.trim() && Number.isFinite(a) && a >= 0 && b > a && b <= 86400;
  const online = source === 'youtube';
  const local = useLocalClip(storageKey, !online);
  const youtubeMount = useRef<HTMLDivElement>(null);
  const youtube = useYouTubeClip(youtubeMount, online ? id : '', valid ? a : song.start, valid ? b : song.stop);
  const audio = online ? youtube : local;
  const overrun = !online && local.ready && b > local.duration + 0.05;
  const invalid = !valid ? 'Choose a start time and a later stop time.' :
    overrun ? 'This file ends at ' + stamp(local.duration) + '. Move the stop point earlier.' :
    online && !id ? 'Paste a valid YouTube link or select an audio file.' : '';
  const active = starting || audio.playing;
  const blocked = disabled || !audio.ready || !!invalid || active;
  const playingForTeams = audio.playing && (mode === 'live' || mode === 'reveal');
  useEffect(() => {
    onPlaying?.(playingForTeams);
    return () => onPlaying?.(false);
  }, [onPlaying, playingForTeams]);

  const stopPlayer = audio.stop;
  const modeRef = useRef(mode);
  useLayoutEffect(() => { modeRef.current = mode; }, [mode]);
  const [lastPhase, setLastPhase] = useState(phase);
  if (lastPhase !== phase) {
    setLastPhase(phase);
    if (phase !== 'open' || mode !== 'live') {
      setStarting(false); setMode(null); setRan(false);
    }
  }
  useEffect(() => () => { ++generation.current; }, []);
  useEffect(() => {
    // Host locking, revealing or resetting a round cancels any unfinished playback.
    if (phase !== 'open' || modeRef.current !== 'live') {
      ++generation.current;
      stopPlayer();
    }
  }, [phase, stopPlayer]);

  function halt() {
    ++generation.current;
    stopPlayer();
    setStarting(false);
    setMode(null);
    setNote('Music stopped.');
  }

  function touch() { if (!active) setMode(null); setEdited(true); setProblem(''); setNote(''); }
  function chooseSource(value: 'youtube'|'file') {
    if (value === source) return;
    halt(); touch(); setSource(value);
  }

  async function play(next: Mode) {
    if (active || !audio.ready || disabled) return;
    if (next !== 'find' && invalid) { setProblem(invalid); return; }
    let from = a, until = b;
    if (next === 'tail') from = Math.max(a, b - 4);
    if (next === 'find') { from = valid && !overrun ? Math.max(0, b - 6) : 0; until = Infinity; }
    if (next === 'reveal') { from = Math.max(0, b - 1.5); until = b + 5; }
    const run = ++generation.current;
    setMode(next); setStarting(true); setProblem(''); setNote('');
    try {
      // Begin audio in the click handler. A blocked or failing player must not open a round.
      await audio.play(from, until);
      if (generation.current !== run) return;
      setStarting(false);
      if (next === 'live') {
        setRan(true);
        if (phaseRef.current === 'ready' && onOpen) {
          try { await onOpen(); }
          catch { if (run === generation.current) { halt(); setProblem('The music started but answers did not open. Check your connection and try again.'); } }
        }
      }
    } catch (err) {
      if (run !== generation.current) return;
      setStarting(false); setMode(null);
      if (err instanceof Error && err.name !== 'AbortError') setProblem(err.message);
    }
  }

  async function save() {
    if (invalid) { setProblem(invalid); return; }
    setProblem('');
    try {
      await onSave({start:a, stop:b, youtubeId:!online && !id && link.trim() ? song.youtubeId : id, playback:source, timingChecked:true});
      setEdited(false); setNote('Saved for this song in this room.');
    } catch (err) { setProblem(err instanceof Error ? err.message : 'Could not save the timing.'); }
  }

  const from = mode === 'tail' ? Math.max(a,b-4) : mode === 'reveal' ? Math.max(0,b-1.5) : mode === 'find' ? Math.max(0,b-6) : a;
  const until = mode === 'reveal' ? b+5 : mode === 'find' ? (audio.duration || b+10) : b;
  const progress = (mode || audio.playing) && valid ? Math.min(100,Math.max(0,(audio.position-from)/Math.max(.1,until-from)*100)) : 0;
  const playLabel = phase === 'ready' ? 'Start song' : ran || phase !== 'open' ? 'Replay clip' : 'Play clip';
  const warning = problem || audio.error || invalid;
  const status = starting ? 'Starting playback…' : audio.playing ? (mode === 'find' ? 'Listening past the cut' : 'Playing') :
    note || (mode === 'live' && ran ? 'Clip finished. You control the reveal.' : mode === 'preview' || mode === 'tail' ? 'Preview finished.' :
      audio.loading ? 'Loading player…' : audio.ready ? 'Ready to play' : online ? 'Check the recording' : 'Choose your audio file');

  return <section className="song-deck" aria-label="Song player">
    <div className="song-deck-heading">
      <div><h3>{song.title}</h3><p>{song.artist}</p></div>
      <span className="song-output"><Volume2 size={17}/> {online ? 'YouTube' : 'Audio file'}</span>
    </div>
    {online && id && <div className="song-video" ref={youtubeMount} />}
    {!online && <div className="song-file">
      <label className="live-field">Choose an audio file
        <input type="file" accept="audio/*,.m4a,.mp3,.wav" className="live-input" disabled={active} onChange={e=>{
          const value = e.target.files?.[0];
          if (value) { touch(); setMode(null); void local.upload(value); }
          e.target.value = '';
        }}/>
      </label>
      <p className="live-small">{local.file && <strong>{local.file.name} · </strong>}{local.status || 'MP3, M4A or WAV up to 60 MB. Files stay in this browser.'}</p>
    </div>}
    <div className="song-timeline">
      <div className="song-meter"><span style={{width: progress + '%'}}/></div>
      <div className="song-ticks"><span>{valid ? stamp(from) : '—'}</span><strong>{active && !starting ? stamp(audio.position) : valid && mode !== 'find' ? (until-from).toFixed(1)+'s clip' : ''}</strong><span>{valid ? stamp(until) : '—'}</span></div>
    </div>
    <div className="song-buttons">
      {active ? <button className="live-button danger" onClick={halt}><Square size={17} fill="currentColor"/>Stop music</button> :
        <button className="live-button primary" disabled={blocked} onClick={()=>void play(rehearsal ? 'preview' : 'live')}>{ran ? <RotateCcw size={18}/> : <Play size={17} fill="currentColor"/>}{rehearsal ? 'Preview clip' : playLabel}</button>}
      {phase === 'revealed' && !active && <button className="live-button secondary" disabled={blocked} onClick={()=>void play('reveal')}>Play the answer</button>}
      {!active && !rehearsal && phase !== 'revealed' && <button className="live-button secondary" disabled={blocked} onClick={()=>void play('preview')}>Preview clip</button>}
    </div>
    <div role="status" className={'song-status' + (warning ? ' bad' : '')}>
      <span>{warning || status}</span>
      {online && youtube.error && <button className="live-text-link" onClick={()=>{setProblem(''); youtube.retry();}}>Retry YouTube</button>}
      {online && youtube.error && <button className="live-text-link" onClick={()=>chooseSource('file')}>Use my audio file</button>}
    </div>
    {!rehearsal && phase === 'ready' && <p className="live-small">Start song opens answers as the music begins. Preview keeps the round closed.</p>}
    <div className="song-sources" aria-label="Playback source">
      <button aria-pressed={online} onClick={()=>chooseSource('youtube')}>YouTube</button>
      <button aria-pressed={!online} onClick={()=>chooseSource('file')}>My audio file</button>
    </div>
    <details className="song-setup" open={rehearsal || (online && (!id || !!youtube.error)) ? true : undefined}>
      <summary><SlidersHorizontal size={17}/> Edit clip &amp; timing</summary>
      <div className="song-settings">
        {online && <label className="live-field">YouTube link<input className="live-input" type="url" value={link} placeholder="Paste a YouTube link" disabled={active} onChange={e=>{touch();setLink(e.target.value);}}/></label>}
        <div className="song-times">
          <label className="live-field">Start in seconds<input className="live-input" type="number" min="0" step="0.1" inputMode="decimal" disabled={active} value={start} onChange={e=>{touch();setStart(e.target.value);}}/></label>
          <label className="live-field">Stop in seconds<input className="live-input" type="number" min="0.1" step="0.1" inputMode="decimal" disabled={active} value={stop} onChange={e=>{touch();setStop(e.target.value);}}/></label>
        </div>
        <div className="song-nudge">
          <button className="live-button secondary compact" aria-label="Stop 0.1 seconds earlier" disabled={active || !stop || b-.1 <= a} onClick={()=>{touch();setStop((b-.1).toFixed(1));}}>−0.1s</button>
          <button className="live-button secondary compact" disabled={blocked} onClick={()=>void play('tail')}>Preview last 4s</button>
          <button className="live-button secondary compact" aria-label="Stop 0.1 seconds later" disabled={active || !stop || b>=86400} onClick={()=>{touch();setStop((b+.1).toFixed(1));}}>+0.1s</button>
        </div>
        {active ? <div className="live-actions">
          <button className="live-button secondary" disabled={starting} onClick={()=>{touch();setStart(audio.now().toFixed(1));}}>Set start here</button>
          <button className="live-button secondary" disabled={starting} onClick={()=>{const t=audio.now();halt();touch();setStop(t.toFixed(1));}}>Set stop here</button>
          <button className="live-button danger" onClick={halt}>Stop</button>
        </div> : <div className="song-buttons">
          <button className="live-button secondary" disabled={!audio.ready || disabled || phase==='open' || phase==='locked'} onClick={()=>void play('find')}>Listen past cut</button>
          <button className="live-button primary" disabled={!!invalid || disabled || (!online && !local.ready)} onClick={()=>void save()}>Save clip</button>
        </div>}
        <p className="live-small">Use “Listen past cut” before the round to hear the missing words and mark the stop. {phase === 'open' || phase === 'locked' ? 'This option is off while teams are playing.' : ''}</p>
      </div>
    </details>
    <p className="live-small">{edited ? 'Unsaved changes. Save clip to keep this source and timing.' : !song.timingChecked ? 'Suggested timing. Preview the last four seconds and adjust before playing.' : 'Timing saved for this room.'}</p>
    <p className="song-tv-hint"><Monitor size={18}/>For a separate TV browser, use Get TV link above and select Sound on TV. For a cable-connected display, use Open connected display.</p>
  </section>;
}
