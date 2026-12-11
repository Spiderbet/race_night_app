// Local development store: one JSON file + a folder of uploaded videos.
import { existsSync } from 'node:fs';
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import type { Bet, Config, HostSettings, Meta, Race } from '../../shared/types.ts';
import { emptyDB, type DB, type Secrets } from '../engine.ts';
import { safeName, type Store, type UploadTarget, type VideoStore } from './types.ts';

export class FileStore implements Store {
  private db: DB = emptyDB();
  private file: string;
  private pending: Promise<void> = Promise.resolve();

  constructor(dir: string) {
    this.file = path.join(dir, 'race-night.json');
  }

  async load(): Promise<DB> {
    try {
      const saved = JSON.parse(await readFile(this.file, 'utf8')) as DB;
      const base = emptyDB();
      this.db = {
        ...base, ...saved,
        config: { ...base.config, ...saved.config },
        host: { ...base.host, ...saved.host },
        secrets: { ...base.secrets, ...saved.secrets },
      };
    } catch {
      this.db = emptyDB();
    }
    // Hand out a deep copy: the server owns its in-memory DB, we keep our own for writing.
    return structuredClone(this.db);
  }

  private flush(): Promise<void> {
    const snapshot = JSON.stringify(this.db, null, 2);
    this.pending = this.pending.then(async () => {
      await mkdir(path.dirname(this.file), { recursive: true });
      const tmp = `${this.file}.tmp`;
      await writeFile(tmp, snapshot);
      await rename(tmp, this.file);
    });
    return this.pending;
  }

  async saveConfig(c: Config) { this.db.config = structuredClone(c); await this.flush(); }
  async saveMeta(m: Meta) { this.db.meta = structuredClone(m); await this.flush(); }
  async saveHost(h: HostSettings) { this.db.host = structuredClone(h); await this.flush(); }
  async saveSecrets(s: Secrets) { this.db.secrets = structuredClone(s); await this.flush(); }
  async saveRace(r: Race) {
    const i = this.db.races.findIndex((x) => x.id === r.id);
    if (i >= 0) this.db.races[i] = structuredClone(r); else this.db.races.push(structuredClone(r));
    await this.flush();
  }
  async deleteRace(id: string) { this.db.races = this.db.races.filter((r) => r.id !== id); await this.flush(); }
  async saveBet(b: Bet) {
    const i = this.db.bets.findIndex((x) => x.id === b.id);
    if (i >= 0) this.db.bets[i] = structuredClone(b); else this.db.bets.push(structuredClone(b));
    await this.flush();
  }
  async deleteAllBets() { this.db.bets = []; await this.flush(); }
}

/** Videos stored on local disk; uploaded by PUT to the API, served from /media. */
export class LocalVideoStore implements VideoStore {
  private dir: string;
  constructor(dir: string) {
    this.dir = dir;
  }

  async createUpload(raceId: string, fileName: string, contentType: string, authHeader: string): Promise<UploadTarget> {
    const objectPath = `videos/${raceId}/${Date.now()}-${safeName(fileName)}`;
    return {
      uploadUrl: `/api/admin/local-upload/${objectPath}`,
      method: 'PUT',
      headers: { 'Content-Type': contentType, Authorization: authHeader },
      objectPath,
    };
  }

  filePath(objectPath: string): string {
    const p = path.normalize(path.join(this.dir, objectPath));
    if (!p.startsWith(path.normalize(this.dir) + path.sep)) throw new Error('bad path');
    return p;
  }

  async playbackUrl(objectPath: string) { return `/media/${objectPath}`; }
  async remove(objectPath: string) { await rm(this.filePath(objectPath), { force: true }); }
  async putObject(objectPath: string, data: Buffer) {
    const p = this.filePath(objectPath);
    await mkdir(path.dirname(p), { recursive: true });
    await writeFile(p, data);
  }
  async exists(objectPath: string) { return existsSync(this.filePath(objectPath)); }
}
