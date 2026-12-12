import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { createApp } from './app.ts';
import { FileStore, LocalVideoStore } from './store/file.ts';

test('API: login, setup, sell, run a race, persist', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'rn-'));
  const mk = () => createApp({ store: new FileStore(dir), videos: new LocalVideoStore(dir), password: 'pw', secret: 's' });
  const { app, close } = await mk();
  const server = app.listen(0);
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api`;
  let token = '';
  const call = async (method: string, p: string, body?: unknown) => {
    const r = await fetch(base + p, {
      method, headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: body ? JSON.stringify(body) : undefined,
    });
    return { status: r.status, json: await r.json() };
  };
  try {
    assert.equal((await call('POST', '/auth/login', { password: 'nope' })).status, 401);
    assert.equal((await call('GET', '/admin/overview')).status, 401);
    token = (await call('POST', '/auth/login', { password: 'pw' })).json.token;
    const runners = Array.from({ length: 8 }, (_, i) => ({ name: `Horse ${i + 1}` }));
    const r1 = (await call('POST', '/admin/races', { name: 'Sleigh Stakes', runners, result: [3, 1] })).json;
    assert.equal(r1.order, 1);
    assert.equal((await call('POST', '/bets', { raceId: r1.id, runner: 3, clientId: 'x' })).status, 409);
    await call('POST', '/control/advance', { expect: 'welcome' });
    const sold = await call('POST', '/bets', { raceId: r1.id, runner: 3, count: 2, clientId: 'c1' });
    assert.equal(sold.json.tickets.length, 2);
    assert.equal(sold.json.runner.name, 'Horse 3');
    const again = await call('POST', '/bets', { raceId: r1.id, runner: 3, count: 2, clientId: 'c1' });
    assert.deepEqual(again.json.tickets.map((t: { id: string }) => t.id), sold.json.tickets.map((t: { id: string }) => t.id));
    const extra = await call('POST', '/bets', { raceId: r1.id, runner: 1, clientId: 'c2' });
    await call('POST', `/bets/${extra.json.tickets[0].id}/void`);
    await call('POST', '/bets', { raceId: r1.id, runner: 1, count: 3, clientId: 'c3' });
    // The public (TV) feed hides per-runner counts while betting is open; totals and the POS view keep them.
    const open = await (await fetch(`${base}/public/state`)).json();
    assert.equal(open.race.tickets, 5);
    assert.ok(open.race.runners.every((r: { tickets: number }) => r.tickets === 0));
    const posView = (await call('GET', '/admin/overview')).json;
    assert.equal(posView.state.race.runners[2].tickets, 2);
    assert.equal((await call('POST', '/control/advance', { expect: 'welcome' })).status, 409);
    for (const p of ['betting', 'closed', 'racing']) await call('POST', '/control/advance', { expect: p });
    const pub = await (await fetch(`${base}/public/state`)).json();
    assert.equal(pub.phase, 'result');
    assert.equal(pub.race.settlement.perTicket, 200); // £5 pool / 2 tickets = £2.50 -> £2
    assert.equal(pub.race.settlement.carryOut, 100);
  } finally {
    server.close();
    close();
  }
  // Reload from disk.
  const again = await mk();
  assert.equal(again.db.bets.length, 6);
  assert.equal(again.db.meta.phase, 'result');
  again.close();
});

test('API: pre-made races load with runners, result and the shared library video', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'rn-'));
  await mkdir(path.join(dir, 'library'), { recursive: true });
  await writeFile(path.join(dir, 'library', 'Race 09 - The Great British Moan Derby.mp4'), 'x');
  const { app, close } = await createApp({ store: new FileStore(dir), videos: new LocalVideoStore(dir), password: 'pw', secret: 's' });
  const server = app.listen(0);
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api`;
  let token = '';
  const call = async (method: string, p: string, body?: unknown) => {
    const r = await fetch(base + p, {
      method, headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: body ? JSON.stringify(body) : undefined,
    });
    return { status: r.status, json: await r.json() };
  };
  try {
    token = (await call('POST', '/auth/login', { password: 'pw' })).json.token;
    const list = (await call('GET', '/admin/presets')).json;
    assert.equal(list.length, 12);
    assert.deepEqual(list.filter((p: { videoReady: boolean }) => p.videoReady).map((p: { key: string }) => p.key), ['09']);
    const r3 = await call('POST', '/admin/presets/09', { durationSec: 61.5 });
    assert.equal(r3.status, 201);
    assert.equal(r3.json.runners[7].name, 'Sorry Mate');
    assert.deepEqual(r3.json.result, [8, 7, 6, 5]);
    assert.equal(r3.json.video.objectPath, 'library/Race 09 - The Great British Moan Derby.mp4');
    assert.equal(r3.json.video.durationSec, 61.5);
    assert.equal((await call('POST', '/admin/presets/09')).status, 409); // already loaded
    const r1 = (await call('POST', '/admin/presets/01')).json;
    assert.equal(r1.video, null);
    assert.equal(r1.order, 2);
    // Give it a host voice and video.
    const raw = async (method: string, p: string, type: string, data: Buffer) => {
      const r = await fetch(base + p, { method, headers: { 'Content-Type': type, Authorization: `Bearer ${token}` }, body: new Uint8Array(data) });
      return { status: r.status, json: await r.json() };
    };
    const t = encodeURIComponent(`${r3.json.id}:result`);
    assert.equal((await raw('PUT', `/admin/host/audio/${t}`, 'audio/mpeg', Buffer.concat([Buffer.from('ID3'), Buffer.alloc(3000)]))).status, 200);
    const mp4 = Buffer.concat([Buffer.from([0, 0, 0, 24]), Buffer.from('ftypmp42'), Buffer.alloc(2000)]);
    assert.equal((await raw('POST', `/admin/host/avatar/${t}`, 'video/mp4', mp4)).json.avatar, 'ready');
    // Deleting a race never deletes the shared library video, nor a pre-made race's host clips.
    await call('DELETE', `/admin/races/${r3.json.id}`);
    assert.ok(existsSync(path.join(dir, 'library', 'Race 09 - The Great British Moan Derby.mp4')));
    const again = (await call('POST', '/admin/presets/09')).json;
    const item = (await call('GET', '/admin/host')).json.items.find((i: { target: string }) => i.target === `${again.id}:result`);
    assert.equal(item.avatar, 'ready');
    assert.ok(item.url && item.videoUrl);
  } finally {
    server.close();
    close();
  }
});

