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
  host?: RaceHost; // Virtual Host scripts for this race
}

// ---- Virtual Host ----------------------------------------------------------------------------
export type ClipKind = 'intro' | 'closed' | 'result';
export interface ClipAudio {
  path: string; // object path in the media bucket
  text: string; // the text it was generated from
  voiceId: string;
  modelId: string;
  at: number;
}
/** A lip-synced video of the host saying this clip's audio (made outside the app, e.g. HeyGen). */
export interface ClipAvatar {
  path: string; // object path in the media bucket
  audioAt: number; // the `at` of the audio it was made from: a regenerated voice makes it stale
  at: number;
}
export interface Clip {
  text: string;
  audio: ClipAudio | null;
  avatar?: ClipAvatar | null;
  /** True while the text is our own draft: it is re-drafted when races change. Editing clears it. */
  auto?: boolean;
}
export type RaceHost = Record<ClipKind, Clip>;

export interface HostSettings {
  enabled: boolean;
  voiceId: string | null;
  voiceName: string | null;
  modelId: string;
  welcome: Clip;
  finale: Clip;
  /** Object path of the host's picture (the source image for avatar videos). */
  avatarImage?: string | null;
  /** Shared clips (object paths) played around the avatar videos: the host walking on, and off again. */
  walkOn?: string | null;
  walkOff?: string | null;
  /** Host clips of pre-made races that are not loaded, by race name: kept when a race is deleted and
   *  given back when it is loaded again, so their voice and video never have to be made twice. */
  presetClips?: Record<string, RaceHost>;
}

export type ClipStatus = 'empty' | 'missing' | 'stale' | 'ready';
export interface HostItem {
  target: string; // "welcome" | "finale" | "<raceId>:<kind>"
  group: string;
  label: string;
  text: string;
  status: ClipStatus;
  url: string | null;
  /** Avatar video: 'none', or 'ready' (matches the current audio), or 'stale' (made from older audio). */
  avatar: 'none' | 'ready' | 'stale';
  videoUrl: string | null;
}
export interface HostView {
  hasKey: boolean;
  enabled: boolean;
  voiceId: string | null;
  voiceName: string | null;
  modelId: string;
  models: { id: string; name: string }[];
  avatarImageUrl: string | null;
  walkOnUrl: string | null;
  walkOffUrl: string | null;
  items: HostItem[];
}
export interface HostVoice {
  voiceId: string;
  name: string;
  category: string;
  previewUrl: string | null;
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
  /** Virtual Host: the TV plays `cue.urls` in order whenever `cue.id` changes (empty = stop).
   *  `videos[i]`, when set, is a lip-synced avatar video of `urls[i]`, played (with its sound) instead. */
  host: {
    enabled: boolean;
    cue: {
      id: number; at: number; urls: string[]; videos?: (string | null)[];
      /** Played (silently) before and after each run of avatar videos. */
      walkOn?: string | null; walkOff?: string | null;
    } | null;
  };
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
