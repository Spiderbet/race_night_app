// Production store: Firestore for state, Cloud Storage for videos.
import { Firestore } from '@google-cloud/firestore';
import { Storage } from '@google-cloud/storage';
import type { Bet, Config, HostSettings, Meta, Race } from '../../shared/types.ts';
import { emptyDB, type DB, type Secrets } from '../engine.ts';
import { safeName, type Store, type UploadTarget, type VideoStore } from './types.ts';

const P = process.env.FIRESTORE_PREFIX ?? 'rn_';

export class FirestoreStore implements Store {
  private fs: Firestore;
  constructor(databaseId?: string) {
    this.fs = new Firestore({ databaseId: databaseId || undefined, ignoreUndefinedProperties: true });
  }
  private settings() { return this.fs.collection(`${P}settings`); }
  private races() { return this.fs.collection(`${P}races`); }
  private bets() { return this.fs.collection(`${P}bets`); }

  async load(): Promise<DB> {
    const db = emptyDB();
    const [cfg, meta, host, secrets, races, bets] = await Promise.all([
      this.settings().doc('config').get(),
      this.settings().doc('meta').get(),
      this.settings().doc('host').get(),
      this.settings().doc('secrets').get(),
      this.races().get(),
      this.bets().get(),
    ]);
    if (cfg.exists) db.config = { ...db.config, ...(cfg.data() as Config) };
    if (meta.exists) db.meta = { ...db.meta, ...(meta.data() as Meta) };
    if (host.exists) db.host = { ...db.host, ...(host.data() as HostSettings) };
    if (secrets.exists) db.secrets = { ...db.secrets, ...(secrets.data() as Secrets) };
    db.races = races.docs.map((d) => d.data() as Race);
    db.bets = bets.docs.map((d) => d.data() as Bet);
    return db;
  }
  async saveConfig(c: Config) { await this.settings().doc('config').set(c); }
  async saveMeta(m: Meta) { await this.settings().doc('meta').set(m); }
  async saveHost(h: HostSettings) { await this.settings().doc('host').set(h); }
  async saveSecrets(s: Secrets) { await this.settings().doc('secrets').set(s); }
  async saveRace(r: Race) { await this.races().doc(r.id).set(r); }
  async deleteRace(id: string) { await this.races().doc(id).delete(); }
  async saveBet(b: Bet) { await this.bets().doc(b.id).set(b); }
  async deleteAllBets() {
    const w = this.fs.bulkWriter();
    const snap = await this.bets().get();
    snap.docs.forEach((d) => w.delete(d.ref));
    await w.close();
  }
}

export class GcsVideoStore implements VideoStore {
  private storage = new Storage();
  private cache = new Map<string, { url: string; expires: number }>();
  private bucket: string;
  constructor(bucket: string) {
    this.bucket = bucket;
  }

  async createUpload(raceId: string, fileName: string, contentType: string): Promise<UploadTarget> {
    const objectPath = `videos/${raceId}/${Date.now()}-${safeName(fileName)}`;
    const [uploadUrl] = await this.storage.bucket(this.bucket).file(objectPath).getSignedUrl({
      version: 'v4',
      action: 'write',
      expires: Date.now() + 2 * 60 * 60 * 1000,
      contentType,
    });
    return { uploadUrl, method: 'PUT', headers: { 'Content-Type': contentType }, objectPath };
  }

  async playbackUrl(objectPath: string): Promise<string> {
    const hit = this.cache.get(objectPath);
    if (hit && hit.expires - Date.now() > 3 * 60 * 60 * 1000) return hit.url;
    const expires = Date.now() + 12 * 60 * 60 * 1000;
    const [url] = await this.storage.bucket(this.bucket).file(objectPath).getSignedUrl({
      version: 'v4', action: 'read', expires,
    });
    this.cache.set(objectPath, { url, expires });
    return url;
  }

  async putObject(objectPath: string, data: Buffer, contentType: string) {
    await this.storage.bucket(this.bucket).file(objectPath).save(data, { contentType, resumable: false });
  }

  async exists(objectPath: string) {
    const [ok] = await this.storage.bucket(this.bucket).file(objectPath).exists();
    return ok;
  }

  async remove(objectPath: string) {
    this.cache.delete(objectPath);
    await this.storage.bucket(this.bucket).file(objectPath).delete({ ignoreNotFound: true });
  }
}
