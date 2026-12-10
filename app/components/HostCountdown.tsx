'use client';

import { useEffect, useState } from 'react';

export default function HostCountdown({ disabled }: { disabled: boolean }) {
  const [deadline, setDeadline] = useState<number | null>(null);
  const [remaining, setRemaining] = useState(0);
  useEffect(() => {
    if (deadline === null) return;
    const timer = setInterval(() => setRemaining(Math.max(0, Math.ceil((deadline - Date.now()) / 1000))), 250);
    return () => clearInterval(timer);
  }, [deadline]);
  function start(seconds: number) {
    setRemaining(seconds);
    setDeadline(Date.now() + seconds * 1000);
  }
  return <div className="live-timer-row"><span className="live-timer" aria-label="Host countdown">{deadline === null ? '—' : `${remaining}s`}</span><div><p className="live-small">Optional host countdown · never locks or advances the game</p><div className="live-actions"><button className="live-button secondary compact" disabled={disabled} onClick={() => start(30)}>30 seconds</button><button className="live-button secondary compact" disabled={disabled} onClick={() => start(60)}>60 seconds</button>{deadline !== null && <button className="live-button secondary compact" onClick={() => setDeadline(null)}>Clear</button>}</div></div></div>;
}
