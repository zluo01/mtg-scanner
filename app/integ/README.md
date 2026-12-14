# Integration tests (Phase 6, category 2)

The design is `docs/phase6-validator.md`, Components, "2. Runtime integration tests" and "5. Browser
harness". Read it first, and `AGENTS.md`. This file says how the harness works and how to write a
test on it.

```
routes/                 The route maps: one JSON file per map. Read them; the harness never writes them.
server/*.test.ts        Layer 2a: HTTP requests straight to the real server. node --test.
web/*.spec.ts           Layer 2b: the interface in the installed Chromium. Playwright's runner.
harness/server.ts       The real server process, requests, what is stored, the index (both layers use it).
harness/web.ts          Playwright fixtures: viewports, opening the app, taps, swipes, the grid check.
harness/config.ts       Settings from the environment, the measured bound, how many tests run at once.
harness/prepare.ts      Before a run: the run's own folder, the web build and the test photos.
harness/check.ts        The check of the maps against the tests.
harness/ran.ts          A node:test reporter: which 2a tests a run ran and which it skipped, for the check.
harness/metadata.py     A small index of another shape, for tests of the server's start.
harness/measure.ts      Measures the bound and the memory a test takes; writes measured.json.
run.ts                  `make integ`: prepare, layer 2a, layer 2b, the check.
playwright.config.ts    Layer 2b's runner settings.
scenes.json             The committed list of test photos.
measured.json           The measured numbers (see "Measurements").
stopping-rule.json      The rule the bound is measured by, and the figures it was chosen on (see "Measurements").
```

## Running

```sh
make integ                                    # everything; DATA_DIR defaults to the repository's data/
make integ DATA_DIR=/srv/mtg-scanner
make integ INTEG="server/cards-add.test.ts web/scan-add.spec.ts"   # only these files (paths from integ/)
cd app && DATA_DIR=... node integ/run.ts server/cards-add.test.ts   # the same without make
cd app && node integ/harness/check.ts         # only the check (no data needed)
cd app && DATA_DIR=... pnpm integ:measure     # measure again (see "Measurements")
```

A run needs: `DATA_DIR` holding `index/` and `models/` (only linked, never written; the library and
photos of `DATA_DIR` are never opened); Chromium (`CHROMIUM`, default `chromium-browser` on the PATH;
Playwright downloads no browser); `@playwright/test` 1.65.2 among `app/`'s development dependencies;
the `learning` conda environment and the Scryfall images under `training/_data` (for the photos and
the generated index). It builds the web app into its own folder, never into `app/dist`.

