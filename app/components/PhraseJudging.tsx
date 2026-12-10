'use client';

import type { HostRound, Team } from '../../lib/game-types';
import { Check, LockKeyhole } from 'lucide-react';

type Props = {
  round: HostRound;
  teams: Team[];
  disabled: boolean;
  onJudge: (team: string, points: 0 | 1) => void;
  onReveal: () => void;
};

export default function PhraseJudging({round, teams, disabled, onJudge, onReveal}: Props) {
  const canJudge = round.phase === 'locked' || round.phase === 'revealed';
  const judged = teams.filter(team=>Object.hasOwn(round.awards,team.id)).length;
  return <section className="live-card phrase-judging" id="phrase-judging" aria-labelledby="phrase-title">
    <div className="live-section-heading">
      <h2 id="phrase-title">Judge the phrases</h2>
      <span className="live-pill" role="status">{canJudge ? judged + ' of ' + teams.length + ' judged' : round.answers.length + ' of ' + teams.length + ' answered'}</span>
    </div>
    {canJudge ? <>
      <div className="phrase-key">
        <span>{round.phase === 'locked' && <LockKeyhole size={16} aria-hidden="true"/>}{round.phase === 'locked' ? 'Host reference · hidden from teams' : 'Revealed phrase'}</span>
        <p>{round.prompt}{' '}<strong>{round.answer}</strong></p>
      </div>
      <p className="live-muted">You decide what counts. Choose a result for each team, or change your call by tapping the other option.</p>
    </> : <p className="live-muted">Each team’s phrase will appear here. Lock answers to award points.</p>}
    <div className="live-judging-list">
      {teams.map(team => {
        const response = round.answers.find(item => item.teamId === team.id);
        const decided = Object.hasOwn(round.awards, team.id);
        const points = round.awards[team.id];
        return <section className="live-judging-team phrase-card" key={team.id} aria-label={team.name}>
          <div className="phrase-top">
            <span className="live-team-name"><span className="live-team-dot" style={{background:team.color}}/>{team.name}</span>
            {decided && <span className="phrase-result">{points === 1 ? '1 point' : points === 0 ? 'No point' : points + ' points'}</span>}
          </div>
          <p className={response ? 'phrase-entry' : 'phrase-entry live-muted'}>{response?.value || (canJudge ? 'No answer submitted' : 'Waiting for an answer…')}</p>
          {canJudge && <div className="phrase-actions" role="group" aria-label={'Score for ' + team.name}>
            <button className="live-button" aria-pressed={points===0} disabled={disabled || points===0} onClick={()=>onJudge(team.id,0)}>{points===0 && <Check size={17} aria-hidden="true"/>}No point</button>
            <button className="live-button" aria-pressed={points===1} disabled={disabled || points===1} onClick={()=>onJudge(team.id,1)}>{points===1 && <Check size={17} aria-hidden="true"/>}{points===1 ? 'Awarded' : 'Give 1 point'}</button>
          </div>}
        </section>;
      })}
    </div>
    {round.phase==='locked' && <button className="live-button primary full phrase-reveal" disabled={disabled} onClick={onReveal}>Reveal phrase to everyone</button>}
    {canJudge && <p className="live-small">Your choices save immediately. Revealing the phrase leaves the scores as you set them.</p>}
  </section>;
}
