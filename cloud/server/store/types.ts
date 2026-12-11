import type { Bet, Config, HostSettings, Meta, Race } from '../../shared/types.ts';
import type { DB, Secrets } from '../engine.ts';

/** Persistence. The server keeps the whole night in memory and writes through. */
export interface Store {
  load(): Promise<DB>;
  saveConfig(c: Config): Promise<void>;
  saveMeta(m: Meta): Promise<void>;
  saveRace(r: Race): Promise<void>;
  deleteRace(id: string): Promise<void>;
  saveBet(b: Bet): Promise<void>;
  deleteAllBets(): Promise<void>;
  saveHost(h: HostSettings): Promise<void>;
  saveSecrets(s: Secrets): Promise<void>;
}

export interface UploadTarget {
  uploadUrl: string;
  method: 'PUT';
  headers: Record<string, string>;
  objectPath: string;
}

/** Where race videos live. */
export interface VideoStore {
  createUpload(raceId: string, fileName: string, contentType: string, authHeader: string): Promise<UploadTarget>;
  /** A URL the TV can stream from (signed, cached). */
  playbackUrl(objectPath: string): Promise<string>;
  remove(objectPath: string): Promise<void>;
  /** Store generated media (Virtual Host audio). */
  putObject(objectPath: string, data: Buffer, contentType: string): Promise<void>;
  /** Whether an object exists (used for the pre-made race library). */
  exists(objectPath: string): Promise<boolean>;
}

export function safeName(fileName: string): string {
  const base = fileName.toLowerCase().replace(/[^a-z0-9._-]+/g, '-').replace(/^-+|-+$/g, '');
  return base.slice(-80) || 'video.mp4';
}
