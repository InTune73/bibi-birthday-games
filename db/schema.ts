import { sql } from 'drizzle-orm';
import { index, integer, primaryKey, sqliteTable, text, uniqueIndex } from 'drizzle-orm/sqlite-core';

export const gameRooms = sqliteTable('game_rooms', {
  code: text('code').primaryKey(),
  title: text('title').notNull(),
  configJson: text('config_json').notNull(),
  currentRoundId: text('current_round_id'),
  closed: integer('closed', { mode: 'boolean' }).notNull().default(false),
  createdAt: integer('created_at').notNull(),
  updatedAt: integer('updated_at').notNull(),
});
export const gameRounds = sqliteTable('game_rounds', {
  id: text('id').primaryKey(),
  roomCode: text('room_code').notNull().references(() => gameRooms.code, { onDelete: 'cascade' }),
  game: text('game').notNull(),
  itemId: text('item_id').notNull(),
  snapshotJson: text('snapshot_json').notNull(),
  phase: text('phase').notNull().default('ready'),
  createdAt: integer('created_at').notNull(),
  updatedAt: integer('updated_at').notNull(),
}, table => [uniqueIndex('rounds_room_game_item').on(table.roomCode, table.game, table.itemId)]);
export const gamePlayers = sqliteTable('game_players', {
  id: text('id').primaryKey(),
  roomCode: text('room_code').notNull().references(() => gameRooms.code, { onDelete: 'cascade' }),
  name: text('name').notNull(),
  nameKey: text('name_key').notNull(),
  teamId: text('team_id').notNull(),
  tokenHash: text('token_hash').notNull(),
  joinedAt: integer('joined_at').notNull(),
  revokedAt: integer('revoked_at'),
  isTeamSession: integer('is_team_session', { mode: 'boolean' }).notNull().default(false),
}, table => [
  uniqueIndex('players_token_hash').on(table.tokenHash),
  uniqueIndex('players_room_name').on(table.roomCode, table.nameKey).where(sql`${table.revokedAt} IS NULL`),
  uniqueIndex('players_one_active_team_phone').on(table.roomCode, table.teamId).where(sql`${table.isTeamSession} = 1 AND ${table.revokedAt} IS NULL`),
  index('players_room').on(table.roomCode),
]);
export const gameAnswers = sqliteTable('game_answers', {
  roundId: text('round_id').notNull().references(() => gameRounds.id, { onDelete: 'cascade' }),
  playerId: text('player_id').notNull().references(() => gamePlayers.id, { onDelete: 'cascade' }),
  value: text('value').notNull(),
  submittedAt: integer('submitted_at').notNull(),
}, table => [primaryKey({ columns: [table.roundId, table.playerId] })]);
// Team answers are independent of the phone, so changing a captain's device
// preserves the team's submission while revoking the old device's access.
export const gameTeamAnswers = sqliteTable('game_team_answers', {
  roundId: text('round_id').notNull().references(() => gameRounds.id, { onDelete: 'cascade' }),
  teamId: text('team_id').notNull(),
  value: text('value').notNull(),
  submittedAt: integer('submitted_at').notNull(),
  submittedBy: text('submitted_by').references(() => gamePlayers.id, { onDelete: 'set null' }),
}, table => [primaryKey({ columns: [table.roundId, table.teamId] })]);
export const gameAwards = sqliteTable('game_awards', {
  roundId: text('round_id').notNull().references(() => gameRounds.id, { onDelete: 'cascade' }),
  teamId: text('team_id').notNull(),
  points: integer('points').notNull(),
  updatedAt: integer('updated_at').notNull(),
}, table => [primaryKey({ columns: [table.roundId, table.teamId] })]);

// The private games have no shared rounds. Persist only their team totals.
export const gamePromptScores = sqliteTable('game_prompt_scores', {
  roomCode: text('room_code').notNull().references(() => gameRooms.code, { onDelete: 'cascade' }),
  game: text('game', { enum: ['actItOut', 'drawingRelay'] }).notNull(),
  teamId: text('team_id').notNull(),
  points: integer('points').notNull(),
}, table => [primaryKey({ columns: [table.roomCode, table.game, table.teamId] })]);

export const gameTv = sqliteTable('game_tv', {
  roomCode: text('room_code').primaryKey().references(() => gameRooms.code, { onDelete: 'cascade' }),
  shortCode: text('short_code'),
  commandJson: text('command_json').notNull().default('{}'),
  statusJson: text('status_json').notNull().default('{}'),
  lastSeen: integer('last_seen').notNull().default(0),
}, table => [uniqueIndex('tv_short_code').on(table.shortCode)]);
export const gameAudio = sqliteTable('game_audio', {
  roomCode: text('room_code').notNull().references(() => gameRooms.code, { onDelete: 'cascade' }),
  songId: text('song_id').notNull(),
  objectKey: text('object_key').notNull(),
  name: text('name').notNull(),
  mime: text('mime').notNull(),
  size: integer('size').notNull(),
}, table => [primaryKey({ columns: [table.roomCode, table.songId] })]);
