export type GameKind = 'rather' | 'song';
export type PromptGame = 'actItOut' | 'drawingRelay';
export type RoundPhase = 'ready' | 'open' | 'locked' | 'revealed';
export type Choice = 'a' | 'b';
export interface Team { id: string; name: string; color: string; members: string[] }
export interface Question { id: string; prompt: string; a: string; b: string; answer: Choice | null; enabled?: boolean; note?: string }
export interface Song {
  id: string; title: string; artist: string; prompt: string; answer: string;
  start: number; stop: number; enabled?: boolean; note?: string; sourceUrl?: string; audioName?: string;
  youtubeId?: string; playback?: 'youtube' | 'file'; timingChecked?: boolean; phraseVersion?: number;
}
export interface GameConfig { teams: Team[]; questions: Question[]; songs: Song[] }
export interface Player { id: string; name: string; teamId: string; joinedAt: number }
export interface SubmittedAnswer { playerId: string; name: string; teamId: string; value: string; submittedAt: number }
export interface OwnAnswer { value: string; submittedAt: number }
export type TeamScore = { teamId: string; points: number } & Record<GameKind | PromptGame, number>;
export interface RoomSummary { code: string; title: string; closed: boolean; createdAt: number; updatedAt: number }
export interface PublicRoom { code: string; title: string; closed: boolean; teams: Team[]; answerMode: 'team'; currentRoundId?: string | null; updatedAt?: number }
export interface PublicRound {
  id: string; game: GameKind; phase: RoundPhase;
  prompt?: string; options?: { a: string; b: string };
  answer?: string | null; title?: string; artist?: string;
}
export interface HostRound extends PublicRound {
  itemId: string; prompt: string; answer: string | null;
  start?: number; stop?: number; createdAt: number; updatedAt: number;
  snapshot: Question | Song;
  answers: SubmittedAnswer[]; awards: Record<string, number>;
}
export interface AnonymousRoomState { ok: true; role: 'anonymous'; room: PublicRoom }
export interface PlayerRoomState {
  ok: true; role: 'player'; room: PublicRoom; scores: TeamScore[]; playerCount: number; connectedTeamCount: number;
  currentRound: PublicRound | null; player: Player; ownAnswer: OwnAnswer | null;
}
export interface HostRoomState {
  ok: true; role: 'host'; room: PublicRoom; config: GameConfig; scores: TeamScore[]; playerCount: number; connectedTeamCount: number;
  currentRound: HostRound | null; players: Player[]; rounds: HostRound[];
}
export type RoomState = AnonymousRoomState | PlayerRoomState | HostRoomState;
