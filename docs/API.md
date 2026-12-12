# Race Night API contract

Shared by the cloud server (`cloud/server`), the web app (`cloud/web`: TV display + admin)
and the Flutter POS app (repo root, `lib/`).

All money is **integer pence**. All JSON. Base path `/api`.

## Concepts

* **Night config**: title, theme (`classic` | `christmas`), stake (pence per ticket, default 100 = £1),
  charityPct (0–100, default 0), roundTo (pence, default 100: payouts are rounded *down* to whole pounds).
* **Race**: `id`, `order` (1-based position in the night), `name`, 8 `runners` (`{number: 1..8, name}`),
  optional `video` (`{url, durationSec}`), `result` (finishing order: array of runner numbers, 1st first;
  entered at setup, hidden from public until the race is run), `status` (`pending` | `active` | `done`).
* **Bet / ticket**: one £1 (stake) ticket on one runner in one race. `{id, ticketNo, raceId, runner, stake, createdAt, voided}`.
  `ticketNo` is a night-wide incrementing integer.
* **Phase** (single, night-wide):
  * `welcome`: no race active (before the first race). TV shows the logo and the race card.
  * `betting`: current race active, POS can sell tickets. TV shows runners and the live pool.
  * `closed`: betting closed. TV reveals what each runner pays per ticket if it wins.
  * `racing`: TV plays the race video.
  * `result`: race settled. TV shows the finishing order, winner and per-ticket payout (or rollover).
  * `finale`: every race done. TV shows the night summary.

### Transitions (`POST /api/control/advance`)
```
welcome -> betting   (activates first pending race by order)
betting -> closed
closed  -> racing    (records startedAt)
racing  -> result    (settles the race; also happens automatically ~1s after the video ends)
result  -> betting   (next pending race by order) | finale (none left)
```
`POST /api/control/back` undoes one step: `closed->betting`, `racing->closed`, `result->racing` (un-settles).

### Settlement (per race, at `racing -> result`)
```
units      = count of non-voided tickets per runner
newMoney   = totalTickets * stake
charity    = floor(newMoney * charityPct / 100)
net        = newMoney - charity + carryIn          (carryIn = carryOut of the previously settled race)
perTicket(r) = floor((net / units[r]) / roundTo) * roundTo     (the "would pay" shown at reveal)
```
* Normal race: if the winner (result[0]) has tickets, it pays `perTicket(winner)`; `carryOut = net - paid`
  (rounding leftovers roll on). If nobody backed the winner, `carryOut = net` (full rollover).
* **Final race** (no other race pending): if nobody backed the winner, the pool passes down the finishing
  order to the first placed runner that has tickets (2nd, then 3rd, …). Leftover is reported as `carryOut`
  (kept by the house / charity).

## Auth
`POST /api/auth/login` `{password}` -> `{token}`. Send `Authorization: Bearer <token>` on every
`/api/admin/*`, `/api/control/*` and `/api/bets*` call. Tokens last 14 days. 401 means log in again.

## Public (no auth, used by the TV)
`GET /api/public/state` -> `DisplayState`. `GET /api/public/stream`: Server-Sent Events, event `state`
with a `DisplayState` JSON body on every change (and a comment ping every 20s).

```ts
type DisplayState = {
  serverTime: number;                 // ms epoch, for syncing video position
  night: { title: string; theme: 'classic'|'christmas'; stake: number; charityPct: number; roundTo: number };
  phase: 'welcome'|'betting'|'closed'|'racing'|'result'|'finale';
  race: null | {
    id: string; order: number; name: string;
    runners: { number: number; name: string; tickets: number; pays: number|null }[]; // pays only in closed+ (null = no tickets)
    tickets: number; newMoney: number; carryIn: number; charity: number; net: number;
    video: null | { url: string; durationSec: number };  // url present from 'closed' on (for preloading)
    startedAt: number|null;           // ms epoch when 'racing' began
    result: number[]|null;            // only in racing/result
    settlement: Settlement|null;      // only in result
  };
  totalRaces: number;
  races: { id: string; order: number; name: string; status: 'pending'|'active'|'done'; winner: number|null; winnerName: string|null }[]; // winner only when done
  rollover: number;                   // pence currently carried into the next race
  totals: { tickets: number; newMoney: number; charity: number; paidOut: number };
};
type Settlement = {
  carryIn: number; net: number; charity: number;
  winner: number;                     // result[0]
  paidRunner: number|null;            // runner that actually paid (differs from winner on final-race pass-down)
  paidPlace: number|null;             // 1 = winner, 2 = second...
  perTicket: number; winningTickets: number; paid: number; carryOut: number;
  final: boolean;
};
```

## POS + admin (auth)
`GET /api/admin/overview` -> `{ config, phase, currentRaceId, races: AdminRace[], state: DisplayState }`
where `AdminRace` = race + `{ tickets, units: {[runner]: number}, settlement, video: {url, durationSec, fileName}|null, result }`.

`POST /api/bets` `{ raceId, runner, count?: 1..20, clientId: string }` -> `{ tickets: Bet[], race: {id, order, name}, runner: {number, name} }`.
Only while phase is `betting` and `raceId` is the active race (409 otherwise). `clientId` is an idempotency
key: re-sending the same `clientId` returns the original tickets instead of creating new ones.

