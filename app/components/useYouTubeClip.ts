'use client';

import { useCallback, useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react';

type Video = {videoId: string; startSeconds: number; endSeconds?: number};
type Player = {
  loadVideoById(video: Video): void;
  cueVideoById(video: Video): void;
  playVideo(): void;
  pauseVideo(): void;
  getCurrentTime(): number;
  getDuration(): number;
  getPlayerState(): number;
  destroy(): void;
};
type YouTube = {Player: new (target: HTMLElement, options: Record<string, unknown>) => Player};
type ApiWindow = Window & {YT?: YouTube; onYouTubeIframeAPIReady?: () => void};
let apiPromise: Promise<YouTube> | undefined;

function youtubeApi() {
  const w = window as ApiWindow;
  if (w.YT?.Player) return Promise.resolve(w.YT);
  if (apiPromise) return apiPromise;
  apiPromise = new Promise<YouTube>((resolve, reject) => {
    const script = document.createElement('script');
    const previous = w.onYouTubeIframeAPIReady;
    const fail = () => {
      clearTimeout(timeout);
      if (w.onYouTubeIframeAPIReady === loaded) w.onYouTubeIframeAPIReady = previous;
      script.remove();
      apiPromise = undefined;
      reject(new Error('YouTube did not load.'));
    };
    const loaded = () => {
      if (!w.YT?.Player) { fail(); return; }
      clearTimeout(timeout);
      w.onYouTubeIframeAPIReady = previous;
      resolve(w.YT);
      previous?.();
    };
    const timeout = window.setTimeout(fail, 12000);
    w.onYouTubeIframeAPIReady = loaded;
    script.src = 'https://www.youtube.com/iframe_api';
    script.async = true;
    script.onerror = fail;
    document.head.appendChild(script);
  });
  return apiPromise;
}

type Pending = {resolve:()=>void; reject:(err:Error)=>void; timeout:number};
const unavailable = 'YouTube couldn’t play this recording. Try another YouTube link or choose an audio file.';
export function useYouTubeClip(mount: RefObject<HTMLDivElement | null>, id: string, start: number, end: number, preservePlayer = false) {
  const player = useRef<Player | null>(null);
  // The TV must retain the iframe that was unlocked by its one sound-enable tap.
  const [firstVideo, setFirstVideo] = useState(id);
  if (id && !firstVideo) setFirstVideo(id);
  const playerKey = preservePlayer ? firstVideo : id;
  const videoId = useRef(id);
  useLayoutEffect(() => { videoId.current = id; }, [id]);
  const pending = useRef<Pending | null>(null);
  const bounds = useRef({start, end});
  useLayoutEffect(() => { bounds.current = {start, end}; }, [start, end]);
  const stopAt = useRef(end);
  const last = useRef(0);
  const [ready, setReady] = useState(false);
  const [playing, setPlaying] = useState(false);
  const [position, setPosition] = useState(0);
  const [duration, setDuration] = useState(0);
  const [loading, setLoading] = useState(Boolean(id));
  const [error, setError] = useState('');
  const [retryKey, setRetry] = useState(0);
  const [input, setInput] = useState({ id, retryKey });
  if (input.id !== id || input.retryKey !== retryKey) {
    setInput({ id, retryKey });
    setReady(preservePlayer && input.retryKey === retryKey && ready);
    setError(''); setPlaying(false); setLoading(Boolean(id) && !(preservePlayer && ready));
    setPosition(0); setDuration(0);
  }
  const configured = useRef<{ id: string; start: number; end: number } | null>(null);
  const now = useCallback(() => player.current?.getCurrentTime?.() ?? last.current, []);
  const settle = useCallback((error?: Error) => {
    if (!pending.current) return;
    const task = pending.current;
    pending.current = null;
    clearTimeout(task.timeout);
    if (error) task.reject(error); else task.resolve();
  }, []);
  const stop = useCallback(() => {
    settle(new DOMException('Playback cancelled.', 'AbortError'));
    const p = player.current;
    if (p?.pauseVideo && p.getPlayerState() !== undefined) {
      last.current = now();
      p.pauseVideo();
      setPosition(last.current);
      if (videoId.current && stopAt.current !== bounds.current.end) {
        stopAt.current = bounds.current.end;
        if (preservePlayer) p.cueVideoById({videoId:videoId.current, startSeconds:bounds.current.start, endSeconds:bounds.current.end});
      }
    }
    setPlaying(false);
  }, [now, settle, preservePlayer]);

  useEffect(() => {
    const host = mount.current;
    last.current = 0;
    if (!playerKey || !host) return;
    let alive = true;
    let timer = 0;
    const fail = (message: string) => {
      if (!alive) return;
      clearTimeout(timer);
      setLoading(false);
      setError(message);
      setPlaying(false);
      settle(new Error(message));
    };
    const checkTime = () => {
      const p = player.current;
      if (!alive || !p?.getCurrentTime || p.getPlayerState() !== 1) return;
      const time = p.getCurrentTime();
      const length = p.getDuration();
      if (length > 0) setDuration(length);
      last.current = time;
      setPosition(time);
      // endSeconds handles the normal cut in the player. Also guard manual seeks.
      if (time >= stopAt.current) {
        p.pauseVideo();
        setPlaying(false);
      }
    };
    void youtubeApi().then(YT => {
      if (!alive) return;
      const child = document.createElement('div');
      host.replaceChildren(child);
      timer = window.setTimeout(() => fail('The YouTube player is taking too long. Retry or switch to an audio file.'), 15000);
      player.current = new YT.Player(child, {
        width: '100%', height: '100%', videoId:videoId.current || undefined,
        // Set initial bounds for the iframe's own controls. A second asynchronous
        // cue can finish after a quick tap and pause the requested clip.
        playerVars: {
          playsinline: 1, rel: 0, origin: location.origin, autoplay: 0, disablekb: 1,
          ...(!preservePlayer && {start: Math.floor(bounds.current.start), end: Math.ceil(bounds.current.end)}),
        },
        events: {
          onReady: ({target}: {target:Player}) => {
            if (!alive) return;
            clearTimeout(timer);
            const b = bounds.current;
            stopAt.current = b.end;
            configured.current = { id:videoId.current, ...b };
            if (preservePlayer && videoId.current) target.cueVideoById({videoId:videoId.current, startSeconds:b.start, endSeconds:b.end});
            setReady(true); setLoading(false); setError('');
          },
          onStateChange: ({data, target}: {data:number; target:Player}) => {
            if (!alive || target !== player.current) return;
            if (data === 1) {
              setPlaying(true); setError('');
              settle();
              checkTime();
            } else if (data === 0 || data === 2 || data === 5) {
              setPlaying(false);
              if (data === 0 && Number.isFinite(stopAt.current)) setPosition(stopAt.current);
              else if (data === 2) setPosition(now());
              else if (data === 5) setPosition(0);
            }
          },
          onError: ({data}: {data:number}) => {
            if (!alive) return;
            if (!preservePlayer) setReady(false);
            const message = data === 101 || data === 150
              ? 'The owner of this recording has disabled embedded playback. Choose another recording or use your audio file.'
              : data === 100 ? 'This recording is unavailable or private. Choose another recording or use your audio file.'
              : data === 153 ? 'YouTube could not verify this browser. Open the game in a regular browser, or use your audio file.'
              : unavailable;
            fail(message);
          },
          onAutoplayBlocked: () => {
            if (alive) fail(preservePlayer
              ? 'Your browser paused playback. Tap Enable sound again on the TV, then retry from the host.'
              : 'Your browser paused playback. Tap the YouTube player to start, then open answers manually.');
          },
        },
      });
    }).catch(() => fail('YouTube didn’t load. Check the connection, retry or choose an audio file.'));
    const tick = window.setInterval(checkTime, 65);
    window.addEventListener('pagehide', stop);
    return () => {
      alive = false;
      clearTimeout(timer);
      window.clearInterval(tick);
      window.removeEventListener('pagehide', stop);
      settle(new DOMException('Playback cancelled.', 'AbortError'));
      player.current?.destroy();
      player.current = null;
      host.replaceChildren();
    };
  }, [mount, playerKey, preservePlayer, retryKey, now, stop, settle]);

  useEffect(() => {
    const p = player.current;
    if (!ready || !p) return;
    if (configured.current?.id === id && configured.current.start === start && configured.current.end === end) return;
    if (configured.current?.id !== id) {
      settle(new DOMException('Playback cancelled.', 'AbortError'));
      p.pauseVideo();
      setPlaying(false);
    } else if (pending.current || p.getPlayerState() === 1) return;
    // Leave the player idle during timing edits. Each play request loads the
    // exact fractional bounds synchronously, including edits made just before it.
    configured.current = { id, start, end };
    stopAt.current = end;
  }, [start, end, id, ready, settle]);

  const play = useCallback((from:number, until:number) => {
    const p = player.current;
    if (!id || !ready || !p) return Promise.reject(new Error('Wait for the YouTube player to load.'));
    if (!Number.isFinite(from) || from < 0 || !(until > from)) return Promise.reject(new Error('Check the clip times.'));
    settle(new DOMException('Playback cancelled.', 'AbortError'));
    stopAt.current = until;
    setPosition(from);
    setError('');
    return new Promise<void>((resolve, reject) => {
      const timeout = window.setTimeout(() => {
        const message = 'Playback hasn’t started. Check the player and tap Start again.';
        settle(new Error(message));
        p.pauseVideo();
        setError(message);
        setPlaying(false);
      }, 30000);
      pending.current = {resolve,reject,timeout};
      try {
        // This must run synchronously inside the host’s click on mobile.
        p.loadVideoById({videoId: id, startSeconds: from, ...(Number.isFinite(until) ? {endSeconds: until} : {})});
      } catch { settle(new Error(unavailable)); }
    });
  },[id, ready, settle]);
  return { ready, playing, loading, position, duration, error, now, play, stop, retry: () => setRetry(n => n + 1) };
}