Several runs may go at once, by several writers: each run works in a folder of its own,
`<scratch>/run-<pid>` (its build, its photos, its tests' data directories), and the port locks are one
folder for every run on the machine, so two runs never take the same port. A run removes the folders
of runs that have ended when it starts; a test's data directory, with the server's output in
`server.log`, stays under `<scratch>/run-<pid>/data/` until then.

The bound holds for as many tests at once as it was measured at (`machine.jobsAtOnce` in
`measured.json`), and the harness holds together the runs on the machine that read the same
`measured.json`: there are that many places for a test, shared by those runs as the ports are
(Linux abstract sockets named `mtg-scanner-integ-slot-<n>`). Each process reads the number when it
starts, so a run of a copy of the harness with another `measured.json` (or one started before the
file was measured again) is not held to the same number. A test takes a place when it starts its
first server and gives it back when it ends. A test that finds every place taken says so, once, in
the run's output (`integ: pid <its pid> waits for one of the <n> places ...; they are held by place
1: pid <pid> (<command>); ...`), and waits, with no limit, for one to be given back, before any of its
bounded waits has started. So two runs of the same harness at once take about as long as the two
one after the other, and neither fails on the bound for the other. A test process holds one place for
all its tests (a 2a file's tests run one after another; a 2b worker runs one test at a time). A
place held by a process that is killed is free again at once; a holder that hangs holds it until it is
ended by hand (`kill <pid>`, the pid the line names). `harness/measure.ts` holds every place while it
measures, and says so in the same way while it waits for them; a measurement is taken alone, one at
a time.

A run cut off by SIGTERM, SIGINT or SIGHUP (Ctrl-C at `make integ`, or whatever stops the command)
while a layer runs ends that layer, and then itself by the same signal. The layer is a process group
of its own: node --test and its test processes, or the Playwright CLI and its workers, and the
servers they started. run.ts passes the signal on to that group and tells each process of the layer
that loads the harness to end; as each exits, it kills the servers and browsers it started. Whatever
is left of the group once they have all gone, or once the bound has passed, is killed. The build and
the photos before the layers, and the check after them, run without giving run.ts's handler a
turn, so a signal that comes while they run is acted on only when they end: a cut during the build
or the photos lets them finish, then starts the first layer and ends it at once, and the run ends by
the signal; a cut during the check is not acted on, and the run ends with its own exit code. A signal
sent to the whole process group during the build or the photos (a Ctrl-C at the terminal, or the
terminal closing) also reaches their own processes, and one that ends by it makes run.ts end at once
with a stack trace and exit code 1. A process of a layer that loads the harness (node --test and its
test processes, the Playwright CLI and its workers) ends by itself when run.ts has gone, however it
went (killed too): it holds a connection to run.ts's socket (config.ts), which the system closes
then, and as it exits it kills the servers and browsers it started. Nothing else ends with run.ts:
the build or the photos of a run.ts that is killed, the check's own listing of the tests
(`playwright test --list`), and the `conda run` of a `generatedIndex` whose test process has ended,
run on until they finish.

**Reading your own run.** The run exits 1 when any of its steps fails: a layer, or the check, which
reads every map and every test file, not only the files the run was given (of those it counts only
the tests that ran). So a route or a file of another writer's that is not yet in order makes your run
exit 1 too. Your run is good when your layer's own line says `passed` (`integ: layer 2a, ... passed`,
`integ: layer 2b, ... passed`) and no `check:` line names your route or your file.

| Setting          | Default                             | Meaning                                                                                                                                                       |
| ---------------- | ----------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `DATA_DIR`       | (required)                          | The real index and models                                                                                                                                     |
| `INTEG_APP`      | the `app/` holding this folder      | The application under test: its `server/src/index.ts` runs and its `web/` is built. Point it at a copy of another commit to test that commit with these tests |
| `INTEG_TRAINING` | `training/` beside `INTEG_APP`      | Where `make_test_scenes.py` is                                                                                                                                |
| `INTEG_SCRATCH`  | `<tmp>/mtg-scanner-integ`           | Where the runs' folders go                                                                                                                                    |
| `INTEG_PORTS`    | `3301-3329`                         | Ports the servers may use; the locks are in `<tmp>/mtg-scanner-integ-ports`                                                                                   |
| `INTEG_HOST`     | the first non-internal IPv4 address | The LAN address the browser opens                                                                                                                             |
| `INTEG_PYTHON`   | `conda run -n learning python -s`   | The training environment's Python                                                                                                                             |
| `CHROMIUM`       | `chromium-browser` on the PATH      | The installed browser                                                                                                                                         |

## How a test names its route

The first word of a test's title is the id of its route on a map; a 2b test then names its viewport,
` at <viewport>`; then a colon and the expected behaviour in words a reader can check against the
route's `expected` and `source`:

```ts
test('2a.cards.add.new-printing: 201, not merged, a new row named from the index, its photo stored under the card id', ...)
test(`2b.sheets.Sort.open at ${vp}: a bottom sheet below 640 px, a centred modal from 640 px, the page behind locked`, ...)
```

A 2a route's test is in `server/`, a 2b route's in `web/`. A test names one route; a 2b route has one
test per viewport. A route another test covers is not named by a test: the map says which test
covers it. In 2a, use `test(` with a literal title (not `it(`, not a title built in a variable): the
check reads 2a titles from the files. In 2b the check reads Playwright's own list of the tests, so a
loop over the viewports is fine.

A route is tested at a viewport only if a test for it ran there; a test that is skipped is not a
route's test. Write a skip, where one is needed, in a form the check reads from the file:
`test.skip('<title>', ...)` (either layer), a 2a test's `{ skip }` option (read as a skip whatever its
value: a test that is to run carries no `skip` option), and in 2b
`test.fixme('<title>', ...)` or `test.describe.skip(` / `test.describe.fixme(` around tests. Every
other skip (`t.skip()` or `describe.skip(` in 2a; `test.skip()`, `test.skip(condition)` or
`testInfo.skip()` inside a 2b test) is refused by the check, naming its file and line, since the file
cannot say which tests it skips. And in a run, for the files it ran, the check counts only the tests
the run did run: a test skipped by any means, or in a file that failed to load, counts for no route
and no viewport. `test.todo(` (2a) and `test.fail(` (2b) do count: they run, and they are the form
the Methodology's `todo` test takes, a correct test that fails today and names the defect. A
`test.only(` fails layer 2b.

## At which viewports

An interface route's test runs at every one of the five viewports at which its action exists, one
test per viewport, each named `<route id> at <viewport>:` (the owner's rule: every action a person can
take, on every viewport; all the viewports are supported). Most actions exist at all five
(`ALL_VIEWPORTS`); a swipe exists only where touch does (`TOUCH_VIEWPORTS`: the phone and the tablet);
a key, a hover or a drag and drop only at the three with a mouse and a keyboard (`MOUSE_VIEWPORTS`);
a control that only one layout has (the search button below 640 px) only where it is shown. The map
says which, in the route's `test.at` (next section). The route's `viewports` entry is the mapping's
record of where it was tried, not a list of runs. Where `expected` gives each viewport an outcome of
its own ("phone: closes; tablet: inert"), the one test asserts the outcome of its viewport.

The first page a test opens must be at the viewport its title names (`open` refuses another);
a second device of the same test (a route about two devices) may be at any viewport.

## The route maps and the check

Each route carries the verdicts of the verify stage and the judges (`repeats`, `stated`, `reach`).
What is to be done with a route is its `test` field, one of:

```json
"test": { "plan": "test" }
"test": { "plan": "test", "at": ["phone", "tablet", "1080p", "2k", "4k"] }
"test": { "plan": "covered", "by": "2a.cards.scans.traversal" }
"test": { "plan": "covered", "by": "server/test/http-limits.test.ts", "title": "a scan photo may be 12 MiB; one byte more is a 413 and nothing is stored" }
"test": { "plan": "left", "why": "out of a person's reach and pinned by a unit test" }
```

- `test`: the route gets a test of its own, which names it. An interface (2b) route's also says
  `at`: the viewports at which its action exists, a list of names from `phone`, `tablet`, `1080p`,
  `2k`, `4k`, each once.
- `covered` by a route id: that route's own test covers this one (it must be `test` and have one).
- `covered` by a file and a title: a unit test, its path from `app/`, its title exactly as written.
- `left`: no test; `why` is for the reader.

**`test.at` is the writer's to supply.** Whoever writes the test of a 2b route also writes the
route's `at`, in that route's `test` field on its map, with the test: the viewports at which the
route's action exists (see "At which viewports"), which are the viewports the test runs at. The
harness reads the maps and never writes them.

`harness/check.ts` (run last by `run.ts`, or on its own) fails when a route has no `test` field; when a
route to test has no test that runs naming it; when a 2b route that a test names has no `at`, or any
2b route has an `at` that is not a list of viewport names each given once, each named on a line of
its own (routes no test names yet and without `at` are counted per map); when a 2b route is not tested
at exactly the viewports of its `at`, or is tested twice at one; when a route other than a 2b route
to test has an `at`; when a test names no route, a route on no map, or a route of the other layer,
or a 2b test names no viewport; when a skip is written in a form it cannot read (above); when a route
covered or left is named by a test; when a `by` names nothing, or names neither a route on a map nor
a file, or a file without that title; and when Playwright cannot list the 2b tests (a `test.only`, a
file that does not load). On its own it reads the tests from the files; in a run it also has the
run's record, and counts, for the files the run ran, only the tests that ran (its summary says which).

## After every route

The harness checks the end state of every test on its own; a writer does not call anything.

- Every server the test started that listened and then ended without the test's `stop()` fails the
  test, with its exit code or signal and its output. A test that ends its server itself calls
  `await server.stop()` (or `stop('SIGINT')`): it sends the signal and waits, within the bound, for
  the exit, and fails past it. `stop()` sends its signal every time it is called on a running server,
  so a test's own signal is `stop(signal)`; its promise may be kept and awaited later, after the work
  in flight. A signal sent to `server.pid` beside it is a second signal, and the app's handlers run
  once.
- The harness stops every server the test left running (SIGTERM; one still running when the bound
  has passed is killed). That exit is the harness's own business: a server slow to exit there does not
  fail the test.
- Every server still running: its database (read from the file, not through the app) against its
  photo folder (Phase 6, Components, section 2). One row per printing + foil; a photo file for each
  card whose `has_photo` claims one and no other file; every row listed exactly once by
  `/api/library`; each row's name, set and number those of its printing in the index the server runs
  on. A row whose printing that index does not hold, or with no printing (a database from before the
  rule), has nothing to match.
- In 2b, before that, every page `open` made that is still open on a running server: the grid against
  `/api/library`. With no search and no filter in the address, the grid holds exactly the library's
  cards (in its order too, when the address has no sort either); with a search or a filter, only cards
  the library holds (which cards the view should show is that route's own test's to assert). It waits
  for the two to agree, within the bound.

Any disagreement fails the test. So a route must end in a state where those hold. If a route's end
state is one where the screen rightly differs from the server (the page shows "Can't reach the
server" while the server runs), close that page in the test and say why in a comment. A server the
test stopped itself is not checked. In the middle of a route, `assertStoreConsistent(server)` and
`assertGridMatchesLibrary(page, server)` run the same checks.

## Writing a 2a test

A file of `server/`, `*.test.ts`, run by `node --test`. Import from `../harness/server.ts` and
`node:assert/strict`.

- `startServer(t, options?)` starts the real server on a new data directory: the real index and
  models, an empty library. Pass the test's `t`: the server is checked and stopped when the test
  ends. Every test starts its own server; that is the fresh library.
  - `options.env`: environment on top of the harness's; `undefined` unsets a variable
    (`{ WEB_DIST: '' }` for API-only, `{ HOST: '127.0.0.1' }`).
  - `options.dataDir`: start on a data directory (after `await server.stop()`, a restart).
  - `launchServer(t, options)` for a start that may be refused: `{ started: false, exit }` with the
    exit code and output.
  - `newDataDir({ index?, models? })`: a data directory linking other folders; prepare files in it
    before starting (an old database, a read-only photo folder).
  - `generatedIndex({ printings, rename?, drop? })`: a small index made from rows of the real one by
    the training environment (`metadata.py`), for a metadata file of another shape.
- A server has `url` (127.0.0.1), `lanUrl`, `port`, `pid`, `dataDir`, `running`, `output()`,
  `waitForOutput(/pattern/)` (a log line, waiting for it), `stop(signal?)`.
- `request(server, path, init?)` sends with `fetch` and gives `{ status, headers, body }` (JSON
  parsed). The bound covers the whole reply, body included.
- `raw(server, 'GET /scans/../cards.db HTTP/1.1', { headers?, body? })` sends a request line as
  written, over a socket; gives `{ status, headers, body, bytes }`.
- A wait of the test's own on the app (a socket of its own, a pipelined request, a body sent in
  parts) goes through `bounded(what, promise)`, which fails naming `what` once the bound has passed.
- What is stored, read from the files: `rows(server)` (the database), `photos(server)` (the photo
  folder's file names), `snapshot(server)` (both, with a digest of each photo: equal snapshots before
  and after mean nothing was stored), `library(server)` (through the app).
- The index, read by the harness and not the app: `printing('m11', '146')` gives a printing's row
  (its id, name, set, number, artist and the other attributes); `indexOf()` gives every row.
- Setup through the app: `addCard(server, scryfallId, { foil?, photo?, cardId? })` (a scan with a
  photo) and `importCards(server, csv, mode?)` (cards without one). Both fail if the app refuses.
- `photo('single-m11-146.jpg')` is the path of a generated test photo (below).

Worked example (`server/cards-add.test.ts`), the route `2a.cards.add.new-printing`: state "empty
library", action "POST /api/cards with a new card id, m11 146, foil=0, a JPEG", expected "201
{card, merged: false}: a new row with the requested card_id, name/set/number from the index, count 1;
the photo stored as scans/<card_id>.jpg; has_photo true".

```ts
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { photo, printing, request, rows, startServer } from '../harness/server.ts';

test('2a.cards.add.new-printing: 201, not merged, a new row named from the index, its photo stored under the card id', async (t) => {
	const server = await startServer(t); // the state: an empty library
	const titan = await printing('m11', '146'); // from the index, not from the app
	const id = randomUUID();
	const jpeg = fs.readFileSync(photo('single-m11-146.jpg'));

	const reply = await request(server, `/api/cards?card_id=${id}&scryfall_id=${titan.scryfall_id}&foil=0`, {
		method: 'POST',
		headers: { 'content-type': 'image/jpeg' },
		body: jpeg,
	});

	assert.equal(reply.status, 201);
	assert.equal(reply.body.merged, false);
	assert.deepEqual(
		rows(server).map((r) => [r.card_id, r.name, r.set_code, r.collector_number, r.count]),
		[[id, titan.name, 'm11', '146', 1]],
	);
	assert.ok(
		fs.readFileSync(path.join(server.dataDir, 'scans', `${id}.jpg`)).equals(jpeg),
		'the photo, as uploaded',
	);
	// The database is compared with the photo folder when the test ends.
});
```

## Writing a 2b test

A file of `web/`, `*.spec.ts`, run by Playwright. Import `test`, `expect` and the helpers from
`../harness/web.ts`, and what is stored or the index from `../harness/server.ts`.

- Fixtures: `server` (a real server with an empty library, started for this test), `startServer` and
  `launchServer` (as in 2a, without `t`), and `open(server, viewport, options?)`.
- `open` makes a new browser context at the viewport, opens the app at the server's LAN address (an
  insecure context, as on the phone) and waits until the library has loaded. Card art is answered
  with a generated photo; nothing is fetched from the internet. Options: `colorScheme` (`'dark'` by
  default, `'light'`), `path`, `origin: 'local'` (127.0.0.1, a secure context: only where the service
  worker is the subject), `art: 'blocked'` (see "What the harness does that a person's browser does
  not"), `storage`
  (localStorage set before the app runs).
- Viewports (Phase 6, Configuration): `phone` (440x956 @3, touch), `tablet` (1032x1376 @2, touch),
  `1080p`, `2k`, `4k` (mouse and keyboard). `ALL_VIEWPORTS`, `TOUCH_VIEWPORTS` and `MOUSE_VIEWPORTS`
  list them; `VIEWPORTS[vp]` holds the numbers. One test per viewport of the route's `at`:
  `for (const vp of ALL_VIEWPORTS) test(`<id> at ${vp}: ...`, ...)`.
- `press(locator)` taps at a touch viewport and clicks at the others. Use the keyboard
  (`page.keyboard`) at the desktop sizes where a person would; at a touch viewport a person has no
  Escape key, so close a sheet the way a finger does.
- `swipe(locator, { dy, moves, everyMs })` is a real touch swipe through the DevTools session, from
  the locator's centre; for a touch on the backdrop, start on something of the page that lies under
  it. While the page's clock is not installed, the page sees the events' own time stamps, so the speed
  is exactly `dy / (moves * everyMs)` px/ms whatever the machine's load (with the clock installed, see
  "Where the expectation is that something does not happen"). Phase 6, Experiment 1's swipe is
  `{ dy: 300, moves: 10, everyMs: 16 }`: 1.9 px/ms, so it is also a flick (over 0.6 px/ms). A test of
  the 96 px rule alone moves slower than 0.6 px/ms.
- `ready(page)` after a reload; `assertGridMatchesLibrary(page, server)` mid-route.
- Photos are chosen as a person's picker gives them: `choosePhotos(scanner, 'single-m11-146.jpg', ...)` sets
  them on the scanner's "Choose photos" input (`openScanner(page)` opens the scanner first). "A photo, then
  its review" is one helper, `scanToReview(page, file, { foil })`: the scanner opened, the photo chosen,
  "Review N", and the row opened once identified. `identifyRequests(page, { hold, fail, change })` holds,
  fails or relabels the identify answers by their number. A photo's card is found by the server
  (`POST /api/find`, Phase 5, Experiment 12): a test that needs a photo to wait while its card is looked
  for holds that request with `page.route('**/api/find', ...)`, as the scanner's close tests do.
  `scansDone(scanner, n)` waits for `n` photos to be worked on one at a time, so that a wait for several
  scans is several waits, each within the bound.
- A file the app downloads is taken through Playwright's download event: start
  `const saved = page.waitForEvent('download')` before the action (it is bounded, like every action),
  then read the file through `await bounded('the download', (await saved).path())`, `bounded` from
  `../harness/server.ts`, since `path()` waits for the download to finish with no limit of its own.
- Wait for what the person sees (`await expect(locator).toBeVisible()`), never a fixed time. Where
  the expectation is that something does not move or change, watch it at every step (as below): a
  look at the end alone misses a sheet that moved and came back. Watch where it is on the screen
  (`getBoundingClientRect()` of it and of everything in it), not how the app moves it today (an
  inline `transform`): the same movement through `translate`, `top` or an inner panel is the same
  movement to the person.
- Where the expectation is that something does not happen after an action (a modal stays open, a
  value stays as it was), take the page's clock into the test's hands before the action
  (`page.clock.install()`) and, after it, call `runClockOut(page)` from `../harness/web.ts` before you
  look, as the example does. A test calls it and does not copy it. A single
  `page.clock.runFor(WAIT_MS)` before the look is not enough: it misses a fade the action started and
  whatever the fade's end sets going. And the look itself: `toBeVisible()` counts an element at opacity
  0 as visible, so a test of something that must stay on screen (a notice kept until dismissed) also
  asserts `expect(await canBeSeen(locator)).toBe(true)`, `canBeSeen` from `../harness/web.ts`, which
  asks the browser whether a person can see it (`checkVisibility`, opacity and visibility included).
  - **What `runClockOut` does.** First it refuses, naming `page.clock.install()`, a page whose clock
    was not installed: Playwright would install it at the first turn, after the action, and the
    timers the action set going would stay on the real clock, waited for by nothing. Then it takes
    turns within the bound (`expect.poll`). A turn counts the animations below that are running, runs
    the clock on by the bound (`page.clock.runFor(WAIT_MS)`), and counts again; the turn that counts
    none at its start and none at its end is the last, and then the test looks. When nothing is
    counted, one turn ends it.
  - **What a turn waits for, and it waits for nothing else:**
    - the timers and frames the page's clock runs that are due within the bound from the turn's start:
      the callbacks of `setTimeout`, `setInterval`, `requestAnimationFrame` and `requestIdleCallback`
      and the abort of `AbortSignal.timeout`, as the page calls them after the install, one that such a
      callback sets included;
    - the entries of `document.getAnimations()` that are running when the turn counts (at its start
      and at its end) and whose end (`getComputedTiming().endTime`) is not `Infinity`: the CSS
      transitions, CSS animations and Web Animations of the document's own elements and their
      pseudo-elements, `::backdrop` and the top layer included.

    So it waits for whatever chain of these the action sets going, as long as each stretch of timers
    and frames with no such animation running between them is due, as a whole, within the bound from
    the start of a turn.
  - **Anything else the action sets going is not waited for**, and for it the look proves nothing:
    check a route's code against it. For example:
    - an SVG animation (`<animate>` and its kin), a Web Animation with no target or whose target is not
      in the document, and a smooth scroll and its `scrollend`: `document.getAnimations()` lists none
      of these three, and none of them is the clock's;
    - an animation inside a shadow root or a frame (iframe): `document.getAnimations()` does not list
      it;
    - the events of an animation that never ends (an endless pulse whose iterations close the modal):
      its end is `Infinity`, so no turn counts it;
    - an animation that starts and ends between two counts, and what its end sets going that is due
      past the bound from the turn's start: no count sees it running, so no further turn is taken. A
      zero-length one started by a timer is one (a reduced-motion rule may make it so); so is a short
      fade that a timer starts during a run of the clock. A run takes real time and the page is drawn
      between some of its frames (three to seven times in a run of the bound, when it was probed), so
      such a fade can start and end within one run;
    - timers and frames in a row, with no counted animation running between them, that are due together
      past the bound from the turn's start (two 40 s timers one after the other), though each alone is
      within it;
    - a timer or frame function the page took before the clock was installed (a library that keeps the
      `window.setTimeout` it found when it loaded): it is the real one; the example installs the clock
      after `open` has loaded the app;
    - a delayed `scheduler.postTask`, a worker's timers, or any other timer the clock does not take;
    - work that needs the page drawn between two frames (an element inserted, then given a transition
      two frames later): the clock runs its frames back to back without waiting for the page to be
      drawn, and the page is drawn between only a few of them, so under the clock such a transition may
      not start, though in a person's browser it does;
    - an answer from the server that comes after the look.

    The install also takes the time the page reads: `Date`, `performance`, `Intl.DateTimeFormat`
    (`format` and `formatToParts` with no date), `Temporal.Now` and `Event.prototype.timeStamp`. They
    run nothing, so no turn waits for them; each turn moves them on by the bound, so a value the page
    computes from the time changes under the turns. `performance` is a stand-in: its `now()` and
    `timeOrigin` come from the clock, `getEntries`, `getEntriesByName` and `getEntriesByType` give no
    entry, `mark` and `measure` keep nothing, and each other member of `Performance` itself (`timing`,
    `navigation`, `clearMarks`, ...) is a function that does nothing. The members it inherits
    (`addEventListener`, `removeEventListener`, `dispatchEvent`) are missing, so a call to one throws.
  - **False failures.** In each of these the helper fails, whether or not what the test looks for
    holds. The app as it stands has none of them.
    - An animation whose end is not `Infinity` and that is running at every count makes the turns run
      until the bound and fail there ("a turn of the page clock with no transition or animation with
      an end running"): a scroll-driven animation (`animation-timeline: scroll()`), whose end is
      `100%` and which every turn counts as running, or any other that never stops running within
      the bound.
    - A callback of a timer or a frame the clock runs that throws ends the helper with the page's
      error (`clock.runFor: Error: ...`) when that turn's run ends: the clock throws the first error a
      callback threw once it has run on, and `expect.poll` takes no other turn once its callback has
      thrown.
    - Turns that take longer than the bound in real time fail at the bound with the helper's message,
      and two kinds of work do so with nothing counted: an interval of 0 ms is due again at the very
      moment it has just run at, so a run of the clock never gets past it; and a frame loop whose
      frames each take longer to run than the 16 ms the clock moves on between them makes a single
      run of the bound take longer than the bound.
  - In the app as it stands, at the tablet the example's swipe starts no drag at all (the sheet's touch
    handler drags only a bottom sheet), so it sets nothing going. At the phone, where the clock is not
    installed, a sheet closes on a `transitionend` or a 200 ms timer, whichever comes first; reduced
    motion only removes the sheet's opening animation.
  - Install the clock only where the expectation holds at any speed. Once it is installed, the page no
    longer sees the time stamps `swipe()` sends: Playwright's clock gives an event, as its `timeStamp`,
    the clock's time at the moment the page first reads it. On a running clock that is when the event
    reached the page, so a gesture reads as long as its events took to arrive, which has nothing to do
    with the stamps sent (a start and an end stamped 10 ms apart were read from 5 to 64 ms apart,
    depending on the load; stamped 20 ms apart and sent 300 ms apart, 308 to 317 ms apart); on a
    paused clock (`page.clock.pauseAt` after the install) every event of a gesture reads the same time,
    so any drag reads as a flick. So a gesture whose speed decides (the phone's slow swipe) keeps the
    real clock, and a gesture whose outcome must hold however quick it is (a flick shorter than 24 px
    still springs back) pauses the clock before it; `runClockOut` runs a paused clock all the same.

Worked example (`web/sheets-swipe.spec.ts`), the route `2b.library.sheet.sort.swipe-long`: state "sort
sheet open", action "swipe down 300 px on the sheet header (ten 30 px moves, 16 ms apart)", expected
"phone: closes; tablet (centred modal): inert"; the action is a swipe, so it exists at the phone and
the tablet.

```ts
import { expect, press, runClockOut, swipe, TOUCH_VIEWPORTS, test, VIEWPORTS } from '../harness/web.ts';

/** Where the modal and every element in it are: their boxes on the screen, in document order. */
type Boxes = string[];

// A swipe exists only where touch does: the phone and the tablet.
for (const vp of TOUCH_VIEWPORTS) {
	test(`2b.library.sheet.sort.swipe-long at ${vp}: a 300 px swipe down the header closes a bottom sheet; a centred modal ignores it`, async ({
		server,
		open,
	}) => {
		const page = await open(server, vp);
		await press(page.getByRole('button', { name: /^Sort:/ }));
		const sheet = page.getByRole('dialog', { name: 'Sort cards' });
		await expect(sheet).toBeVisible();
		// Where the modal and its content are before the swipe and at every move, however they would be
		// moved. The listener is the window's, so it runs after every listener of the page's elements.
		await sheet.evaluate((d) => {
			const boxes = () =>
				[d, ...d.querySelectorAll('*')].map((el) => {
					const r = el.getBoundingClientRect();
					return `${el.tagName} ${r.x},${r.y} ${r.width}x${r.height}`;
				});
			const seen = { before: boxes(), moves: [] as string[][] };
			Object.assign(window, { seen, boxes });
			window.addEventListener('touchmove', () => seen.moves.push(boxes()));
		});
		const modal = VIEWPORTS[vp].viewport.width >= 640;
		// The page's timers and frames in the test's hands, from before the swipe, where the gesture must
		// do nothing at any speed: with the clock installed the page reads an event's time from it, not
		// from the swipe's own time stamps, so the phone, where the speed decides, keeps the real clock.
		if (modal) await page.clock.install();

		// Ten 30 px moves 16 ms apart, as in Phase 6, Experiment 1.
		const gesture = { dy: 300, moves: 10, everyMs: 16 };
		await swipe(sheet.getByRole('heading', { name: 'Sort by' }), gesture);
		const seen = await page.evaluate(
			() => (window as unknown as { seen: { before: Boxes; moves: Boxes[] } }).seen,
		);
		expect(seen.moves.length, 'every move reached the page').toBe(gesture.moves);

		if (!modal) {
			await expect(sheet).toBeHidden();
		} else {
			for (const [i, boxes] of seen.moves.entries()) {
				expect(boxes, `the modal and its content where they were, at move ${i + 1}`).toEqual(seen.before);
			}
			// Let what the swipe set going run out, then look. runClockOut (harness/web.ts) waits for the
			// timers and frames the page's clock runs that are due within the bound from the start of a
			// turn, and for the animations with an end that document.getAnimations() lists as running, and
			// for nothing else: README.md ("Where the expectation is that something does not happen") gives
			// examples of what that leaves out, and why.
			await runClockOut(page);
			await expect(sheet, 'still open after the bound, by the page clock').toBeVisible();
			const after = await page.evaluate(() => (window as unknown as { boxes: () => Boxes }).boxes());
			expect(after, 'and where it was').toEqual(seen.before);
		}
	});
}
```

## Photos

Generated at the start of every run by `training/scripts/tools/make_test_scenes.py` from
`scenes.json` (seeded; the same bytes every run, and the same as the mapping and verify stages used):
`single-m11-146.jpg` (Inferno Titan, tilted 8 degrees), `single-zen-21.jpg` (Kor Outfitter, -12),
`single-neo-172.jpg` (Azusa's Many Journeys, upright), `binder.jpg` (a 2x2 page: blb 280, zen 21, tsp
157, 10e 100; the detector finds three, so the scan says "More than one card found": one photo is one card, Phase 6,
open decision 30), `empty.jpg` (no card; also served as all card art).

## No limit typed in

- Every awaited event has one bound, `WAIT_MS` (config.ts), from `measured.json`: a server's start
  and stop, every request (its whole reply), every Playwright action, navigation and `expect`. It is
  the longest a whole test's worth of work has taken when measured ("Measurements"): no single wait
  may take longer than that. An event a test awaits that the measured job does not hold (a kind of
  work far longer than a scan) is added to the job in `measure.ts`, so that the bound covers it. A
  test as a whole has none. Do not pass a `timeout` of your own and do not wait for a fixed time
  (`waitForTimeout`, `setTimeout`); wait for the condition. A swipe's spacing is the gesture, not a
  wait. The build, the photos and `generatedIndex` are not bounded: they end or fail by themselves.
- No retries: Playwright's `retries` is 0.
- How many test processes a run starts (`jobs()` in config.ts) is computed at its start: as many as
  fit in the memory the run may have (the system's available memory, or a control group's limit if
  the run is in one), each taking `testBytes`, at most one per port, and no more than ran at once when
  `waitMs` was measured. How many tests run at once on the machine, over the runs that read the same
  `measured.json`, is held to that last number by the shared places ("Running"). In a file, 2a tests
  run one after another; 2b tests run in parallel (`fullyParallel`). Many small files spread better
  than one large.

## Measurements

`measured.json` is written by `harness/measure.ts` (`cd app && DATA_DIR=... pnpm integ:measure`). A
job is one test's worth of work, its six events each timed: a server's start, an identify request,
opening the app at the phone, a cold scan of a card, adding it, and the server's stop.

Until Phase 6, open decisions 30 and 31 the job held two more events. It scanned the binder page,
which the scanner no longer takes. And after its server's stop it ran the process-load tests
(`server/process-load-*.test.ts`, bursts of identifies at once), whose longest single wait was its
last event: run alone on 2026-12-01, the five files of that time (bursts of up to forty photos, and
sixteen photos of 7 MB) took 51 s in all and their longest wait was 19.2 s, the last answer of the
forty. Since one photo is one card and the scanner sends one identify at a time (its queue, Phase 5,
Components 1), a device has one identify in flight at a time; no load test is left, and that event
went too.

- `testBytes`: one job alone, taken once: the peak memory of its server and of its own process (which
  reads the index for the end-of-route check) plus its browser's. It gives `machine.jobsAtOnce`; the
  rounds, which run that many at once in the memory the file records, are its check.
- `waitMs`, by this rule, with no count typed in: a job's total is the sum of its six times; the
  bound of a set of rounds is the longest job total in them. One round is taken; then, again and
  again, as many rounds more as have been taken so far, until no single event of any job in the new
  rounds is past the bound of the rounds before them. `waitMs` is the bound of every round taken.
  `checks` in the file says what each check saw, `rounds` keeps every job's times.

Why this rule (`stopping-rule.json` has the figures, on the four measurements on record): a bound
made from the largest single event (the earlier rule, the maximum plus the spread) follows the one
longest value seen, so it moved from 3.5 to 4.7 to 11.0 to 61.6 s between measurements of one machine
and depends on how much is measured. In the study a job's total was the seven events it then had
added, a scan of the binder page among them (the job did not yet hold the process-load tests): at
two at once the
longest job of two rounds was past every single event of every other job, in every one of 2,000
random orders of each measurement; at six at once past every event but 0.2 % of the jobs, all of them
long server stops. The rule stopped after two rounds on each measurement as it was taken (8.3, 9.1
and 11.4 s at two at once, 25.1 s at six), so how much is measured hardly moves it. It promises no chance of a false failure; no measurement of a practical length could. On
record, 7 of 1,280 server stops took 4.8 to 30.9 s, where the app's own timer ends a stop 3 s after
the signal; what causes them is not known. They are the only events past this bound, and the stop the
harness makes at the end of a route does not fail on them ("After every route"). A measurement by
this rule took a minute or two before the job held the process-load tests, which added to each job
as long as they took while it held them. The 40-round rule it replaces, and its study, are kept in
`stopping-rule.json`, marked superseded.

**The `measured.json` in the tree** was taken on 2026-12-08 (02:57 UTC) by this rule, with jobs of
six events: five jobs at once in an 18 GiB scope (a job took 3.7 GB, the server then holding two scan
workers, each with a model of its own; Phase 6, decision 38; it holds one since Phase 5, Experiment 10,
and beside it, since Phase 5, Experiment 12, the find worker with the detector, which the browser no
longer runs; the file was not measured again), on a machine busy with other work as it
usually is (load average 19 at the start), two rounds, `waitMs` 10885. The slowest single event was an
identify request of 3.6 s. The measurement took under a minute. It replaces the one of 2026-12-05
(`waitMs` 12692, six jobs at once, a job 3.0 GB), taken when the server held one model. A copy of the
harness takes the repository's `measured.json`.

The file also records when, on how many cores, with how much memory, at what
concurrency and under what load (the 1, 5 and 15 minute load averages that `uptime` shows, at the
start and after each round) it was measured. Measure on the machine and in the conditions the tests
run in. A measurement is taken alone, one at a time: while it measures, `measure.ts` holds every
place a test takes, so nothing else of the harness that reads the same `measured.json` runs; it waits
for the tests already running to end, and says so. Run in a memory-capped scope, it measures the
concurrency that scope allows.

## What the harness does that a person's browser does not

The first two are from Phase 6, Browser harness; the third is another of Playwright's own switches
(`chromiumSwitches.ts` in playwright-core).

- Playwright starts Chromium with `--disable-ipc-flooding-protection`, which turns off the browser's
  limit on how often a page may rewrite its address. A test of the address under fast typing puts
  `test.use(withAddressLimit)` at the top of its file.
- Routing a request (`page.route`, `context.route`) turns the HTTP cache off. `open` routes card art,
  so a test about what a reload fetches again opens with `{ art: 'blocked' }`: the art is then
  refused by the host rule every browser of the harness is launched with, and the cache works.
- Playwright starts Chromium with `--disable-back-forward-cache`, so the back/forward cache is off: a
  page left by a navigation and come back to with Back or Forward is loaded again, never restored
  from the cache as it was left, as a person's browser may restore it. A test of what Back or Forward
  shows after the app was left says nothing of a page restored from the cache.

## Things to know

- Compare photos with `buffer.equals(other)`, never with `deepEqual` or `toEqual`: a failed
  comparison of two photos prints a diff of every byte and takes gigabytes.
- A route that carries a value through the address or a search uses an awkward real value from the
  index: an artist with a comma (`Edward P. Beard, Jr.`, me2 199), a set name with an ampersand
  (`Global Series Jiang Yanggu & Mu Yanling`, gs1, the only one), a collector number with a star or a
  letter (`10e 317★`, `pdft 268p`). Find others with `indexOf()` and `printing()`.
- While a sheet is open, every notice is drawn twice: the page's copy, inert under the sheet, and the
  sheet's own (Phase 6, open decision 17). Playwright's `getByRole` finds both; look for a notice
  inside the open sheet (`dialog.getByRole('button', { name })`). Where the route gives no wording
  ("with a confirmation"), look for what the notice must name (the card, from the index), not for
  the app's sentence: `{ name: titan.name }` matches any button whose name contains it.
- Expectations come from the route's `expected` and `source`, never from what the app does now. When
  the app and the statement disagree, the test states the statement and fails; it is not changed to
  pass.
- A folder a test made read-only for a failure route gets its permission back when a later run
  starts and removes the folder; a server or browser of the test's own (outside the fixtures) must be
  stopped by the test.
- A page made outside `open` (a new tab of a context with `context.newPage()`) is not one of the
  test's pages: `press` refuses it and the grid check at the end does not look at it. Use `press` on
  the pages `open` made, `tap`/`click` on the others, and assert the new tab's grid yourself with
  `assertGridMatchesLibrary(page, server)`.
