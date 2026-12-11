// Virtual Host: script drafting and the ElevenLabs text-to-speech client.
import { PRESETS, PRESET_QUIPS } from '../shared/presets.ts';
import type { Clip, ClipKind, ClipStatus, Config, HostSettings, Race } from '../shared/types.ts';
import { formatMoney } from '../shared/types.ts';
import { RuleError } from './engine.ts';

export const MODELS = [
  { id: 'eleven_v4', name: 'Eleven v4 (most expressive)' },
  { id: 'eleven_v4_turbo', name: 'Eleven v4 Turbo' },
  { id: 'eleven_v3', name: 'Eleven v3' },
  { id: 'eleven_multilingual_v2', name: 'Multilingual v2' },
];
export const CLIP_KINDS: ClipKind[] = ['intro', 'closed', 'result'];
export const CLIP_LABELS: Record<ClipKind, string> = {
  intro: 'Runners (betting opens)',
  closed: 'Betting closed',
  result: 'Winner',
};

/** v3/v4 understand [audio tags]; older models would read them aloud, so they are stripped. */
export const supportsTags = (modelId: string) => /v3|v4/.test(modelId);
export const stripTags = (text: string) => text.replace(/\[[^\]]*\]\s*/g, '').replace(/\s{2,}/g, ' ').trim();

export function clipStatus(clip: Clip | undefined, host: HostSettings): ClipStatus {
  if (!clip?.text.trim()) return 'empty';
  if (!clip.audio) return 'missing';
  const a = clip.audio;
  return a.text === clip.text && a.voiceId === host.voiceId && a.modelId === host.modelId ? 'ready' : 'stale';
}

/** Whether the clip's avatar video was lip-synced to the audio it has now. */
export function avatarStatus(clip: Clip | undefined): 'none' | 'ready' | 'stale' {
  if (!clip?.avatar) return 'none';
  return clip.audio && clip.avatar.audioAt === clip.audio.at ? 'ready' : 'stale';
}

// ---- drafting -------------------------------------------------------------------------------
const WORDS = ['one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight'];

const INTRO_QUIPS = [
  "[cheerful] Form is temporary, but a pound on the right runner is forever.",
  "[mischievously] I've had a word with the stewards, and they've assured me none of these runners have been at the mince pies. Much.",
  "[amused] A cracking field, this one. Some of them even know which way they're supposed to run.",
  "[excited] The going is good, the bar is open, and the odds are entirely in the hands of the punters.",
  "[warm] Trust your gut, follow your heart, or just pick the one with the silliest name. It works for me.",
  "[laughs] I'm told one of these runners has been training all year. Nobody will tell me which one.",
];
const CLOSED_QUIPS = [
  "[whispers] They're going into the traps.",
  "[building] The runners are lining up. Here we go.",
  "[excited] Eyes on the screen. This is the moment of truth.",
  "[whispers] Settle down, everyone. They're about to go.",
];
const WIN_QUIPS = [
  "[laughs] What a run! Absolutely nobody saw that coming. Well, apart from the people who backed it.",
  "[excited] Magnificent! A performance to tell the grandchildren about.",
  "[delighted] Never in doubt! [pause] Well, maybe a little bit in doubt.",
  "[amused] Somebody's buying the next round, and it isn't me.",
];
const pick = (list: string[], n: number) => list[((n % list.length) + list.length) % list.length];

function presetFor(race: Race) {
  return PRESETS.find((p) => p.name === race.name);
}

export function draftWelcome(config: Config, raceCount: number): string {
  const xmas = config.theme === 'christmas';
  const title = config.title && config.title !== 'Race Night' ? config.title : 'Race Night';
  return [
    `[warm] Good evening, ladies and gentlemen, and welcome to ${title}!`,
    xmas ? "[cheerful] Merry Christmas, everyone. I hope you've saved some room after the turkey." : '',
    `[excited] I'm your host for tonight, and we've got ${raceCount} ${raceCount === 1 ? 'race' : 'races'} for you.`,
    `It's simple. Every ticket is ${formatMoney(config.stake)}. Pick a runner at the till, and if your runner wins, you share the pot.`,
    "Before each race, the screen shows exactly what every runner pays, so you'll know what you're playing for.",
    "[mischievously] And if nobody backs the winner, the whole pot rolls over to the next race. So get your bets on!",
  ].filter(Boolean).join(' ');
}

export function draftFinale(config: Config): string {
  const xmas = config.theme === 'christmas';
  return [
    "[warm] And that's the final race of the night!",
    `Thank you all so much for playing${config.title && config.title !== 'Race Night' ? ` ${config.title}` : ''}. Winners, don't forget to collect your money at the till.`,
    xmas ? '[cheerful] Have a very merry Christmas, and a happy new year!' : '[cheerful] Get home safe, and see you next time!',
    "[laughs] Goodnight, everybody!",
  ].join(' ');
}

