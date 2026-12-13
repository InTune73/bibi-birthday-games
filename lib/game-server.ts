import { env } from 'cloudflare:workers';
import { initialTeams, initialQuestions, initialSongs, wordCues } from './defaults.js';
import { actingPrompts } from './acting-prompts';
import { drawingPrompts } from './drawing-prompts';
import type {
  GameConfig, GameKind, HostRound, OwnAnswer, Player, PromptGame, PublicRoom, PublicRound,
  Question, RoundPhase, Song, Team, TeamScore,
} from './game-types';

type Database = Pick<D1Database, 'prepare' | 'batch'>;
type JsonObject = Record<string, unknown>;
interface RoomRow {
  code: string; title: string; config_json: string; current_round_id: string | null;
  closed: number; created_at: number; updated_at: number;
}
interface RoundRow {
  id: string; room_code: string; game: GameKind; item_id: string;
  snapshot_json: string; phase: RoundPhase; created_at: number; updated_at: number;
}
interface PlayerRow {
  id: string; room_code: string; name: string; name_key: string; team_id: string;
  token_hash: string; joined_at: number; revoked_at: number | null; is_team_session: number;
}
interface AnswerRow {
  round_id: string; player_id: string | null; team_id: string; value: string; submitted_at: number;
}
interface AwardRow { round_id: string | null; team_id: string; points: number; game: GameKind | PromptGame }
type Authentication = { role: 'host' } | { role: 'player'; player: PlayerRow } | { role: 'anonymous' };

const RESPONSE_HEADERS = {
  'Content-Type': 'application/json; charset=utf-8',
  'Cache-Control': 'private, no-store, max-age=0',
  'Pragma': 'no-cache',
  'X-Content-Type-Options': 'nosniff',
};
const MAX_BODY_BYTES = 256 * 1024;
const ROOM_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

export { database, requireHost, hostTokenMatches, bearerToken, roomCode, getRoom, getRound, configFor,
  serializePublicRound, roomAwards, scoreTeams, response, errorResponse, fail, readBody, requireSameOrigin, identifier };

