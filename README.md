# Race Night

A charity race night kit with three parts that stay in sync:

| Part | Where | What it does |
|------|-------|--------------|
| **POS app** (Flutter, repo root `lib/`) | Handheld Android POS with a Senraise printer | Sells £1 cash tickets, prints them, and steps the night along |
| **TV display** (`/display`) | Any browser, full screen on the TV | Shows the runners, reveals the payouts, plays the race video, shows the result |
| **Admin** (`/admin`) | Laptop or phone | Sets up races, runners, videos and results; controls the night; shows the money |

The display and admin are served by one small Node service (`cloud/`) on Cloud Run. It scales to zero
when idle and keeps its state in Firestore and its videos in Cloud Storage.

## How the money works

* Every ticket is £1 (you can change this in Settings until the first ticket is sold).
* **Pool** = this race's ticket money − charity cut (0% by default; set it in Settings) + any rollover.
* When betting closes, the TV shows what each runner pays per ticket if it wins:
  `pool ÷ tickets on that runner`, **rounded down to whole pounds** (configurable) to make change easy.
* **If nobody backed the winner**, the whole pool rolls into the next race.
* **On the final race**, if nobody backed the winner, the pool goes to the 2nd-placed runner, then 3rd, and so on,
  down the finishing order to the first runner that has tickets.
* Rounding leftovers roll into the next race, so nothing goes missing. The admin Live tab shows exactly what to pay out.

## Running the night

