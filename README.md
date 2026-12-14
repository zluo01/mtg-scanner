# MTG Scanner

> [!IMPORTANT]
> This project is fully LLM genereated (besides these two lines). I use it as my own experiment and anlysis on LLM feasibility. Use at your own risk.

Photograph a Magic: The Gathering card with your phone and get the exact
printing, then keep the collection in a library you can search, filter,
sort, import from Moxfield and export back. Everything runs on your own
machine: one Node process serves the app and does the identification, and
the phone only needs a browser on the same network.

- **Detection on the server.** The phone shrinks each photo to 2048 px in
  a web worker, so the page answers while photos are worked on, and sends
  it; a YOLO oriented-box model (onnxruntime-node) finds the card in it,
  and a homography straightens it, in a worker thread of the server. One
  photo is one card.
- **Identification on the server.** A frozen SigLIP2 encoder
  (onnxruntime-node, CPU) turns the straightened card into a vector and a
  brute-force cosine search over about 112,000 Scryfall printings picks the
  match. Roughly 99% top-1 on real phone photos, about 270 ms per card.
- **A library that stays consistent.** One row per printing and foil,
  enforced by the database itself with a unique index and an upsert: a
  second copy raises the count, a foil flip or a corrected printing folds
  into the card you already have, imports fold into what is there. No merge
  buttons.
- **Filters and search.** Colour, mana value, rarity, type, printing, copies,
  set and artist; text search over names (accents, punctuation, word order
  and a small typo do not matter), set codes and set names, or a set code
  plus collector number, which works in any language.
- **Moxfield in and out.** Import a Moxfield collection CSV (matched by set
  and collector number), export the library in Moxfield's own layout.
- **Phone first.** Add it to the home screen like an app, bottom sheets with
  swipe to close, works over plain http on a LAN, light and dark themes.
  Over plain http on the LAN (anywhere but `localhost`) the browser runs no
  service worker, so the phone keeps no offline copy and needs the server.

## Screenshots

<table>
  <tr>
    <td align="center"><img src="docs/screenshots/library-phone.webp" width="170" alt="The library grid on a phone, dark theme"><br><sub>Library</sub></td>
    <td align="center"><img src="docs/screenshots/filters-phone.webp" width="170" alt="The filter sheet: colour, mana value, rarity, type, printing, set, artist"><br><sub>Filters</sub></td>
    <td align="center"><img src="docs/screenshots/review-phone.webp" width="170" alt="Scan review: your photo beside the matched printing, with the owned count"><br><sub>Scan review</sub></td>
    <td align="center"><img src="docs/screenshots/detail-phone.webp" width="170" alt="Card detail, light theme: set, type line, rarity, copies, foil"><br><sub>Card detail</sub></td>
    <td align="center"><img src="docs/screenshots/settings-phone.webp" width="170" alt="Settings: appearance, Moxfield export and import"><br><sub>Settings</sub></td>
  </tr>
</table>

## How it works

```
phone browser                                   server (Node 26)
──────────────                                  ────────────────
photo ─► shrink to 2048 px, JPEG ────────────────► POST /api/find
         (in the shrink worker, off the page's thread) in the find worker thread:
                                                       YOLO OBB detector (onnxruntime-node)
                                                       rectify 488×680 (pure-TS homography)
         the cut-out, kept and shown ◄───────────── the card's JPEG (or how many were found)
         the cut-out ─────────────────────────────► POST /api/identify
                                                       in the scan worker thread:
                                                       sharp resize 384×384
                                                       SigLIP2 → 768-d vector
                                                       cosine search, FAISS IndexFlatIP
                                                  ◄─ confidence + 5 candidates
photos queue, one find and one identify at a time; list of scans
review: confirm / correct / foil, or Add N ────► POST /api/cards (+ the cut-out), one per card
                                                       fold into owned printing, SQLite
```

Nothing is written until the user confirms a scan. The encoder is used
as published, never trained; the "knowledge" of cards is the index, one
reference vector per printing, so a new set only needs its images encoded
and appended. The only trained model is the detector, trained on synthetic
composites. `docs/overview.md` tells the full story and why each choice
was made.

## Repository layout

