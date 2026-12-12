import { randomBytes } from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createApp } from './app.ts';
import { FileStore, LocalVideoStore } from './store/file.ts';
import type { Store, VideoStore } from './store/types.ts';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..');

const bucket = process.env.VIDEO_BUCKET;
let store: Store;
let videos: VideoStore;
if (bucket) {
  const { FirestoreStore, GcsVideoStore } = await import('./store/gcp.ts');
  store = new FirestoreStore(process.env.FIRESTORE_DATABASE);
  videos = new GcsVideoStore(bucket);
  console.log(`Using Firestore + gs://${bucket}`);
} else {
  const dataDir = process.env.DATA_DIR ?? path.join(root, '.data');
  store = new FileStore(dataDir);
  videos = new LocalVideoStore(dataDir);
  console.log(`Using local storage in ${dataDir}`);
}

const password = process.env.ADMIN_PASSWORD ?? (process.env.NODE_ENV === 'production' ? '' : 'racenight');
if (!password) console.warn('ADMIN_PASSWORD is not set: admin login is disabled.');
const secret = process.env.SESSION_SECRET ?? (password ? `rn:${password}` : randomBytes(32).toString('hex'));

const { app } = await createApp({ store, videos, password, secret, webDir: path.join(root, 'dist') });
const port = Number(process.env.PORT ?? 8080);
app.listen(port, () => console.log(`Race Night listening on :${port}`));
