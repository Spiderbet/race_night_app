import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, writeFile } from 'node:fs/promises';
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
  await writeFile(path.join(dir, 'library', 'Race 03 - The Great British Moan Derby.mp4'), 'x');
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
    assert.deepEqual(list.filter((p: { videoReady: boolean }) => p.videoReady).map((p: { key: string }) => p.key), ['03']);
    const r3 = await call('POST', '/admin/presets/03', { durationSec: 61.5 });
    assert.equal(r3.status, 201);
    assert.equal(r3.json.runners[7].name, 'Sorry Mate');
    assert.deepEqual(r3.json.result, [8, 7, 6, 5]);
    assert.equal(r3.json.video.objectPath, 'library/Race 03 - The Great British Moan Derby.mp4');
    assert.equal(r3.json.video.durationSec, 61.5);
    assert.equal((await call('POST', '/admin/presets/03')).status, 409); // already loaded
    const r1 = (await call('POST', '/admin/presets/01')).json;
    assert.equal(r1.video, null);
    assert.equal(r1.order, 2);
    // Deleting a race never deletes the shared library video.
    await call('DELETE', `/admin/races/${r3.json.id}`);
    assert.ok(existsSync(path.join(dir, 'library', 'Race 03 - The Great British Moan Derby.mp4')));
  } finally {
    server.close();
    close();
  }
});