export function draftClip(kind: ClipKind, race: Race, totalRaces: number): string {
  const preset = presetFor(race);
  const quips = preset ? PRESET_QUIPS[preset.key] : undefined;
  const last = race.order === totalRaces;
  const name = (n: number) => race.runners.find((r) => r.number === n)?.name || `Runner ${n}`;
  switch (kind) {
    case 'intro': {
      const runners = race.runners.map((r, i) =>
        `${i === race.runners.length - 1 ? 'And trap' : 'Trap'} ${WORDS[i] ?? r.number}, ${r.name}.`).join(' ');
      return [
        last && totalRaces > 1
          ? `[building] It's the last race of the night! Race ${race.order}: ${race.name}!`
          : `[excited] Race ${race.order}: ${race.name}!`,
        quips?.intro ?? pick(INTRO_QUIPS, race.order - 1),
        `[pause] Here are your runners. ${runners}`,
        '[urgent] Betting is now open, so get your money on at the till!',
      ].join(' ');
    }
    case 'closed':
      return [
        "[firmly] Right, that's it. Betting is closed!",
        "[excited] Take a look at the screen, because now you can see exactly what each runner pays if it wins.",
        last ? "And remember, it's the last race, so if nobody backed the winner, the money goes down to second place, then third." : '',
        pick(CLOSED_QUIPS, race.order - 1),
      ].filter(Boolean).join(' ');
    case 'result': {
      const w = race.result[0];
      if (!w) return '';
      const second = race.result[1];
      const winQuip = quips && preset && preset.result[0] === w ? quips.win : pick(WIN_QUIPS, race.order - 1);
      return [
        `[excited] And the winner of ${race.name} is... [pause] number ${w}, ${name(w)}!`,
        winQuip,
        second ? `In second place, number ${second}, ${name(second)}.` : '',
        `If you've got a ticket on ${name(w)}, check the screen for what you've won, and bring your ticket to the till.`,
      ].filter(Boolean).join(' ');
    }
  }
}

// ---- ElevenLabs ---------------------------------------------------------------------------
const BASE = () => process.env.ELEVENLABS_BASE ?? 'https://api.elevenlabs.io';

async function el(key: string, path: string, init: RequestInit = {}): Promise<Response> {
  const res = await fetch(BASE() + path, {
    ...init,
    headers: { 'xi-api-key': key, ...(init.headers ?? {}) },
    signal: AbortSignal.timeout(120_000),
  });
  if (!res.ok) {
    let detail = '';
    try {
      const j = await res.json() as { detail?: { message?: string } | string };
      detail = typeof j.detail === 'string' ? j.detail : (j.detail?.message ?? '');
    } catch { /* not json */ }
    if (res.status === 401) throw new RuleError(`ElevenLabs rejected the API key.${detail ? ` (${detail})` : ''}`, 400);
    throw new RuleError(`ElevenLabs error ${res.status}${detail ? `: ${detail}` : ''}`, 502);
  }
  return res;
}

interface ElVoice { voice_id: string; name: string; category?: string; preview_url?: string | null }

export async function listVoices(key: string, all: boolean) {
  const out: ElVoice[] = [];
  const categories = all ? [null] : ['cloned', 'professional'];
  for (const category of categories) {
    let token: string | null = null;
    for (let page = 0; page < 10; page++) {
      const q = new URLSearchParams({ page_size: '100' });
      if (category) q.set('category', category);
      if (token) q.set('next_page_token', token);
      const j = await (await el(key, `/v2/voices?${q}`)).json() as { voices: ElVoice[]; has_more?: boolean; next_page_token?: string | null };
      out.push(...(j.voices ?? []));
      if (!j.has_more || !j.next_page_token) break;
      token = j.next_page_token;
    }
  }
  return out
    .map((v) => ({ voiceId: v.voice_id, name: v.name, category: v.category ?? '', previewUrl: v.preview_url ?? null }))
    .sort((a, b) => a.name.localeCompare(b.name));
}

export async function checkKey(key: string) {
  await el(key, '/v2/voices?page_size=1');
}

export async function speak(key: string, voiceId: string, modelId: string, text: string): Promise<Buffer> {
  const res = await el(key, `/v1/text-to-speech/${encodeURIComponent(voiceId)}?output_format=mp3_44100_128`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'audio/mpeg' },
    body: JSON.stringify({
      text: supportsTags(modelId) ? text : stripTags(text),
      model_id: modelId,
    }),
  });
  return Buffer.from(await res.arrayBuffer());
}
