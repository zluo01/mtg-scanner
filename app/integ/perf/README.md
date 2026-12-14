# Performance check (Phase 6, category 3)

`make perf` measures the working tree's server and interface, saves the first run as the baseline, and
shows every later run against it. The design is `docs/phase6-validator.md`, Components, "3. Runtime
performance guardrail". It runs on the integration harness (`../README.md`) and keeps its rules.

```
run.ts             The script: the server's requests (autocannon), its start, the interface's items; save or compare.
session.ts         What a run sets up: one server of the working tree on 3,500 cards, the photos, the browser.
behaviours-web.ts  The interface's items, and their comparison.
measures.ts        The interface's times as the browser measures them: LCP (web-vitals), Event Timing, User Timing.
*.d.ts             Types for the parts of autocannon, autocannon-compare and ttest the script uses (they ship none).
baseline.json      The saved run, written by the first run or by UPDATE=1.
```

## Running

```sh
make perf            # no baseline.json: measure and save it; with one: measure and show the run against it
make perf UPDATE=1   # measure and save a new baseline.json over the old one
```

It needs what `make integ` needs: `DATA_DIR` with the index and models, Chromium, the `learning`
environment and the Scryfall images under `training/_data`. It is not part of `make check`. A run takes
about 40 minutes and holds every place of the harness, as `harness/measure.ts` does, so no test of
`make integ` runs beside it.

## What a run does

1. Starts one server of the working tree's app on a library of 3,500 cards (real printings from the
   index, imported through the app, a scan photo on every card) and notes its resident memory.
2. Times 10 starts of a server (each from the spawn to its first answer of `/api/library`), sends each
   of the server's requests with one autocannon call, and notes its memory again.
3. Measures the interface's items in Chromium.
4. With no `baseline.json`, or with `UPDATE=1`, saves the results, the commit, the cores and the load as
   the baseline; with one, prints the run against it.

The libraries are in `~/.cache/mtg-scanner-perf` (under `$XDG_CACHE_HOME` when it is set), emptied when a
run starts and removed when it ends. They are on a real disk, not in the harness's folder in `/tmp`,
which may be a RAM disk: there SQLite's sync costs nothing (a card change 0 ms, against 8 to 9 on disk).

## What is measured

**The server** is benchmarked with autocannon through its JavaScript API, over 127.0.0.1: each request
one call of a fixed number of requests on two connections, for at most two devices at once, with no
warm-up. An error, a timeout or an answer that is not 2xx fails the run. The server takes the two
connections' scans in turn, in its one scan worker (Phase 5, Experiment 10), so an identify's time holds
its wait for the other connection's scan; the saved baseline is of two workers, a scan each. It takes the
finds in turn too, in its find worker (Phase 5, Experiment 12); the saved baseline has no find item.

