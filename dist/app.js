import { initialTeams, initialQuestions, initialSongs } from './content.js';

const STORAGE_KEY = 'bibi-birthday-games-v1';
const app = document.querySelector('#app');
const modalRoot = document.querySelector('#modal-root');
const toastElement = document.querySelector('#toast');
let toastTimeout;
let currentScreen = 'home';
let setupTab = 'questions';
let confirmationAction = null;
let previousFocus = null;
let audioPlayer = null;
let audioObjectUrl = null;
let audioRequestId = 0;
let audioCutoffTimeout = null;
let databasePromise;
const temporaryAudio = new Map();
const timer = { duration: 30, remaining: 30, deadline: 0, interval: null, running: false, key: '' };

function escapeHtml(value = '') {
  return String(value).replace(/[&<>"']/g, character => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[character]));
}
function mergeContent(defaults, saved = []) {
  const savedItems = new Map(saved.map(item => [item.id, item]));
  return defaults.map(item => savedItems.get(item.id)?.edited ? savedItems.get(item.id) : { ...item })
    .concat(saved.filter(item => item.custom && !defaults.some(original => original.id === item.id)));
}
function loadState() {
  let saved = {};
  try { saved = JSON.parse(localStorage.getItem(STORAGE_KEY) || '{}'); } catch { /* A fresh session also works without storage. */ }
  return {
    teams: initialTeams.map(team => ({ ...team, ...(saved.teams?.find(item => item.id === team.id) || {}), color: team.color, id: team.id })),
    questions: mergeContent(initialQuestions, saved.questions),
    songs: mergeContent(initialSongs, saved.songs),
    qRounds: saved.qRounds || {}, sRounds: saved.sRounds || {},
    current: saved.current || { quiz: null, song: null },
    duration: { quiz: 30, song: 45, ...saved.duration }
  };
}
const state = loadState();
function save() {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
    document.querySelector('#save-status').textContent = 'Made for Bibi · Saved on this browser';
  } catch {
    document.querySelector('#save-status').textContent = 'Browser storage is unavailable. Keep this page open to keep your game.';
  }
}
function toast(message) {
  clearTimeout(toastTimeout);
  toastElement.textContent = message;
  toastElement.hidden = false;
  toastTimeout = setTimeout(() => { toastElement.hidden = true; }, 4500);
}
function readyQuestions() {
  return state.questions.filter(question => question.enabled !== false && question.prompt?.trim() && question.a?.trim() && question.b?.trim() && ['a', 'b'].includes(question.answer));
}
function readySongs() {
  return state.songs.filter(song => song.enabled !== false && song.title?.trim() && song.answer?.trim() && (song.prompt?.trim() || song.audioName));
}
function scores() {
  return state.teams.map(team => {
    const quiz = Object.values(state.qRounds).reduce((total, round) => total + Number(round.revealed && round.answer && round.guesses?.[team.id] === round.answer), 0);
    const song = Object.values(state.sRounds).reduce((total, round) => total + Number(round.revealed && round.correct?.includes(team.id)), 0);
    return { ...team, quiz, song, total: quiz + song };
  });
}
function teamLabel(team) {
  return `<span class="team-label" style="--team:${team.color}"><span class="team-dot" aria-hidden="true"></span>${escapeHtml(team.name)}</span>`;
}
function scoreStrip() {
  return `<section class="score-strip" aria-label="Team scores">${scores().map(team => `<div class="score-chip" style="--team:${team.color}">${teamLabel(team)}<strong class="score-number">${team.total}</strong><span class="score-meta">${team.members.length} players · points</span></div>`).join('')}</section>`;
}
function button(label, action, className = 'primary', attributes = '') {
  return `<button type="button" class="button ${className}" data-action="${action}" ${attributes}>${label}</button>`;
}
function field(label, name, value, type = 'text', extra = '') {
  const id = `field-${name}-${Math.random().toString(36).slice(2, 8)}`;
  return `<div class="field"><label for="${id}">${label}</label>${type === 'textarea' ? `<textarea id="${id}" name="${name}" ${extra}>${escapeHtml(value)}</textarea>` : `<input id="${id}" name="${name}" type="${type}" value="${escapeHtml(value)}" ${extra}>`}</div>`;
}
function confirmation(title, message, label, action, danger = false) {
  stopAudio();
  pauseTimer();
  previousFocus = document.activeElement;
  confirmationAction = action;
  modalRoot.innerHTML = `<div class="modal-overlay"><section class="modal" role="dialog" aria-modal="true" aria-labelledby="dialog-title"><header class="modal-header"><h2 id="dialog-title">${escapeHtml(title)}</h2>${button('×', 'close-modal', 'ghost small', 'aria-label="Close dialog"')}</header><div class="modal-content"><p>${escapeHtml(message)}</p></div><footer class="modal-actions">${button('Cancel', 'close-modal', 'ghost')}${button(escapeHtml(label), 'confirm-modal', danger ? 'danger' : 'primary')}</footer></section></div>`;
  modalRoot.querySelector('[data-action="close-modal"]').focus();
}
function closeModal() {
  modalRoot.innerHTML = '';
  confirmationAction = null;
  if (previousFocus?.isConnected) previousFocus.focus();
}
function openSetup(tab = setupTab) {
  confirmation('Open host setup?', 'The next screen contains Bibi’s choices and the lyric answers. Open it when the players have looked away from the screen.', 'Open host setup', () => { setupTab = tab; navigate('setup'); });
}
function navigate(screen) {
  pauseTimer();
  stopAudio();
  currentScreen = screen;
  render();
  window.scrollTo({ top: 0, behavior: 'instant' });
}
function render() {
  document.querySelectorAll('[data-nav]').forEach(item => {
    const active = item.dataset.nav === currentScreen || (item.dataset.nav === 'home' && ['quiz', 'song'].includes(currentScreen));
    item.classList.toggle('active', active);
    item.setAttribute('aria-current', active ? 'page' : 'false');
  });
  if (currentScreen === 'home') renderHome();
  if (currentScreen === 'teams') renderTeams();
  if (currentScreen === 'scores') renderScores();
  if (currentScreen === 'setup') renderSetup();
  if (currentScreen === 'quiz') renderQuiz();
  if (currentScreen === 'song') renderSong();
  updateTimerDisplay();
}
function renderHome() {
  const questions = readyQuestions();
  const songs = readySongs();
  const playedQuestions = questions.filter(question => state.qRounds[question.id]?.revealed).length;
  const playedSongs = songs.filter(song => state.sRounds[song.id]?.done).length;
  app.innerHTML = `<section class="hero"><div class="hero-copy"><p class="eyebrow">For the birthday girl</p><h1>It's Bibi's night.</h1><p>Gather your teams, pick a game and let the friendly competition begin.</p></div><div class="hero-art" aria-hidden="true"><div class="orbit"></div><div class="record"><div class="record-label">b.</div></div><span class="star">✦</span><span class="star">✦</span></div></section>${scoreStrip()}<div class="games-grid"><article class="game-card rather-card"><div class="game-icon" aria-hidden="true">A / B</div><p class="game-category">How well do you know her?</p><h2 class="game-title">What Would<br>Bibi Rather?</h2><p class="game-description">Two choices. One Bibi. Lock in your team's prediction, then reveal what she picked.</p><div class="game-footer">${questions.length ? button(playedQuestions ? 'Resume game' : 'Play game', 'start-quiz') : button('Add Bibi’s answers', 'setup-questions')}<span class="status-note">${questions.length} questions ready · ${playedQuestions} played</span></div>${state.questions.length > questions.length ? `<p class="status-note" style="margin:16px 0 0">${state.questions.length - questions.length} questions await confirmation in Host setup.</p>` : ''}</article><article class="game-card song-card"><div class="game-icon" aria-hidden="true">♫</div><p class="game-category">You know this one…</p><h2 class="game-title">Complete<br>the Song</h2><p class="game-description">Read the lyric or listen to your clip. Write the next words before the answer reveal.</p><div class="game-footer">${songs.length ? button(playedSongs ? 'Resume game' : 'Play game', 'start-song') : button('Set up songs', 'setup-songs')}<span class="status-note">${songs.length} songs ready · ${playedSongs} played</span></div>${songs.length < state.songs.length ? `<p class="status-note" style="margin:16px 0 0">${state.songs.length - songs.length} songs need a prompt and answer.</p>` : ''}</article></div><section class="how-to"><h3>One screen. Everyone plays.</h3><ol class="rules-list"><li>Each team writes its answers on paper before the host records or checks them.</li><li>Each correct answer earns one point. The two games share a scoreboard.</li><li>Bibi keeps her choices secret while her teammates make their predictions.</li></ol></section>`;
}
function renderTeams() {
  app.innerHTML = `<p class="eyebrow">The birthday line-up</p><h1 class="page-title">Meet the teams</h1><p class="muted">Edit names and players here. Ahmed is included as a player; remove his name if he is hosting.</p><form id="teams-form"><div class="teams-grid">${state.teams.map(team => `<section class="team-editor" style="--team:${team.color}"><h2 class="section-title">${teamLabel(team)}</h2>${field('Team name', `name-${team.id}`, team.name, 'text', 'required maxlength="40"')}${field('Players · one name per line', `members-${team.id}`, team.members.join('\n'), 'textarea', 'rows="6" maxlength="500"')}</section>`).join('')}</div><div class="setup-toolbar"><span class="muted">Teams stay the same across both games.</span><button class="button primary" type="submit">Save teams</button></div></form>`;
}
function renderScores() {
  const ranking = scores().sort((first, second) => second.total - first.total);
  app.innerHTML = `<p class="eyebrow">Every point counts</p><h1 class="page-title">The scoreboard</h1><p class="muted">One point per correct answer across both games.</p><div class="leaderboard">${ranking.map((team, index) => `<div class="leaderboard-row" style="--team:${team.color}"><span class="rank-number">${index && ranking[index - 1].total === team.total ? ranking.findIndex(item => item.total === team.total) + 1 : index + 1}</span><div class="leader-team"><strong>${teamLabel(team)}</strong><p>${escapeHtml(team.members.join(' · '))}</p><div class="leader-breakdown">Bibi ${team.quiz} · Songs ${team.song}</div></div><strong class="leader-score">${team.total}</strong></div>`).join('')}</div><div class="button-row" style="justify-content:center">${button('Celebrate the winners', 'celebrate', 'primary', ranking[0].total ? '' : 'disabled')}${button('Back to games', 'home', 'secondary')}${button('Reset scores', 'reset-scores', 'ghost')}</div>`;
}
function quizRound(id) {
  state.qRounds[id] ||= { guesses: {}, locked: false, revealed: false, answer: null };
  return state.qRounds[id];
}
function songRound(id) {
  state.sRounds[id] ||= { correct: [], revealed: false, done: false };
  return state.sRounds[id];
}
function startGame(game) {
  const items = game === 'quiz' ? readyQuestions() : readySongs();
  if (!items.length) { openSetup(game === 'quiz' ? 'questions' : 'songs'); return; }
  const currentId = state.current[game];
  const last = items.find(item => item.id === currentId);
  const nextUnplayed = items.find(item => !(game === 'quiz' ? state.qRounds[item.id]?.revealed : state.sRounds[item.id]?.done));
  state.current[game] = (last || nextUnplayed || items[0]).id;
  resetTimer(game, state.current[game]);
  save();
  navigate(game);
}
function currentItem(game) {
  const items = game === 'quiz' ? readyQuestions() : readySongs();
  if (!items.length) return null;
  const found = items.find(item => item.id === state.current[game]);
  if (found) return found;
  state.current[game] = items[0].id;
  return items[0];
}
function roundHeader(game, index, count) {
  return `<div class="round-top"><div><p class="eyebrow">${game === 'quiz' ? 'Make your predictions' : 'Find the next words'}</p><h1 class="page-title">${game === 'quiz' ? 'What Would Bibi Rather?' : 'Complete the Song'}</h1></div>${button('Back to games', 'home', 'ghost')}</div><div class="round-progress">${game === 'quiz' ? 'Question' : 'Song'} ${index + 1} of ${count} · 1 point per team</div><div class="progress-track"><span style="width:${((index + 1) / count) * 100}%"></span></div>`;
}
function timerHtml() {
  return `<section class="timer${timer.remaining === 0 ? ' expired' : ''}" aria-label="Round timer"><div class="timer-ring"><span class="timer-value" id="timer-value">${Math.ceil(timer.remaining)}</span><span class="timer-label" id="timer-label">seconds</span></div><div class="timer-controls">${button(timer.running ? 'Pause' : 'Start', 'timer-toggle', 'primary small', 'id="timer-toggle"')}${button('Reset', 'timer-reset', 'ghost small')}<label class="sr-only" for="timer-duration">Seconds per round</label><select id="timer-duration" aria-label="Seconds per round" class="text-input">${[15, 30, 45, 60, 90].map(value => `<option value="${value}" ${value === timer.duration ? 'selected' : ''}>${value} seconds</option>`).join('')}</select></div></section>`;
}
function navigationFooter(game, index, count, round) {
  return `<div class="round-footer">${button('Previous', 'previous', 'ghost', index === 0 ? 'disabled' : '')}${button('Skip for now', 'skip', 'ghost')}${button(index === count - 1 ? 'View scores' : 'Next round', 'next', 'primary', (game === 'quiz' ? round.revealed : round.done) ? '' : 'disabled')}</div>`;
}
function renderQuiz() {
  const question = currentItem('quiz');
  if (!question) { currentScreen = 'home'; renderHome(); return; }
  const questions = readyQuestions();
  const index = questions.findIndex(item => item.id === question.id);
  const round = quizRound(question.id);
  const allPicked = state.teams.every(team => ['a', 'b'].includes(round.guesses[team.id]));
  app.innerHTML = `<section class="round-shell">${roundHeader('quiz', index, questions.length)}<div class="round-layout"><div class="round-main"><section class="question-card"><p class="eyebrow">What does her heart say?</p><h2 class="question-text">${escapeHtml(question.prompt)}</h2><div class="choice-grid"><div class="choice-card ${round.revealed && round.answer === 'a' ? 'correct' : ''}"><span data-letter="a">A</span>${escapeHtml(question.a)}</div><div class="choice-card ${round.revealed && round.answer === 'b' ? 'correct' : ''}"><span data-letter="b">B</span>${escapeHtml(question.b)}</div></div>${round.revealed ? `<div class="reveal-panel"><p class="eyebrow">Bibi would rather…</p><p class="answer-big">${escapeHtml(question[round.answer])}</p><p class="answer-song">Matching teams earned one point.</p></div>` : `<div class="button-row" style="margin-top:26px">${round.locked ? button('Reveal Bibi’s answer', 'reveal-quiz') : button('Lock team answers', 'lock-quiz', 'primary', allPicked ? '' : 'disabled')}</div>`}</section><div class="how-to"><p class="muted" style="margin:0">Teams write A or B first. The host records every prediction, locks them, then reveals Bibi’s choice.</p></div>${navigationFooter('quiz', index, questions.length, round)}</div><aside class="round-sidebar">${timerHtml()}<section class="team-picks"><h3>Team predictions</h3><p>${round.revealed ? 'Points are saved automatically.' : round.locked ? 'All predictions are locked.' : 'Record everyone’s written answer.'}</p>${state.teams.map(team => `<div class="team-pick" style="--team:${team.color}">${teamLabel(team)}${round.revealed ? `<strong>${round.guesses[team.id]?.toUpperCase() || '—'} · ${round.guesses[team.id] === round.answer ? '+1' : '0'}</strong>` : round.guesses[team.id] ? `<div class="button-row"><span class="pill">Ready</span>${round.locked ? '' : button('Change', 'change-guess', 'ghost small', `data-team="${team.id}" aria-label="Change ${escapeHtml(team.name)} prediction"`)}</div>` : `<div class="pick-buttons"><button data-action="guess" data-team="${team.id}" data-choice="a" aria-label="${escapeHtml(team.name)} chooses A">A</button><button data-action="guess" data-team="${team.id}" data-choice="b" aria-label="${escapeHtml(team.name)} chooses B">B</button></div>`}</div>`).join('')}${round.locked || round.revealed ? button('Correct predictions', 'unlock-quiz', 'ghost small') : ''}</section></aside></div>${scoreStrip()}</section>`;
}
function renderSong() {
  const song = currentItem('song');
  if (!song) { currentScreen = 'home'; renderHome(); return; }
  const songs = readySongs();
  const index = songs.findIndex(item => item.id === song.id);
  const round = songRound(song.id);
  app.innerHTML = `<section class="round-shell">${roundHeader('song', index, songs.length)}<div class="round-layout"><div class="round-main"><section class="question-card"><p class="eyebrow">Complete the lyric</p><div class="song-prompt"><h2 class="lyric-line">${escapeHtml(song.prompt || 'Listen closely. What comes next?')}</h2><span class="blank-line" aria-label="Missing words">______</span></div>${song.audioName ? `<div class="audio-player"><div class="button-row">${button('Play clip', 'play-clip', 'secondary')}${button('Stop audio', 'stop-audio', 'ghost')}</div><p class="status-note" style="text-align:center;margin-top:12px">The clip stops at the saved point, then the timer starts.</p></div>` : ''}${round.revealed ? `<div class="reveal-panel"><p class="eyebrow">The next words</p><p class="answer-big">${escapeHtml(song.answer)}</p><p class="answer-song">${escapeHtml(song.title)}${song.artist ? ` · ${escapeHtml(song.artist)}` : ''}</p></div>` : `<div class="button-row" style="margin-top:22px">${button('Reveal the lyric', 'reveal-song')}</div>`}</section><div class="how-to"><p class="muted" style="margin:0">Every team writes the missing words. Reveal the lyric, mark the teams that got it right, then save the round.</p></div>${navigationFooter('song', index, songs.length, round)}</div><aside class="round-sidebar">${timerHtml()}<section class="score-awards"><h3>Award the points</h3><p>${round.revealed ? 'Select each team with a correct answer.' : 'Answer buttons unlock after the reveal.'}</p>${state.teams.map(team => `<div class="award-row" style="--team:${team.color}">${teamLabel(team)}<button type="button" class="correct-toggle ${round.correct.includes(team.id) ? 'active' : ''}" data-action="song-correct" data-team="${team.id}" aria-pressed="${round.correct.includes(team.id)}" aria-label="Mark ${escapeHtml(team.name)} correct" ${round.revealed ? '' : 'disabled'}>${round.correct.includes(team.id) ? '✓ +1' : 'Correct'}</button></div>`).join('')}${button(round.done ? 'Round saved' : 'Save round', 'save-song-round', 'primary', round.revealed ? '' : 'disabled')}</section></aside></div>${scoreStrip()}</section>`;
}
function moveRound(direction) {
  const game = currentScreen;
  const items = game === 'quiz' ? readyQuestions() : readySongs();
  const index = items.findIndex(item => item.id === state.current[game]);
  const next = index + direction;
  if (next >= items.length) { navigate('scores'); return; }
  if (next < 0) return;
  stopAudio();
  state.current[game] = items[next].id;
  resetTimer(game, items[next].id);
  save(); render();
  window.scrollTo({ top: 0, behavior: 'instant' });
}
function resetTimer(game = currentScreen, id = state.current[game]) {
  pauseTimer();
  timer.duration = state.duration[game] || 30;
  timer.remaining = timer.duration;
  timer.key = `${game}:${id}`;
  updateTimerDisplay();
}
function pauseTimer() {
  if (timer.running) timer.remaining = Math.max(0, (timer.deadline - Date.now()) / 1000);
  clearInterval(timer.interval);
  timer.interval = null;
  timer.running = false;
  updateTimerDisplay();
}
function startTimer() {
  if (timer.running) return;
  if (timer.remaining <= 0) timer.remaining = timer.duration;
  timer.running = true;
  timer.deadline = Date.now() + timer.remaining * 1000;
  timer.interval = setInterval(() => {
    timer.remaining = Math.max(0, (timer.deadline - Date.now()) / 1000);
    if (timer.remaining === 0) {
      pauseTimer();
      toast('Time’s up! Lock in those answers.');
    }
    updateTimerDisplay();
  }, 150);
  updateTimerDisplay();
}
function updateTimerDisplay() {
  const value = document.querySelector('#timer-value');
  if (!value) return;
  value.textContent = Math.ceil(timer.remaining);
  document.querySelector('#timer-label').textContent = timer.remaining === 0 ? 'time’s up' : 'seconds';
  document.querySelector('#timer-toggle').textContent = timer.running ? 'Pause' : timer.remaining === 0 ? 'Restart' : 'Start';
  value.closest('.timer').classList.toggle('expired', timer.remaining === 0);
}
function renderSetup() {
  const questions = readyQuestions().length;
  const songs = readySongs().length;
  app.innerHTML = `<p class="eyebrow">Prepare the party</p><h1 class="page-title">Host setup</h1><div class="notice warning">Answer keys are visible here. Open this screen before sharing your display with the players.</div><div class="editor-tabs"><button data-action="setup-tab" data-tab="questions" class="${setupTab === 'questions' ? 'active' : ''}">Bibi’s questions · ${questions} ready</button><button data-action="setup-tab" data-tab="songs" class="${setupTab === 'songs' ? 'active' : ''}">Songs · ${songs} ready</button></div><div class="setup-toolbar"><p class="muted">${setupTab === 'questions' ? 'Confirm Bibi’s choices. Questions without an answer are skipped during play.' : 'Choose a lyric prompt and its continuation. You can also attach your own audio clip.'}</p>${button(setupTab === 'questions' ? 'Add question' : 'Add song', 'add-item', 'secondary')}</div><div class="editor-list">${setupTab === 'questions' ? state.questions.map(questionEditor).join('') : state.songs.map(songEditor).join('')}</div><div class="button-row" style="margin-top:24px">${button('Back to games', 'home', 'secondary')}</div>`;
}
function questionEditor(question, index) {
  return `<details class="editor-card" id="editor-${escapeHtml(question.id)}"><summary>${index + 1}. ${escapeHtml(question.a || 'New question')} / ${escapeHtml(question.b || 'Second choice')}${['a', 'b'].includes(question.answer) ? '' : '<span class="review-tag">Confirm answer</span>'}</summary><form class="editor-fields" data-form="question" data-id="${escapeHtml(question.id)}"><div class="full-width">${field('Question', 'prompt', question.prompt, 'text', 'required maxlength="250"')}</div>${field('Option A', 'a', question.a, 'text', 'required maxlength="200"')}${field('Option B', 'b', question.b, 'text', 'required maxlength="200"')}<div class="field"><label for="answer-${question.id}">Bibi’s answer</label><select id="answer-${question.id}" name="answer"><option value="">Awaiting confirmation</option><option value="a" ${question.answer === 'a' ? 'selected' : ''}>A · ${escapeHtml(question.a)}</option><option value="b" ${question.answer === 'b' ? 'selected' : ''}>B · ${escapeHtml(question.b)}</option></select></div><div class="field"><label><input name="enabled" type="checkbox" ${question.enabled !== false ? 'checked' : ''}> Include this question</label></div>${question.note ? `<p class="notice full-width">${escapeHtml(question.note)}</p>` : ''}<div class="button-row"><button class="button primary" type="submit">Save question</button></div></form></details>`;
}
function songEditor(song, index) {
  const ready = readySongs().some(item => item.id === song.id);
  return `<details class="editor-card" id="editor-${escapeHtml(song.id)}"><summary>${index + 1}. ${escapeHtml(song.title || 'New song')}${ready ? '' : '<span class="review-tag">Needs setup</span>'}</summary><form class="editor-fields" data-form="song" data-id="${escapeHtml(song.id)}">${field('Song title', 'title', song.title, 'text', 'required maxlength="150"')}${field('Artist', 'artist', song.artist, 'text', 'maxlength="150"')}${field('Lyric before the gap', 'prompt', song.prompt, 'textarea', 'maxlength="3000"')}${field('Correct continuation', 'answer', song.answer, 'textarea', 'maxlength="3000"')}${field('Clip starts at · seconds', 'start', song.start ?? 0, 'number', 'min="0" step="0.1" required')}${field('Clip stops at · seconds', 'stop', song.stop ?? 15, 'number', 'min="0.1" step="0.1" required')}<div class="field full-width"><label for="audio-${song.id}">Optional audio file</label><input id="audio-${song.id}" name="audio" type="file" accept="audio/*"><small>${song.audioName ? `Saved clip · ${escapeHtml(song.audioName)}. ` : ''}Audio is stored on this browser. Use the same device on game night.</small></div><div class="field"><label><input name="enabled" type="checkbox" ${song.enabled !== false ? 'checked' : ''}> Include this song</label></div>${song.note ? `<p class="notice full-width">${escapeHtml(song.note)}</p>` : ''}<div class="button-row"><button class="button primary" type="submit">Save song</button>${song.audioName ? button('Preview clip', 'preview-audio', 'secondary', `data-id="${escapeHtml(song.id)}"`) + button('Remove audio', 'remove-audio', 'ghost', `data-id="${escapeHtml(song.id)}"`) : ''}</div></form></details>`;
}
function focusEditor(id) {
  const editor = document.getElementById(`editor-${id}`);
  if (editor) { editor.open = true; editor.scrollIntoView({ block: 'start', behavior: 'smooth' }); }
}
function openAudioDatabase() {
  databasePromise ||= new Promise((resolve, reject) => {
    if (!window.indexedDB) { reject(new Error('Audio storage is unavailable')); return; }
    const request = indexedDB.open('bibi-birthday-audio', 1);
    request.onupgradeneeded = () => request.result.createObjectStore('clips');
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
  return databasePromise;
}
async function audioStorage(method, id, file) {
  const database = await openAudioDatabase();
  return new Promise((resolve, reject) => {
    const transaction = database.transaction('clips', method === 'get' ? 'readonly' : 'readwrite');
    const store = transaction.objectStore('clips');
    const request = method === 'put' ? store.put(file, id) : method === 'delete' ? store.delete(id) : store.get(id);
    transaction.oncomplete = () => resolve(request.result);
    transaction.onerror = () => reject(transaction.error);
    transaction.onabort = () => reject(transaction.error);
  });
}
function stopAudio() {
  audioRequestId += 1;
  clearTimeout(audioCutoffTimeout);
  audioCutoffTimeout = null;
  if (audioPlayer) { audioPlayer.pause(); audioPlayer.removeAttribute('src'); audioPlayer.load(); audioPlayer = null; }
  if (audioObjectUrl) { URL.revokeObjectURL(audioObjectUrl); audioObjectUrl = null; }
}
async function playClip(song, startCountdown = false) {
  stopAudio(); pauseTimer();
  const requestId = audioRequestId;
  let file = temporaryAudio.get(song.id);
  if (!file) {
    try { file = await audioStorage('get', song.id); } catch { /* The text prompt is still playable. */ }
  }
  if (requestId !== audioRequestId) return;
  if (!file) { toast('This clip is unavailable on this browser. Add it again in Host setup.'); return; }
  audioObjectUrl = URL.createObjectURL(file);
  const player = new Audio(audioObjectUrl);
  audioPlayer = player;
  let finished = false;
  const finish = () => {
    if (finished || audioPlayer !== player) return;
    finished = true;
    stopAudio();
    if (startCountdown && currentScreen === 'song' && state.current.song === song.id) { resetTimer('song', song.id); startTimer(); }
  };
  player.addEventListener('loadedmetadata', async () => {
    if (audioPlayer !== player) return;
    if (Number(song.start) >= player.duration) { toast('The clip start is beyond the end of the audio. Adjust it in Host setup.'); stopAudio(); return; }
    player.currentTime = Number(song.start) || 0;
    try {
      await player.play();
      if (audioPlayer !== player) return;
      const remaining = Math.max(0, Number(song.stop) - player.currentTime);
      audioCutoffTimeout = setTimeout(finish, remaining * 1000);
    } catch {
      if (audioPlayer !== player) return;
      toast('Audio could not play. Try Play clip again or use another audio file.');
      stopAudio();
    }
  });
  player.addEventListener('timeupdate', () => { if (player.currentTime >= Number(song.stop)) finish(); });
  player.addEventListener('ended', finish);
  player.addEventListener('error', () => {
    if (audioPlayer !== player) return;
    toast('This audio format could not be played. Try an MP3, M4A or WAV file.');
    stopAudio();
  });
  player.load();
}
async function saveEditor(form) {
  const data = new FormData(form);
  const id = form.dataset.id;
  const type = form.dataset.form;
  const original = (type === 'question' ? state.questions : state.songs).find(item => item.id === id);
  if (!original) return;
  let updated;
  if (type === 'question') {
    updated = { ...original, prompt: data.get('prompt').trim(), a: data.get('a').trim(), b: data.get('b').trim(), answer: data.get('answer') || null, enabled: data.has('enabled'), edited: true };
    if (!updated.prompt || !updated.a || !updated.b) { toast('Please fill in the question and both choices.'); return; }
  } else {
    updated = { ...original, title: data.get('title').trim(), artist: data.get('artist').trim(), prompt: data.get('prompt').trim(), answer: data.get('answer').trim(), start: Number(data.get('start')), stop: Number(data.get('stop')), enabled: data.has('enabled'), edited: true };
    if (!updated.title || !Number.isFinite(updated.start) || !Number.isFinite(updated.stop) || updated.start < 0 || updated.stop <= updated.start) { toast('Give the song a title and a stop time later than its start time.'); return; }
  }
  const apply = async () => {
    let audioSavedForSessionOnly = false;
    if (type === 'song') {
      const file = data.get('audio');
      if (file?.size) {
        if (file.size > 50 * 1024 * 1024) { toast('Choose a clip smaller than 50 MB.'); return; }
        try { await audioStorage('put', id, file); temporaryAudio.delete(id); }
        catch { temporaryAudio.set(id, file); audioSavedForSessionOnly = true; }
        updated.audioName = file.name;
      }
      state.songs = state.songs.map(song => song.id === id ? updated : song);
      delete state.sRounds[id];
    } else {
      state.questions = state.questions.map(question => question.id === id ? updated : question);
      delete state.qRounds[id];
    }
    save(); renderSetup(); focusEditor(id);
    toast(audioSavedForSessionOnly ? 'Song saved. Audio is available for this session only, so keep this tab open.' : type === 'song' ? 'Song saved.' : 'Question saved.');
  };
  if (type === 'question' ? state.qRounds[id]?.revealed : state.sRounds[id]?.revealed) {
    confirmation('Update a played round?', 'Saving this edit will clear the points and answers for this round. Other rounds keep their scores.', 'Save and clear this round', apply);
  } else await apply();
}
function celebrate() {
  const ranking = scores().sort((first, second) => second.total - first.total);
  if (!ranking[0].total) return;
  const winners = ranking.filter(team => team.total === ranking[0].total);
  confirmation(winners.length === 1 ? `${winners[0].name} wins!` : 'We have joint winners!', `${winners.map(team => team.name).join(' and ')} finished with ${ranking[0].total} points. Happy birthday, Bibi!`, 'Back to the party', () => navigate('home'));
  const confetti = document.querySelector('#confetti');
  confetti.className = 'celebration';
  confetti.innerHTML = Array.from({ length: 70 }, (_, index) => `<i class="confetti-piece" style="left:${Math.random() * 100}%;background:${state.teams[index % 4].color};animation-delay:${Math.random() * 0.8}s;--drift:${Math.random() * 180 - 90}px"></i>`).join('');
  setTimeout(() => { confetti.innerHTML = ''; confetti.className = ''; }, 4000);
}

// Host controls use delegated listeners so saved state survives every screen render.
document.addEventListener('click', async event => {
  const nav = event.target.closest('[data-nav]');
  if (nav) { navigate(nav.dataset.nav); return; }
  if (event.target.closest('.brand')) { event.preventDefault(); navigate('home'); return; }
  const control = event.target.closest('[data-action]');
  if (!control || control.disabled) return;
  const action = control.dataset.action;
  const game = currentScreen;
  const item = ['quiz', 'song'].includes(game) ? currentItem(game) : null;
  try {
    if (action === 'home') navigate('home');
    if (action === 'open-setup') openSetup();
    if (action === 'setup-questions') openSetup('questions');
    if (action === 'setup-songs') openSetup('songs');
    if (action === 'setup-tab') { stopAudio(); setupTab = control.dataset.tab; renderSetup(); }
    if (action === 'close-modal') closeModal();
    if (action === 'confirm-modal') { const callback = confirmationAction; closeModal(); await callback?.(); }
    if (action === 'start-quiz') startGame('quiz');
    if (action === 'start-song') startGame('song');
    if (action === 'timer-toggle') timer.running ? pauseTimer() : startTimer();
    if (action === 'timer-reset') resetTimer();
    if (action === 'previous') moveRound(-1);
    if (action === 'next' || action === 'skip') moveRound(1);
    if (action === 'guess' && game === 'quiz' && !quizRound(item.id).locked) { quizRound(item.id).guesses[control.dataset.team] = control.dataset.choice; save(); render(); }
    if (action === 'change-guess' && game === 'quiz' && !quizRound(item.id).locked) { delete quizRound(item.id).guesses[control.dataset.team]; save(); render(); }
    if (action === 'lock-quiz' && state.teams.every(team => quizRound(item.id).guesses[team.id])) { pauseTimer(); quizRound(item.id).locked = true; save(); render(); }
    if (action === 'reveal-quiz' && quizRound(item.id).locked) { pauseTimer(); Object.assign(quizRound(item.id), { revealed: true, answer: item.answer }); save(); render(); }
    if (action === 'unlock-quiz') confirmation('Correct the recorded predictions?', 'This hides the answer and removes this question’s points until you lock and reveal it again.', 'Correct predictions', () => { Object.assign(quizRound(item.id), { locked: false, revealed: false, answer: null }); save(); render(); });
    if (action === 'reveal-song') { pauseTimer(); stopAudio(); songRound(item.id).revealed = true; save(); render(); }
    if (action === 'song-correct' && songRound(item.id).revealed) { const round = songRound(item.id); round.correct = round.correct.includes(control.dataset.team) ? round.correct.filter(id => id !== control.dataset.team) : [...round.correct, control.dataset.team]; save(); render(); }
    if (action === 'save-song-round' && songRound(item.id).revealed) { songRound(item.id).done = true; save(); render(); toast('Round saved. Each marked team has one point.'); }
    if (action === 'play-clip') await playClip(item, true);
    if (action === 'preview-audio') { const song = state.songs.find(song => song.id === control.dataset.id); await playClip(song); }
    if (action === 'stop-audio') stopAudio();
    if (action === 'remove-audio') { const song = state.songs.find(song => song.id === control.dataset.id); stopAudio(); await audioStorage('delete', song.id).catch(() => {}); temporaryAudio.delete(song.id); song.audioName = ''; song.edited = true; save(); renderSetup(); focusEditor(song.id); }
    if (action === 'add-item') {
      const id = `custom-${Date.now().toString(36)}`;
      if (setupTab === 'questions') state.questions.push({ id, prompt: 'Would Bibi rather…', a: '', b: '', answer: null, enabled: true, custom: true, edited: true });
      else state.songs.push({ id, title: '', artist: '', prompt: '', answer: '', start: 0, stop: 15, enabled: true, audioName: '', custom: true, edited: true });
      save(); renderSetup(); focusEditor(id);
    }
    if (action === 'reset-scores') confirmation('Start a fresh competition?', 'This clears both games’ scores and recorded guesses. Your teams, questions, songs and audio remain ready to play.', 'Reset scores', () => { state.qRounds = {}; state.sRounds = {}; state.current = { quiz: null, song: null }; save(); render(); toast('Scores reset. Let the games begin!'); }, true);
    if (action === 'celebrate') celebrate();
    if (action === 'fullscreen') {
      if (document.fullscreenElement) await document.exitFullscreen();
      else if (document.documentElement.requestFullscreen) await document.documentElement.requestFullscreen();
      else toast('Use your device’s screen mirroring or landscape view for a bigger game screen.');
    }
  } catch (error) {
    console.error('Game action failed', error);
    toast('That action could not finish. Please try again.');
  }
});
document.addEventListener('submit', async event => {
  event.preventDefault();
  const form = event.target;
  if (form.id === 'teams-form') {
    const data = new FormData(form);
    state.teams = state.teams.map(team => ({ ...team, name: data.get(`name-${team.id}`).trim() || team.name, members: data.get(`members-${team.id}`).split('\n').map(name => name.trim()).filter(Boolean) }));
    save(); renderTeams(); toast('Teams saved.');
  } else if (form.dataset.form) {
    try { await saveEditor(form); } catch (error) { console.error(error); toast('The edit could not be saved. Please try again.'); }
  }
});
document.addEventListener('change', event => {
  if (event.target.id === 'timer-duration') {
    state.duration[currentScreen] = Number(event.target.value);
    resetTimer(); save();
  }
});
document.addEventListener('keydown', event => {
  if (!modalRoot.firstChild) return;
  if (event.key === 'Escape') closeModal();
  if (event.key === 'Tab') {
    const controls = [...modalRoot.querySelectorAll('button, a, input, select, textarea, [tabindex="0"]')];
    const first = controls[0]; const last = controls[controls.length - 1];
    if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last.focus(); }
    else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus(); }
  }
});
window.addEventListener('pagehide', () => { pauseTimer(); stopAudio(); save(); });
render();
save();
