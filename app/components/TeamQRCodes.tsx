'use client';

import { useEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import { createPortal } from 'react-dom';
import QRCode from 'qrcode';
import type { Team } from '../../lib/game-types';
import './team-qr.css';
import { useHydrated } from './useHydrated';

interface Props {
  origin: string;
  roomCode: string;
  teams: Team[];
}

interface TeamCode {
  team: Team;
  url: string;
  size: number;
  path: string;
}

/** Always build a guest URL from the origin, never from the host page's URL. */
export function makeTeamJoinUrl(origin: string, roomCode: string, teamId: string): string {
  if (!origin || !roomCode || !teamId) return '';
  try {
    const base = new URL(origin);
    if (base.protocol !== 'https:' && base.protocol !== 'http:') return '';
    const url = new URL('/', base.origin);
    url.searchParams.set('room', roomCode);
    url.searchParams.set('team', teamId);
    return url.href;
  } catch { return ''; }
}

/** Four blank modules surround the symbol; colour is reserved for the card. */
export function makeQRShape(value: string): { size: number; path: string } {
  const qr = QRCode.create(value, { errorCorrectionLevel: 'M' });
  const width = qr.modules.size;
  const quietZone = 4;
  const paths: string[] = [];
  for (let y = 0; y < width; y++) {
    for (let x = 0; x < width;) {
      if (!qr.modules.data[y * width + x]) { x++; continue; }
      const start = x;
      while (x < width && qr.modules.data[y * width + x]) x++;
      paths.push(`M${start + quietZone} ${y + quietZone}h${x - start}v1H${start + quietZone}z`);
    }
  }
  return { size: width + quietZone * 2, path: paths.join('') };
}

function QRImage({ code, className = '' }: { code: TeamCode; className?: string }) {
  return <svg
    className={`team-qr-image ${className}`}
    xmlns="http://www.w3.org/2000/svg"
    viewBox={`0 0 ${code.size} ${code.size}`}
    width="320"
    height="320"
    role="img"
    aria-label={`Scan to join ${code.team.name} in room ${new URL(code.url).searchParams.get('room')}`}
    shapeRendering="crispEdges"
  >
    <rect width={code.size} height={code.size} fill="#fff" />
    <path d={code.path} fill="#000" />
  </svg>;
}

const teamStyle = (team: Team) => ({ '--qr-team-colour': team.color }) as CSSProperties;

function xmlEscape(value: string) {
  return value.replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' }[char]!));
}

export default function TeamQRCodes({ origin, roomCode, teams }: Props) {
  const mounted = useHydrated();
  const [notice, setNotice] = useState('');
  const [enlargedTeam, setEnlargedTeam] = useState<string | null>(null);
  const dialog = useRef<HTMLDialogElement | null>(null);
  const teamFingerprint = JSON.stringify(teams);
  const codes = useMemo<TeamCode[]>(() => (JSON.parse(teamFingerprint) as Team[]).flatMap(team => {
    const url = makeTeamJoinUrl(origin, roomCode, team.id);
    if (!url) return [];
    return [{ team, url, ...makeQRShape(url) }];
  }), [origin, roomCode, teamFingerprint]);
  const enlarged = codes.find(code => code.team.id === enlargedTeam);

  useEffect(() => {
    if (enlarged && dialog.current && !dialog.current.open) dialog.current.showModal();
  }, [enlarged]);

  async function copyLink(code: TeamCode) {
    try {
      await navigator.clipboard.writeText(code.url);
      setNotice(`${code.team.name} joining link copied.`);
    } catch {
      setNotice(`Open “Joining link” on the ${code.team.name} card to select and copy its link.`);
    }
  }

  function downloadQR(code: TeamCode) {
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${code.size} ${code.size}" width="640" height="640" shape-rendering="crispEdges"><title>${xmlEscape(code.team.name)} · Bibi’s birthday · ${xmlEscape(roomCode)}</title><desc>${xmlEscape(code.url)}</desc><rect width="${code.size}" height="${code.size}" fill="#fff"/><path d="${code.path}" fill="#000"/></svg>`;
    const url = URL.createObjectURL(new Blob([svg], { type: 'image/svg+xml;charset=utf-8' }));
    const link = document.createElement('a');
    link.href = url;
    link.download = `bibi-${roomCode.toLowerCase()}-${code.team.id.replace(/[^a-zA-Z0-9_-]/g, '-')}-qr.svg`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    setNotice(`${code.team.name} QR image downloaded.`);
  }

  return <section className="team-qr-panel" aria-labelledby="team-qr-heading">
    <div className="team-qr-intro live-card">
      <div>
        <p className="live-eyebrow">One phone · one answer · one team</p>
        <h2 id="team-qr-heading">Scan to join your team</h2>
        <p className="live-muted">Each team chooses one phone. Scan your team’s QR code, join, then discuss and submit one answer together.</p>
      </div>
      <button className="live-button primary" disabled={!mounted || !codes.length} onClick={() => window.print()}>Print team cards</button>
    </div>

    {!codes.length && <p className="live-notice" role="status">Preparing your team QR codes…</p>}
    <div className="team-qr-grid">
      {codes.map(code => <article className="team-qr-card" key={code.team.id} style={teamStyle(code.team)}>
        <div className="team-qr-card-heading"><span className="team-qr-colour" aria-hidden="true" /><h3>{code.team.name}</h3></div>
        {code.team.members.length > 0 && <p className="team-qr-members">{code.team.members.join(' · ')}</p>}
        <button className="team-qr-enlarge" type="button" onClick={() => setEnlargedTeam(code.team.id)} aria-label={`Enlarge ${code.team.name} QR code`}><QRImage code={code} /><span>Tap to enlarge</span></button>
        <p className="team-qr-caption">Scan with your phone’s camera.</p>
        <div className="team-qr-room"><span>Room code</span><strong>{roomCode}</strong></div>
        <div className="team-qr-card-actions"><button className="live-button secondary" onClick={() => copyLink(code)}>Copy team link</button><button className="live-button secondary" onClick={() => downloadQR(code)}>Download QR</button></div>
        <details className="team-qr-link"><summary>Joining link</summary><input aria-label={`${code.team.name} joining link`} className="live-input" readOnly value={code.url} onFocus={event => event.target.select()} /></details>
      </article>)}
    </div>
    <p className="team-qr-notice live-small" role="status" aria-live="polite">{notice || 'Keep these cards visible while teams join. You still choose when each question starts.'}</p>

    {enlarged && <dialog ref={dialog} className="team-qr-dialog" aria-labelledby="team-qr-dialog-heading" onCancel={() => setEnlargedTeam(null)} onClose={() => setEnlargedTeam(null)}>
      <div className="team-qr-dialog-top"><span className="live-eyebrow">Bibi’s birthday</span><button className="live-button secondary" onClick={() => dialog.current?.close()}>Close</button></div>
      <div className="team-qr-card-heading" style={teamStyle(enlarged.team)}><span className="team-qr-colour" aria-hidden="true" /><h2 id="team-qr-dialog-heading">{enlarged.team.name}</h2></div>
      <QRImage code={enlarged} />
      <p className="team-qr-caption">Choose one phone for your team and scan to join.</p>
      <div className="team-qr-room"><span>Room code</span><strong>{roomCode}</strong></div>
    </dialog>}

    {mounted && createPortal(<div className="team-qr-print-root" aria-hidden="true">
      {codes.map(code => <article className="team-qr-print-card" key={code.team.id} style={teamStyle(code.team)}>
        <p className="team-qr-print-brand">Bibi’s birthday games</p>
        <div className="team-qr-card-heading"><span className="team-qr-colour" /><h2>{code.team.name}</h2></div>
        <QRImage code={code} />
        <p className="team-qr-print-instructions"><strong>One phone for your team.</strong><br />Scan, join and answer together.</p>
        <div className="team-qr-room"><span>Room code</span><strong>{roomCode}</strong></div>
        {code.team.members.length > 0 && <p className="team-qr-members">{code.team.members.join(' · ')}</p>}
      </article>)}
    </div>, document.body)}
  </section>;
}
