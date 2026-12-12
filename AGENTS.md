# AGENTS.md: the Virtual Host (ElevenLabs voice + on-screen "Chris Lloyd" videos)

Notes for an agent picking up the host work later. The rest of the app is described in README.md
and docs/API.md.

## What exists

* The **Virtual Host** reads the announcements aloud on the TV. There are 20 for a 6-race night:
  - Welcome and Goodnight.
  - Three per race: Runners (betting opens), Betting closed, Winner.
* Each announcement has:
  - a **script**, drafted by `cloud/server/host.ts` from the race data and the quips in `cloud/shared/presets.ts`;
  - an **audio** MP3, from the ElevenLabs voice "Chris Lloyd" (voice id `5LypMZyASh3aoCWkAyrE`, model `eleven_v4`);
  - optionally an **avatar video**: him on screen, lip-synced to that exact audio, with a transparent background.
* On the TV (`cloud/web/src/display/Display.tsx`, `HostVoice`) a `.webm` video plays in **cutout** mode:
  - He rises from the bottom right with no frame, speaks, then drops away.
  - An `.mp4` video shows in a framed card instead.
  - With no video, only the voice plays.
* Pre-made races 01–06 have finished voice and video, recorded in this order:
  1. The Mistletoe Mile
  2. The Full English Sprint
  3. The Boxing Day Bolt
  4. The Christmas Eve Cracker
  5. The Bow Bells Grand Final
  6. The Nudge Nudge Wink Wink Stakes
* Welcome and Goodnight have them too. Races 07–12 have none; the owner only runs 6 races on the night.

### Rules the owner has set

* **Do not use AI-generated images of him.** Generated full-body images "look nothing like him".
  - Use the real **waist-up photo** (`chris-host.png`: 864×1080, him on a festive bokeh backdrop).
  - It is in the ElevenLabs flow as image node `dBOmOEv3qY7UgOTYQAUE`, and the admin can upload it as the host picture.
* Every video has a **transparent background**: the cut-out sits over the TV graphics.
* No walk-on/walk-off clips. Server support for them exists (`/admin/host/walk/:which`), but the TV does not play them and none are made.
* Props or actions (a Santa hat, eating a sandwich) were discussed and dropped for now.
* **Ask before spending credits.** State the cost first; there is no MCP discount left for video.

### Scripts that depend on position

Some recordings say things that only fit one place in the night, so load races **01–06 in that order**:
* each Runners clip says "Race N";
* Race 6's clips say it is the last race;
* Welcome says "6 races".

A recording made for one position does not fit another. If a race is loaded somewhere else, its draft text
changes, the item shows `stale` in admin, and its voice and video should be made again.

## How a video is made (ElevenLabs MCP "creative" tools)

Everything runs on one flow, so nodes can be connected:
**flow `gJYsUhFKH0ubBGMJsH1V`** ("Race Night – Virtual Host (Chris Lloyd)").

1. **Voice.** Generate the announcement in the app (Admin → Host → Generate voice), or `POST /api/admin/host/generate`.
   This sets `clip.audio`. Read its signed MP3 URL from `GET /api/admin/host` (`items[].url`).
2. **Put the MP3 on the flow.** Call `creative_attach_reference_file` with `flow_id` and the URL. It returns an audio node id.
3. **Lip-sync** with `creative_add_flow_node`:
   - `node_type: "avatar"`, `model_id: "heygen-avatar6-turbo"`
   - `connect_from: ["dBOmOEv3qY7UgOTYQAUE", <audio node>]`
   - `model_parameters: {"resolution":"1080p"}`
   - prompt: "A lively, cheeky race-night compère: animated expressions, warm smiles and raised eyebrows,
     natural head movement and nods, engaged eye contact with the camera."

   The prompt only steers motion and expression: no props or camera. Output is a 1088×1360 MP4 with the
   audio in sync, about 3MB a second.
4. **Cut-out** with `creative_add_flow_node`:
   - `node_type: "video-generation"`, `model_id: "veed-video-background-removal-fast"`
   - `connect_from: [<heygen node>]`
   - `model_parameters: {"background_color":"transparent","subject_is_person":true}`

   Output is a VP9 WebM with alpha. It has **no usable audio**.
5. **Run** with `creative_run_flow_nodes`, `generations_count: 1`.
   - Poll `creative_get_flow_run_status` for the session ids. Pass only a few at a time: the replies are very large.
   - Never re-run a node to "retry". It charges again.
6. **Convert** with `cloud/scripts/host-video/convert.sh <veed.webm> <heygen.mp4> <out.webm>`. It:
   - scales to 816px wide;
   - keeps the alpha (VP9 `yuva420p`, crf 34);
   - takes the Opus sound from the HeyGen MP4.

   The result is about 0.5MB a second, so a 30s clip is about 16MB. The server limit is 30MB.
7. **Upload** with `cloud/scripts/host-video/upload.sh <target> <audio.mp3> <out.webm>`. It sends the
   audio first (`PUT /admin/host/audio/:target`), then the video (`POST /admin/host/avatar/:target`).
   - When the audio in the app is already the one the video was made from (steps 1–2), only the video
     upload is needed.
   - To get the matching MP3 back out of a HeyGen MP4: `ffmpeg -i heygen.mp4 -vn -c:a libmp3lame -b:a 128k out.mp3`.

### Costs (full price, December 2026)

| Step | Credits |
|---|---|
| HeyGen Avatar 6 Turbo, 1080p | about 310 a second (a 30s Runners clip is about 10k) |
| VEED background removal (fast) | about 61 a second |
| Whole 6-race night, all 20 clips | about 130k |

## Server rules (`cloud/server/app.ts`, `host.ts`)

* A video is tied to the audio it was made from (`clip.avatar.audioAt === clip.audio.at`, see `avatarStatus`).
  Generating or uploading new audio **removes** the video.
* Uploaded files are checked by their magic bytes:
  - Videos must be MP4 (`ftyp`) or WebM (EBML), 30MB or less.
  - Audio must be MP3 (ID3 or an MPEG frame), 10MB or less.
* **Pre-made races keep their host clips.** Deleting a pre-made race moves its clips into
  `HostSettings.presetClips[<race name>]`, and loading it again moves them back. Clips are deleted only
  when a custom race is deleted.
* Media lives in `gs://race-night-app-race-videos`: `audio/`, `avatar/`, and race footage in `library/`.
  The library footage is named `Race NN - <name>.mp4`, matching `presets.ts`.

## Endpoints (admin token required): see docs/API.md for the full list

| Endpoint | What it does |
|---|---|
| `GET /api/admin/host` | Items with `target`, `text`, `status` (`missing`, `stale`, `ready`), `url`, `avatar` (`none`, `ready`, `stale`), `videoUrl` |
| `PUT /api/admin/host/script` | `{target, text}` |
| `POST /api/admin/host/generate` | `{target}` |
| `PUT /api/admin/host/audio/:target` | MP3 body |
| `POST /api/admin/host/avatar/:target` | MP4 or WebM body |
| `POST /api/admin/host/avatar` | `{target, url}` |
| `DELETE /api/admin/host/avatar/:target` | Removes the video |
| `PUT /api/admin/host/avatar-image` | The host picture |

## Follow-ups to consider

* Videos for pre-made races 07–12, if more than 6 races are ever wanted. Re-record the Runners clips
  without "Race N" so they work in any position, and give "last race" its own short clip.
* Old copies of the race footage, from before the renumbering, are still in `library/` under their
  previous numbers. So is a temporary `library-new/` folder. Nothing uses them; delete only with the owner's OK.