| Item                            | Request                                                                                                                                                                                  | Requests in the call |
| ------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------: |
| find                            | `POST /api/find` with the 12 MP photo shrunk to 2048 px as the page sends it (a JPEG at the page's quality, made by sharp for the check)                                                 |                  100 |
| identify, one pass / two passes | `POST /api/identify` with the 488x680 card the browser sends (the index's image of m11 146); turned over for two passes                                                                  |             100 each |
| load-library                    | `GET /api/library`                                                                                                                                                                       |                1,000 |
| add-card                        | `POST /api/cards` with a photo (143 kB): each request a new card id and a printing the library does not hold (`setupRequest`; one row per printing, so a held one would only add a copy) |                1,000 |
| delete-card                     | `DELETE /api/cards/:id` of each card add-card has just added (`setupRequest`), which is add-card's clean-up as well                                                                      |                1,000 |
| change-card                     | `PUT /api/cards/:id` of the first card: one copy more, then one fewer                                                                                                                    |                1,000 |
| card-search                     | `GET /api/search?q=` of `Lightning Bolt`, `lightnig bolt`, `m11 146`, `zzqqxx`                                                                                                           |           1,000 each |
| import-collection               | `POST /api/import?mode=set` of 1 row (its card added by the first request); of 3,500 rows into the library that holds them                                                               |           1,000; 100 |
| export-collection               | `GET /api/export?format=moxfield`                                                                                                                                                        |                1,000 |
| serve-file                      | `GET` of the shell                                                                                                                                                                       |                1,000 |

The library is 3,500 cards again after each item.

**The interface** runs in the installed Chromium at the phone's viewport, at full speed, and is measured
by the browser itself (Phase 6, decision 37; `measures.ts`, which loads web-vitals into each page):

- **Opening the app**: its Largest Contentful Paint (web-vitals' `onLCP`), the first tile's art. Once
  every image on screen is decoded and reported, the check presses Shift, which ends the LCP.
- **An interaction drawn in the next frame**: its Event Timing duration, the longest entry of the
  interaction, as web-vitals takes it for INP. A duration is rounded to 8 ms and an observer gets no
  entry under 16 ms (one counted with none is taken as 8 ms): one run cannot show a change under 8 ms.
  Playwright's `tap` first checks the element in the page (its "Actionability" page: an element is
  stable "when it has maintained the same bounding box for at least two consecutive animation frames"),
  which needs the page's thread, so a press it makes is never sent while that thread is held; where that
  is the question (`scanner-press`), the taps are sent through the
  DevTools session at a steady pace, one every 0.7 s whatever the page is doing, each stamped with the
  time it was sent (`taps`, `measures.ts`).
- **A flow that waits for the server**: the User Timing measure between two marks the app sets, one where
  the person acts and one after the frame that shows the result. A scan's holds the photo's shrinking in
  the page, its upload, the find and the identify on the server (Phase 5, Experiment 12); until then it
  held the detector's run in the browser instead of the find and the upload.

**The marks.** A start mark is `performance.mark`; an end mark is `markPainted` (`lib/marks.ts`),
`requestAnimationFrame` then `setTimeout(..., 0)`, set after the frame that shows the result is painted.

| Mark                   | Where (`app/web/src`)                                                                                       | Set when                                                                                                                                          |
| ---------------------- | ----------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------- |
| `scan:chosen`          | `components/Scanner.tsx`, `take`                                                                            | a photo is taken, chosen or dropped (one mark a photo)                                                                                            |
| `scan:shown`           | the same, `createScans`, when a scan's work ends                                                            | the frame that shows that photo's result (in the strip and the list) has been painted                                                             |
| `scan-add:pressed`     | `components/ScanReview.tsx`, `add`                                                                          | Add is pressed in a scan's review                                                                                                                 |
| `scan-add-all:pressed` | `components/Scanner.tsx`, `addAll`                                                                          | "Add N" is pressed in the list                                                                                                                    |
| `scan-add-all:shown`   | the same, once every card is added                                                                          | the frame that shows the last row gone and "Added N cards" has been painted                                                                       |
| `card-change:pressed`  | `components/CardDetail.tsx`, `update`                                                                       | a copy more or fewer, foil, or another printing is asked for                                                                                      |
| `card-change:shown`    | the same, its `finally`                                                                                     | the frame that shows the server's answer, the controls usable again, has been painted                                                             |
| `card-delete:pressed`  | `components/CardDetail.tsx`, `remove`                                                                       | Delete is confirmed                                                                                                                               |
| `card-search:typed`    | `components/CardSearch.tsx`, `onInput`                                                                      | text is typed in the card search                                                                                                                  |
| `card-search:shown`    | the same, the effect on the search's answer                                                                 | the frame that shows its printings, or "No printings found", the spinner gone, has been painted (not for a search a newer one replaced)           |
| `import:chosen`        | `components/SettingsSheet.tsx`, `importFile`                                                                | a Moxfield file is chosen                                                                                                                         |
| `return-reload:taken`  | `lib/library.ts`, `createReload`                                                                            | the quiet load of the library starts: when the app is back in view, and when a change or a delete is answered "not found" (CardDetail's `failed`) |
| `library:shown`        | `lib/library.ts`, the library's store: its first load, and its setter (every later load, a change's answer) | the frame that shows any change of the library's list has been painted                                                                            |

**How many runs.** Each item is run 50 times (`RUNS`, `behaviours-web.ts`) on a page that has finished
loading (`settled`, `measures.ts`), after one untimed run, since a page's first time of an action is
another state; two untimed runs where the runs go back and forth; none where every run is a new page.

| Behaviour        | Settings                                                                                                                                                 | Measured by                                    | The action, and the end                                                                                                                                                                                                                                           |
| ---------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| open-app         | a new page at the address                                                                                                                                | LCP                                            | a new page opened at the address; its LCP (the first tile's art) once the library is on screen                                                                                                                                                                    |
| library-search   | the first key of a word typed (t); the field cleared by its clear button                                                                                 | Event Timing                                   | in the phone's search field, emptied and focused by a tap: the key `t` (the grid narrows from 3,500 cards); then `titan` filled in, untimed, and the field's clear button tapped (every tile drawn again); each run both, one timed per setting                   |
| library-sort     | by name and back by date in turn                                                                                                                         | Event Timing                                   | in the Sort sheet, opened untimed, Name (Recently added the next run): the tap sorts every tile and closes the sheet                                                                                                                                              |
| library-filter   | Rare ticked; Rare unticked                                                                                                                               | Event Timing                                   | the Rare chip in the open filter sheet, twice each run (narrowing, then widening), one timed per setting                                                                                                                                                          |
| filter-find      | the first letter of a held set's name typed; the key that clears it                                                                                      | Event Timing                                   | in the filter sheet's "Find a set", focused by a tap: the first letter of the newest card's set name, then Backspace, one timed per setting                                                                                                                       |
| sheet-open-close | Sort cards opened; Filters opened; Sort cards closed; a control pressed in Settings                                                                      | Event Timing                                   | the toolbar button, or the sheet's Close, or the import mode's other segment in Settings; for the first three, the sheet closed (or opened) again untimed                                                                                                         |
| photo-toggle     | every card with a photo, on and off in turn; no card with a photo, on and off in turn                                                                    | Event Timing                                   | the header's photo switch: every tile's image changes source (with photos) or the switch alone is drawn; the library without photos on a server of its own                                                                                                        |
| theme-change     | light and dark in turn                                                                                                                                   | Event Timing                                   | Light, then Dark the next run, in Settings                                                                                                                                                                                                                        |
| return-reload    | another device took a copy up (down the next run)                                                                                                        | `return-reload:taken` to `library:shown`       | another device changes the first card's count by a request, then the window's `focus` (the app's return listener): its load, until the changed list is drawn                                                                                                      |
| card-change      | one copy more, then one fewer                                                                                                                            | `card-change:pressed` to `card-change:shown`   | One more copy (One fewer the next run) in the first card's detail, until the server's answer is on screen                                                                                                                                                         |
| card-delete      | the newest card, with its photo                                                                                                                          | `card-delete:pressed` to `library:shown`       | Delete confirmed in the first card's detail, until the tile is gone and the detail closed                                                                                                                                                                         |
| card-search      | `inferno titan` typed; `zzqqxx` typed                                                                                                                    | `card-search:typed` to `card-search:shown`     | the text filled in the detail's Change printing, until the printings or "No printings found" are shown (the app's 300 ms wait before it asks is in the time, as a person waits it)                                                                                |
| scan             | a 12 MP photo; a 48 MP photo; a 12 MP photo whose first match is weak (two passes); the first scan of a page; on each of two devices at once, the slower | `scan:chosen` to `scan:shown`                  | the photo chosen in the open scanner (for the first scan, in a new page's scanner), until its result is on screen in the strip; between runs the scan is discarded ("Discard all"); two devices: the slower of two pages                                          |
| scanner-press    | the foil switch, nothing worked on; the foil switch while 12 MP photos are worked on                                                                     | Event Timing                                   | the scanner's foil switch tapped 51 times at its first view, the first untimed, with one scan in the strip; while photos are worked on, ten 12 MP photos are chosen at once and ten more as soon as the last is cut out, so that a photo is always being prepared |
| scan-add         | a card not held; a copy of a card held                                                                                                                   | `scan-add:pressed` to `library:shown`          | Add in the scan's review, opened from the list, until the new tile (or the held card, now first, at 2 copies) is drawn and the scanner is back at its first view                                                                                                  |
| scan-add-all     | a card not held and a copy of a card held                                                                                                                | `scan-add-all:pressed` to `scan-add-all:shown` | "Add 2" in the list of the two scans, until both rows are gone and "Added 2 cards" is shown                                                                                                                                                                       |
| import           | 1 row, a card not held; 3,500 rows into an empty library (a new server and page each run); 3,500 rows into the library that holds them                   | `import:chosen` to `library:shown`             | the file chosen in Settings, until the library loaded again after the import is drawn                                                                                                                                                                             |

The library's first card is the 12 MP scene's (Inferno Titan, m11 146); the other scene's card (Kor
Outfitter, zen 21) is not held, so its scan adds a card. Each run leaves the library as it found it.

## Reading the tables

**A report, not a gate** (Phase 6, decision 39): nothing fails the run by a verdict. A difference under
about 15% for a request, or 27% for a scan in the interface, is not told from two runs of unchanged code.

**The first table**, one row per item: p50, p90, p97.5 and p99 in ms and the requests per second, each
as saved -> now (change in %). These are the figures to read. A server request's row also carries
autocannon-compare's `latency`, `requests` and `throughput` comparisons (difference, p-value, `*` below
0.05 to `***` below 0.001) and its verdict, which rests on `throughput` alone; autocannon counts answers
once a second, so these move by whole seconds of a call. Under the table: the server's memory once ready
and after its requests, in MiB, saved -> now, and a line naming any item only one of the two runs has.
The harness starts the server without `GLIBC_TUNABLES`, so this memory is higher than that of a server
started by `make start` or the image (Phase 5, Experiment 10).

**The second table**, the interface's items: each mean saved and now, the change in %, the 95% interval
of the difference (now - saved) by Welch's t-test (`ttest`) with its p-value, and a word: `slower` when
the whole interval is above zero, `faster` below, `equal` otherwise. The interval holds the spread
within one run, not the shift between two, so unchanged code gets a word on some items.
