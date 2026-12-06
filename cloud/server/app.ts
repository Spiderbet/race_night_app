import express, { type NextFunction, type Request, type Response } from 'express';
import { randomUUID } from 'node:crypto';
import { createWriteStream, existsSync } from 'node:fs';
import { mkdir } from 'node:fs/promises';
import path from 'node:path';
import { pipeline } from 'node:stream/promises';
import type { AdminRace, Bet, DisplayState, Overview, Phase, Race } from '../shared/types.ts';
import { PHASES } from '../shared/types.ts';
import { LIBRARY_PREFIX, PRESETS, type PresetInfo } from '../shared/presets.ts';
import { Auth } from './auth.ts';
import {
  advance, autoAdvance, back, currentRace, displayState, RuleError, sortedRaces, unitsFor,
  validateResult, validateRunners, type Changes, type DB,
} from './engine.ts';
import { LocalVideoStore } from './store/file.ts';
import type { Store, VideoStore } from './store/types.ts';

export interface AppOptions {
  store: Store;
  videos: VideoStore;
  password: string;
  secret: string;
  webDir?: string;
  now?: () => number;
}

const id = () => randomUUID().replace(/-/g, '').slice(0, 16);

export async function createApp(opts: AppOptions) {
  const { store, videos } = opts;
  const now = opts.now ?? Date.now;
  const auth = new Auth(opts.password, opts.secret);
  const db: DB = await store.load();

  // ---- serialised mutations + broadcast -------------------------------------------------
  let queue: Promise<unknown> = Promise.resolve();
  function mutate<T>(fn: () => Promise<T> | T): Promise<T> {
    const run = queue.then(fn);
    queue = run.catch(() => undefined);
    return run.then(async (v) => { await broadcast(); return v; });
  }
  async function persist(c: Changes) {
    const jobs: Promise<void>[] = [];
    if (c.meta) jobs.push(store.saveMeta(db.meta));
    for (const r of c.races ?? []) jobs.push(store.saveRace(r));
    await Promise.all(jobs);
  }

  async function videoUrlFor(race: Race | null): Promise<string | null> {
    if (!race?.video) return null;
    try { return await videos.playbackUrl(race.video.objectPath); } catch (e) { console.error('video url', e); return null; }
  }
  /** Uploaded videos belong to their race; library videos are shared and never deleted. */
  async function removeOwnVideo(objectPath: string) {
    if (objectPath.startsWith('videos/')) await videos.remove(objectPath);
  }
  async function state(): Promise<DisplayState> {
    return displayState(db, now(), await videoUrlFor(currentRace(db)));
  }

  const clients = new Set<Response>();
  let lastPayload = '';
  async function broadcast() {
    if (!clients.size) return;
    const payload = JSON.stringify(await state());
    lastPayload = payload;
    for (const res of clients) res.write(`event: state\ndata: ${payload}\n\n`);
  }

  // Settle automatically once the race video has finished playing.
  const ticker = setInterval(() => {
    if (db.meta.phase !== 'racing') return;
    mutate(async () => {
      const c = autoAdvance(db, now());
      if (c) await persist(c);
    }).catch((e) => console.error('auto advance', e));
  }, 1000);
  ticker.unref();

  // ---- app ---------------------------------------------------------------------------------
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', true);
  app.use(express.json({ limit: '200kb' }));

  const wrap = (fn: (req: Request, res: Response) => Promise<unknown>) =>
    (req: Request, res: Response, next: NextFunction) => { fn(req, res).catch(next); };

  function requireAuth(req: Request, res: Response, next: NextFunction) {
    const h = req.get('authorization') ?? '';
    if (auth.verify(h.replace(/^Bearer\s+/i, ''))) return next();
    res.status(401).json({ error: 'Please log in again.' });
  }

  app.get('/api/health', (_req, res) => { res.json({ ok: true }); });

  app.post('/api/auth/login', (req, res) => {
    if (!auth.check(req.body?.password)) {
      setTimeout(() => res.status(401).json({ error: 'Wrong password.' }), 400);
      return;
    }
    res.json({ token: auth.issue() });
  });

  // ---- public (TV) ------------------------------------------------------------------------
  app.get('/api/public/state', wrap(async (_req, res) => {
    res.set('Cache-Control', 'no-store').json(await state());
  }));

  app.get('/api/public/stream', wrap(async (req, res) => {
    res.writeHead(200, {
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-store',
      Connection: 'keep-alive',
      'X-Accel-Buffering': 'no',
    });
    res.write(`retry: 2000\nevent: state\ndata: ${JSON.stringify(await state())}\n\n`);
    clients.add(res);
    const ping = setInterval(() => res.write(`: ping ${now()}\n\n`), 20_000);
    req.on('close', () => { clearInterval(ping); clients.delete(res); });
  }));

  // ---- POS + admin -------------------------------------------------------------------------
  const api = express.Router();
  api.use(requireAuth);

  async function adminRace(r: Race): Promise<AdminRace> {
    const units = unitsFor(db, r.id);
    return {
      ...r,
      tickets: Object.values(units).reduce((a, b) => a + b, 0),
      units,
      video: r.video ? { ...r.video, url: (await videoUrlFor(r)) ?? '' } : null,
    };
  }
  async function overview(): Promise<Overview> {
    return {
      config: db.config,
      phase: db.meta.phase,
      currentRaceId: db.meta.currentRaceId,
      races: await Promise.all(sortedRaces(db).map(adminRace)),
      state: await state(),
    };
  }
  const findRace = (raceId: string) => {
    const r = db.races.find((x) => x.id === raceId);
    if (!r) throw new RuleError('Race not found.', 404);
    return r;
  };
  const phaseArg = (v: unknown): Phase | undefined =>
    PHASES.includes(v as Phase) ? (v as Phase) : undefined;

  api.get('/admin/overview', wrap(async (_req, res) => { res.json(await overview()); }));

  // Bets ---------------------------------------------------------------------------------------
  const byClientId = new Map<string, Bet[]>();
  for (const b of db.bets) if (b.clientId) byClientId.set(b.clientId, [...(byClientId.get(b.clientId) ?? []), b]);

  api.post('/bets', wrap(async (req, res) => {
    const { raceId, runner } = req.body ?? {};
    const count = Math.max(1, Math.min(20, Math.floor(Number(req.body?.count ?? 1)) || 1));
    const clientId = typeof req.body?.clientId === 'string' ? req.body.clientId.slice(0, 64) : null;
    const out = await mutate(async () => {
      if (clientId && byClientId.has(clientId)) return byClientId.get(clientId)!;
      const race = findRace(String(raceId));
      if (db.meta.phase !== 'betting' || db.meta.currentRaceId !== race.id) {
        throw new RuleError('Betting is closed for this race.');
      }
      const n = Number(runner);
      if (!race.runners.some((r) => r.number === n)) throw new RuleError('Unknown runner.', 400);
      const created: Bet[] = [];
      for (let i = 0; i < count; i++) {
        created.push({
          id: id(), ticketNo: db.meta.nextTicketNo++, raceId: race.id, runner: n,
          stake: db.config.stake, createdAt: now(), voided: false, clientId,
        });
      }
      db.bets.push(...created);
      if (clientId) byClientId.set(clientId, created);
      await Promise.all([...created.map((b) => store.saveBet(b)), store.saveMeta(db.meta)]);
      return created;
    });
    const race = findRace(out[0].raceId);
    res.json({
      tickets: out,
      race: { id: race.id, order: race.order, name: race.name },
      runner: race.runners.find((r) => r.number === out[0].runner),
    });
  }));

  api.post('/bets/:id/void', wrap(async (req, res) => {
    await mutate(async () => {
      const bet = db.bets.find((b) => b.id === req.params.id);
      if (!bet) throw new RuleError('Ticket not found.', 404);
      if (db.meta.phase !== 'betting' || db.meta.currentRaceId !== bet.raceId) {
        throw new RuleError('Tickets can only be voided while betting is open.');
      }
      bet.voided = true;
      await store.saveBet(bet);
    });
    res.json({ ok: true });
  }));

  api.get('/bets', (req, res) => {
    const raceId = String(req.query.raceId ?? db.meta.currentRaceId ?? '');
    const bets = db.bets.filter((b) => b.raceId === raceId).sort((a, b) => b.ticketNo - a.ticketNo);
    res.json({ bets });
  });

  // Phase control ------------------------------------------------------------------------------
  api.post('/control/advance', wrap(async (req, res) => {
    await mutate(async () => persist(advance(db, now(), phaseArg(req.body?.expect))));
    res.json({ phase: db.meta.phase });
  }));
  api.post('/control/back', wrap(async (req, res) => {
    await mutate(async () => persist(back(db, phaseArg(req.body?.expect))));
    res.json({ phase: db.meta.phase });
  }));

  // Setup --------------------------------------------------------------------------------------
  api.put('/admin/config', wrap(async (req, res) => {
    const b = req.body ?? {};
    await mutate(async () => {
      const c = db.config;
      if (typeof b.title === 'string') c.title = b.title.trim().slice(0, 60) || 'Race Night';
      if (b.theme === 'classic' || b.theme === 'christmas') c.theme = b.theme;
      if (b.stake !== undefined) {
        const s = Math.round(Number(b.stake));
        if (!(s >= 1 && s <= 100_00)) throw new RuleError('Stake must be between 1p and £100.', 400);
        if (db.bets.length && s !== c.stake) throw new RuleError('Stake can only change before any tickets are sold.');
        c.stake = s;
      }
      if (b.charityPct !== undefined) {
        const p = Number(b.charityPct);
        if (!(p >= 0 && p <= 100)) throw new RuleError('Charity % must be 0–100.', 400);
        c.charityPct = p;
      }
      if (b.roundTo !== undefined) {
        const r = Math.round(Number(b.roundTo));
        if (![1, 10, 50, 100, 500].includes(r)) throw new RuleError('Round to must be 1p, 10p, 50p, £1 or £5.', 400);
        c.roundTo = r;
      }
      await store.saveConfig(c);
    });
    res.json(db.config);
  }));

  api.post('/admin/races', wrap(async (req, res) => {
    const race = await mutate(async () => {
      const r: Race = {
        id: id(),
        order: db.races.reduce((m, x) => Math.max(m, x.order), 0) + 1,
        name: String(req.body?.name ?? '').trim().slice(0, 60) || `Race ${db.races.length + 1}`,
        runners: validateRunners(req.body?.runners),
        video: null,
        result: req.body?.result ? validateResult(req.body.result) : [],
        status: 'pending',
        doneAt: null,
        settlement: null,
      };
      db.races.push(r);
      await store.saveRace(r);
      return r;
    });
    res.status(201).json(await adminRace(race));
  }));

  // ---- pre-made races (shared/presets.ts, videos in the library/ folder) ----------------
  api.get('/admin/presets', wrap(async (_req, res) => {
    const out: PresetInfo[] = await Promise.all(PRESETS.map(async (p) => {
      const objectPath = LIBRARY_PREFIX + p.fileName;
      const videoReady = await videos.exists(objectPath).catch(() => false);
      return {
        key: p.key, name: p.name, theme: p.theme, fileName: p.fileName, videoReady,
        videoUrl: videoReady ? await videos.playbackUrl(objectPath).catch(() => null) : null,
        loaded: db.races.some((r) => r.name === p.name),
      };
    }));
    res.json(out);
  }));

  api.post('/admin/presets/:key', wrap(async (req, res) => {
    const p = PRESETS.find((x) => x.key === String(req.params.key));
    if (!p) throw new RuleError('No such pre-made race.', 404);
    const objectPath = LIBRARY_PREFIX + p.fileName;
    const videoReady = await videos.exists(objectPath).catch(() => false);
    const race = await mutate(async () => {
      if (db.races.some((r) => r.name === p.name)) throw new RuleError(`"${p.name}" is already in the race list.`);
      const r: Race = {
        id: id(),
        order: db.races.reduce((m, x) => Math.max(m, x.order), 0) + 1,
        name: p.name,
        runners: validateRunners(p.runners.map((name) => ({ name }))),
        video: videoReady
          ? { objectPath, fileName: p.fileName, durationSec: Math.max(0, Number(req.body?.durationSec) || 0) }
          : null,
        result: validateResult(p.result),
        status: 'pending',
        doneAt: null,
        settlement: null,
      };
      db.races.push(r);
      await store.saveRace(r);
      return r;
    });
    res.status(201).json(await adminRace(race));
  }));

  api.put('/admin/races/:id', wrap(async (req, res) => {
    const race = await mutate(async () => {
      const r = findRace(String(req.params.id));
      const b = req.body ?? {};
      if (typeof b.name === 'string') r.name = b.name.trim().slice(0, 60) || r.name;
      if (b.runners !== undefined) r.runners = validateRunners(b.runners);
      if (b.result !== undefined) {
        if (r.status === 'done') throw new RuleError('This race has been settled. Undo the result first.');
        r.result = validateResult(b.result);
      }
      await store.saveRace(r);
      return r;
    });
    res.json(await adminRace(race));
  }));

  api.delete('/admin/races/:id', wrap(async (req, res) => {
    await mutate(async () => {
      const r = findRace(String(req.params.id));
      if (r.status !== 'pending' || db.bets.some((b) => b.raceId === r.id)) {
        throw new RuleError('Only races that have not started can be deleted.');
      }
      db.races = db.races.filter((x) => x.id !== r.id);
      sortedRaces(db).forEach((x, i) => { x.order = i + 1; });
      await Promise.all([store.deleteRace(r.id), ...db.races.map((x) => store.saveRace(x))]);
      if (r.video) await removeOwnVideo(r.video.objectPath).catch(() => undefined);
    });
    res.json({ ok: true });
  }));

  api.post('/admin/races/reorder', wrap(async (req, res) => {
    await mutate(async () => {
      const ids: string[] = Array.isArray(req.body?.ids) ? req.body.ids.map(String) : [];
      if (ids.length !== db.races.length || !db.races.every((r) => ids.includes(r.id))) {
        throw new RuleError('Reorder must list every race once.', 400);
      }
      ids.forEach((rid, i) => { findRace(rid).order = i + 1; });
      await Promise.all(db.races.map((r) => store.saveRace(r)));
    });
    res.json({ ok: true });
  }));

  api.post('/admin/races/:id/video/upload-url', wrap(async (req, res) => {
    const r = findRace(String(req.params.id));
    const contentType = String(req.body?.contentType || 'video/mp4');
    if (!contentType.startsWith('video/')) throw new RuleError('Please upload a video file (MP4).', 400);
    res.json(await videos.createUpload(r.id, String(req.body?.fileName ?? 'video.mp4'), contentType, req.get('authorization') ?? ''));
  }));

  api.put('/admin/races/:id/video', wrap(async (req, res) => {
    const race = await mutate(async () => {
      const r = findRace(String(req.params.id));
      const objectPath = String(req.body?.objectPath ?? '');
      const library = PRESETS.some((p) => LIBRARY_PREFIX + p.fileName === objectPath);
      if (!library && !objectPath.startsWith(`videos/${r.id}/`)) throw new RuleError('Bad video path.', 400);
      const old = r.video;
      r.video = {
        objectPath,
        fileName: String(req.body?.fileName ?? 'video.mp4').slice(0, 120),
        durationSec: Math.max(0, Number(req.body?.durationSec) || 0),
      };
      await store.saveRace(r);
      if (old && old.objectPath !== objectPath) await removeOwnVideo(old.objectPath).catch(() => undefined);
      return r;
    });
    res.json(await adminRace(race));
  }));

  api.delete('/admin/races/:id/video', wrap(async (req, res) => {
    const race = await mutate(async () => {
      const r = findRace(String(req.params.id));
      if (r.video) await removeOwnVideo(r.video.objectPath).catch(() => undefined);
      r.video = null;
      await store.saveRace(r);
      return r;
    });
    res.json(await adminRace(race));
  }));

  api.post('/admin/reset', wrap(async (req, res) => {
    if (req.body?.confirm !== 'RESET') throw new RuleError('Type RESET to confirm.', 400);
    await mutate(async () => {
      db.bets = [];
      byClientId.clear();
      for (const r of db.races) { r.status = 'pending'; r.settlement = null; r.doneAt = null; }
      db.meta = { phase: 'welcome', currentRaceId: null, startedAt: null, nextTicketNo: 1 };
      await store.deleteAllBets();
      await Promise.all([store.saveMeta(db.meta), ...db.races.map((r) => store.saveRace(r))]);
    });
    res.json({ ok: true });
  }));

  // Local-disk video uploads (dev / no GCS).
  if (videos instanceof LocalVideoStore) {
    api.put(/^\/admin\/local-upload\/(.+)$/, wrap(async (req, res) => {
      const objectPath = (req.params as unknown as string[])[0];
      const file = videos.filePath(objectPath);
      await mkdir(path.dirname(file), { recursive: true });
      await pipeline(req, createWriteStream(file));
      res.json({ ok: true });
    }));
  }

  app.use('/api', api);

  if (videos instanceof LocalVideoStore) {
    app.use('/media', (req, res, next) => {
      try { res.sendFile(videos.filePath(decodeURIComponent(req.path.slice(1)))); } catch { next(); }
    });
  }

  // ---- web app ------------------------------------------------------------------------------
  if (opts.webDir && existsSync(opts.webDir)) {
    const web = opts.webDir;
    app.use(express.static(web, { index: false, maxAge: '1h', setHeaders(res, p) {
      if (p.includes(`${path.sep}assets${path.sep}`)) res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
    } }));
    const page = (name: string) => (_req: Request, res: Response) => {
      res.set('Cache-Control', 'no-cache').sendFile(path.join(web, name, 'index.html'));
    };
    app.get(['/display', '/display/'], page('display'));
    app.get(['/admin', '/admin/'], page('admin'));
    app.get('/', (_req, res) => { res.set('Cache-Control', 'no-cache').sendFile(path.join(web, 'index.html')); });
  }

  app.use('/api', (_req, res) => { res.status(404).json({ error: 'Not found.' }); });
  app.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
    if (err instanceof RuleError) { res.status(err.status).json({ error: err.message }); return; }
    console.error(err);
    res.status(500).json({ error: 'Something went wrong. Try again.' });
  });

  return { app, db, close: () => { clearInterval(ticker); for (const c of clients) c.end(); } };
}
