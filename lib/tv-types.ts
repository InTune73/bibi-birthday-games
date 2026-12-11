import type { PublicRound } from './game-types';
export type TvView = {
  teams: {id:string; name:string; color:string; points:number}[];
  round: PublicRound|null; closed:boolean; joined:number; answered:number;
};
export type TvSource = {youtubeId?:string; songId:string; file?:boolean; objectKey?:string};
export type TvCommand = {id:string; issuedAt:number; mode:'live'|'preview'|'reveal'; roundId?:string; start:number; stop:number; source:TvSource};
export type TvStatus = {commandId?:string; state?:'ready'|'playing'|'ended'|'error'|'locked'; error?:string};
export type TvState = {view:TvView; command:TvCommand|null; cue:TvSource|null; serverTime:number};
export type TvHostStatus = {connected:boolean; status:TvStatus; command:TvCommand|null; audio:{songId:string; name:string; size:number}[]};