class GameError extends Error {
  constructor(public status: number, public code: string, message: string) { super(message); }
}
function fail(status: number, code: string, message: string): never {
  throw new GameError(status, code, message);
}
function response(data: object, status = 200) {
  return new Response(JSON.stringify({ ok: true, ...data }), { status, headers: RESPONSE_HEADERS });
}
function errorResponse(error: unknown) {
  if (error instanceof GameError) {
    return new Response(JSON.stringify({ ok: false, code: error.code, error: error.message }), { status: error.status, headers: RESPONSE_HEADERS });
  }
  console.error('Birthday game API failed', error instanceof Error ? error.message : 'Unknown error');
  return new Response(JSON.stringify({ ok: false, code: 'SERVER_ERROR', error: 'The game could not finish that request. Please try again.' }), { status: 500, headers: RESPONSE_HEADERS });
}
function database(): Database {
  if (!env.DB) fail(503, 'DATABASE_UNAVAILABLE', 'The game database is not ready. Please try again shortly.');
  // Start each request at the primary so a lock or reveal is visible to subsequent reads.
  return env.DB.withSession('first-primary');
}
function object(value: unknown, name = 'Data'): JsonObject {
  if (!value || typeof value !== 'object' || Array.isArray(value)) fail(400, 'INVALID_DATA', `${name} must be an object.`);
  return value as JsonObject;
}
function text(value: unknown, name: string, max: number, allowEmpty = false) {
  if (typeof value !== 'string') fail(400, 'INVALID_DATA', `${name} must be text.`);
  const clean = value.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '').trim();
  if ((!allowEmpty && !clean) || clean.length > max) fail(400, 'INVALID_DATA', `${name} must be ${allowEmpty ? 'at most' : 'between 1 and'} ${max} characters.`);
  return clean;
}
function identifier(value: unknown, name: string) {
  const result = text(value, name, 60);
  if (!/^[a-zA-Z0-9_-]+$/.test(result)) fail(400, 'INVALID_DATA', `${name} contains unsupported characters.`);
  return result;
}
function roomCode(value: unknown) {
  const code = text(value, 'Room code', 6).toUpperCase();
  if (!/^[A-Z2-9]{6}$/.test(code)) fail(400, 'INVALID_ROOM_CODE', 'Enter the six-character room code.');
  return code;
}
function array(value: unknown, name: string, maximum: number) {
  if (!Array.isArray(value) || value.length > maximum) fail(400, 'INVALID_DATA', `${name} must be a list with at most ${maximum} entries.`);
  return value;
}
function enabled(value: unknown) {
  if (value === undefined) return true;
  if (typeof value !== 'boolean') fail(400, 'INVALID_DATA', 'Enabled must be true or false.');
  return value;
}
function uniqueIds(items: { id: string }[], name: string) {
  if (new Set(items.map(item => item.id)).size !== items.length) fail(400, 'DUPLICATE_ID', `${name} must have unique IDs.`);
}
function optionalText(value: unknown, name: string, max: number) {
  return value === undefined || value === null ? '' : text(value, name, max, true);
}
function sourceUrl(value: unknown) {
  const candidate = optionalText(value, 'Source URL', 1000);
  if (!candidate) return '';
  try {
    const parsed = new URL(candidate);
    if (!['https:', 'http:'].includes(parsed.protocol)) throw new Error('Unsupported protocol');
    return parsed.href;
  } catch { fail(400, 'INVALID_DATA', 'Source URLs must use https or http.'); }
}
export function normalizeConfig(value: unknown): GameConfig {
  const config = object(value, 'Configuration');
  const teams: Team[] = array(config.teams, 'Teams', 8).map(value => {
    const team = object(value, 'Team');
    const color = text(team.color, 'Team colour', 7);
    if (!/^#[0-9a-fA-F]{6}$/.test(color)) fail(400, 'INVALID_DATA', 'Use a six-digit team colour such as #d94f68.');
    return {
      id: identifier(team.id, 'Team ID'), name: text(team.name, 'Team name', 60), color,
      members: array(team.members, 'Team members', 32).map(member => text(member, 'Player name', 80)),
    };
  });
  if (!teams.length) fail(400, 'INVALID_DATA', 'Keep at least one team.');
  const questions: Question[] = array(config.questions, 'Questions', 100).map(value => {
    const question = object(value, 'Question');
    const answer = question.answer === '' || question.answer === undefined ? null : question.answer;
    if (answer !== null && answer !== 'a' && answer !== 'b') fail(400, 'INVALID_DATA', 'Bibi’s answer must be A, B or awaiting confirmation.');
    return {
      id: identifier(question.id, 'Question ID'), prompt: text(question.prompt, 'Question', 3000),
      a: text(question.a, 'Option A', 3000), b: text(question.b, 'Option B', 3000),
      answer, enabled: enabled(question.enabled), note: optionalText(question.note, 'Question note', 3000),
    };
  });
  const songs: Song[] = array(config.songs, 'Songs', 100).map(value => {
    const song = object(value, 'Song');
    const start = song.start === undefined ? 0 : Number(song.start);
    const stop = song.stop === undefined ? 15 : Number(song.stop);
    const youtubeId = optionalText(song.youtubeId, 'YouTube video ID', 11);
    if (youtubeId && !/^[\w-]{11}$/.test(youtubeId)) fail(400, 'INVALID_VIDEO', 'Use a valid YouTube video link.');
    if (!Number.isFinite(start) || !Number.isFinite(stop) || start < 0 || stop <= start || stop > 86400) fail(400, 'INVALID_DATA', 'Each clip needs a stop time later than its start time, within 24 hours.');
    return {
      id: identifier(song.id, 'Song ID'), title: text(song.title, 'Song title', 200),
      artist: optionalText(song.artist, 'Artist', 200), prompt: optionalText(song.prompt, 'Lyric prompt', 3000),
      answer: optionalText(song.answer, 'Lyric continuation', 3000), start, stop,
      enabled: enabled(song.enabled), note: optionalText(song.note, 'Song note', 3000),
      sourceUrl: sourceUrl(song.sourceUrl), audioName: optionalText(song.audioName, 'Audio file name', 200),
      youtubeId, playback: youtubeId && song.playback !== 'file' ? 'youtube' : 'file',
      timingChecked: song.timingChecked === true,
      ...(song.phraseVersion === 1 ? {phraseVersion: 1} : {}),
    };
  });
  uniqueIds(teams, 'Teams'); uniqueIds(questions, 'Questions'); uniqueIds(songs, 'Songs');
  return { teams, questions, songs };
}
function previousCue(song: Song) {
  const original = initialSongs.find(s => s.id === song.id && s.title === song.title && s.artist === song.artist);
  if (!original || song.phraseVersion === 1) return null;
  const cue = wordCues[song.id as keyof typeof wordCues];
  if (!cue || song.prompt !== cue.prompt || song.answer !== cue.answer) return null;
  return {cue, original};
}
function configFor(room: RoomRow): GameConfig {
  const config = JSON.parse(room.config_json) as GameConfig;
  // Supply recordings to pre-player rooms without replacing custom timings or tracks.
  for (const song of config.songs) {
    if (song.playback !== undefined || song.youtubeId !== undefined) continue;
    const original = initialSongs.find(s => s.id === song.id && s.title === song.title && s.artist === song.artist);
    if (!original) continue;
    const legacy = previousCue(song);
    const stock = song.start === 0 && song.stop === 15 && (legacy || (song.prompt === original.prompt && song.answer === original.answer));
    song.youtubeId = String(original.youtubeId);
    song.playback = stock && !song.audioName ? 'youtube' : 'file';
    if (stock) { song.start = Number(original.start); song.stop = legacy?.cue.stop ?? Number(original.stop); }
    song.timingChecked = false;
  }
  return config;
}

// An older host may have rehearsed all eight songs. Refresh only the unchanged
// starters. Keep edited files, cues, real submissions, scores and active rounds.
async function upgradePhrases(db: Database, room: RoomRow) {
  if (room.closed) return response({changed: false});
  const config = configFor(room);
  const changed = new Map<string, Song>();
  for (const song of config.songs) {
    const prior = previousCue(song);
    if (!prior) continue;
    const {cue, original} = prior;
    const sameRecording = song.playback === 'youtube' && song.youtubeId === original.youtubeId;
    const uneditedCut = !song.timingChecked && sameRecording && song.stop === cue.stop && song.start === original.start;
    song.prompt = original.prompt;
    song.answer = original.answer;
    song.phraseVersion = 1;
    if (uneditedCut) song.stop = Number(original.stop);
    song.timingChecked = false;
    changed.set(song.id, song);
  }
  if (!changed.size) return response({changed: false});
  const rows = await db.prepare("SELECT * FROM game_rounds WHERE room_code = ? AND game = 'song' AND phase <> 'open'").bind(room.code).all<RoundRow>();
  const timestamp = Date.now();
  const json = JSON.stringify(config);
  const writes = [db.prepare('UPDATE game_rooms SET config_json = ?, updated_at = ? WHERE code = ? AND closed = 0 AND config_json = ?')
    .bind(json, timestamp, room.code, room.config_json)];
  for (const row of rows.results) {
    const song = changed.get(row.item_id);
    if (!song || !previousCue(JSON.parse(row.snapshot_json) as Song)) continue;
    writes.push(db.prepare(`UPDATE game_rounds SET snapshot_json = ?, phase = 'ready', updated_at = ?
      WHERE id = ? AND room_code = ? AND phase <> 'open' AND snapshot_json = ?
      AND EXISTS (SELECT 1 FROM game_rooms WHERE code = ? AND closed = 0 AND config_json = ?)
      AND NOT EXISTS (SELECT 1 FROM game_answers WHERE round_id = ?)
      AND NOT EXISTS (SELECT 1 FROM game_team_answers WHERE round_id = ?)
      AND NOT EXISTS (SELECT 1 FROM game_awards WHERE round_id = ?)`)
      .bind(JSON.stringify(song), timestamp, row.id, room.code, row.snapshot_json, room.code, json, row.id, row.id, row.id));
  }
  const results = await db.batch(writes);
  return response({changed: !!results[0].meta.changes});
}
function publicRoom(room: RoomRow, includeProgress = true): PublicRoom {
  const basic: PublicRoom = { code: room.code, title: room.title, closed: Boolean(room.closed), teams: configFor(room).teams, answerMode: 'team' };
  return includeProgress ? { ...basic, currentRoundId: room.current_round_id, updatedAt: room.updated_at } : basic;
}
function publicPlayer(player: PlayerRow, teams: Team[]): Player {
  return { id: player.id, name: teams.find(team => team.id === player.team_id)?.name || player.name, teamId: player.team_id, joinedAt: player.joined_at };
}
function snapshotFor(config: GameConfig, game: GameKind, itemId: string): Question | Song {
  const item = (game === 'rather' ? config.questions : config.songs).find(item => item.id === itemId);
  if (!item || item.enabled === false) fail(400, 'ITEM_UNAVAILABLE', 'This item is unavailable or disabled. Choose another item.');
  if (game === 'rather' && !['a', 'b'].includes(String(item.answer))) fail(409, 'ANSWER_UNCONFIRMED', 'Confirm Bibi’s answer in the content editor before preparing this question.');
  if (game === 'song' && (!item.prompt.trim() || !item.answer?.trim())) fail(409, 'SONG_INCOMPLETE', 'Add the lyric prompt and continuation before preparing this song.');
  return item;
}
async function sha256(value: string) {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value));
  return [...new Uint8Array(digest)].map(byte => byte.toString(16).padStart(2, '0')).join('');
}
function randomToken() {
  return [...crypto.getRandomValues(new Uint8Array(32))].map(byte => byte.toString(16).padStart(2, '0')).join('');
}
function randomRoomCode() {
  return [...crypto.getRandomValues(new Uint8Array(6))].map(byte => ROOM_ALPHABET[byte & 31]).join('');
}
async function hostTokenMatches(token: string) {
  const key = env.BIBI_HOST_KEY;
  if (!key || key.length < 32) fail(503, 'HOST_KEY_UNAVAILABLE', 'The host access key has not been configured.');
  const [candidate, expected] = await Promise.all([sha256(token), sha256(key)]);
  let difference = 0;
  for (let index = 0; index < expected.length; index += 1) difference |= candidate.charCodeAt(index) ^ expected.charCodeAt(index);
  return difference === 0;
}
function bearerToken(request: Request) {
  const header = request.headers.get('Authorization');
  if (!header) return null;
  const match = /^Bearer ([A-Za-z0-9_-]{32,128})$/.exec(header);
  if (!match) fail(401, 'INVALID_TOKEN', 'The saved access key is invalid. Join the room again.');
  return match[1];
}
async function authenticate(db: Database, request: Request, room?: string): Promise<Authentication> {
  const token = bearerToken(request);
  if (!token) return { role: 'anonymous' };
  if (await hostTokenMatches(token)) return { role: 'host' };
  if (room) {
    const player = await db.prepare('SELECT * FROM game_players WHERE room_code = ? AND token_hash = ? AND is_team_session = 1 AND revoked_at IS NULL').bind(room, await sha256(token)).first<PlayerRow>();
    if (player) return { role: 'player', player };
  }
  fail(401, 'INVALID_TOKEN', 'This team phone is no longer connected. Join your team again, or ask the host to release its previous phone.');
}
async function requireHost(db: Database, request: Request) {
  const auth = await authenticate(db, request);
  if (auth.role !== 'host') fail(403, 'HOST_REQUIRED', 'Only the host can do that.');
}
async function getRoom(db: Database, code: string): Promise<RoomRow> {
  const room = await db.prepare('SELECT * FROM game_rooms WHERE code = ?').bind(code).first<RoomRow>();
  if (!room) fail(404, 'ROOM_NOT_FOUND', 'That room was not found. Check the room code.');
  return room;
}
async function getRound(db: Database, room: string, id: string): Promise<RoundRow> {
  const round = await db.prepare('SELECT * FROM game_rounds WHERE id = ? AND room_code = ?').bind(id, room).first<RoundRow>();
  if (!round) fail(404, 'ROUND_NOT_FOUND', 'This round was not found in the room.');
  return round;
}
function serializePublicRound(round: RoundRow): PublicRound {
  const result: PublicRound = { id: round.id, game: round.game, phase: round.phase };
  if (round.phase === 'ready') return result;
  const snapshot = JSON.parse(round.snapshot_json) as Question | Song;
  result.prompt = snapshot.prompt;
  if (round.game === 'rather') {
    const question = snapshot as Question;
    result.options = { a: question.a, b: question.b };
  }
  if (round.phase === 'revealed') {
    result.answer = snapshot.answer;
    if (round.game === 'song') {
      result.title = (snapshot as Song).title;
      result.artist = (snapshot as Song).artist;
    }
  }
  return result;
}
function serializeHostRound(round: RoundRow, answers: AnswerRow[], awards: AwardRow[], teams: Team[]): HostRound {
  const snapshot = JSON.parse(round.snapshot_json) as Question | Song;
  const result: HostRound = {
    id: round.id, game: round.game, phase: round.phase, itemId: round.item_id,
    prompt: snapshot.prompt, answer: snapshot.answer, snapshot,
    createdAt: round.created_at, updatedAt: round.updated_at,
    answers: answers.filter(answer => answer.round_id === round.id).map(answer => ({
      playerId: answer.player_id || '', name: teams.find(team => team.id === answer.team_id)?.name || 'Team', teamId: answer.team_id,
      value: answer.value, submittedAt: answer.submitted_at,
    })),
    awards: Object.fromEntries(awards.filter(award => award.round_id === round.id).map(award => [award.team_id, award.points])),
  };
  if (round.game === 'rather') result.options = { a: (snapshot as Question).a, b: (snapshot as Question).b };
  else Object.assign(result, { title: (snapshot as Song).title, artist: (snapshot as Song).artist, start: (snapshot as Song).start, stop: (snapshot as Song).stop });
  return result;
}
async function roomAwards(db: Database, room: string) {
  const result = await db.prepare(`SELECT a.round_id, a.team_id, a.points, r.game
    FROM game_awards a JOIN game_rounds r ON r.id = a.round_id WHERE r.room_code = ?
    UNION ALL
    SELECT NULL, team_id, points, game FROM game_prompt_scores WHERE room_code = ?`)
    .bind(room, room).all<AwardRow>();
  return result.results;
}
function scoreTeams(teams: Team[], awards: AwardRow[]): TeamScore[] {
  return teams.map(team => {
    const byGame = { rather: 0, song: 0, actItOut: 0, drawingRelay: 0 };
    for (const award of awards) if (award.team_id === team.id) byGame[award.game] += award.points;
    return { teamId: team.id, points: Object.values(byGame).reduce((sum, n) => sum + n, 0), ...byGame };
  });
}
async function readRoomState(db: Database, request: Request, code: string) {
  const room = await getRoom(db, code);
  const auth = await authenticate(db, request, code);
  if (auth.role === 'anonymous') return response({ role: 'anonymous', room: publicRoom(room, false) });
  const config = configFor(room);
  const [playersResult, awards] = await Promise.all([
    db.prepare('SELECT * FROM game_players WHERE room_code = ? AND is_team_session = 1 AND revoked_at IS NULL ORDER BY joined_at, id').bind(code).all<PlayerRow>(),
    roomAwards(db, code),
  ]);
  const scores = scoreTeams(config.teams, awards);
  const common = { role: auth.role, room: publicRoom(room), scores, playerCount: playersResult.results.length, connectedTeamCount: playersResult.results.length };
  if (auth.role === 'host') {
    const [roundsResult, answersResult] = await Promise.all([
      db.prepare('SELECT * FROM game_rounds WHERE room_code = ? ORDER BY created_at, id').bind(code).all<RoundRow>(),
      db.prepare('SELECT a.round_id, a.submitted_by AS player_id, a.team_id, a.value, a.submitted_at FROM game_team_answers a JOIN game_rounds r ON r.id = a.round_id WHERE r.room_code = ? ORDER BY a.submitted_at, a.team_id').bind(code).all<AnswerRow>(),
    ]);
    const rounds = roundsResult.results.map(round => serializeHostRound(round, answersResult.results, awards, config.teams));
    return response({ ...common, config, players: playersResult.results.map(player => publicPlayer(player, config.teams)), rounds, currentRound: rounds.find(round => round.id === room.current_round_id) || null });
  }
  const current = room.current_round_id ? await getRound(db, code, room.current_round_id) : null;
  const own = current ? await db.prepare('SELECT value, submitted_at FROM game_team_answers WHERE round_id = ? AND team_id = ?').bind(current.id, auth.player.team_id).first<{ value: string; submitted_at: number }>() : null;
  const ownAnswer: OwnAnswer | null = own ? { value: own.value, submittedAt: own.submitted_at } : null;
  return response({ ...common, currentRound: current ? serializePublicRound(current) : null, player: publicPlayer(auth.player, config.teams), ownAnswer });
}
function requireSameOrigin(request: Request) {
  const origin = request.headers.get('Origin');
  if (!origin || origin !== new URL(request.url).origin) fail(403, 'ORIGIN_REJECTED', 'Open the game link and try again from its page.');
  const fetchSite = request.headers.get('Sec-Fetch-Site');
  if (fetchSite && fetchSite !== 'same-origin' && fetchSite !== 'none') fail(403, 'ORIGIN_REJECTED', 'This request must come from the game page.');
}
async function readBody(request: Request): Promise<JsonObject> {
  const chunks: Uint8Array[] = [];
  let size = 0;
  let tooLarge = Number(request.headers.get('Content-Length')) > MAX_BODY_BYTES;
  if (request.body) {
    const reader = request.body.getReader();
    try {
      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        size += value.byteLength;
        if (size > MAX_BODY_BYTES) tooLarge = true;
        // Stop buffering at the limit, but drain the stream before rejecting.
        // Leaving a rejected body unread breaks the next preview keep-alive request.
        if (tooLarge) chunks.length = 0;
        else chunks.push(value);
      }
    } finally { reader.releaseLock(); }
  }
  requireSameOrigin(request);
  if (!request.headers.get('Content-Type')?.toLowerCase().startsWith('application/json')) fail(415, 'JSON_REQUIRED', 'Send the request as JSON.');
  if (tooLarge) fail(413, 'BODY_TOO_LARGE', 'The request is too large.');
  if (!size) fail(400, 'INVALID_JSON', 'The request body is missing.');
  const bytes = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.byteLength; }
  try { return object(JSON.parse(new TextDecoder().decode(bytes)), 'Request'); }
  catch (error) { if (error instanceof GameError) throw error; fail(400, 'INVALID_JSON', 'The request contains invalid JSON.'); }
}
async function createRoom(db: Database, body: JsonObject) {
  const title = body.title === undefined ? 'Bibi’s Birthday Games' : text(body.title, 'Room title', 120);
  const config = normalizeConfig({ teams: initialTeams, questions: initialQuestions, songs: initialSongs });
  const timestamp = Date.now();
  for (let attempt = 0; attempt < 6; attempt += 1) {
    const code = randomRoomCode();
    try {
      await db.prepare('INSERT INTO game_rooms (code, title, config_json, current_round_id, closed, created_at, updated_at) VALUES (?, ?, ?, NULL, 0, ?, ?)').bind(code, title, JSON.stringify(config), timestamp, timestamp).run();
      return response({ room: { code, title } }, 201);
    } catch (error) {
      if (!(error instanceof Error) || !error.message.includes('UNIQUE constraint failed')) throw error;
    }
  }
  fail(503, 'ROOM_CREATION_RETRY', 'A room code could not be allocated. Please try again.');
}
async function joinRoom(db: Database, body: JsonObject) {
  const code = roomCode(body.room);
  const room = await getRoom(db, code);
  if (room.closed) fail(409, 'ROOM_CLOSED', 'The host has closed this room.');
  const teamId = identifier(body.teamId, 'Team ID');
  const team = configFor(room).teams.find(team => team.id === teamId);
  if (!team) fail(400, 'INVALID_TEAM', 'Choose one of this room’s teams.');
  const token = randomToken();
  const playerId = crypto.randomUUID();
  const joinedAt = Date.now();
  const alreadyConnected = () => fail(409, 'TEAM_ALREADY_CONNECTED', `${team.name} already has an answering phone. Use that phone, or ask the host to release it before joining on this one.`);
  try {
    // Both the active-device check and unique index guard simultaneous scans.
    // The legacy name key stays unique without reusing a person's display name.
    const result = await db.prepare(`INSERT INTO game_players (id, room_code, name, name_key, team_id, token_hash, joined_at, revoked_at, is_team_session)
      SELECT ?, g.code, ?, ?, ?, ?, ?, NULL, 1 FROM game_rooms g
      WHERE g.code = ? AND g.closed = 0
      AND NOT EXISTS (SELECT 1 FROM game_players p WHERE p.room_code = g.code AND p.team_id = ? AND p.is_team_session = 1 AND p.revoked_at IS NULL)
      AND EXISTS (SELECT 1 FROM json_each(g.config_json, '$.teams') t WHERE json_extract(t.value, '$.id') = ?)`)
      .bind(playerId, team.name, `team:${playerId}`, teamId, await sha256(token), joinedAt, code, teamId, teamId).run();
    if (!result.meta.changes) {
      const latestRoom = await getRoom(db, code);
      if (latestRoom.closed) fail(409, 'ROOM_CLOSED', 'The host has closed this room.');
      alreadyConnected();
    }
  } catch (error) {
    if (error instanceof Error && error.message.includes('UNIQUE constraint failed')) alreadyConnected();
    throw error;
  }
  return response({ token, playerId, teamId, teamName: team.name, room: { code, title: room.title } }, 201);
}
async function submitAnswer(db: Database, request: Request, body: JsonObject) {
  const code = roomCode(body.room);
  const auth = await authenticate(db, request, code);
  if (auth.role !== 'player') fail(403, 'PLAYER_REQUIRED', 'Join a team before submitting an answer.');
  const roundId = identifier(body.roundId, 'Round ID');
  const round = await getRound(db, code, roundId);
  const value = text(body.value, 'Answer', 1000);
  if (round.game === 'rather' && value !== 'a' && value !== 'b') fail(400, 'INVALID_ANSWER', 'Choose A or B.');
  // The current-round, phase and active team phone checks belong to this write.
  const result = await db.prepare(`INSERT INTO game_team_answers (round_id, team_id, value, submitted_at, submitted_by)
    SELECT r.id, p.team_id, ?, ?, p.id FROM game_rounds r
    JOIN game_rooms g ON g.code = r.room_code
    JOIN game_players p ON p.id = ? AND p.room_code = g.code AND p.is_team_session = 1 AND p.revoked_at IS NULL
    WHERE r.id = ? AND g.code = ? AND g.current_round_id = r.id AND r.phase = 'open' AND g.closed = 0
    ON CONFLICT (round_id, team_id) DO UPDATE SET value = excluded.value, submitted_at = excluded.submitted_at, submitted_by = excluded.submitted_by`)
    .bind(value, Date.now(), auth.player.id, roundId, code).run();
  if (!result.meta.changes) fail(409, 'ROUND_NOT_OPEN', 'This round is no longer accepting answers. Wait for the host.');
  return response({ roomCode: code, roundId });
}
async function prepareRound(db: Database, room: RoomRow, body: JsonObject) {
  if (room.closed) fail(409, 'ROOM_CLOSED', 'Reopen the room before preparing a round.');
  const game = body.game;
  if (game !== 'rather' && game !== 'song') fail(400, 'INVALID_GAME', 'Choose either the Bibi game or the song game.');
  const itemId = identifier(body.itemId, 'Item ID');
  const existing = await db.prepare('SELECT * FROM game_rounds WHERE room_code = ? AND game = ? AND item_id = ?').bind(room.code, game, itemId).first<RoundRow>();
  // Played history can be reviewed even when its source item has since been disabled or removed.
  const snapshot = existing && existing.phase !== 'ready'
    ? JSON.parse(existing.snapshot_json) as Question | Song
    : snapshotFor(configFor(room), game, itemId);
  const timestamp = Date.now();
  const result = await db.batch([
    db.prepare(`UPDATE game_rounds SET phase = 'locked', updated_at = ?
      WHERE room_code = ? AND phase = 'open'
      AND EXISTS (SELECT 1 FROM game_rooms g WHERE g.code = game_rounds.room_code AND g.closed = 0)`)
      .bind(timestamp, room.code),
    db.prepare(`INSERT INTO game_rounds (id, room_code, game, item_id, snapshot_json, phase, created_at, updated_at)
      SELECT ?, code, ?, ?, ?, 'ready', ?, ? FROM game_rooms WHERE code = ? AND closed = 0
      ON CONFLICT (room_code, game, item_id) DO UPDATE SET
        snapshot_json = CASE WHEN game_rounds.phase = 'ready' THEN excluded.snapshot_json ELSE game_rounds.snapshot_json END,
        updated_at = CASE WHEN game_rounds.phase = 'ready' THEN excluded.updated_at ELSE game_rounds.updated_at END`)
      .bind(crypto.randomUUID(), game, itemId, JSON.stringify(snapshot), timestamp, timestamp, room.code),
    db.prepare(`UPDATE game_rooms SET current_round_id = (SELECT id FROM game_rounds WHERE room_code = ? AND game = ? AND item_id = ?), updated_at = ? WHERE code = ? AND closed = 0`)
      .bind(room.code, game, itemId, timestamp, room.code),
  ]);
  if (!result[2].meta.changes) fail(409, 'ROOM_CLOSED', 'The room was closed before this round could be prepared.');
  const selected = await db.prepare('SELECT id FROM game_rounds WHERE room_code = ? AND game = ? AND item_id = ?').bind(room.code, game, itemId).first<{ id: string }>();
  return response({ roomCode: room.code, roundId: selected!.id });
}
async function changePhase(db: Database, room: RoomRow, body: JsonObject) {
  const roundId = identifier(body.roundId, 'Round ID');
  const phase = body.phase;
  const allowed: Record<string, string[]> = { open: ['ready', 'open', 'locked'], locked: ['open', 'locked'], revealed: ['locked', 'revealed'] };
  if (typeof phase !== 'string' || !Object.hasOwn(allowed, phase)) fail(400, 'INVALID_PHASE', 'Choose open, locked or revealed.');
  const placeholders = allowed[phase].map(() => '?').join(',');
  const timestamp = Date.now();
  const result = await db.batch([
    db.prepare(`UPDATE game_rounds SET phase = ?, updated_at = ?
      WHERE id = ? AND room_code = ? AND phase IN (${placeholders})
      AND EXISTS (SELECT 1 FROM game_rooms g WHERE g.code = game_rounds.room_code AND g.current_round_id = game_rounds.id AND g.closed = 0)`)
      .bind(phase, timestamp, roundId, room.code, ...allowed[phase]),
    db.prepare('UPDATE game_rooms SET updated_at = ? WHERE code = ? AND current_round_id = ? AND EXISTS (SELECT 1 FROM game_rounds r WHERE r.id = ? AND r.phase = ?)')
      .bind(timestamp, room.code, roundId, roundId, phase),
  ]);
  if (!result[0].meta.changes) fail(409, 'INVALID_TRANSITION', 'The round changed or this phase transition is unavailable. Refresh the host view.');
  return response({ roomCode: room.code, roundId });
}
async function resetRound(db: Database, room: RoomRow, body: JsonObject) {
  const roundId = identifier(body.roundId, 'Round ID');
  const round = await getRound(db, room.code, roundId);
  const snapshot = snapshotFor(configFor(room), round.game, round.item_id);
  const timestamp = Date.now();
  await db.batch([
    db.prepare("UPDATE game_rounds SET phase = 'ready', snapshot_json = ?, updated_at = ? WHERE id = ? AND room_code = ?").bind(JSON.stringify(snapshot), timestamp, roundId, room.code),
    db.prepare('DELETE FROM game_answers WHERE round_id = ?').bind(roundId),
    db.prepare('DELETE FROM game_team_answers WHERE round_id = ?').bind(roundId),
    db.prepare('DELETE FROM game_awards WHERE round_id = ?').bind(roundId),
    db.prepare('UPDATE game_rooms SET updated_at = ? WHERE code = ?').bind(timestamp, room.code),
  ]);
  return response({ roomCode: room.code, roundId });
}
async function awardPoints(db: Database, room: RoomRow, body: JsonObject) {
  const roundId = identifier(body.roundId, 'Round ID');
  const teamId = identifier(body.teamId, 'Team ID');
  if (!Number.isInteger(body.points) || Number(body.points) < 0 || Number(body.points) > 20) fail(400, 'INVALID_POINTS', 'Points must be a whole number from 0 to 20.');
  if (!configFor(room).teams.some(team => team.id === teamId)) fail(400, 'INVALID_TEAM', 'This team does not belong to the room.');
  const round = await getRound(db, room.code, roundId);
  if (round.game === 'song') {
    if (round.phase !== 'locked' && round.phase !== 'revealed') fail(409, 'ANSWERS_NOT_LOCKED', 'Lock answers before judging a song.');
    if (Number(body.points) > 1) fail(400, 'INVALID_POINTS', 'Choose one point or no point for this phrase.');
  }
  const timestamp = Date.now();
  await db.batch([
    db.prepare('INSERT INTO game_awards (round_id, team_id, points, updated_at) VALUES (?, ?, ?, ?) ON CONFLICT (round_id, team_id) DO UPDATE SET points = excluded.points, updated_at = excluded.updated_at')
      .bind(roundId, teamId, Number(body.points), timestamp),
    db.prepare('UPDATE game_rooms SET updated_at = ? WHERE code = ?').bind(timestamp, room.code),
  ]);
  return response({ roomCode: room.code, roundId });
}
async function scorePromptGame(db: Database, room: RoomRow, body: JsonObject) {
  const {game, previous, points} = body;
  const teamId = identifier(body.teamId, 'Team ID');
  if (room.closed) fail(409, 'ROOM_CLOSED', 'Reopen the room before adjusting scores.');
  if (game !== 'actItOut' && game !== 'drawingRelay') fail(400, 'INVALID_GAME', 'Choose Act it out or Drawing relay.');
  if (!configFor(room).teams.some(team => team.id === teamId)) fail(400, 'INVALID_TEAM', 'Choose a team in this room.');
  if (typeof points !== 'number' || !Number.isSafeInteger(points) || points < 0 ||
      typeof previous !== 'number' || !Number.isSafeInteger(previous) || previous < 0 || Math.abs(points - previous) !== 1) {
    fail(400, 'INVALID_POINTS', 'Add or remove one point at a time. Scores cannot go below zero.');
  }
  // Compare and write in one statement so a retry or stale tab cannot double an award.
  const [write] = await db.batch([
    db.prepare(`INSERT INTO game_prompt_scores (room_code, game, team_id, points)
      SELECT code, ?, ?, ? FROM game_rooms WHERE code = ? AND closed = 0
      AND COALESCE((SELECT points FROM game_prompt_scores WHERE room_code = ? AND game = ? AND team_id = ?), 0) = ?
      ON CONFLICT (room_code, game, team_id) DO UPDATE SET points = excluded.points`)
      .bind(game, teamId, points, room.code, room.code, game, teamId, previous),
    db.prepare('UPDATE game_rooms SET updated_at = ? WHERE code = ? AND changes() > 0').bind(Date.now(), room.code),
  ]);
  if (!write.meta.changes) fail(409, 'SCORE_CHANGED', 'The score changed. Check the latest total before trying again.');
  return response({ roomCode: room.code, game, teamId, points });
}
async function updateConfig(db: Database, room: RoomRow, body: JsonObject) {
  const config = normalizeConfig(body.config);
  const existingIds = configFor(room).teams.map(team => team.id).sort().join(',');
  if (config.teams.map(team => team.id).sort().join(',') !== existingIds) fail(400, 'TEAM_IDS_IMMUTABLE', 'Keep the existing team IDs. Team names, colours and players can be edited.');
  await db.prepare('UPDATE game_rooms SET config_json = ?, updated_at = ? WHERE code = ?').bind(JSON.stringify(config), Date.now(), room.code).run();
  return response({ roomCode: room.code });
}

