import express, { type NextFunction, type Request, type Response } from 'express';
import { randomUUID } from 'node:crypto';
import { createWriteStream, existsSync } from 'node:fs';
import { mkdir } from 'node:fs/promises';
import path from 'node:path';
import { pipeline } from 'node:stream/promises';
import type {
  AdminRace, Bet, Clip, ClipKind, DisplayState, HostItem, HostView, Overview, Phase, Race, RaceHost,
} from '../shared/types.ts';
import { PHASES } from '../shared/types.ts';
import { LIBRARY_PREFIX, PRESETS, type PresetInfo } from '../shared/presets.ts';
import { Auth } from './auth.ts';
import {
  advance, autoAdvance, back, currentRace, displayState, RuleError, sortedRaces, unitsFor,
  validateResult, validateRunners, type Changes, type DB,
} from './engine.ts';
import {
  avatarStatus, checkKey, CLIP_KINDS, CLIP_LABELS, clipStatus, draftClip, draftFinale, draftWelcome, listVoices, MODELS, speak,
} from './host.ts';
import { emptyClip } from './engine.ts';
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
  /** Uploaded videos and host audio belong to us; library videos are shared and never deleted. */
  async function removeOwnVideo(objectPath: string) {
    if (/^(videos|audio|avatar)\//.test(objectPath)) await videos.remove(objectPath);
  }

  // ---- Virtual Host cues: what the TV should say now ------------------------------------------
  let cueSeq = now();
  let cue: { id: number; at: number; parts: { audio: string; video: string | null }[] } | null = null;
  function setCue(clips: (Clip | undefined)[]) {
    if (!db.host.enabled) return;
    const parts = clips.flatMap((c) => (c?.audio
      ? [{ audio: c.audio.path, video: avatarStatus(c) === 'ready' ? c.avatar!.path : null }]
      : []));
    cue = { id: ++cueSeq, at: now(), parts };
  }
  function clipsFor(phase: Phase, prev: Phase | null): (Clip | undefined)[] {
    const race = currentRace(db);
    switch (phase) {
      case 'welcome': return [db.host.welcome]; // only reached by "replay" before the night starts
      case 'betting': return [...(prev === 'welcome' ? [db.host.welcome] : []), race?.host?.intro];
      case 'closed': return [race?.host?.closed];
      case 'result': return [race?.host?.result];
      case 'finale': return [db.host.finale];
      default: return [];
    }
  }
  /** After a phase change: announce the new phase (moving backwards just stops the host). */
  function onPhase(prev: Phase, forward: boolean) {
    if (prev === db.meta.phase) return;
    setCue(forward ? clipsFor(db.meta.phase, prev) : []);
  }

  /** What the TV (and anyone with the link) sees: while betting is open, per-runner ticket counts
   *  are hidden so nobody can work out the odds. Totals stay. The POS and admin use `state()`. */
  async function publicState(): Promise<DisplayState> {
    const s = await state();
    if (s.phase === 'betting' && s.race) s.race = { ...s.race, runners: s.race.runners.map((r) => ({ ...r, tickets: 0 })) };
    return s;
  }
  async function state(): Promise<DisplayState> {
    const s = displayState(db, now(), await videoUrlFor(currentRace(db)));
    if (db.host.enabled && cue) {
      const sign = (p: string | null) => (p ? videos.playbackUrl(p).catch(() => null) : Promise.resolve(null));
      const parts = await Promise.all(cue.parts.map(async (p) => ({ audio: await sign(p.audio), video: await sign(p.video) })));
      const ok = parts.filter((p): p is { audio: string; video: string | null } => !!p.audio);
      const anyVideo = ok.some((p) => p.video);
      s.host.cue = {
        id: cue.id, at: cue.at, urls: ok.map((p) => p.audio), videos: ok.map((p) => p.video),
        walkOn: anyVideo ? await sign(db.host.walkOn ?? null) : null,
        walkOff: anyVideo ? await sign(db.host.walkOff ?? null) : null,
      };
    }
    return s;
  }

  const clients = new Set<Response>();
  let lastPayload = '';
  async function broadcast() {
    if (!clients.size) return;
    const payload = JSON.stringify(await publicState());
    lastPayload = payload;
    for (const res of clients) res.write(`event: state\ndata: ${payload}\n\n`);
  }

  // Settle automatically once the race video has finished playing.
  const ticker = setInterval(() => {
    if (db.meta.phase !== 'racing') return;
    mutate(async () => {
      const c = autoAdvance(db, now());
      if (c) { await persist(c); onPhase('racing', true); }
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
    res.set('Cache-Control', 'no-store').json(await publicState());
  }));

  app.get('/api/public/stream', wrap(async (req, res) => {
    res.writeHead(200, {
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-store',
      Connection: 'keep-alive',
      'X-Accel-Buffering': 'no',
    });
    res.write(`retry: 2000\nevent: state\ndata: ${JSON.stringify(await publicState())}\n\n`);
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
    await mutate(async () => {
      const prev = db.meta.phase;
      await persist(advance(db, now(), phaseArg(req.body?.expect)));
      onPhase(prev, true);
    });
    res.json({ phase: db.meta.phase });
  }));
  api.post('/control/back', wrap(async (req, res) => {
    await mutate(async () => {
      const prev = db.meta.phase;
      await persist(back(db, phaseArg(req.body?.expect)));
      onPhase(prev, false);
    });
    res.json({ phase: db.meta.phase });
  }));
  api.post('/control/announce', wrap(async (req, res) => {
    const action = req.body?.action;
    if (action !== 'replay' && action !== 'stop') throw new RuleError('Unknown announcement action.', 400);
    if (!db.host.enabled) throw new RuleError('The Virtual Host is switched off. Turn it on in admin.');
    await mutate(async () => setCue(action === 'replay' ? clipsFor(db.meta.phase, null) : []));
    res.json({ ok: true });
  }));

  // Virtual Host setup ---------------------------------------------------------------------------
  type Target = { clip: Clip; save: () => Promise<void>; draft: () => string; group: string; label: string };
  function targets(): [string, Target][] {
    const out: [string, Target][] = [];
    const races = sortedRaces(db);
    const saveHost = () => store.saveHost(db.host);
    out.push(['welcome', { clip: db.host.welcome, save: saveHost, draft: () => draftWelcome(db.config, races.length), group: 'The night', label: 'Welcome (start of the night)' }]);
    for (const r of races) {
      r.host ??= { intro: emptyClip(), closed: emptyClip(), result: emptyClip() };
      for (const kind of CLIP_KINDS) {
        out.push([`${r.id}:${kind}`, {
          clip: r.host[kind], save: () => store.saveRace(r), draft: () => draftClip(kind as ClipKind, r, races.length),
          group: `Race ${r.order}: ${r.name}`, label: CLIP_LABELS[kind],
        }]);
      }
    }
    out.push(['finale', { clip: db.host.finale, save: saveHost, draft: () => draftFinale(db.config), group: 'End of the night', label: 'Goodnight (after the last race)' }]);
    return out;
  }
  function findTarget(key: unknown): Target {
    const t = targets().find(([k]) => k === key);
    if (!t) throw new RuleError('Announcement not found.', 404);
    return t[1];
  }
  async function hostItem(key: string, t: Target): Promise<HostItem> {
    return {
      target: key, group: t.group, label: t.label, text: t.clip.text,
      status: clipStatus(t.clip, db.host),
      url: t.clip.audio ? await videos.playbackUrl(t.clip.audio.path).catch(() => null) : null,
      avatar: avatarStatus(t.clip),
      videoUrl: t.clip.avatar ? await videos.playbackUrl(t.clip.avatar.path).catch(() => null) : null,
    };
  }
  async function hostView(): Promise<HostView> {
    const h = db.host;
    return {
      hasKey: !!db.secrets.elevenLabsKey, enabled: h.enabled, voiceId: h.voiceId, voiceName: h.voiceName,
      modelId: h.modelId, models: MODELS,
      avatarImageUrl: h.avatarImage ? await videos.playbackUrl(h.avatarImage).catch(() => null) : null,
      walkOnUrl: h.walkOn ? await videos.playbackUrl(h.walkOn).catch(() => null) : null,
      walkOffUrl: h.walkOff ? await videos.playbackUrl(h.walkOff).catch(() => null) : null,
      items: await Promise.all(targets().map(([k, t]) => hostItem(k, t))),
    };
  }
  const needKey = () => {
    if (!db.secrets.elevenLabsKey) throw new RuleError('Add your ElevenLabs API key first.', 400);
    return db.secrets.elevenLabsKey;
  };

  api.get('/admin/host', wrap(async (_req, res) => {
    // Draft empty scripts, and keep untouched drafts up to date (race count, names, results).
    await mutate(async () => {
      const saves = new Set<() => Promise<void>>();
      for (const [, t] of targets()) {
        if (t.clip.auto || !t.clip.text.trim()) {
          const d = t.draft();
          if (d !== t.clip.text || !t.clip.auto) { t.clip.text = d; t.clip.auto = true; saves.add(t.save); }
        }
      }
      await Promise.all([...saves].map((f) => f()));
    });
    res.json(await hostView());
  }));

  api.put('/admin/host', wrap(async (req, res) => {
    const b = req.body ?? {};
    if (typeof b.apiKey === 'string') {
      const key = b.apiKey.trim();
      if (key) await checkKey(key);
      await mutate(async () => { db.secrets.elevenLabsKey = key || null; await store.saveSecrets(db.secrets); });
    }
    await mutate(async () => {
      const h = db.host;
      if (typeof b.enabled === 'boolean') {
        h.enabled = b.enabled;
        if (!h.enabled) cue = null;
      }
      if (typeof b.voiceId === 'string' && b.voiceId) {
        h.voiceId = b.voiceId.slice(0, 64);
        h.voiceName = typeof b.voiceName === 'string' ? b.voiceName.slice(0, 80) : null;
      }
      if (typeof b.modelId === 'string' && MODELS.some((m) => m.id === b.modelId)) h.modelId = b.modelId;
      await store.saveHost(h);
    });
    res.json(await hostView());
  }));

  api.get('/admin/host/voices', wrap(async (req, res) => {
    res.json(await listVoices(needKey(), req.query.all === '1'));
  }));

  api.put('/admin/host/script', wrap(async (req, res) => {
    const key = String(req.body?.target ?? '');
    const item = await mutate(async () => {
      const t = findTarget(key);
      const redraft = req.body?.redraft === true;
      t.clip.text = redraft ? t.draft() : String(req.body?.text ?? '').slice(0, 4000);
      t.clip.auto = redraft;
      await t.save();
      return hostItem(key, t);
    });
    res.json(item);
  }));

  api.post('/admin/host/generate', wrap(async (req, res) => {
    const key = String(req.body?.target ?? '');
    const apiKey = needKey();
    const { voiceId, modelId } = db.host;
    if (!voiceId) throw new RuleError('Choose a voice first.', 400);
    const text = findTarget(key).clip.text.trim();
    if (!text) throw new RuleError('This announcement has no script yet.', 400);
    const audio = await speak(apiKey, voiceId, modelId, text);
    const objectPath = `audio/${key.replace(/[^a-z0-9]+/gi, '-')}-${now()}.mp3`;
    await videos.putObject(objectPath, audio, 'audio/mpeg');
    const item = await mutate(async () => {
      const t = findTarget(key);
      const old = t.clip.audio;
      t.clip.audio = { path: objectPath, text: t.clip.text.trim() === text ? t.clip.text : text, voiceId, modelId, at: now() };
      const oldAvatar = t.clip.avatar;
      t.clip.avatar = null; // it lip-syncs the old audio
      await t.save();
      if (old) await removeOwnVideo(old.path).catch(() => undefined);
      if (oldAvatar) await removeOwnVideo(oldAvatar.path).catch(() => undefined);
      return hostItem(key, t);
    });
    res.json(item);
  }));

  /**
   * Upload ready-made voice audio for an announcement (body: MP3 bytes) in place of generating it,
   * e.g. to put back the exact audio an existing host video lip-syncs to.
   */
  api.put('/admin/host/audio/:target', express.raw({ type: () => true, limit: '10mb' }), wrap(async (req, res) => {
    const key = String(req.params.target);
    findTarget(key);
    const data = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
    // MP3: an ID3 tag, or straight into an MPEG audio frame (11 sync bits).
    const mp3 = data.subarray(0, 3).toString('latin1') === 'ID3' || (data[0] === 0xff && (data[1] & 0xe0) === 0xe0);
    if (data.length < 1000 || !mp3) throw new RuleError('That file is not an MP3.', 400);
    const objectPath = `audio/${key.replace(/[^a-z0-9]+/gi, '-')}-${now()}.mp3`;
    await videos.putObject(objectPath, data, 'audio/mpeg');
    const item = await mutate(async () => {
      const t = findTarget(key);
      const old = t.clip.audio;
      const oldAvatar = t.clip.avatar;
      t.clip.audio = { path: objectPath, text: t.clip.text, voiceId: db.host.voiceId ?? 'uploaded', modelId: db.host.modelId, at: now() };
      t.clip.avatar = null; // it lip-syncs the old audio
      await t.save();
      if (old) await removeOwnVideo(old.path).catch(() => undefined);
      if (oldAvatar) await removeOwnVideo(oldAvatar.path).catch(() => undefined);
      return hostItem(key, t);
    });
    res.json(item);
  }));

  // Avatar videos: lip-synced clips of the host, made outside the app (e.g. HeyGen in ElevenLabs).
  const AVATAR_MAX = 30 * 1024 * 1024;
  /** Checks and stores an avatar video; returns its object path. */
  async function storeAvatarVideo(name: string, data: Buffer) {
    if (data.length < 1000 || data.length > AVATAR_MAX) throw new RuleError('The video must be under 30 MB.', 400);
    // MP4 carries an 'ftyp' box near the start; WebM (which can be transparent) starts with the EBML magic.
    const kind = data.subarray(4, 8).toString('latin1') === 'ftyp' ? 'mp4'
      : data.subarray(0, 4).equals(Buffer.from([0x1a, 0x45, 0xdf, 0xa3])) ? 'webm' : null;
    if (!kind) throw new RuleError('That file is not an MP4 or WebM video.', 400);
    const objectPath = `avatar/${name.replace(/[^a-z0-9]+/gi, '-')}-${now()}.${kind}`;
    await videos.putObject(objectPath, data, `video/${kind}`);
    return objectPath;
  }
  async function attachAvatar(key: string, data: Buffer, audioAt: number) {
    const objectPath = await storeAvatarVideo(key, data);
    return mutate(async () => {
      const t = findTarget(key);
      if (t.clip.audio?.at !== audioAt) {
        await removeOwnVideo(objectPath).catch(() => undefined);
        throw new RuleError('The voice for this announcement changed while uploading. Make the video again.', 409);
      }
      const old = t.clip.avatar;
      t.clip.avatar = { path: objectPath, audioAt, at: now() };
      await t.save();
      if (old) await removeOwnVideo(old.path).catch(() => undefined);
      return hostItem(key, t);
    });
  }
  const audioAtFor = (key: string) => {
    const a = findTarget(key).clip.audio;
    if (!a) throw new RuleError('Make the voice audio for this announcement first: the video must lip-sync to it.', 400);
    return a.at;
  };

  /** Fetch a finished video from a link (e.g. the signed download URL of a HeyGen render). */
  api.post('/admin/host/avatar', wrap(async (req, res) => {
    const key = String(req.body?.target ?? '');
    const audioAt = audioAtFor(key);
    let url: URL;
    try { url = new URL(String(req.body?.url ?? '')); } catch { throw new RuleError('Give a link to the video.', 400); }
    if (url.protocol !== 'https:') throw new RuleError('The link must start with https://', 400);
    const r = await fetch(url, { signal: AbortSignal.timeout(60_000) }).catch(() => null);
    if (!r?.ok) throw new RuleError(`Could not download the video${r ? ` (HTTP ${r.status})` : ''}.`, 502);
    if (Number(r.headers.get('content-length') ?? 0) > AVATAR_MAX) throw new RuleError('The video must be under 30 MB.', 400);
    res.json(await attachAvatar(key, Buffer.from(await r.arrayBuffer()), audioAt));
  }));

  /** Upload a video file straight from the admin page (body: the MP4 bytes). */
  api.post('/admin/host/avatar/:target', express.raw({ type: () => true, limit: AVATAR_MAX }), wrap(async (req, res) => {
    const key = String(req.params.target);
    const audioAt = audioAtFor(key);
    res.json(await attachAvatar(key, Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0), audioAt));
  }));

  api.delete('/admin/host/avatar/:target', wrap(async (req, res) => {
    const key = String(req.params.target);
    const item = await mutate(async () => {
      const t = findTarget(key);
      const old = t.clip.avatar;
      t.clip.avatar = null;
      await t.save();
      if (old) await removeOwnVideo(old.path).catch(() => undefined);
      return hostItem(key, t);
    });
    res.json(item);
  }));

  /** The shared walk-on / walk-off clips (body: the video bytes). */
  const walkField = (which: string) => {
    if (which !== 'on' && which !== 'off') throw new RuleError('Use "on" or "off".', 404);
    return which === 'on' ? 'walkOn' as const : 'walkOff' as const;
  };
  api.post('/admin/host/walk/:which', express.raw({ type: () => true, limit: AVATAR_MAX }), wrap(async (req, res) => {
    const field = walkField(String(req.params.which));
    const objectPath = await storeAvatarVideo(field, Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0));
    await mutate(async () => {
      const old = db.host[field];
      db.host[field] = objectPath;
      await store.saveHost(db.host);
      if (old) await removeOwnVideo(old).catch(() => undefined);
    });
    res.json(await hostView());
  }));
  api.delete('/admin/host/walk/:which', wrap(async (req, res) => {
    const field = walkField(String(req.params.which));
    await mutate(async () => {
      const old = db.host[field];
      db.host[field] = null;
      await store.saveHost(db.host);
      if (old) await removeOwnVideo(old).catch(() => undefined);
    });
    res.json(await hostView());
  }));

  /** The host's picture (body: PNG/JPEG bytes). Shown in the admin as the source for avatar videos. */
  api.put('/admin/host/avatar-image', express.raw({ type: ['image/png', 'image/jpeg', 'image/webp'], limit: '15mb' }), wrap(async (req, res) => {
    const data = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
    if (data.length < 100) throw new RuleError('Upload a PNG or JPEG picture.', 400);
    const type = String(req.get('content-type'));
    const ext = type.includes('png') ? 'png' : type.includes('webp') ? 'webp' : 'jpg';
    const objectPath = `avatar/host-picture-${now()}.${ext}`;
    await videos.putObject(objectPath, data, type);
    await mutate(async () => {
      const old = db.host.avatarImage;
      db.host.avatarImage = objectPath;
      await store.saveHost(db.host);
      if (old) await removeOwnVideo(old).catch(() => undefined);
    });
    res.json(await hostView());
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
      const kept = db.host.presetClips?.[p.name];
      if (kept) {
        r.host = kept;
        delete db.host.presetClips![p.name];
      }
      db.races.push(r);
      await store.saveRace(r);
      if (kept) await store.saveHost(db.host);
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
      const dropClips = async (h: RaceHost | undefined) => {
        for (const c of Object.values(h ?? {})) {
          if (c.audio) await removeOwnVideo(c.audio.path).catch(() => undefined);
          if (c.avatar) await removeOwnVideo(c.avatar.path).catch(() => undefined);
        }
      };
      const keep = r.host && PRESETS.some((p) => p.name === r.name) && Object.values(r.host).some((c) => c.audio);
      if (keep) {
        // A pre-made race keeps its host clips for when it is loaded again.
        const lib = (db.host.presetClips ??= {});
        await dropClips(lib[r.name]);
        lib[r.name] = r.host!;
        await store.saveHost(db.host);
      } else {
        await dropClips(r.host);
      }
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
      cue = null;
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
