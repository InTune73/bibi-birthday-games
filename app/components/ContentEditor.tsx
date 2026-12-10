'use client';

import { useEffect, useId, useRef, useState } from 'react';
import type { GameConfig, Question, Song, Team } from '../../lib/game-types';
import {videoId, videoUrl} from '../../lib/song-video';

interface ContentEditorProps {
  config: GameConfig;
  onSave: (config: GameConfig) => Promise<void>;
  disabled?: boolean;
}

type EditorTab = 'questions' | 'songs' | 'teams';

const inputStyle = { fontSize: '16px', minHeight: '48px' };
const gridStyle = {
  display: 'grid',
  gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 250px), 1fr))',
  gap: '1rem',
};

function copyConfig(config: GameConfig): GameConfig {
  return structuredClone(config);
}

function tidyConfig(config: GameConfig): GameConfig {
  return {
    teams: config.teams.map(team => ({
      ...team,
      name: team.name.trim(),
      members: team.members.map(member => member.trim()).filter(Boolean),
    })),
    questions: config.questions.map(question => ({
      ...question,
      prompt: question.prompt.trim(),
      a: question.a.trim(),
      b: question.b.trim(),
    })),
    songs: config.songs.map(song => ({
      ...song,
      title: song.title.trim(),
      artist: song.artist.trim(),
      youtubeId: videoId(song.youtubeId || ''),
      prompt: song.prompt.trim(),
      answer: song.answer.trim(),
    })),
  };
}

function validationMessage(config: GameConfig): string | null {
  const unnamedTeam = config.teams.find(team => !team.name);
  if (unnamedTeam) return 'Give each team a name before saving.';
  const oversizedTeam = config.teams.find(team => team.members.length > 32);
  if (oversizedTeam) return `${oversizedTeam.name} can have up to 32 player names.`;
  const longPlayerName = config.teams.find(team => team.members.some(member => member.length > 80));
  if (longPlayerName) return `Keep each player name in ${longPlayerName.name} to 80 characters or fewer.`;
  const incompleteQuestion = config.questions.find(question => (
    !question.prompt || !question.a || !question.b
  ));
  if (incompleteQuestion) return 'Complete each question and both choices before saving. You can remove a new question you do not want to keep. Bibi’s answer can stay pending.';
  const unnamedSong = config.songs.find(song => !song.title);
  if (unnamedSong) return 'Give each song a title before saving.';
  const longSongName = config.songs.find(song => song.title.length > 200 || song.artist.length > 200);
  if (longSongName) return 'Keep song titles and artist names to 200 characters or fewer.';
  const invalidTiming = config.songs.find(song => (
    !Number.isFinite(song.start) || !Number.isFinite(song.stop) || song.start < 0 || song.stop <= song.start || song.stop > 86400
  ));
  if (invalidTiming) return `Check the audio times for ${invalidTiming.title}. The stop must be after the start and within 86,400 seconds (24 hours).`;
  return null;
}

