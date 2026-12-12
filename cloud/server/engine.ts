// Pure race-night logic: pools, payouts, phase transitions. No I/O here.
import type {
  Bet, Clip, Config, DisplayRace, DisplayState, HostSettings, Meta, Phase, Race, Settlement,
} from '../shared/types.ts';
import { RUNNERS_PER_RACE } from '../shared/types.ts';

export interface DB {
  config: Config;
  meta: Meta;
  races: Race[];
  bets: Bet[];
  host: HostSettings;
  secrets: Secrets;
}

export interface Secrets {
  elevenLabsKey: string | null;
}

export const DEFAULT_MODEL = 'eleven_v4';
export const emptyClip = (): Clip => ({ text: '', audio: null });
export function defaultHost(): HostSettings {
  return { enabled: false, voiceId: null, voiceName: null, modelId: DEFAULT_MODEL, welcome: emptyClip(), finale: emptyClip() };
}

export class RuleError extends Error {
  status: number;
  constructor(message: string, status = 409) {
    super(message);
    this.status = status;
  }
}

export const DEFAULT_CONFIG: Config = {
  title: 'Race Night',
  theme: 'classic',
  stake: 100,
  charityPct: 0,
  roundTo: 100,
};

export function emptyDB(): DB {
  return {
    config: { ...DEFAULT_CONFIG },
    meta: { phase: 'welcome', currentRaceId: null, startedAt: null, nextTicketNo: 1 },
    races: [],
    bets: [],
    host: defaultHost(),
    secrets: { elevenLabsKey: null },
  };
}

export function sortedRaces(db: DB): Race[] {
  return [...db.races].sort((a, b) => a.order - b.order);
}

export function currentRace(db: DB): Race | null {
  return db.races.find((r) => r.id === db.meta.currentRaceId) ?? null;
}

export function liveBets(db: DB, raceId: string): Bet[] {
  return db.bets.filter((b) => b.raceId === raceId && !b.voided);
}

export function unitsFor(db: DB, raceId: string): Record<number, number> {
  const u: Record<number, number> = {};
  for (let n = 1; n <= RUNNERS_PER_RACE; n++) u[n] = 0;
  for (const b of liveBets(db, raceId)) u[b.runner] = (u[b.runner] ?? 0) + 1;
  return u;
}

/** Money carried into the next race to be run: carryOut of the most recently settled race. */
export function currentRollover(db: DB, excludeRaceId?: string): number {
  const done = db.races
    .filter((r) => r.status === 'done' && r.settlement && r.id !== excludeRaceId)
    .sort((a, b) => (a.doneAt ?? 0) - (b.doneAt ?? 0));
  const last = done[done.length - 1];
  return last?.settlement?.carryOut ?? 0;
}

export function poolFor(db: DB, race: Race) {
  const bets = liveBets(db, race.id);
  const tickets = bets.length;
  const newMoney = bets.reduce((s, b) => s + b.stake, 0);
  const charity = Math.floor((newMoney * db.config.charityPct) / 100);
  const carryIn = race.settlement ? race.settlement.carryIn : currentRollover(db, race.id);
  const net = newMoney - charity + carryIn;
  return { tickets, newMoney, charity, carryIn, net };
}

/** What one ticket returns if `units` tickets share `net`, rounded down to `roundTo`. */
export function perTicket(net: number, units: number, roundTo: number): number | null {
  if (units <= 0) return null;
  const step = Math.max(1, roundTo);
  return Math.floor(net / units / step) * step;
}

export function settle(
  config: Config,
  units: Record<number, number>,
  result: number[],
  pool: { tickets: number; newMoney: number; charity: number; carryIn: number; net: number },
  final: boolean,
): Settlement {
  if (!result.length) throw new RuleError('Enter the finishing order for this race first.');
  const winner = result[0];
  const candidates = final ? result : [winner];
  let paidRunner: number | null = null;
  let paidPlace: number | null = null;
  for (let i = 0; i < candidates.length; i++) {
    if ((units[candidates[i]] ?? 0) > 0) {
      paidRunner = candidates[i];
      paidPlace = i + 1;
      break;
    }
  }
  let per = 0;
  let winningTickets = 0;
  if (paidRunner !== null) {
    winningTickets = units[paidRunner];
    per = perTicket(pool.net, winningTickets, config.roundTo) ?? 0;
  }
  const paid = per * winningTickets;
  return {
    carryIn: pool.carryIn,
    net: pool.net,
    charity: pool.charity,
    newMoney: pool.newMoney,
    tickets: pool.tickets,
    winner,
    paidRunner,
    paidPlace,
    perTicket: per,
    winningTickets,
    paid,
    carryOut: pool.net - paid,
    final,
  };
}

export interface Changes {
  meta?: boolean;
  races?: Race[];
}

function nextPending(db: DB): Race | null {
  return sortedRaces(db).find((r) => r.status === 'pending') ?? null;
}

function activate(db: DB, race: Race, changes: Changes) {
  race.status = 'active';
  db.meta.currentRaceId = race.id;
  db.meta.phase = 'betting';
  db.meta.startedAt = null;
  changes.races!.push(race);
}

function requireRace(db: DB): Race {
  const r = currentRace(db);
  if (!r) throw new RuleError('No race is active.');
  return r;
}