`POST /api/bets/:id/void` -> `{ ok: true }`. Only while that race is still in `betting`.
`GET /api/bets?raceId=..` -> `{ bets: Bet[] }` (newest first).

`POST /api/control/advance` `{ expect?: Phase }` -> `{ phase }`. `expect` guards against two devices double-tapping (409 if mismatch).
`POST /api/control/back` `{ expect?: Phase }` -> `{ phase }`.

Admin-only setup (also token protected):
* `PUT /api/admin/config` `{title?, theme?, stake?, charityPct?, roundTo?}`
* `POST /api/admin/races` `{name, runners: [{number, name}] x8}` -> race
* `PUT /api/admin/races/:id` `{name?, runners?, result?}`
* `DELETE /api/admin/races/:id` (pending races without tickets only)
* `POST /api/admin/races/reorder` `{ids: string[]}`
* `POST /api/admin/races/:id/video/upload-url` `{fileName, contentType, size}` -> `{uploadUrl, method, headers, objectPath}`
  then the browser PUTs the file to `uploadUrl`, then `PUT /api/admin/races/:id/video` `{objectPath, fileName, durationSec}`.
* `DELETE /api/admin/races/:id/video`
* `POST /api/admin/reset` `{confirm: "RESET"}`: deletes all tickets, settlements, sets every race pending, phase welcome.

## Saddle cloths (trap colours), used everywhere
| # | Jacket | Numeral |
|---|--------|---------|
| 1 | Red `#E10600` | White |
| 2 | Blue `#0050D0` | White |
| 3 | White `#FFFFFF` | Black |
| 4 | Black `#111111` | White |
| 5 | Orange `#FF7A00` | Black |
| 6 | Black & white vertical stripes | Red `#E10600` |
| 7 | Leaf green `#1E9E3A` | Red `#E10600` |
| 8 | Yellow `#FFD400` / black halved (left yellow, right black) | White with black outline, centred |

## Pre-made races

* `GET /api/admin/presets` lists the 12 races in `cloud/shared/presets.ts`: `{ key, name, theme, fileName, videoReady, videoUrl, loaded }`.
* `POST /api/admin/presets/:key` with `{ durationSec? }` adds that race with its runners, result and video
  `library/<fileName>` (if uploaded). Returns 409 if a race with that name already exists.
* `PUT /api/admin/races/:id/video` also accepts a library `objectPath`. Library videos are shared and are never deleted
  when a race is deleted or its video is replaced.

## Virtual Host (ElevenLabs announcements)

The TV plays pre-made MP3 announcements when the night moves on. Scripts are drafted from each race
(untouched drafts refresh when races change; editing one stops that), and audio is made with the ElevenLabs
text-to-speech API (default model `eleven_v4`, which acts out `[excited]`-style audio tags; older models have them stripped).

* `GET /api/admin/host` returns a `HostView` (`hasKey`, `enabled`, `voiceId`, `voiceName`, `modelId`, `models`, `items[]`).
  Each item has `target` (`welcome`, `finale` or `<raceId>:intro|closed|result`), `text`, `status`
  (`empty|missing|stale|ready`) and a playable `url`.
* `PUT /api/admin/host` with `{ apiKey?, enabled?, voiceId?, voiceName?, modelId? }`. The key is checked with ElevenLabs,
  stored server-side and never returned.
* `GET /api/admin/host/voices[?all=1]` lists the account's cloned and professional voices (or all of them).
* `PUT /api/admin/host/script` with `{ target, text }` or `{ target, redraft: true }`.
* `POST /api/admin/host/generate` with `{ target }` makes the MP3 (stored under `audio/` in the media bucket).
* `PUT /api/admin/host/audio/:target` with MP3 bytes as the body (max 10 MB) uses that audio instead of generating it,
  e.g. to put back the audio an existing host video lip-syncs to.
* `POST /api/control/announce` with `{ action: "replay" | "stop" }` (POS and admin).
* Host on screen (avatar videos, made outside the app, e.g. HeyGen Avatar 6 in ElevenLabs):
  * `PUT /api/admin/host/avatar-image` with the PNG/JPEG bytes as the body: the host picture (`avatarImageUrl` in the view).
  * `POST /api/admin/host/avatar/:target` with the MP4 bytes as the body (max 30 MB), or
    `POST /api/admin/host/avatar` with `{ target, url }` to have the server download it from an https link.
  * `DELETE /api/admin/host/avatar/:target`.
  * A video is tied to the audio it was made from: items report `avatar` (`none|ready|stale`) and `videoUrl`.
    Making the audio again removes the video.
  * Deleting a pre-made race keeps its host clips (voice and video); loading that race again gives them back.

Cues: when the phase moves forward, the server sets `state.host.cue = { id, at, urls, videos }`, where `videos[i]`
is the avatar video for `urls[i]` or null. The TV plays a video (with its sound) in place of the audio, showing the host.
Betting (from welcome) plays welcome + runners; betting (next race) plays runners; closed plays "betting closed";
result plays the winner; finale plays goodnight. Going back, or starting the race video, stops the host.
The TV plays a cue once, when its `id` changes, and ignores cues older than 30 seconds (so a page reload stays quiet).
