# MTG Card Scanner -- Project Overview

## Goal

Build a mobile card scanner: user takes a phone photo of a Magic: The Gathering card, the system identifies the exact card (name, set, collector number) and retrieves detailed information for storage in a database.

## Approach: Visual Embedding Search

Instead of reading card text via OCR (fragile on phone photos), we identify cards by **visual similarity matching** against a prebuilt database of all known card images. SigLIP2's text-aware embeddings achieve 99.3% accuracy on real-world phone photos, eliminating the need for OCR entirely.

### Pipeline Architecture

```
Phone Camera Photo
        |
        v
  [Stage 0] Decode and shrink to 2048 px, as a JPEG                  -- in the browser, in the shrink worker
        |       The photo travels to the server at a few hundred kilobytes
        v
  [Stage 1] Card Boundary Detection (YOLO26n-OBB, single class)   -- on the server, in the find worker
        |       Finds the card rectangle in the photo
        |       Outputs an oriented box; normalised to portrait so the
        |       card's own frame gives the corner order
        |       One photo is one card: a photo with more than one is not taken
        v
  [Stage 2] Perspective Rectification (pure-TS homography)          -- on the server, in the find worker
        |       Warps detected card to a clean 488x680 front-facing image,
        |       which goes back to the browser to be shown, identified and stored
        v
  [Stage 3] Visual Embedding Search (SigLIP2 Base p16-384 + flat IP index)   -- on the server
        |       Produces 768-dim vector, searches ~115K playable card embeddings
        |       Weak best hit -> retried with the image rotated 180 degrees
        |       Returns top-5 results with: name, set_code, number, artist, similarity
        v
  [Stage 4] Confidence check on top-K results
        |
        +-- High confidence (clear top-1, large gap to #2)
        |       --> Return match as CONFIDENT
        |
        +-- Moderate similarity but close alternatives
        |       --> Return match as AMBIGUOUS
        |
        +-- Below minimum threshold
                --> NO_MATCH
```

### Why This Approach

| Problem                          | OCR-Only Pipeline              | Visual Embedding Pipeline                |
|----------------------------------|--------------------------------|------------------------------------------|
| Phone photo angle/blur           | Models trained on clean scans  | Stage 1+2 normalizes the photo first     |
| Card identification              | Must OCR name perfectly        | Visual embedding matches by appearance   |
| Same-art reprints                | OCR tiny text for every card   | SigLIP2 text-awareness distinguishes 99.3% |
| New set releases                 | Same                           | Append ~300 embeddings, no retraining    |
| Error compounding                | 3 models in series             | Most cards resolved in one step          |

## Implementation Phases

| Phase | Description                                           | Status         |
|-------|-------------------------------------------------------|----------------|
| 1     | [Embedding Index](phase1-embedding-index.md)          | **Complete**   |
| 2     | [Card Detection + Rectification](phase2-card-detection.md) | **Complete**   |
| 3     | [Hybrid Pipeline Integration](phase3-hybrid-pipeline.md) | **Complete**   |
| 4     | [Refinements](phase4-refinements.md) (OCR fallback, model upgrades, ONNX quantization) | **Complete** |
| 5     | [Application](phase5-interface.md) (SolidJS PWA + Hono/Node server finding and identifying the card in worker threads, single container) | **Complete**   |
| 6     | [Validator](phase6-validator.md) (unit tests; integration and performance checks against the real server, both directly and through headless Chromium; UI consistency checks) | **In progress** |

### Key Technical Decisions