export function advance(db: DB, now: number, expect?: Phase): Changes {
  const { meta } = db;
  if (expect && expect !== meta.phase) {
    throw new RuleError(`Already moved on (now "${meta.phase}").`);
  }
  const changes: Changes = { meta: true, races: [] };
  switch (meta.phase) {
    case 'welcome': {
      const r = nextPending(db);
      if (!r) throw new RuleError('Add a race in the admin page first.');
      activate(db, r, changes);
      break;
    }
    case 'betting':
      requireRace(db);
      meta.phase = 'closed';
      break;
    case 'closed': {
      const r = requireRace(db);
      if (!r.result.length) throw new RuleError(`Race ${r.order} has no finishing order yet. Add it in admin.`);
      meta.phase = 'racing';
      meta.startedAt = now;
      break;
    }
    case 'racing': {
      const r = requireRace(db);
      const final = !db.races.some((x) => x.status === 'pending' && x.id !== r.id);
      r.settlement = settle(db.config, unitsFor(db, r.id), r.result, poolFor(db, r), final);
      r.status = 'done';
      r.doneAt = now;
      meta.phase = 'result';
      changes.races!.push(r);
      break;
    }
    case 'result': {
      const r = nextPending(db);
      if (r) activate(db, r, changes);
      else {
        meta.phase = 'finale';
        meta.currentRaceId = null;
      }
      break;
    }
    case 'finale':
      throw new RuleError('The night is complete.');
  }
  return changes;
}

export function back(db: DB, expect?: Phase): Changes {
  const { meta } = db;
  if (expect && expect !== meta.phase) throw new RuleError(`Already moved on (now "${meta.phase}").`);
  const changes: Changes = { meta: true, races: [] };
  switch (meta.phase) {
    case 'closed':
      meta.phase = 'betting';
      break;
    case 'racing':
      meta.phase = 'closed';
      meta.startedAt = null;
      break;
    case 'result': {
      const r = requireRace(db);
      r.status = 'active';
      r.settlement = null;
      r.doneAt = null;
      meta.phase = 'racing';
      meta.startedAt = Date.now();
      changes.races!.push(r);
      break;
    }
    default:
      throw new RuleError(`Can't undo from "${meta.phase}".`);
  }
  return changes;
}

/** If the race video has finished, settle automatically. Returns changes or null. */
export function autoAdvance(db: DB, now: number): Changes | null {
  if (db.meta.phase !== 'racing' || !db.meta.startedAt) return null;
  const r = currentRace(db);
  if (!r?.video?.durationSec) return null;
  if (now < db.meta.startedAt + (r.video.durationSec + 1.5) * 1000) return null;
  return advance(db, now, 'racing');
}

const REVEAL_PHASES: Phase[] = ['closed', 'racing', 'result'];

export function displayRace(
  db: DB,
  race: Race,
  videoUrl: string | null,
): DisplayRace {
  const pool = poolFor(db, race);
  const units = unitsFor(db, race.id);
  const reveal = REVEAL_PHASES.includes(db.meta.phase);
  const showResult = db.meta.phase === 'racing' || db.meta.phase === 'result';
  return {
    id: race.id,
    order: race.order,
    name: race.name,
    runners: race.runners.map((rn) => ({
      number: rn.number,
      name: rn.name,
      tickets: units[rn.number] ?? 0,
      pays: reveal ? perTicket(pool.net, units[rn.number] ?? 0, db.config.roundTo) : null,
    })),
    ...pool,
    video: reveal && race.video && videoUrl ? { url: videoUrl, durationSec: race.video.durationSec } : null,
    startedAt: db.meta.startedAt,
    result: showResult ? race.result : null,
    settlement: db.meta.phase === 'result' ? race.settlement : null,
  };
}

export function displayState(db: DB, now: number, videoUrl: string | null): DisplayState {
  const race = currentRace(db);
  const live = db.bets.filter((b) => !b.voided);
  const settled = db.races.filter((r) => r.settlement);
  return {
    serverTime: now,
    night: db.config,
    phase: db.meta.phase,
    race: race ? displayRace(db, race, videoUrl) : null,
    totalRaces: db.races.length,
    races: sortedRaces(db).map((r) => ({
      id: r.id,
      order: r.order,
      name: r.name,
      status: r.status,
      winner: r.status === 'done' ? (r.result[0] ?? null) : null,
      winnerName: r.status === 'done' ? (r.runners.find((x) => x.number === r.result[0])?.name ?? null) : null,
    })),
    rollover: race?.status === 'active' ? poolFor(db, race).carryIn : currentRollover(db),
    totals: {
      tickets: live.length,
      newMoney: live.reduce((s, b) => s + b.stake, 0),
      charity: settled.reduce((s, r) => s + r.settlement!.charity, 0),
      paidOut: settled.reduce((s, r) => s + r.settlement!.paid, 0),
    },
    host: { enabled: db.host.enabled, cue: null },
  };
}

export function validateRunners(runners: unknown): { number: number; name: string }[] {
  if (!Array.isArray(runners) || runners.length !== RUNNERS_PER_RACE) {
    throw new RuleError(`A race needs exactly ${RUNNERS_PER_RACE} runners.`, 400);
  }
  return runners.map((r, i) => {
    const name = String((r as { name?: unknown })?.name ?? '').trim().slice(0, 40);
    return { number: i + 1, name: name || `Runner ${i + 1}` };
  });
}

export function validateResult(result: unknown): number[] {
  if (!Array.isArray(result)) throw new RuleError('Result must be a list of runner numbers.', 400);
  const nums = result.map(Number);
  const seen = new Set<number>();
  for (const n of nums) {
    if (!Number.isInteger(n) || n < 1 || n > RUNNERS_PER_RACE || seen.has(n)) {
      throw new RuleError('Result must list each runner number (1-8) at most once.', 400);
    }
    seen.add(n);
  }
  return nums;
}