export default function ContentEditor({ config, onSave, disabled = false }: ContentEditorProps) {
  const [draft, setDraft] = useState<GameConfig>(() => copyConfig(config));
  const [baseline, setBaseline] = useState(() => JSON.stringify(config));
  const [tab, setTab] = useState<EditorTab>('questions');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [savedMessage, setSavedMessage] = useState('');
  const [newItemId, setNewItemId] = useState<string | null>(null);
  const prefix = useId();
  const incoming = JSON.stringify(config);
  const lastIncoming = useRef(incoming);
  const dirty = JSON.stringify(draft) !== baseline;
  const busy = disabled || saving;
  const pending = draft.questions.filter(question => question.enabled !== false && question.answer === null).length;
  const savedConfig = JSON.parse(baseline) as GameConfig;
  const savedQuestionIds = new Set(savedConfig.questions.map(question => question.id));
  const savedSongIds = new Set(savedConfig.songs.map(song => song.id));

  // Room polling may replace config while the host is typing. Keep that local draft intact.
  useEffect(() => {
    if (incoming === lastIncoming.current) return;
    lastIncoming.current = incoming;
    if (!dirty) {
      setDraft(copyConfig(config));
      setBaseline(incoming);
    }
  }, [config, incoming, dirty]);

  function changeDraft(next: (current: GameConfig) => GameConfig) {
    setDraft(next);
    setError('');
    setSavedMessage('');
  }

  function changeQuestion(id: string, changes: Partial<Question>) {
    changeDraft(current => ({
      ...current,
      questions: current.questions.map(question => question.id === id ? { ...question, ...changes } : question),
    }));
  }

  function changeSong(id: string, changes: Partial<Song>) {
    changeDraft(current => ({
      ...current,
      songs: current.songs.map(song => song.id === id ? { ...song, ...changes,
        ...('start' in changes || 'stop' in changes || 'prompt' in changes || 'answer' in changes || 'youtubeId' in changes ? {timingChecked: false} : {})
      } : song),
    }));
  }

  function changeTeam(id: string, changes: Partial<Team>) {
    changeDraft(current => ({
      ...current,
      teams: current.teams.map(team => team.id === id ? { ...team, ...changes } : team),
    }));
  }

  function addQuestion() {
    const id = `q-${crypto.randomUUID()}`;
    changeDraft(current => ({
      ...current,
      questions: [...current.questions, { id, prompt: 'Would Bibi rather…', a: '', b: '', answer: null, enabled: true }],
    }));
    setNewItemId(id);
  }

  function addSong() {
    const id = `s-${crypto.randomUUID()}`;
    changeDraft(current => ({
      ...current,
      songs: [...current.songs, { id, title: '', artist: '', prompt: '', answer: '', start: 0, stop: 15, enabled: true }],
    }));
    setNewItemId(id);
  }

  function discardChanges() {
    setDraft(copyConfig(config));
    setBaseline(JSON.stringify(config));
    setNewItemId(null);
    setError('');
    setSavedMessage('Changes discarded.');
  }

  async function save() {
    const badLink = draft.songs.find(song => song.youtubeId?.trim() && !videoId(song.youtubeId));
    if (badLink) { setError('Check the YouTube link for ' + badLink.title + '.'); return; }
    const next = tidyConfig(draft);
    const problem = validationMessage(next);
    if (problem) {
      setError(problem);
      return;
    }
    setSaving(true);
    setError('');
    setSavedMessage('');
    try {
      await onSave(next);
      setDraft(next);
      setBaseline(JSON.stringify(next));
      setSavedMessage('Game content saved.');
    } catch (saveError) {
      setError(saveError instanceof Error ? saveError.message : 'Your changes could not be saved. Please try again.');
    } finally {
      setSaving(false);
    }
  }

  const tabs: { id: EditorTab; label: string; count: number }[] = [
    { id: 'questions', label: 'Bibi questions', count: draft.questions.length },
    { id: 'songs', label: 'Songs', count: draft.songs.length },
    { id: 'teams', label: 'Teams', count: draft.teams.length },
  ];

  return (
    <section className="live-card host-content-editor" aria-labelledby={`${prefix}-heading`}>
      <div className="live-actions" style={{ justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap' }}>
        <div>
          <p className="live-eyebrow">HOST SETUP</p>
          <h2 id={`${prefix}-heading`}>Game content</h2>
        </div>
        <span className="live-muted" role="status">{dirty ? 'Unsaved changes' : 'All changes saved'}</span>
      </div>
      <p className="live-notice">Played rounds keep their original questions. Reset a round to use your edits.</p>

      <div className="live-actions content-editor-tabs" role="tablist" aria-label="Content to edit" style={{ flexWrap: 'wrap', marginBottom: '1.25rem' }}>
        {tabs.map(item => (
          <button
            key={item.id}
            type="button"
            role="tab"
            id={`${prefix}-tab-${item.id}`}
            aria-selected={tab === item.id}
            aria-controls={`${prefix}-panel-${item.id}`}
            className={`live-button ${tab === item.id ? 'primary' : 'secondary'}`}
            style={{ minHeight: '48px' }}
            onClick={() => setTab(item.id)}
          >
            {item.label} ({item.count})
          </button>
        ))}
      </div>

      <div role="tabpanel" id={`${prefix}-panel-${tab}`} aria-labelledby={`${prefix}-tab-${tab}`}>
        {tab === 'questions' && (
          <>
            <p className="live-muted">
              {pending > 0 ? `${pending} ${pending === 1 ? 'question needs' : 'questions need'} Bibi’s answer. Set her choice below when you have it.` : 'Every included question has Bibi’s answer.'}
            </p>
            <div className="content-editor-list" style={{ display: 'grid', gap: '0.75rem' }}>
              {draft.questions.map((question, index) => (
                <details key={question.id} className="live-card content-editor-item" open={newItemId === question.id}>
                  <summary style={{ cursor: 'pointer', minHeight: '48px', fontWeight: 700 }}>
                    {index + 1}. {question.a && question.b ? `${question.a} / ${question.b}` : 'New Bibi question'}
                    {question.answer === null && <span className="live-muted"> · Answer pending</span>}
                    {question.enabled === false && <span className="live-muted"> · Excluded</span>}
                  </summary>
                  <fieldset disabled={busy} style={{ border: 0, padding: 0, margin: '1rem 0 0', minWidth: 0 }}>
                    <label className="live-field" htmlFor={`${prefix}-${question.id}-prompt`}>
                      Question
                      <input className="live-input" style={inputStyle} id={`${prefix}-${question.id}-prompt`} value={question.prompt} maxLength={3000} onChange={event => changeQuestion(question.id, { prompt: event.target.value })} />
                    </label>
                    <div style={gridStyle}>
                      <label className="live-field" htmlFor={`${prefix}-${question.id}-a`}>
                        Choice A
                        <textarea className="live-textarea" style={inputStyle} id={`${prefix}-${question.id}-a`} rows={2} value={question.a} maxLength={3000} onChange={event => changeQuestion(question.id, { a: event.target.value })} />
                      </label>
                      <label className="live-field" htmlFor={`${prefix}-${question.id}-b`}>
                        Choice B
                        <textarea className="live-textarea" style={inputStyle} id={`${prefix}-${question.id}-b`} rows={2} value={question.b} maxLength={3000} onChange={event => changeQuestion(question.id, { b: event.target.value })} />
                      </label>
                    </div>
                    <label className="live-field" htmlFor={`${prefix}-${question.id}-answer`}>
                      Bibi’s answer
                      <select className="live-input" style={inputStyle} id={`${prefix}-${question.id}-answer`} value={question.answer ?? ''} onChange={event => changeQuestion(question.id, { answer: event.target.value === '' ? null : event.target.value as 'a' | 'b' })}>
                        <option value="">Pending confirmation</option>
                        <option value="a">A — {question.a || 'Choice A'}</option>
                        <option value="b">B — {question.b || 'Choice B'}</option>
                      </select>
                    </label>
                    {question.note && <p className="live-muted">{question.note}</p>}
                    <label className="live-field" style={{ display: 'flex', alignItems: 'center', gap: '0.75rem', minHeight: '48px' }}>
                      <input type="checkbox" checked={question.enabled !== false} onChange={event => changeQuestion(question.id, { enabled: event.target.checked })} style={{ width: '20px', height: '20px' }} />
                      Include this question
                    </label>
                    {!savedQuestionIds.has(question.id) && <button className="live-button danger" type="button" style={{ minHeight: '48px' }} onClick={() => changeDraft(current => ({ ...current, questions: current.questions.filter(item => item.id !== question.id) }))}>Remove new question</button>}
                  </fieldset>
                </details>
              ))}
            </div>
            <button className="live-button secondary" style={{ minHeight: '48px', marginTop: '1rem' }} type="button" disabled={busy || draft.questions.length >= 100} onClick={addQuestion}>Add a question</button>
          </>
        )}

        {tab === 'songs' && (
          <>
            <p className="live-muted">Give teams a short lead-in and keep the rest of the phrase for the reveal. You decide how close an answer needs to be. Preview the cutoff in Sound check.</p>
            <div className="content-editor-list" style={{ display: 'grid', gap: '0.75rem' }}>
              {draft.songs.map((song, index) => (
                <details key={song.id} className="live-card content-editor-item" open={newItemId === song.id}>
                  <summary style={{ cursor: 'pointer', minHeight: '48px', fontWeight: 700 }}>
                    {index + 1}. {song.title || 'New song'}
                    {song.artist && <span className="live-muted"> · {song.artist}</span>}
                    {song.enabled === false && <span className="live-muted"> · Excluded</span>}
                  </summary>
                  <fieldset disabled={busy} style={{ border: 0, padding: 0, margin: '1rem 0 0', minWidth: 0 }}>
                    <div style={gridStyle}>
                      <label className="live-field" htmlFor={`${prefix}-${song.id}-title`}>
                        Song title
                        <input className="live-input" style={inputStyle} id={`${prefix}-${song.id}-title`} value={song.title} maxLength={200} onChange={event => changeSong(song.id, { title: event.target.value })} />
                      </label>
                      <label className="live-field" htmlFor={`${prefix}-${song.id}-artist`}>
                        Artist
                        <input className="live-input" style={inputStyle} id={`${prefix}-${song.id}-artist`} value={song.artist} maxLength={200} onChange={event => changeSong(song.id, { artist: event.target.value })} />
                      </label>
                    </div>
                    <label className="live-field">YouTube link or video ID
                      <input className="live-input" style={inputStyle} placeholder="Paste a YouTube link" value={song.youtubeId || ''} onChange={event => changeSong(song.id, {youtubeId:event.target.value, playback: event.target.value.trim() ? 'youtube' : 'file'})}/>
                      {song.youtubeId && videoId(song.youtubeId) && <small>{videoUrl(videoId(song.youtubeId))}</small>}
                    </label>
                    <label className="live-field" htmlFor={`${prefix}-${song.id}-prompt`}>
                      Lead-in shown to teams
                      <textarea className="live-textarea" style={inputStyle} id={`${prefix}-${song.id}-prompt`} rows={2} value={song.prompt} maxLength={3000} onChange={event => changeSong(song.id, { prompt: event.target.value })} />
                    </label>
                    <label className="live-field" htmlFor={`${prefix}-${song.id}-answer`}>
                      Missing phrase for judging and reveal
                      <textarea className="live-textarea" style={inputStyle} id={`${prefix}-${song.id}-answer`} rows={2} value={song.answer} maxLength={3000} onChange={event => changeSong(song.id, { answer: event.target.value })} />
                    </label>
                    <div style={gridStyle}>
                      <label className="live-field" htmlFor={`${prefix}-${song.id}-start`}>
                        Audio starts at (seconds)
                        <input className="live-input" style={inputStyle} id={`${prefix}-${song.id}-start`} type="number" min="0" max="86400" step="any" value={song.start} onChange={event => changeSong(song.id, { start: Number(event.target.value) })} />
                      </label>
                      <label className="live-field" htmlFor={`${prefix}-${song.id}-stop`}>
                        Audio stops at (seconds)
                        <input className="live-input" style={inputStyle} id={`${prefix}-${song.id}-stop`} type="number" min="0" max="86400" step="any" value={song.stop} onChange={event => changeSong(song.id, { stop: Number(event.target.value) })} />
                      </label>
                    </div>
                    {song.note && <p className="live-muted">{song.note}</p>}
                    <label className="live-field" style={{ display: 'flex', alignItems: 'center', gap: '0.75rem', minHeight: '48px' }}>
                      <input type="checkbox" checked={song.enabled !== false} onChange={event => changeSong(song.id, { enabled: event.target.checked })} style={{ width: '20px', height: '20px' }} />
                      Include this song
                    </label>
                    {!savedSongIds.has(song.id) && <button className="live-button danger" type="button" style={{ minHeight: '48px' }} onClick={() => changeDraft(current => ({ ...current, songs: current.songs.filter(item => item.id !== song.id) }))}>Remove new song</button>}
                  </fieldset>
                </details>
              ))}
            </div>
            <button className="live-button secondary" style={{ minHeight: '48px', marginTop: '1rem' }} type="button" disabled={busy || draft.songs.length >= 100} onClick={addSong}>Add a song</button>
          </>
        )}

        {tab === 'teams' && (
          <>
            <p className="live-muted">Put each player on a separate line. Team scores stay with their colour when you edit names or players.</p>
            <div style={gridStyle}>
              {draft.teams.map(team => (
                <fieldset key={team.id} disabled={busy} className="live-card content-editor-team" style={{ minWidth: 0, borderTop: `4px solid ${team.color}` }}>
                  <legend style={{ fontWeight: 700 }}>{team.id.charAt(0).toUpperCase() + team.id.slice(1)} team</legend>
                  <label className="live-field" htmlFor={`${prefix}-${team.id}-name`}>
                    Team name
                    <input className="live-input" style={inputStyle} id={`${prefix}-${team.id}-name`} value={team.name} maxLength={60} onChange={event => changeTeam(team.id, { name: event.target.value })} />
                  </label>
                  <label className="live-field" htmlFor={`${prefix}-${team.id}-members`}>
                    Players
                    <textarea className="live-textarea" style={inputStyle} id={`${prefix}-${team.id}-members`} rows={6} value={team.members.join('\n')} onChange={event => changeTeam(team.id, { members: event.target.value.split('\n') })} />
                  </label>
                  <p className="live-muted">{team.members.filter(member => member.trim()).length} players</p>
                </fieldset>
              ))}
            </div>
          </>
        )}
      </div>

      {error && <p className="live-notice content-editor-error" role="alert" style={{ color: '#a8243c' }}>{error}</p>}
      {savedMessage && <p className="live-muted" role="status">{savedMessage}</p>}
      <div className="live-actions content-editor-save" style={{ marginTop: '1.5rem', flexWrap: 'wrap' }}>
        <button className="live-button primary" style={{ minHeight: '48px' }} type="button" disabled={busy || !dirty} onClick={save}>{saving ? 'Saving…' : 'Save changes'}</button>
        <button className="live-button secondary" style={{ minHeight: '48px' }} type="button" disabled={busy || !dirty} onClick={discardChanges}>Discard changes</button>
      </div>
    </section>
  );
}