test('API: Virtual Host drafts scripts, generates audio and cues the TV', async () => {
  // A stand-in for the ElevenLabs API.
  const seen: { path: string; body: string }[] = [];
  const mock = createServer((req, res) => {
    let body = '';
    req.on('data', (c) => { body += c; });
    req.on('end', () => {
      seen.push({ path: req.url ?? '', body });
      if (req.headers['xi-api-key'] !== 'good-key') { res.writeHead(401, { 'Content-Type': 'application/json' }); res.end('{"detail":{"message":"invalid key"}}'); return; }
      if (req.url?.startsWith('/v2/voices')) {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ voices: [{ voice_id: 'v1', name: 'Me', category: 'cloned', preview_url: null }], has_more: false }));
        return;
      }
      res.writeHead(200, { 'Content-Type': 'audio/mpeg' }); res.end(Buffer.from('ID3fake'));
    });
  }).listen(0);
  process.env.ELEVENLABS_BASE = `http://127.0.0.1:${(mock.address() as AddressInfo).port}`;
  const dir = await mkdtemp(path.join(tmpdir(), 'rn-'));
  const { app, close } = await createApp({ store: new FileStore(dir), videos: new LocalVideoStore(dir), password: 'pw', secret: 's' });
  const server = app.listen(0);
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api`;
  let token = '';
  const call = async (method: string, p: string, body?: unknown) => {
    const r = await fetch(base + p, {
      method, headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: body ? JSON.stringify(body) : undefined,
    });
    return { status: r.status, json: await r.json() };
  };
  const pub = async () => (await (await fetch(`${base}/public/state`)).json()).host;
  try {
    token = (await call('POST', '/auth/login', { password: 'pw' })).json.token;
    const race = (await call('POST', '/admin/presets/01')).json;
    const view = (await call('GET', '/admin/host')).json;
    assert.equal(view.items.length, 5);
    const intro = view.items.find((i: { target: string }) => i.target === `${race.id}:intro`);
    assert.match(intro.text, /Race 1: The Mistletoe Mile/);
    assert.match(intro.text, /Trap two, Deck The Hounds/);
    assert.match(view.items.find((i: { target: string }) => i.target === `${race.id}:result`).text, /number 4, Santa's Little Helper/);
    assert.equal(intro.status, 'missing');

    assert.equal((await call('PUT', '/admin/host', { apiKey: 'bad-key' })).status, 400);
    assert.equal((await call('POST', '/admin/host/generate', { target: 'welcome' })).status, 400); // no key yet
    await call('PUT', '/admin/host', { apiKey: 'good-key' });
    const voices = (await call('GET', '/admin/host/voices')).json;
    assert.equal(voices[0].voiceId, 'v1');
    assert.ok(seen.some((s) => s.path.includes('category=cloned')));
    await call('PUT', '/admin/host', { voiceId: 'v1', voiceName: 'Me', enabled: true });
    for (const t of ['welcome', `${race.id}:intro`]) {
      const g = await call('POST', '/admin/host/generate', { target: t });
      assert.equal(g.status, 200, JSON.stringify(g.json));
      assert.equal(g.json.status, 'ready');
    }
    const tts = seen.filter((s) => s.path.startsWith('/v1/text-to-speech/v1'));
    assert.equal(JSON.parse(tts[0].body).model_id, 'eleven_v4');
    assert.match(JSON.parse(tts[0].body).text, /\[warm\]/); // v4 keeps audio tags

    // Editing the script makes the audio stale.
    await call('PUT', '/admin/host/script', { target: 'welcome', text: 'Hello!' });
    assert.equal((await call('GET', '/admin/host')).json.items[0].status, 'stale');

    // Avatar video: needs the clip's audio first, must be an MP4, then rides along in the cue.
    const mp4 = Buffer.concat([Buffer.from([0, 0, 0, 24]), Buffer.from('ftypmp42'), Buffer.alloc(2000)]);
    const upload = async (target: string, data: Buffer) => {
      const r = await fetch(`${base}/admin/host/avatar/${encodeURIComponent(target)}`, {
        method: 'POST', headers: { 'Content-Type': 'video/mp4', Authorization: `Bearer ${token}` }, body: new Uint8Array(data),
      });
      return { status: r.status, json: await r.json() };
    };
    assert.equal((await upload(`${race.id}:closed`, mp4)).status, 400); // no audio yet
    assert.equal((await upload(`${race.id}:intro`, Buffer.alloc(3000))).status, 400); // not an MP4
    const av = await upload(`${race.id}:intro`, mp4);
    assert.equal(av.status, 200, JSON.stringify(av.json));
    assert.equal(av.json.avatar, 'ready');
    assert.ok(av.json.videoUrl);

    // Phase changes cue the TV: welcome + intro when the night starts.
    assert.equal(await pub().then((h) => h.cue), null);
    await call('POST', '/control/advance', { expect: 'welcome' });
    const c1 = (await pub()).cue;
    assert.equal(c1.urls.length, 2);
    assert.equal(c1.videos[0], null); // welcome: voice only
    assert.ok(c1.videos[1]); // intro: avatar video
    await call('POST', '/control/announce', { action: 'replay' });
    const c2 = (await pub()).cue;
    assert.ok(c2.id > c1.id);
    assert.equal(c2.urls.length, 1); // replay in betting = runners only
    await call('POST', '/control/advance', { expect: 'betting' });
    assert.equal((await pub()).cue.urls.length, 0); // no "closed" audio yet: silence
    await call('POST', '/control/announce', { action: 'stop' });
    // A new voice take drops the video, which lip-synced the old audio.
    const regen = await call('POST', '/admin/host/generate', { target: `${race.id}:intro` });
    assert.equal(regen.json.avatar, 'none');
    // Uploaded audio stands in for a generated take (e.g. the audio an existing video was made from).
    const putAudio = async (target: string, data: Buffer) => {
      const r = await fetch(`${base}/admin/host/audio/${encodeURIComponent(target)}`, {
        method: 'PUT', headers: { 'Content-Type': 'audio/mpeg', Authorization: `Bearer ${token}` }, body: new Uint8Array(data),
      });
      return { status: r.status, json: await r.json() };
    };
    assert.equal((await putAudio(`${race.id}:closed`, Buffer.alloc(3000))).status, 400); // not an MP3
    const ua = await putAudio(`${race.id}:closed`, Buffer.concat([Buffer.from('ID3'), Buffer.alloc(3000)]));
    assert.equal(ua.status, 200, JSON.stringify(ua.json));
    assert.equal(ua.json.status, 'ready');
    assert.equal((await upload(`${race.id}:closed`, mp4)).json.avatar, 'ready');
    await call('PUT', '/admin/host', { enabled: false });
    assert.equal((await call('POST', '/control/announce', { action: 'replay' })).status, 409);
  } finally {
    delete process.env.ELEVENLABS_BASE;
    server.close();
    mock.close();
    close();
  }
});