1. **Before the night**, open `/admin`, go to **Races**, and for each race:
   name it, name the 8 runners (or tap *Festive names*), upload the MP4, and tap the runners
   in the order they finish in the video. Enter every place, because the final race may need it.
   **Pre-made races**: on the Races tab, tap **★ Pre-made races** to load any of the 12 prepared races
   (or *Load all in order*). Each comes with its runners, its 1st–4th finishing order and its commentary video.
   Upload the videos to the bucket's `library/` folder with their exact file names, e.g.
   `gcloud storage cp "Race 01 - The Mistletoe Mile.mp4" gs://race-night-app-race-videos/library/`.
   If a race was loaded before its video arrived, tap *Attach video* next to it. The list lives in
   `cloud/shared/presets.ts`.
   **Virtual Host** (optional): in the **Host** tab, paste your ElevenLabs API key, choose one of your cloned voices
   (model *Eleven v4*), check the drafted scripts, tap **Make all audio**, then switch the host **ON**. The TV then
   announces the welcome, the runners for each race, "betting closed", the winner and goodnight by itself as you
   step through the night. *Replay announcement* and *Stop announcement* are in the POS menu (⋮) and on the Live tab.
   **Host on screen** (optional): upload the host's picture in Host step 4, then give announcements a lip-synced MP4
   (made in ElevenLabs with *HeyGen Avatar 6 Turbo* from that picture and the announcement's audio, then *Video Background Removal* for a transparent WebM) with *Add host video*.
   On the TV he slides in bottom-right while he speaks and slides away when done. Making an announcement's audio again
   removes its video, since the lips would no longer match, so finish the scripts before making videos.
2. **Settings**: pick the *Christmas* theme, check the title and charity %.
3. **TV**: open `/display` on the TV's browser and click (or press OK) once. That starts it full screen
   with sound. After that there are no on-screen controls. For a laptop plugged into the TV, kiosk mode skips the click:
   `google-chrome --kiosk --autoplay-policy=no-user-gesture-required "https://…/display?autostart"`
4. **POS**: open *Race Night POS* and enter the admin password. The server address is pre-filled with the Cloud Run URL (build with `--dart-define=SERVER_URL=https://…` to point elsewhere).
5. Then repeat for each race. Use the big button on the POS or in admin; both stay in sync:
   * **Start race night / Next race**: the TV shows the runners and the live pool, and betting is open.
   * Sell tickets: tap a runner, take £1 per ticket, and the ticket prints. *Void* undoes a mistake while betting is still open.
   * **Close betting & reveal**: the TV flips each runner to show what it pays.
   * **Start the race**: the video plays on the TV. When it ends, the result appears by itself.
   * Pay the winners on presentation of their ticket. The amount per ticket is on the TV and on the admin Live tab.
   * While betting is open the TV shows how many bets each runner has (counts only, no money until betting closes).
6. After the last race the TV shows the night summary. **Undo step** fixes a mis-tap at any point.

## Selling from a Mac (the Till tab)

Admin → **Till** works like the POS: press **1–8** on the keyboard to sell to that runner straight away (no clicks, no
confirmation). A beep confirms each sale, and a low buzz means it didn't go through. *Tickets per sale* (1–5) applies to the next
key press, then goes back to 1. Recent sales from that Mac have **Reprint** and **Void**. The POS and the Mac can sell at the
same time, and the big button moves the night on, just like the POS.

Printing to an 80 mm receipt printer (use Google Chrome):

* **USB receipt printer (direct)**: best. Pick it once with *Connect printer*. Chrome talks ESC/POS to it, with no
  driver and no print dialog, and cuts after every ticket. Look for a printer listed as *ESC/POS* with an *auto cutter*.
* **Bluetooth / serial receipt printer**: pair it in macOS Bluetooth settings first, then *Connect printer* and pick
  its port. If nothing prints, try another baud rate (9600 or 115200 are usual).
* **Mac print dialog (any printer)**: works with any printer that has a Mac driver. Each ticket is printed as its own
  page, so set the driver to *cut after each page*. To skip the print dialog, start Chrome with
  `open -a "Google Chrome" --args --kiosk-printing` (quit Chrome first) and make the receipt printer the default.

Use *Test print* to check. If *Connect printer* can't open a USB printer, remove it from System Settings → Printers
and try again, or use the print-dialog mode.

## Deploying (Google Cloud project `race-night-app`)

```bash
cd cloud && ./deploy/deploy.sh
```

The script is safe to re-run. It enables the APIs, creates the service accounts, the
`race-night-app-race-videos` bucket and the secrets, then builds and deploys the `race-night`
Cloud Run service with min 0 and max 1 instance, and maps **https://races.fordycechristmas.app** to it
(adding the DNS record). The service runs in `europe-west1`, because Cloud Run cannot attach a custom
domain in London; the bucket and Firestore stay where they were. It prints the URLs.

* The admin password is stored in Secret Manager:
  `gcloud secrets versions access latest --secret=rn-admin-password --project race-night-app`
* To set your own password, run `ADMIN_PASSWORD='your password' ./deploy/deploy.sh` (this logs out existing sessions).
* State lives in the existing `(default)` Firestore database, in `rn_*` collections. It doesn't touch the
  Firebase/Terraform resources that were already in the project.
* The service runs a single instance on purpose: the TV's live updates are pushed from memory.
  One instance easily handles a race night.

### Automatic releases (GitHub Actions)

Every merge to `main` runs `.github/workflows/release.yml`. It:
1. tests the cloud app and the POS app;
2. deploys to Cloud Run;
3. publishes the signed POS APK as a GitHub release (`race-night-pos.apk`).

Only the last 3 releases, Cloud Run revisions and container images are kept.

Run the one-time setup once, from a machine with `gcloud` and `gh` logged in:

```bash
KEYSTORE=~/.android/debug.keystore KEYSTORE_PASSWORD=android KEY_ALIAS=androiddebugkey ./cloud/deploy/setup-github.sh
```

It does three things:
* creates a Workload Identity pool that trusts only this repo's `main` branch, so no Google key is stored;
* creates a deploy service account;
* sets the repo variables and the APK signing secrets.

Use the keystore that signed the APK already on the POS. Android only installs an update signed with the same key.

## POS app (Flutter)

```bash
flutter pub get
flutter build apk --release     # build/app/outputs/flutter-apk/app-release.apk
```

Sideload the APK onto the POS. On devices without the Senraise printer service, the app still sells tickets
and shows a one-time "printer not available" warning. It talks to the same API as the admin (see
[`docs/API.md`](docs/API.md)).

## Local development

```bash
cd cloud
npm install
npm run dev            # API on :8080 (local JSON + disk storage, password "racenight"), web on :5173
node scripts/seed.ts   # optional: add 4 demo Christmas races (pass a path to an MP4 to attach videos)
npm test               # payout engine + API tests
npm run typecheck
```

The Flutter app has `flutter analyze` and `flutter test`.
