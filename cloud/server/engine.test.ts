import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Race } from '../shared/types.ts';
import { advance, back, displayState, emptyDB, perTicket, poolFor, type DB } from './engine.ts';

function race(id: string, order: number, result: number[]): Race {
  return {
    id, order, name: `R${order}`, video: null, result, status: 'pending', doneAt: null, settlement: null,
    runners: Array.from({ length: 8 }, (_, i) => ({ number: i + 1, name: `H${i + 1}` })),
  };
}
let t = 1000;
function bet(db: DB, raceId: string, runner: number, n = 1) {
  for (let i = 0; i < n; i++) {
    db.bets.push({ id: `b${db.meta.nextTicketNo}`, ticketNo: db.meta.nextTicketNo++, raceId, runner, stake: db.config.stake, createdAt: t++, voided: false, clientId: null });
  }
}
function runRace(db: DB) {
  advance(db, t++); // betting -> closed
  advance(db, t++); // closed -> racing
  advance(db, t++); // racing -> result
}

test('perTicket rounds down to whole pounds', () => {
  assert.equal(perTicket(1000, 3, 100), 300);
  assert.equal(perTicket(1000, 4, 100), 200);
  assert.equal(perTicket(1000, 4, 50), 250);
  assert.equal(perTicket(1000, 0, 100), null);
});

test('reveal shows what each runner pays; winner settles with breakage rolling on', () => {
  const db = emptyDB();
  db.races = [race('a', 1, [2, 1, 3]), race('b', 2, [5])];
  advance(db, t++); // welcome -> betting race a
  bet(db, 'a', 1, 4); bet(db, 'a', 2, 3); bet(db, 'a', 3, 3);
  advance(db, t++); // closed
  const s = displayState(db, t, null);
  assert.deepEqual(s.race!.runners.slice(0, 4).map((r) => r.pays), [200, 300, 300, null]);
  advance(db, t++); advance(db, t++);
  const st = db.races[0].settlement!;
  assert.equal(st.paidRunner, 2);
  assert.equal(st.perTicket, 300);
  assert.equal(st.paid, 900);
  assert.equal(st.carryOut, 100);
  advance(db, t++); // next race
  assert.equal(db.meta.currentRaceId, 'b');
  assert.equal(poolFor(db, db.races[1]).carryIn, 100);
});

test('no winning tickets rolls the whole pool into the next race', () => {
  const db = emptyDB();
  db.races = [race('a', 1, [8]), race('b', 2, [1])];
  advance(db, t++);
  bet(db, 'a', 1, 5);
  runRace(db);
  assert.equal(db.races[0].settlement!.paidRunner, null);
  assert.equal(db.races[0].settlement!.carryOut, 500);
  advance(db, t++);
  bet(db, 'b', 1, 2);
  advance(db, t++); // closed
  assert.equal(displayState(db, t, null).race!.runners[0].pays, 300); // £7 / 2 = £3.50 -> £3
  advance(db, t++); advance(db, t++);
  assert.equal(db.races[1].settlement!.paid, 600);
  assert.equal(db.races[1].settlement!.final, true);
  advance(db, t++);
  assert.equal(db.meta.phase, 'finale');
});

test('final race passes down the finishing order when the winner is unbacked', () => {
  const db = emptyDB();
  db.races = [race('a', 1, [4, 6, 2, 1])];
  advance(db, t++);
  bet(db, 'a', 1, 3); bet(db, 'a', 2, 2);
  runRace(db);
  const st = db.races[0].settlement!;
  assert.equal(st.winner, 4);
  assert.equal(st.paidRunner, 2);
  assert.equal(st.paidPlace, 3);
  assert.equal(st.perTicket, 200);
});

test('charity cut comes off new money only, not the rollover', () => {
  const db = emptyDB();
  db.config.charityPct = 20;
  db.races = [race('a', 1, [8]), race('b', 2, [1])];
  advance(db, t++);
  bet(db, 'a', 1, 10); // 1000 new, 200 charity, 800 net, nobody on 8
  runRace(db);
  assert.equal(db.races[0].settlement!.carryOut, 800);
  advance(db, t++);
  bet(db, 'b', 1, 10); // 1000 new, 200 charity, net = 800 + 800
  runRace(db);
  assert.equal(db.races[1].settlement!.charity, 200);
  assert.equal(db.races[1].settlement!.perTicket, 100);
  assert.equal(db.races[1].settlement!.carryOut, 600);
});

test('guards: expect mismatch, missing result, undo un-settles', () => {
  const db = emptyDB();
  db.races = [race('a', 1, [])];
  assert.throws(() => advance(db, t++, 'betting'));
  advance(db, t++);
  advance(db, t++);
  assert.throws(() => advance(db, t++), /finishing order/);
  db.races[0].result = [1];
  advance(db, t++); advance(db, t++);
  assert.equal(db.meta.phase, 'result');
  back(db);
  assert.equal(db.meta.phase, 'racing');
  assert.equal(db.races[0].settlement, null);
  assert.equal(db.races[0].status, 'active');
});

test('result hidden from the public state until the race runs', () => {
  const db = emptyDB();
  db.races = [race('a', 1, [3])];
  advance(db, t++);
  assert.equal(displayState(db, t, null).race!.result, null);
  assert.equal(displayState(db, t, null).race!.runners[0].pays, null);
  advance(db, t++); advance(db, t++);
  assert.deepEqual(displayState(db, t, null).race!.result, [3]);
});
