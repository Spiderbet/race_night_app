// Types shared by the API server and the web app. See docs/API.md.

export type Theme = 'classic' | 'christmas';
export type Phase = 'welcome' | 'betting' | 'closed' | 'racing' | 'result' | 'finale';
export type RaceStatus = 'pending' | 'active' | 'done';

export const PHASES: Phase[] = ['welcome', 'betting', 'closed', 'racing', 'result', 'finale'];
export const RUNNERS_PER_RACE = 8;

export interface Config {
  title: string;
  theme: Theme;
  stake: number; // pence per ticket
  charityPct: number; // 0-100
  roundTo: number; // pence, payouts rounded down to this
}

export interface Runner {
  number: number;
  name: string;
}

export interface VideoRef {
  objectPath: string;
  fileName: string;
  durationSec: number;
}

export interface Settlement {
  carryIn: number;
  net: number;
  charity: number;
  newMoney: number;
  tickets: number;
  winner: number;
  paidRunner: number | null;
  paidPlace: number | null;
  perTicket: number;
  winningTickets: number;
  paid: number;
  carryOut: number;
  final: boolean;
}

export interface Race {
  id: string;
  order: number;
  name: string;
  runners: Runner[];
  video: VideoRef | null;
  result: number[]; // finishing order, runner numbers; may be empty until entered
  status: RaceStatus;
  doneAt: number | null;
  settlement: Settlement | null;
}

export interface Bet {
  id: string;
  ticketNo: number;
  raceId: string;
  runner: number;
  stake: number;
  createdAt: number;
  voided: boolean;
  clientId: string | null;
}

export interface Meta {
  phase: Phase;
  currentRaceId: string | null;
  startedAt: number | null;
  nextTicketNo: number;
}

export interface DisplayRunner {
  number: number;
  name: string;
  tickets: number;
  pays: number | null;
}

export interface DisplayRace {
  id: string;
  order: number;
  name: string;
  runners: DisplayRunner[];
  tickets: number;
  newMoney: number;
  carryIn: number;
  charity: number;
  net: number;
  video: { url: string; durationSec: number } | null;
  startedAt: number | null;
  result: number[] | null;
  settlement: Settlement | null;
}

export interface DisplayState {
  serverTime: number;
  night: Config;
  phase: Phase;
  race: DisplayRace | null;
  totalRaces: number;
  races: { id: string; order: number; name: string; status: RaceStatus; winner: number | null; winnerName: string | null }[];
  rollover: number;
  totals: { tickets: number; newMoney: number; charity: number; paidOut: number };
}

export interface AdminRace extends Omit<Race, 'video'> {
  tickets: number;
  units: Record<number, number>;
  video: (VideoRef & { url: string }) | null;
}

export interface Overview {
  config: Config;
  phase: Phase;
  currentRaceId: string | null;
  races: AdminRace[];
  state: DisplayState;
}

export function formatMoney(pence: number): string {
  const neg = pence < 0;
  const abs = Math.abs(pence);
  const s = abs % 100 === 0 ? `£${(abs / 100).toLocaleString('en-GB')}` : `£${(abs / 100).toFixed(2)}`;
  return neg ? `-${s}` : s;
}
