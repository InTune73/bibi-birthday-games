'use client';

import { useEffect, useRef, useState } from 'react';
import { Drama, Eye, EyeOff, LockKeyhole, PencilLine, Shuffle, X } from 'lucide-react';
import './private-prompts.css';

const games = {
  actItOut: {
    title: 'Act it out', icon: Drama, storage: 'bibi-acting-v1-',
    shownTip: 'Show only the actor. No talking!',
    hiddenTip: 'Let everyone guess aloud.',
  },
  drawingRelay: {
    title: 'Drawing relay', icon: PencilLine, storage: 'bibi-drawing-v1-',
    shownTip: 'Show only the first artist.',
    hiddenTip: 'Pass the sketch to the next player.',
  },
};

type Props = {
  game: keyof typeof games;
  room: string;
  disabled: boolean;
  closed: boolean;
  loadPrompts: () => Promise<{prompts: string[]}>;
};
type Progress = { order: number[]; index: number };

function shuffle(count: number, previous?: number): Progress {
  const order = Array.from({length: count}, (_, i) => i);
  for (let i = count - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [order[i], order[j]] = [order[j], order[i]];
  }
  if (count > 1 && order[0] === previous) [order[0], order[1]] = [order[1], order[0]];
  return { order, index: 0 };
}

// Only the shuffled positions survive a reload. The prompts require host access.
function resume(key: string, count: number): Progress {
  const valid = (n: number) => Number.isInteger(n) && n >= 0 && n < count;
  try {
    const saved: Progress = JSON.parse(sessionStorage.getItem(key) || 'null');
    if (saved && valid(saved.index) && Array.isArray(saved.order) && saved.order.length === count &&
        saved.order.every(valid) && new Set(saved.order).size === count) return saved;
  } catch { /* Storage is optional. */ }
  return shuffle(count);
}

export default function PrivatePrompts({game, room, disabled, closed, loadPrompts}: Props) {
  const dialog = useRef<HTMLDialogElement>(null);
  const loading = useRef(false);
  const [prompts, setPrompts] = useState<string[]>([]);
  const [progress, setProgress] = useState<Progress | null>(null);
  const [shown, setShown] = useState(false);
  const [error, setError] = useState('');
  const {title, icon: Icon, storage, shownTip, hiddenTip} = games[game];
  const storageKey = storage + room;

  useEffect(() => {
    const cover = () => setShown(false);
    const visibility = () => { if (document.hidden) cover(); };
    document.addEventListener('visibilitychange', visibility);
    window.addEventListener('pagehide', cover);
    return () => {
      document.removeEventListener('visibilitychange', visibility);
      window.removeEventListener('pagehide', cover);
    };
  }, []);
  useEffect(() => {
    if (closed) dialog.current?.close();
  }, [closed]);

  function save(next: Progress) {
    setProgress(next);
    try { sessionStorage.setItem(storageKey, JSON.stringify(next)); } catch { /* Keep playing in memory. */ }
  }

  async function start() {
    if (!dialog.current?.open) dialog.current?.showModal();
    setShown(true);
    setError('');
    if (prompts.length || loading.current) return;
    loading.current = true;
    try {
      const {prompts: cards} = await loadPrompts();
      if (!cards.length) throw new Error('No prompts available.');
      setPrompts(cards);
      save(resume(storageKey, cards.length));
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not load the prompts.');
    } finally { loading.current = false; }
  }

  const last = progress && progress.index === prompts.length - 1;
  function next() {
    if (!progress) return;
    save(last ? shuffle(prompts.length, progress.order[progress.index]) : {...progress, index: progress.index + 1});
    setShown(true);
  }

  return <>
    <button className="private-prompt-launch" type="button" aria-haspopup="dialog" disabled={disabled} onClick={start}>
      <Icon size={31} aria-hidden="true"/>
      <span><strong>{title}</strong><small>Private prompts on this device</small></span>
      <LockKeyhole size={18} aria-hidden="true"/>
    </button>
    <dialog ref={dialog} className="private-prompt-dialog" aria-label={title} onClose={() => setShown(false)}>
      <div className="private-prompt-panel">
        <header>
          <h2><Icon size={26} aria-hidden="true"/> {title}</h2>
          <button type="button" className="private-prompt-close" onClick={() => dialog.current?.close()}><X size={19} aria-hidden="true"/> Done</button>
        </header>
        {progress ? <>
          <div className="private-prompt-card">
            <span className="private-prompt-count">Prompt {progress.index + 1} of {prompts.length}</span>
            <div className="private-prompt-phrase" aria-live="polite" aria-atomic="true">
              {shown ? <p>{prompts[progress.order[progress.index]]}</p> :
                <div className="private-prompt-hidden"><EyeOff size={48} aria-hidden="true"/>Prompt hidden</div>}
            </div>
            <span className="private-prompt-tip">{shown ? shownTip : hiddenTip}</span>
          </div>
          <div className="private-prompt-actions">
            <button type="button" className="live-button secondary" onClick={() => setShown(!shown)}>
              {shown ? <EyeOff size={20} aria-hidden="true"/> : <Eye size={20} aria-hidden="true"/>}
              {shown ? 'Hide' : 'Show'}
            </button>
            <button type="button" className="live-button primary" onClick={next}>
              {last ? <><Shuffle size={19} aria-hidden="true"/> Shuffle again</> : 'Next prompt'}
            </button>
          </div>
        </> : <div className="private-prompt-loading" role="status">
          {error ? <><p>{error}</p><button type="button" className="live-button primary" onClick={start}>Try again</button></> : 'Getting your prompts…'}
        </div>}
      </div>
    </dialog>
  </>;
}