```
app/            The application: a pnpm workspace, one install, one lockfile, one node_modules
  web/          Browser source (SolidJS, Vite, Tailwind v4) → compiled into app/dist
  server/       Hono API + static file server (TypeScript run natively by Node, no build step)
    src/sql/    Every SQL statement, one per file, loaded at startup
  shared/       API types, and the search rules both sides use
  scripts/      Headless-Chromium screenshot tool used for UI review
  integ/        Integration tests on the real server and in Chromium (make integ)
    perf/       Performance check against a saved run (make perf)
    ui/         Screenshot check against references kept on this machine (make ui)
training/       Python: Scryfall database, embedding index, detector training, ONNX exports
docs/           Design history, experiments and decisions, by phase
skills/         Step-by-step procedures (docs, UI verification, index refresh) for people and agents
AGENTS.md       Working instructions for anyone, human or model, changing this repository
data/           Default data directory: index, models, library, photos (gitignored)
bundle/         Output of make bundle and make docker-export (gitignored)
Dockerfile      Single-process container (distroless Node 26, 252 MB), with docker-compose.yml
Makefile        Every workflow below, from the repository root
```

At runtime there is one process. It answers `/api/*`, serves scan photos,
and serves the compiled frontend from `app/dist`. A photo's card is found
in one worker thread of that process and identified in another, so a scan
never holds up the rest. `web/` and `server/` are separate folders only
because one runs in the phone's browser and the other in Node.

## Requirements

| Component | Needs |
|-----------|-------|
| Server and frontend build | Node 26 or newer, pnpm 12 from pnpm's own installer (`curl -fsSL https://get.pnpm.io/install.sh \| sh -`, [pnpm.io/installation](https://pnpm.io/installation)); it runs the version `packageManager` pins. Node no longer ships Corepack |
| Container route | Docker with BuildKit, or Docker Compose |
| Training pipeline (optional) | Python 3.11 in a conda environment with `faiss-gpu` from conda and `training/requirements.txt`; an NVIDIA GPU makes index builds take minutes instead of hours |
| Phone | Any modern browser. iPhone Safari and Android Chrome are the tested targets |

The server runs entirely on CPU and needs about 1.2 GB of memory, most of
it the index and the encoder. It does not need a GPU.

## Quick start

### 1. Provision the data directory

All persistent state lives in one directory: `data/` in the repository by
default (it is gitignored; override with `DATA_DIR`). Four files must be
there before the server will start; the server creates the rest.

```
DATA_DIR/
  index/card_index.faiss          FAISS IndexFlatIP, 768-dim SigLIP2 vectors     required
  index/card_metadata.parquet     one row per vector: printing, set, colours...  required
  models/siglip2-base.onnx        the encoder, exported to ONNX                  required
  models/card-detector.onnx       the detector, exported to ONNX                 required
  cards.db                        SQLite library (WAL)                           created on first run
  scans/{card_id}.jpg             the photo kept for each scanned card            created as you scan
```

**With the data bundle** (the usual way): `mtg-scanner-data-<date>.tar.gz`
is a single gzip archive of all four files, about 540 MB. Download the
latest one from the [Releases page](../../releases) of this repository,
where each release carries the bundle built from the index and models the
code was verified with. Unpack it into the data directory:

```sh
make unbundle BUNDLE=~/Downloads/mtg-scanner-data-20260903.tar.gz
# into another directory:
make unbundle BUNDLE=~/Downloads/mtg-scanner-data-20260903.tar.gz DATA_DIR=/srv/mtg-scanner
```

That is all the setup the data needs; continue with step 2. To produce a
bundle from your own data directory, for another machine or after an
index refresh, run `make bundle`; it writes `bundle/mtg-scanner-data-<date>.tar.gz`.