- **Embedding model**: SigLIP2 Base p16-384 (99.3% real-world accuracy, 93M params). Matches SigLIP1 SO400M (400M params) accuracy at 4.3x fewer parameters, making it viable for both CPU/Lambda and GPU. Replaced DINOv2 ViT-S/14 (Phase 4) then SigLIP1 Base (Phase 4 Experiment 7).
- **Placeholder detection**: Reference image pixel comparison (mean diff < 5.0), not pixel std or hash. Tracked via `image_status` column in `cards.parquet` for incremental updates.
- **Embedding build speed**: PyTorch DataLoader with 8 workers for overlapped I/O + GPU inference (~5.8x faster than sequential PIL loading).
- **OCR removal**: OCR-based printing disambiguation (EasyOCR) was built in Phase 3-4 but removed after SigLIP2 achieved 99.3% accuracy. OCR crop regions assume pixel-perfect rectification that real YOLO detections don't provide, and only 9.2% resolution rate on real-world data. See Phase 4 closure.
- **ONNX quantization**: INT8 dynamic quantization tested -- not effective for ViTs (self-attention cannot be quantized dynamically). See Phase 4 Experiment 6.
- **SigLIP2 vs SigLIP1**: SigLIP2's improved training (captioning + self-supervised losses) closes the 1.5pp gap between SigLIP1 Base (97.8%) and SO400M (99.3%) at identical architecture/speed. See Phase 4 Experiment 7.
- **Interface stack**: SolidJS single-page app built by Vite with Tailwind v4; native `<dialog>` for the five sheets, signals for the scan-review state machine, search, sort and filters mirrored into the URL by a small hook (name / set code / set name / set+number search inside the filter scope, names read by the same fuzzy rule as the card search; colour, mana value, rarity, type, printing, copies, set and artist facets). The library is loaded again whenever the app comes back into view, kept in a store by card id, so that a card that did not change keeps its tile and an open card detail keeps what it shows. No meta-framework, router, query library, or component kit: the app is one screen plus modals and SSR/routing bought nothing. Runtime dependencies are `solid-js` 2 with its renderer `@solidjs/web`, `@lucide/solid`, and `hono` for its typed client of the server's API (`hono/client`); `onnxruntime-web` went when the server took over finding the card (Phase 5, Experiment 12). Earlier iterations used SolidJS (dropped for ecosystem), then React with TanStack Start + Nitro + Radix (Phase 5 first cut); the meta-framework layer was removed in the Phase 5 finalisation (see phase5-interface.md, Conclusion). PWA: manifest + service worker (app shell stale-while-revalidate, `/api` and `/scans` network-only; the bucket of the browser's detector model and wasm went with them); a browser registers it only at `localhost` or over https, so a phone on the LAN over plain http keeps no offline copy.
- **Backend architecture**: One Node 26 process (`app/server`) running TypeScript natively (no build step): a ~350-line Hono 5 app serves `/api/*`, `/scans/*` and the built SPA; the interface calls the API through Hono's client, typed by the app's own routes. The card is found in the photo the page uploads by the find worker, a worker thread with the detector (`find-worker.ts`, Phase 5, Experiment 12: sharp decodes, onnxruntime-node runs the YOLO26n-OBB, a homography straightens the card), and answered as its 488x680 cut-out. Scan inference runs in the scan worker, a second worker thread of the same process (`scan-worker.ts`, Phase 6, decision 38), so neither a find nor a scan ever holds the thread that answers requests, and one photo is found while another is identified: there sharp decodes and resizes to 384x384 (bicubic, matching PIL), onnxruntime-node runs the exported SigLIP2 graph, and a typed-array inner-product loop searches the 115K-vector `IndexFlatIP` file (parsed by its real FAISS header, not by trailing-bytes guesswork); the worker loads the one model, which stays loaded, and the index is read once into shared memory and given to it. Card metadata comes from the Python-written parquet via hyparquet; the library lives in `node:sqlite`. Preprocessing parity with the Python pipeline is verified by `server/scripts/check-parity.ts` (mean cosine 0.9995 against the stored vectors). Weak matches are retried with the image rotated 180 degrees (Phase 5 Experiment 2). Scans are worked on one at a time, in the order they arrive, by one session, as most projects that use onnxruntime-node do; the two workers with a model each of Phase 5 Experiment 6 were replaced by one in Experiment 10, about half the memory (1.2 GB against 2.2) for a pair of scans arriving together answered in 0.45 s against 0.40. glibc's mmap threshold is fixed where the server is started for use (`make start`, `make dev`, the image), so that what the model's loading frees is given back (Phase 6, decisions 33 and 38; Phase 5 Experiments 6 and 10). The previous Rust axum backend duplicated the ML pipeline in a second language and had drifted from it (no placeholder filtering in its Scryfall refresh, a FAISS writer Python could not read, unverified preprocessing parity); it was replaced, not fixed. Index rebuilds happen only in the Python training pipeline; the server has no in-process refresh. A scan is found and identified first (`/api/find`, then `/api/identify`, nothing stored) and written with its photo only when the user confirms it (`POST /api/cards`), always with a printing from the index; a printing + foil already owned folds into that card on the server. The card search and the library search read names by one shared rule (`shared/fuzzy.ts`: case, accents and punctuation ignored, words in any order, small typos forgiven), and the card search lists each printing once.
- **Data model**: Lean 9-field record per card (card_id, scryfall_id, name, set_code, collector_number, foil, count, created_at, updated_at). Printing attributes (artist, type line, rarity, set name, colours, mana value, release date, and the face names of a two-faced printing, which the library search reads) are not stored: the server attaches them from the in-memory index metadata by `scryfall_id` on every response, so the library never drifts from the reference data and the app filters on them client-side. A Moxfield collection export imports through the same identification (set code + collector number -> printing) and the library exports back in Moxfield's own CSV layout, so the two can be kept in step by file; `has_photo` tells the client which cards have a scan. `card_id` is a client-generated UUID and the sole primary key. No stored URLs: Scryfall art and the user photo are addressed by `scryfall_id` and `card_id`. Foil + non-foil are separate entries, and one row holds every copy of a printing + foil, enforced by a partial unique index in the database: adding is an upsert that adds counts and takes the newest added date, a foil flip or corrected printing that collides folds into the existing card, and an import folds into what is there (taking the file's count, or adding its copies), so there is no merge action anywhere. Foil is chosen in the scanner before capture and can be changed in the review before the card is added, or on the card afterwards. `PUT /api/cards/:id` is a partial update, and copies change by one (`count_change`), never as a total, so one device cannot undo another's copies; a change that would take the count below 1 or above 9999 is refused.
- **Data storage**: Everything under one `DATA_DIR` (default: the repository's gitignored `data/`; mounted at `/data` in the container): `cards.db` (SQLite, WAL), `scans/{card_id}.jpg`, `index/card_index.faiss` + `index/card_metadata.parquet`, `models/siglip2-base.onnx` + `models/card-detector.onnx`. The four index/model files are provisioned by the training pipeline; the server fails fast if any is missing. Write ordering: the scan photo is saved before the row is added, so a save that fails stores nothing; if the row then cannot be added, the photo is removed again. A card that already has a photo keeps it and only gains the copy.

## Project Structure

```
mtg-scanner/                             -- Monorepo root
  docs/                                  -- Shared documentation (all phases)
    overview.md                          -- This file
    phase1-embedding-index.md            -- Phase 1 details
    phase2-card-detection.md             -- Phase 2 details
    phase3-hybrid-pipeline.md            -- Phase 3 details
    phase4-refinements.md                -- Phase 4 details
    phase5-interface.md                  -- Phase 5 details
    phase6-validator.md                  -- Phase 6 details

  README.md                              -- Quickstart (provision DATA_DIR, make start / docker)

  training/                              -- Model training & evaluation (Python)
    config.py                            -- All path constants (resolves _data/ within this package)
    requirements.txt                     -- Python dependencies

    entities/
      card_info.py                       -- Inference output dataclass
      scan_result.py                     -- Scan result + MatchConfidence enum

    models/
      card_embedding_model.py            -- SigLIP/SigLIP2/DINOv2 multi-model wrapper (7 models)
      card_search_index.py               -- FAISS index + search
      card_boundary_detector.py          -- YOLO11n-OBB card detector
      card_rectifier.py                  -- OpenCV perspective warp
      mtg_card_scanner.py                -- End-to-end scanner orchestrator

    scripts/
      build_scryfall_database.py         -- Download all Scryfall data
      build_embedding_index.py           -- Build/update FAISS index
      export_siglip2_onnx.py             -- SigLIP2 -> models/siglip2-base.onnx (server)
      export_yolo_onnx.py                -- Detector -> models/card-detector.onnx (the server's find worker)
      generate_card_detection_data.py    -- Synthetic training data
      train_card_detector.py             -- Train card boundary detector
      generate_augmented_test.py         -- Stratified test image generator
      rebuild_pipeline.py                -- Full rebuild: parquet -> index -> test set
      _resolve.py                        -- Training root resolver (used by all scripts)
      eval/                              -- Evaluation scripts
        eval_pipeline.py                 -- Full pipeline evaluation
        eval_real_images.py              -- Real-world phone photo evaluation
        eval_rectification_compare.py    -- YOLO-only vs YOLO+OpenCV comparison
        organize_eval_failures.py        -- Failure case organizer
        benchmark_models.py              -- Inference speed benchmark (CPU/GPU)
      tools/                             -- CLI tools
        search_card.py                   -- CLI embedding search tool
        scan_card.py                     -- CLI full pipeline scanner
        analyze_card_metadata.py         -- Metadata distribution analysis
        analyze_image_status.py          -- Scryfall image status analyzer
        verify_scryfall_placeholders.py  -- Placeholder verification tool
      experiments/                       -- Historical experiments (documented in phase4)
        experiment_quantization.py       -- ONNX export + INT8 quantization
        classify_scryfall_placeholders.py
        measure_watermark_region.py
        detect_watermark_text.py
        build_watermark_references.py
        convert_obb_to_keypoint.py
        eval_crop_regions.py
        generate_crop_reference.py
        test_corner_refinement.py

    utils/
      data_process_helper.py             -- Scryfall download + data parsing
      placeholder_detector.py            -- Reference image comparison for placeholder filtering

    _data/                               -- Runtime data (not in git)
      scryfall/
        bulk/                            -- Scryfall bulk export (gzipped JSONL)
        images/                          -- All card images (~116K, placeholders removed)
        cards.parquet                    -- Master card metadata (with image_status column)
      embeddings/
        siglip2-base-p16-384/            -- Recommended model index
          card_index.faiss               -- FAISS vector index (353 MB, 768-dim, 114,829 vectors)
          card_metadata.parquet          -- Snapshot of indexed cards (~12 MB)
      card_detection/
        backgrounds/                     -- Optional real background images
        dataset/                         -- Synthetic YOLO OBB training data
      placeholder_samples/
        placeholder_reference.jpg        -- Reference placeholder for comparison
      output/
        card-detector/best.pt            -- Trained YOLO11n-OBB weights (5.6 MB)
        onnx_experiment/                 -- ONNX exports: siglip-base.onnx, siglip-so400m.onnx, INT8 variants

  app/                                   -- The application: pnpm workspace, ONE hoisted node_modules, one lockfile
    package.json                         -- Scripts + tooling (typescript, biome, Playwright for the integration tests); web/ and server/ own their runtime deps
    tsconfig.json                        -- One TypeScript config for web/, server/, shared/
    biome.json                           -- Linter/formatter for everything under app/
    dist/                                -- Compiled frontend (pnpm build), served by the server; gitignored
    shared/
      api.ts                             -- HTTP API contract (types only), imported by web/ and server/
      set-number.ts                      -- The one "set code + collector number" rule both searches use
      fuzzy.ts                           -- The one name rule both searches use (case, accents, punctuation, word order, small typos)
    baselines/                           -- Measured baselines the validator's checks compare against (Phase 6)
      coverage.json                      -- Uncovered lines, branches and functions per source file on the last accepted run
    integ/                               -- Integration tests against the real server process (Phase 6, category 2), run by make integ
      routes/                            -- The route maps the tests are written from and checked against, one JSON file per map
      perf/                              -- The performance check (Phase 6, category 3), make perf
      ui/                                -- The screenshot check (Phase 6, category 4), make ui
    scripts/
      coverage.mjs                       -- Runs the unit tests under coverage and compares with baselines/coverage.json
      screenshot.mjs                     -- Headless Chromium over the DevTools protocol, for looking at the app

    web/                                 -- Browser source (SolidJS + Vite + Tailwind v4)
    index.html                           -- App shell, PWA meta
    src/
      index.tsx                          -- Entry: render(App), service worker registration
      App.tsx                            -- Library grid, FAB, dialogs, providers
      components/                        -- Header, CardGrid, CardDetail, Scanner, ScanReview,
                                            CardSearch, SettingsSheet, FilterSheet, SortSheet, Toasts, ui/
      lib/
        api.ts                           -- Typed fetch client
        library.ts                       -- Reactive library resource + context, loaded again when the app comes back into view
        url-state.ts                     -- Search/sort <-> URL
        scan-pipeline.ts                 -- Decode with orientation, shrink to 2048 px, JPEG encode, in the shrink worker
        shrink-worker.ts / scan-client.ts -- The shrink worker (built into the page's script, no model) + the page's side: the photo shrunk, sent to /api/find, the cut-out kept
        scan-queue.ts                    -- The scanner's scans in the order taken: one find and one identify at a time, what "Add N" takes
    public/                              -- manifest.webmanifest, sw.js, icons/
    test/                                -- node --test unit tests for the pure modules (the shrink's size, filters, sheet fit, the library's reload, ...)

    server/                              -- Hono API + static server (Node 26, TypeScript run natively)
    src/
      index.ts                           -- Startup: fail-fast data check, metadata and index once, the model in the scan worker, the detector in the find worker, serve
      app.ts                             -- Routes: /api/*, /scans/*, SPA
      config.ts                          -- DATA_DIR layout, env vars
      db.ts                              -- node:sqlite card store
      images.ts                          -- Scan photo files
      faiss.ts                           -- IndexFlatIP reader + top-k inner-product search
      metadata.ts                        -- card_metadata.parquet loader (hyparquet)
      embedder.ts                        -- sharp preprocessing + onnxruntime-node SigLIP2
      identify.ts                        -- Scans handed to the scan worker one at a time, in the order they arrive, with rotation retry
      scan-worker.ts                     -- The scan worker: a worker thread with the model and the index; a scan's preprocessing, passes and search run there
      find.ts / find-worker.ts           -- The find: decode, letterbox, the detector, the cut-out; the find worker, a worker thread with the detector
      yolo-decode.ts / rectify.ts        -- The detector's output decoded (NMS, portrait boxes); the homography to 488x680
      shutdown.ts                        -- The stop on SIGINT/SIGTERM: requests in flight, the two workers, connections, database, exit
      scan.ts                            -- Scan flow: thresholds, row + photo persistence
      search.ts                          -- Card search: set + number, then names by the shared rule, each printing once
      csv.ts                             -- RFC 4180 parser (the import's) and the export writers
    scripts/check-parity.ts              -- Node embeddings vs Python-built index vectors
    test/                                -- node --test suites (db, faiss, scan, app, ...)

  data/                                  -- Example DATA_DIR (index/, models/); gitignored
  Dockerfile / docker-compose.yml        -- distroless Node 26 image, one process
  Makefile                               -- make install | dev | start | check | integ | parity | docker-*
```

## Environment

- **Conda env**: `learning`
- **GPU**: NVIDIA RTX 5090 (32GB VRAM)
- **PyTorch**: 2.10 + CUDA 13.0
- **Key deps**: SigLIP2/SigLIP/DINOv2 (via HuggingFace Transformers), FAISS-GPU, Ultralytics (YOLO), OpenCV, ONNX Runtime