async function releaseTeam(db: Database, room: RoomRow, body: JsonObject) {
  const teamId = identifier(body.teamId, 'Team ID');
  if (!configFor(room).teams.some(team => team.id === teamId)) fail(400, 'INVALID_TEAM', 'This team does not belong to the room.');
  const timestamp = Date.now();
  await db.batch([
    db.prepare('UPDATE game_players SET revoked_at = ? WHERE room_code = ? AND team_id = ? AND is_team_session = 1 AND revoked_at IS NULL').bind(timestamp, room.code, teamId),
    db.prepare('UPDATE game_rooms SET updated_at = ? WHERE code = ?').bind(timestamp, room.code),
  ]);
  return response({ roomCode: room.code, teamId });
}

export async function handleGet(request: Request) {
  try {
    const db = database();
    const url = new URL(request.url);
    const action = url.searchParams.get('action');
    // Private prompts never enter a shared round, team/TV payload or client bundle.
    if (action === 'actItOut' || action === 'drawingRelay') {
      await requireHost(db, request);
      const room = await getRoom(db, roomCode(url.searchParams.get('room')));
      if (room.closed) fail(409, 'ROOM_CLOSED', 'Reopen the room to play this game.');
      return response({ prompts: action === 'drawingRelay' ? drawingPrompts : actingPrompts });
    }
    if (action === 'rooms') {
      await requireHost(db, request);
      const result = await db.prepare('SELECT code, title, closed, created_at, updated_at FROM game_rooms ORDER BY created_at DESC LIMIT 100').all<RoomRow>();
      return response({ rooms: result.results.map(room => ({ code: room.code, title: room.title, closed: Boolean(room.closed), createdAt: room.created_at, updatedAt: room.updated_at })) });
    }
    return await readRoomState(db, request, roomCode(url.searchParams.get('room')));
  } catch (error) { return errorResponse(error); }
}
export async function handlePost(request: Request) {
  try {
    const body = await readBody(request);
    const action = text(body.action, 'Action', 30);
    const db = database();
    if (action === 'join') return await joinRoom(db, body);
    if (action === 'answer') return await submitAnswer(db, request, body);
    await requireHost(db, request);
    if (action === 'create') return await createRoom(db, body);
    const room = await getRoom(db, roomCode(body.room));
    if (action === 'upgradePhrases') return await upgradePhrases(db, room);
    if (action === 'prepare') return await prepareRound(db, room, body);
    if (action === 'phase') return await changePhase(db, room, body);
    if (action === 'resetRound') return await resetRound(db, room, body);
    if (action === 'award') return await awardPoints(db, room, body);
    if (action === 'scorePrompt') return await scorePromptGame(db, room, body);
    if (action === 'config') return await updateConfig(db, room, body);
    if (action === 'releaseTeam') return await releaseTeam(db, room, body);
    if (action === 'lobby') {
      const timestamp = Date.now();
      await db.batch([
        db.prepare("UPDATE game_rounds SET phase = 'locked', updated_at = ? WHERE room_code = ? AND phase = 'open'").bind(timestamp, room.code),
        db.prepare('UPDATE game_rooms SET current_round_id = NULL, updated_at = ? WHERE code = ?').bind(timestamp, room.code),
      ]);
      return response({ roomCode: room.code });
    }
    if (action === 'end' || action === 'reopenRoom') {
      const timestamp = Date.now();
      await db.batch([
        db.prepare("UPDATE game_rounds SET phase = 'locked', updated_at = ? WHERE room_code = ? AND phase = 'open'").bind(timestamp, room.code),
        db.prepare('UPDATE game_rooms SET closed = ?, current_round_id = NULL, updated_at = ? WHERE code = ?').bind(action === 'end' ? 1 : 0, timestamp, room.code),
      ]);
      return response({ roomCode: room.code });
    }
    if (action === 'removePlayer') {
      const playerId = identifier(body.playerId, 'Player ID');
      await db.prepare('UPDATE game_players SET revoked_at = ? WHERE id = ? AND room_code = ? AND revoked_at IS NULL').bind(Date.now(), playerId, room.code).run();
      return response({ roomCode: room.code });
    }
    fail(400, 'UNKNOWN_ACTION', 'That game action is unavailable.');
  } catch (error) { return errorResponse(error); }
}