**Without a bundle**, build the files yourself; see
[Building the index and models](#building-the-index-and-models). Either
way, check with:

```sh
make check-data                       # or: make check-data DATA_DIR=/path/to/dir
```

### 2. Run natively

```sh
make install     # pnpm install inside app/
make start       # builds the frontend, then serves app + API on http://localhost:3000
```

Open the address on your phone using the machine's LAN IP, for example
`http://192.168.1.20:3000`, and add it to the home screen if you want it
installed as an app. `make start` binds to all interfaces by default.

For development, `make dev` runs Vite with hot reload on port 5173 and the
API server on 3000 side by side; Vite proxies `/api` and `/scans` to the
server.

### 3. Or run the container

```sh
make docker-build
make docker-run                       # mounts data/ at /data; http://localhost:3000
```

or with Compose:

```sh
make compose-up                       # docker compose up --build, from the root
make compose-down
```

Compose gives the container at most 4 CPUs and 2 GiB of memory
(`docker-compose.yml`); the server sizes its threads to that CPU limit.

The data directory is mounted at `/data`; the database and photos are
written into it, so it is the only thing to back up.

For a machine that has Docker but not this repository, `make docker-export`
builds the image and saves it as `bundle/mtg-scanner-image-<date>.tgz`.
Copy the file over, then:

```sh
docker load -i mtg-scanner-image-<date>.tgz
docker run --rm -p 3000:3000 -v /path/to/data:/data mtg-scanner:local
```

## Configuration

Environment variables read by the server (`app/server/src/config.ts`):

| Variable | Default | Meaning |
|----------|---------|---------|
| `DATA_DIR` | `data/` in the repository | Root of all persistent state |
| `PORT` | `3000` | Listening port |
| `HOST` | `0.0.0.0` | Bind address; use `127.0.0.1` to keep it local |
| `WEB_DIST` | `app/dist` | Built frontend to serve; set to empty for API-only mode |

The server refuses to start, with a list of what is missing, if any
required file is absent, and it logs one line per API request.

A scan is worked on in two threads of the server process: the find worker,
which holds the detector and cuts the card out of the photo, and the scan
worker, which holds the encoder and identifies the cut-out. The server goes
on answering everything else meanwhile, and one photo is found while
another is identified. Each takes its work one piece at a time, in the
order it arrives from every device. This is not a setting.

`make start`, `make dev` and the image set
`GLIBC_TUNABLES=glibc.malloc.mmap_threshold=131072`. It fixes the C
library's threshold for giving memory back at its own default, so the
memory freed once the encoder is loaded, about 0.3 GB, goes back to the
system instead of staying with the process. The C library reads it when
the process starts, so the server cannot set it itself: if you start it
another way, set it there too.

Nothing is sent outside your network but the browser's requests for card art to Scryfall
(`cards.scryfall.io`). onnxruntime-node sends telemetry to Microsoft by default. The server turns that
off in its own code (`ORT_DISABLE_TELEMETRY`), set on the main thread, the only thread whose
environment the runtime reads, before either model is loaded. There is nothing for you to set.

## Using the app

- **Scan.** The camera button opens the scanner. **Take a photo** opens the
  phone's camera, **Choose photos** picks one or several from the library
  or your files, and on a desktop photos can be dropped on it. Keep taking
  photos, one card each: they are identified in the background, one after
  another, while a strip shows them and a line counts them ("5
  photos, 2 being identified"). When you are done, **Review 5** lists them
  in the order taken: the printing found for each, or what went wrong (no
  card found, more than one card, not recognised, scan failed, with Try
  again). Tap a row for the review: your photo beside the matched printing,
  whether you already own it, foil, another printing from the closest
  matches or a search, Add or Discard. **Add N** adds every match and every
  card you picked yourself in one go; a best guess or a scan not recognised
  waits for its own look. Nothing is stored until you tap **Add** or **Add
  N**. Closing the scanner only hides it: the scans stay, still being
  identified, until the page is reloaded, and the camera button shows how
  many wait.
- **Find.** The search box takes part of a card name (accents, punctuation
  and word order do not matter, a small typo is forgiven, and a two-faced
  card answers to either face), a set code, part of a set name, or
  `set number` such as `neo 172`. Filters cover colour, mana value,
  rarity, type, foil, copies, set and artist. Sort by recently added, name, set, newest set, mana value or
  rarity. The whole view lives in the URL, so it survives reloads.
- **Edit.** Tap a card for copies, foil, a different printing, or delete.
  Plus and minus add or take away one copy, so one device never undoes the
  copies another added, and the library is loaded again whenever the app
  comes back into view. A card another device has removed in the meantime
  is named as already removed when you change or delete it, and leaves the
  screen.
- **Import and export.** In Settings: export the library as a Moxfield CSV
  that imports into Moxfield unchanged, or as the app's full CSV with
  rarity, colours, mana value and ids. Import a Moxfield collection export;
  cards are matched by set and collector number, and existing cards either
  take the file's count (re-importing is a no-op) or gain its copies. A
  row the index does not know is skipped and listed, so you can import the
  file again after an index refresh. A file that is not a Moxfield
  collection is refused, and nothing is stored.
- **Appearance.** Settings also holds System, Light or Dark.

Photos taken on iPhone are transcoded to JPEG by the picker, so HEIC is not
an issue. Over plain http on the LAN the live camera API is unavailable, which is why
the scanner takes photos through file inputs: **Take a photo** asks for the camera
(`capture`), **Choose photos** for the picker; that is deliberate and works everywhere.

## Building the index and models

You only need this if you want an index newer than the bundle on the
[Releases page](../../releases), or to change the models. The training
pipeline lives in `training/` and runs in the `learning` conda
environment. Run every script with `python -s` so a user-level numpy cannot
shadow the environment's; faiss is built against numpy 1.x.

```sh
cd training
python -s scripts/build_scryfall_database.py   # Scryfall bulk export (gzipped JSONL), downloads new images
python -s scripts/build_embedding_index.py     # encodes images missing from the index, appends, refreshes metadata
python -s scripts/export_siglip2_onnx.py       # → data/models/siglip2-base.onnx
python -s scripts/export_yolo_onnx.py          # → data/models/card-detector.onnx
```

Then copy the index into the data directory and restart the server:

```sh
cp training/_data/embeddings/siglip2-base-p16-384/card_index.faiss \
   training/_data/embeddings/siglip2-base-p16-384/card_metadata.parquet \
   data/index/
```

The index build is incremental: it embeds only images that are not in
the index yet. A new set of a few thousand cards takes under a minute on a
GPU. A full rebuild is only needed when the encoder or its preprocessing
changes, and `make parity` (below) is the check that Node still produces
the same vectors Python did.

Training the detector from scratch is `generate_card_detection_data.py`
followed by `train_card_detector.py`; see `docs/phase2-card-detection.md`.

## Keeping it running

- **Health.** `GET /api/health` returns `{ ok, cards_indexed, library_size }`;
  `cards_indexed` is the number of printings the index holds, not its rows.
- **Backup.** The data directory is the whole state. `cards.db` (with its
  `-wal` and `-shm` files if present) and `scans/` are the irreplaceable
  parts; the index and models can be rebuilt.
- **Footprint.** About 1.2 GB resident (the index and the encoder; the
  detector adds about 35 MB), started by `make start` or the image;
  roughly 100 ms per find and 250 ms per identification
  on a desktop CPU, several arriving together answered one after another;
  startup about 1 s.
- **Updates.** Pull, `make install`, `make start`. Schema changes are
  applied to the database directly on start. A library written before the
  one-row-per-printing rule is folded once on the next start, logged, and
  then locked by the index; later starts do nothing.
- **New sets.** Run the two build scripts, copy the two index files,
  restart. The library keeps working with an older index; cards from a set
  it does not know cannot be added until the index is refreshed.

## API

Everything the browser uses is plain HTTP on the same origin; the types are
in `app/shared/api.ts`.

| Method | Path | Purpose |
|--------|------|---------|
| GET | `/api/health` | Liveness, index size, library size |
| GET | `/api/library` | Every card with its printing attributes attached |
| POST | `/api/find` | Photo body (the page sends it shrunk to 2048 px) → the card cut out, a 488×680 JPEG; or `{ found }`, how many cards, when not one; stores nothing |
| POST | `/api/identify` | Photo body (the cut-out) → confidence and top-5 candidates; stores nothing |
| POST | `/api/cards?card_id=&scryfall_id=&foil=0\|1` | Photo body → add the confirmed card (folds into an owned printing); `foil` may be left out, any other value is refused |
| GET / PUT / DELETE | `/api/cards/:id` | Read, partial update (a copy more or fewer, foil, printing), delete |
| GET | `/api/search?q=` | A name (closest first, each printing once), or set code + collector number, over the reference index |
| POST | `/api/import?mode=set\|add` | Moxfield CSV body |
| GET | `/api/export?format=full\|moxfield` | CSV download |
| GET | `/scans/:id.jpg` | Scan photos |

Bodies are raw images or JSON, never base64. Errors are JSON
`{ error, status }`. Image uploads are capped at 12 MB, CSV at 8 MB.

## Development

```sh
make check      # typecheck + Biome lint/format + unit tests (server and web) with the coverage floor
make test       # unit tests only, via node --test
make coverage   # unit tests under coverage, compared with app/baselines/coverage.json
make integ      # integration tests, about 30 minutes: the real server and Chromium on scratch data; needs DATA_DIR, Chromium, the learning env and the Scryfall images under training/_data (app/integ/README.md)
make perf       # performance check against the saved baseline (UPDATE=1 saves a new one), about 40 minutes; needs what make integ needs (app/integ/perf/README.md)
make ui         # screenshot check: every screen against this machine's references (UPDATE=1 saves them anew), about 2 minutes; needs what make integ needs (app/integ/ui/README.md)
make parity     # Node preprocessing vs the Python-built index (needs training images on disk)
make dev        # Vite + API server with reload
make bundle     # pack data/ into bundle/mtg-scanner-data-<date>.tar.gz
make docker-export  # build the image and save it as bundle/mtg-scanner-image-<date>.tgz
```

- TypeScript throughout, one `tsconfig.json`, one Biome config, tabs.
- The server has no build step: Node 26 runs the `.ts` files directly.
- All SQL lives in `app/server/src/sql/`, one statement per file with
  named parameters; the store only binds parameters and maps rows.
- Unit tests use the built-in `node --test`; the server's run against an
  in-memory SQLite and a fake identifier, so they need no data directory.
  The integration tests (`make integ`) need `DATA_DIR`.
- `pnpm screenshot` drives headless Chromium over the DevTools protocol for
  reviewing the UI at phone and desktop sizes, in both themes.
- `AGENTS.md` sets out the rules of working here (verify before claiming,
  keep the docs in step, rules belong in the database, no migration
  framework); `skills/` holds the procedures those rules point to.

## Deployment notes

The container is the intended production shape: one process, one volume,
port 3000. Put it behind whatever reverse proxy or VPN you already use;
there is no authentication in the app itself, so do not expose it to the
open internet as is. A cloud deployment is not designed yet; when it is,
the shape will be a managed container for the API and identification,
a managed Postgres for the library, object storage for photos and
artefacts, and a CDN for the frontend, with the current stores kept for
local development behind small interfaces.

## Troubleshooting

| Symptom | Cause and fix |
|---------|---------------|
| Server exits with "Missing required files" | Provision the four files listed above, or point `DATA_DIR` at the right place |
| `import faiss` fails with a numpy error | A numpy 2 under `~/.local` is shadowing the environment's; run the scripts with `python -s` |
| Scryfall download returns HTTP 400 | Scryfall requires a descriptive `User-Agent`; the pipeline sends one, so update if you are on an old checkout |
| A scan says "No card found" | Fill the frame and keep the card flat; the detector wants the whole card visible. Discard it and take the photo again |
| A scan says "More than one card found" | One photo is one card: photograph each card on its own, a binder page card by card |
| Scan lands on the wrong language or printing | Use "Wrong card" and type the set code and collector number from the card |
| A card from a brand-new set is not recognised | The index predates the set; refresh it, then scan the card again |

## Documentation

| Document | Contents |
|----------|----------|
| `docs/overview.md` | Architecture, pipeline, key decisions, project structure |
| `docs/phase1-embedding-index.md` | Scryfall pipeline, encoder, FAISS index, refresh procedure |
| `docs/phase2-card-detection.md` | Synthetic data and detector training |
| `docs/phase3-hybrid-pipeline.md` | Detection + rectification + identification end to end |
| `docs/phase4-refinements.md` | Model comparisons, the failed fine-tuning, OCR removal |
| `docs/phase5-interface.md` | The app: design, API, experiments, verification |
| `AGENTS.md` | Working instructions for contributors, human or model |
| `skills/` | Procedures: `update-docs`, `verify-ui`, `refresh-index` |

## License

Copyright (C) 2026 zluo01

This program is free software: you can redistribute it and/or modify it
under the terms of the GNU General Public License as published by the Free
Software Foundation, either version 3 of the License, or (at your option)
any later version. It is distributed in the hope that it will be useful,
but without any warranty; see `LICENSE` for the full text.

Card data and images come from [Scryfall](https://scryfall.com) under its
API terms; Magic: The Gathering is a trademark of Wizards of the Coast.
Neither is covered by this license.
