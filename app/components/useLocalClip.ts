'use client';

import { useCallback, useEffect, useRef, useState } from 'react';

// Keep the original database and keys so previously chosen tracks still work.
function clipStore(key: string, file?: File, isCurrent?: () => boolean): Promise<File | undefined> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open('bibi-birthday-audio', 1);
    request.onupgradeneeded = () => request.result.createObjectStore('clips');
    request.onerror = request.onblocked = () => reject(new Error('Audio storage unavailable.'));
    request.onsuccess = () => {
      const db = request.result;
      try {
        if (isCurrent && !isCurrent()) { resolve(undefined); return; }
        const tx = db.transaction('clips', file ? 'readwrite' : 'readonly');
        const store = tx.objectStore('clips');
        const op = file ? store.put(file, key) : store.get(key);
        tx.oncomplete = () => resolve(file ?? op.result);
        tx.onabort = () => reject(tx.error);
      } catch (e) { reject(e); }
      finally { db.close(); }
    };
  });
}

type Run = { source: AudioBufferSourceNode; offset: number; time: number; end: number; timer: number };

export function useLocalClip(storageKey: string, enabled: boolean) {
  const [file, setFile] = useState<File | null>(null);
  const [loading, setLoading] = useState(enabled);
  const [playing, setPlaying] = useState(false);
  const [position, setPosition] = useState(0);
  const [duration, setDuration] = useState(0);
  const [error, setError] = useState('');
  const [status, setStatus] = useState('');
  const selection = useRef<{ key: string; file: File; saved: boolean } | null>(null);
  const buffer = useRef<AudioBuffer | null>(null);
  const context = useRef<AudioContext | null>(null);
  const run = useRef<Run | null>(null);
  const lastPosition = useRef(0);
  const loadVersion = useRef(0);
  const playVersion = useRef(0);
  const [input, setInput] = useState({ storageKey, enabled });
  if (input.storageKey !== storageKey || input.enabled !== enabled) {
    setInput({ storageKey, enabled });
    setFile(null); setLoading(enabled); setDuration(0); setPosition(0);
    setPlaying(false); setError(''); setStatus('');
  }

  const now = useCallback(() => {
    const active = run.current;
    if (!active) return lastPosition.current;
    const elapsed = Math.max(0, active.source.context.currentTime - active.time);
    return Math.min(active.end, active.offset + elapsed);
  }, []);

  const stop = useCallback(() => {
    ++playVersion.current;
    const active = run.current;
    if (!active) return;
    lastPosition.current = now();
    run.current = null;
    window.clearInterval(active.timer);
    active.source.onended = null;
    active.source.stop();
    active.source.disconnect();
    setPosition(lastPosition.current);
    setPlaying(false);
  }, [now]);

  const prepare = useCallback(async (picked: File, saved = false) => {
    if (!enabled) return;
    stop();
    const version = ++loadVersion.current;
    const current = () => version === loadVersion.current;
    setLoading(true);
    setError('');
    setStatus('');
    setDuration(0);
    setPosition(0);
    lastPosition.current = 0;
    buffer.current = null;
    try {
      const chosen = { key: storageKey, file: picked, saved };
      const value = chosen.file;
      setFile(value);
      if (!value.size || value.size > 60 * 1024 * 1024) {
        setError('Choose a non-empty audio file up to 60 MB.');
        return;
      }
      selection.current = chosen;
      // Decode only the selected song. Open the real output on the actual tap.
      const bytes = await value.arrayBuffer();
      if (!current()) return;
      const decoded = await new OfflineAudioContext(2, 1, 44100).decodeAudioData(bytes);
      if (!current()) return;
      if (!decoded.duration) throw new Error('Empty audio');
      buffer.current = decoded;
      setDuration(decoded.duration);
      setLoading(false);
      if (!chosen.saved) {
        const stored = await clipStore(storageKey, value, current).catch(() => undefined);
        if (!current()) return;
        chosen.saved = !!stored;
      }
      setStatus(chosen.saved ? 'Audio saved on this device.' : 'Audio ready for this session. This browser couldn’t save it for later.');
    } catch {
      if (current()) setError('Couldn’t read the track. Try an unprotected MP3, M4A or WAV file.');
    } finally {
      if (current()) setLoading(false);
    }
  }, [enabled, storageKey, stop]);

  const invalidateLoads = useCallback(() => { ++loadVersion.current; }, []);
  useEffect(() => {
    const version = ++loadVersion.current;
    let active = true;
    if (selection.current?.key !== storageKey) {
      selection.current = null;
    }
    if (!enabled) {
      lastPosition.current = 0;
      return;
    }
    void clipStore(storageKey).catch(() => undefined).then(previous => {
      if (!active || version !== loadVersion.current) return;
      const chosen = selection.current ?? (previous ? { key: storageKey, file: previous, saved: true } : null);
      if (chosen) void prepare(chosen.file, chosen.saved);
      else setLoading(false);
    });
    window.addEventListener('pagehide', stop);
    return () => {
      window.removeEventListener('pagehide', stop);
      active = false;
      invalidateLoads();
      stop();
      buffer.current = null;
      const ctx = context.current;
      context.current = null;
      if (ctx && ctx.state !== 'closed') void ctx.close().catch(() => {});
    };
  }, [enabled, storageKey, prepare, stop, invalidateLoads]);

  const play = useCallback(async (from: number, until: number) => {
    stop();
    setError('');
    const version = playVersion.current;
    const track = buffer.current;
    const fail = (message: string): never => { setError(message); throw new Error(message); };
    if (!enabled || !track) return fail('Wait for the track to load or choose an audio file.');
    if (!Number.isFinite(from) || from < 0 || from >= track.duration || !(until > from)) {
      return fail('Choose a start within the song and a later stop time.');
    }
    const end = Math.min(until, track.duration);
    let timeout: number | undefined;
    try {
      // User activation must still be live when creating and resuming the output.
      const ctx = context.current && context.current.state !== 'closed'
        ? context.current : (context.current = new AudioContext());
      if (ctx.state !== 'running') {
        await Promise.race([
          ctx.resume(),
          new Promise<never>((_, reject) => { timeout = window.setTimeout(() => reject(new Error('Playback unavailable')), 4000); }),
        ]);
      }
      if (version !== playVersion.current || ctx.state !== 'running') throw new Error('Playback interrupted');
      const source = ctx.createBufferSource();
      source.buffer = track;
      source.connect(ctx.destination);
      const time = ctx.currentTime;
      source.onended = () => {
        if (run.current?.source !== source) return;
        window.clearInterval(run.current.timer);
        run.current = null;
        source.disconnect();
        lastPosition.current = end;
        setPosition(end);
        setPlaying(false);
      };
      // The audio engine enforces the cut even if the UI thread stalls.
      source.start(time, from, end - from);
      const timer = window.setInterval(() => setPosition(now()), 80);
      run.current = { source, offset: from, time, end, timer };
      lastPosition.current = from;
      setPosition(from);
      setPlaying(true);
    } catch {
      if (version !== playVersion.current) throw new DOMException('Playback cancelled.', 'AbortError');
      return fail('Audio could not start. Check your sound output and tap play again.');
    } finally { window.clearTimeout(timeout); }
  }, [enabled, now, stop]);

  const unlock = useCallback(async () => {
    const ctx = context.current && context.current.state !== 'closed' ? context.current : (context.current = new AudioContext());
    await ctx.resume();
  }, []);

  return {
    file, ready: enabled && !loading && duration > 0, loading, playing, position,
    duration, error, status, upload: prepare, play, stop, now, unlock,
  };
}
