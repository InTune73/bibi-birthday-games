'use client';

import { useEffect, useRef, useState } from 'react';
import type { Song } from '../../lib/game-types';

function clipStore(id: string, file?: File): Promise<File | undefined> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open('bibi-birthday-audio', 1);
    request.onupgradeneeded = () => request.result.createObjectStore('clips');
    request.onerror = () => reject(new Error('Audio could not be saved on this browser.'));
    request.onsuccess = () => {
      const db = request.result;
      const tx = db.transaction('clips', file ? 'readwrite' : 'readonly');
      const op = file ? tx.objectStore('clips').put(file, id) : tx.objectStore('clips').get(id);
      let result: File | undefined;
      op.onsuccess = () => { result = file ?? op.result; };
      tx.oncomplete = () => { db.close(); resolve(result); };
      tx.onerror = () => { db.close(); reject(new Error('Audio could not be saved on this browser.')); };
    };
  });
}

const formatTime = (value: number) => `${Math.floor(value / 60)}:${String(Math.floor(value % 60)).padStart(2, '0')}`;

export default function AudioClip({ song, storageKey, onSave, disabled }: { song: Song; storageKey: string; onSave: (start: number, stop: number) => Promise<void>; disabled?: boolean }) {
  const [file, setFile] = useState<File | null>(null);
  const [start, setStart] = useState(String(song.start));
  const [stop, setStop] = useState(String(song.stop));
  const [playing, setPlaying] = useState(false);
  const [position, setPosition] = useState(0);
  const [message, setMessage] = useState('');
  const audio = useRef<HTMLAudioElement | null>(null);
  const objectUrl = useRef<string | null>(null);
  const cutoff = useRef<ReturnType<typeof setTimeout> | null>(null);
  const generation = useRef(0);

  function stopAudio() {
    generation.current++;
    if (cutoff.current) clearTimeout(cutoff.current);
    cutoff.current = null;
    if (audio.current) { audio.current.pause(); audio.current.src = ''; }
    audio.current = null;
    if (objectUrl.current) URL.revokeObjectURL(objectUrl.current);
    objectUrl.current = null;
    setPlaying(false);
  }

  useEffect(() => {
    let active = true;
    clipStore(storageKey).then(value => { if (active && value) setFile(value); }).catch(() => {});
    return () => { active = false; stopAudio(); };
  }, [storageKey]);

  async function upload(value?: File) {
    if (!value) return;
    stopAudio();
    if (value.size > 60 * 1024 * 1024) { setMessage('Choose an audio file smaller than 60 MB.'); return; }
    setFile(value);
    setMessage('Saving audio on this device…');
    try { await clipStore(storageKey, value); setMessage('Audio saved on this device.'); }
    catch { setMessage('Audio is ready for this session. This browser could not save it for later.'); }
  }

  async function play(fullTrack = false) {
    if (!file) return;
    const from = fullTrack ? 0 : Number(start);
    const until = fullTrack ? Infinity : Number(stop);
    if (!Number.isFinite(from) || from < 0 || !(until > from)) { setMessage('The stop time must be later than the start time.'); return; }
    stopAudio();
    const run = generation.current;
    const url = URL.createObjectURL(file);
    objectUrl.current = url;
    const player = new Audio(url);
    audio.current = player;
    const finish = () => { if (audio.current === player) stopAudio(); };
    player.ontimeupdate = () => {
      if (audio.current !== player) return;
      setPosition(player.currentTime);
      if (player.currentTime >= until) finish();
    };
    player.onended = finish;
    player.onerror = () => { if (audio.current === player) { setMessage('This audio file could not be played. Try MP3, M4A or WAV.'); finish(); } };
    try {
      const metadata = new Promise<void>((resolve, reject) => {
        player.onloadedmetadata = () => resolve();
        player.onerror = () => reject(new Error('Unsupported audio'));
      });
      // Start in the tap handler so mobile browsers keep the user activation.
      // Setting currentTime before metadata sets the default playback position.
      player.currentTime = from;
      const playback = player.play().then(() => null, err => err as Error);
      await metadata;
      if (run !== generation.current) return;
      if (from >= player.duration) { setMessage('The start time is beyond the end of this file.'); finish(); return; }
      player.onerror = () => { if (audio.current === player) { setMessage('This file could not continue playing. Try another audio file.'); finish(); } };
      const playbackError = await playback;
      if (playbackError) throw playbackError;
      if (run !== generation.current) { player.pause(); return; }
      setPlaying(true);
      setMessage(fullTrack ? 'Playing the full track. Tap a timing button at the right moment.' : `Playing ${formatTime(from)} to ${formatTime(Math.min(until, player.duration))}.`);
      if (Number.isFinite(until)) {
        const checkCutoff = () => {
          if (audio.current !== player) return;
          const timeLeft = until - player.currentTime;
          if (timeLeft <= 0) finish();
          else cutoff.current = setTimeout(checkCutoff, Math.min(100, Math.max(10, timeLeft * 1000)));
        };
        checkCutoff();
      }
    } catch { if (run === generation.current) { setMessage('Audio could not start. Tap Play again or choose another file.'); finish(); } }
  }

  async function saveTiming() {
    const a = Number(start), b = Number(stop);
    if (!Number.isFinite(a) || !Number.isFinite(b) || a < 0 || b <= a || b > 86400) { setMessage('Enter valid times within 24 hours, with the stop after the start.'); return; }
    try { await onSave(a, b); setMessage('Clip timing saved.'); } catch (err) { setMessage(err instanceof Error ? err.message : 'Could not save timing.'); }
  }

  return <section className="live-audio-card">
    <div className="live-section-heading"><h3>Song playback</h3><span className="live-pill">Host device only</span></div>
    <p className="live-muted">Play the music through your speaker. Players answer on their phones.</p>
    <label className="live-field">Audio file<input className="live-input" type="file" accept="audio/*" onChange={event => upload(event.target.files?.[0])} /></label>
    <p className="live-small">{file ? file.name : 'Add your own audio, or play the song from your music app.'} Files stay on this browser.</p>
    <div className="live-form-grid">
      <label className="live-field">Start at · seconds<input className="live-input" type="number" min="0" max="86400" step="0.1" value={start} onChange={event => setStart(event.target.value)} /></label>
      <label className="live-field">Stop at · seconds<input className="live-input" type="number" min="0.1" max="86400" step="0.1" value={stop} onChange={event => setStop(event.target.value)} /></label>
    </div>
    <div className="live-actions">
      <button className="live-button secondary" disabled={!file || playing} onClick={() => play()}>Preview clip</button>
      <button className="live-button secondary" disabled={!file || playing} onClick={() => play(true)}>Find the stop point</button>
      {playing && <button className="live-button danger" onClick={stopAudio}>Stop · {formatTime(position)}</button>}
    </div>
    {playing && <div className="live-actions">
      <button className="live-button secondary" onClick={() => setStart((audio.current?.currentTime ?? 0).toFixed(1))}>Set start here</button>
      <button className="live-button secondary" onClick={() => { setStop((audio.current?.currentTime ?? 0).toFixed(1)); stopAudio(); }}>Set stop here</button>
    </div>}
    <button className="live-button secondary" disabled={disabled} onClick={saveTiming}>Save clip timing</button>
    <p className="live-small" role="status">{message || 'Stopping the music never advances the question.'}</p>
  </section>;
}
