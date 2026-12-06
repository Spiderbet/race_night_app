import assert from 'node:assert/strict';
import { mkdtemp } from 'node:fs/promises';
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
