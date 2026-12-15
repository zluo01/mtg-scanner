# Phase 5: Application

**Status**: Complete

## Objective

Ship the scanner as a product that runs on a laptop or over the LAN from a
phone: a browser app that takes the photos, and one server process that
finds and identifies the cards in them, keeps the library, and serves the
app. (The browser detected and rectified the cards on-device until
Experiment 12 moved that to the server.)
Prove it end to end, package it as a single container, and keep the moving
parts to a minimum. Cloud infrastructure is deferred; there is no plan
document for it yet.

Principle: **thin client, server owns data**. The frontend is a display and
interaction layer; all persistent state and identification logic live in the
server.

## Components

### 1. Frontend -- SolidJS single-page app (`app/web`)

Vite build, Tailwind v4, no meta-framework. One screen (the library grid)
with five sheets: scanner (with the scan review and the card search), card
detail (with the card search), sort, filters and
settings. Sheets are native `<dialog>` elements (focus trapping,
Escape and the top layer from the browser; the scroll lock is the app's,
see the design notes). A sheet renders its content only while it is open,
so state held inside it (a find box's text, Settings' import mode and
report) starts afresh each time it opens. Search, sort and filter state live in
the URL via a small hook; the library is one store that loads itself the first
time (`createStore` with an async function), shared through context; later loads
and the server's answer to a change are merged in by its setter, and an open
card's detail shows a change at once as a guess of its own (`createOptimistic` in
the change's `action`). A first load that fails shows "Can't reach the server"
(`Errored`); every later load that fails leaves the screen as it was.

The library's list is kept in a store reconciled by card id (the
store's `key`, `lib/library.ts`), and it is loaded again whenever the
app comes back into view: the tab or the app shown again
(`visibilitychange` to visible) or the window focused again (`focus`), as
query libraries do, so that a screen left open shows what another device
changed (Phase 6, decision 24). One load runs at a time, with no loading
state. A card that did not change keeps its object, so its tile is not
drawn again and an open card detail keeps what it shows; with nothing
changed on the server, the grid and an open detail do not change. A card
changed elsewhere is updated in place: its tile and an open detail of it
show the new values, and the detail keeps its view (the printing search and
its results, the delete question, the photo or art choice). A card gone
elsewhere closes its open detail. When a change or a delete made in a
card's detail is answered "not found", the card leaves the screen at once
and the same quiet load is asked for (Phase 6, decision 29; the card detail
below). A load that fails leaves the screen as it
was. A change made on this screen while a load is on its way (a count, foil,
a printing, an add, a delete, an import) makes that load's answer be
dropped, and the change's own answer from the server stands.

The app sets User Timing marks in its slower flows, where the person acts
and after the frame that shows the result (`lib/marks.ts`), for the
performance check (Phase 6, decision 37). They change nothing on screen;
the list is in `app/integ/perf/README.md`.

Library view (`lib/filters.ts`, pure and unit-tested): the search box
reads a card name, or part of one, by the name rule both searches share
(section 3: case, accents and punctuation do not count, words come in any
order, a small typo is forgiven). A two-faced card is found by either face's
name, or both typed as Scryfall writes them (`Front // Back`), by the same
rule and closeness as the card search (Phase 6, decision 28); the tile, the
detail and the sort by name use the card's own name. A set code (whole or
its start), a set name or part of one (its words in any order, punctuation
ignored) and a set code plus collector number (`zen 21`, read by the same
rule as the card search) match with no typo. Of the cards that match, only
those needing the fewest typos are shown, so a name typed right is never
joined by the names a typo away from it, and they keep the sort chosen.
Filters narrow
the library first and the search runs inside that scope. Facets: colour (W/U/B/R/G plus colourless and
multicolour), mana value (0-5 and 6+), rarity (every rarity Scryfall has, always shown: common, uncommon, rare,
special, mythic, bonus), card type (any word of the
type line, so "legendary" is a type), printing (any/foil/not foil), more
than one copy, set, and artist. Set and artist lists are
built from the library itself with counts, and get a find box past six
entries. The find box narrows its list to the entries whose name (or a
set's code) holds what is typed, case ignored, says "Nothing matches" when
none does, and ticks nothing by itself; it is empty each time the sheet
opens. A set is named from any of its cards that has a set name, and is
shown by its code only when none has. Inside a facet the chosen values combine with OR, across facets
with AND. A card whose printing the index no longer holds has no
attributes, so the attribute facets leave it out. Sorts: recently added, name, set, newest set (release date),
mana value, rarity (rarest first, in Scryfall's order: bonus, mythic, special, rare, uncommon, common; one
list in `filters.ts` gives both the chips and this order). Changing the sort leaves the page scrolled where
it was. Everything serialises to short URL keys (`q`, `sort`,
`set`, `rarity`, `type`, `artist`, `color`, `mv`, `foil`, `copies`). A facet's values are joined with commas; a comma or a percent
sign inside a value is escaped (`%2C`, `%25`), so an artist such as
"Edward P. Beard, Jr." survives a reload. A reload keeps the view in the
address and the two preferences kept in localStorage (photo or art, and the
appearance), and drops open sheets, a notice, an import's report and the
scroll position: the page opens at its top. Left to the browser, the old
position would come back whenever the library arrived in time, so
`index.tsx` sets `history.scrollRestoration` to `manual` before the first
render (Phase 6, decision 21). Active filters show as removable
chips under the toolbar with a "Clear all"; the empty state says whether it
was the search or the filters that left nothing. The clear buttons each clear only their own part
of the view: the search field's × and, on the phone, its Cancel (which also
closes the field) empty the search; "Clear all" and the filter sheet's Reset
(disabled while no filter is set) clear every filter and keep the search and
the sort; the empty state offers "Clear search", "Clear filters", or both.

Import and export (in `SettingsSheet` behind the gear icon, also offered by
the empty state): export in Moxfield's own CSV layout, which
imports straight into a Moxfield collection, or as the app's full CSV;
import a Moxfield collection export. The file is posted as `text/csv`, the
sheet reports what happened (rows read, new cards, existing cards updated,
rows the index does not know) and the library is refetched. A row the
index does not know is skipped and listed by name; importing the file
again after an index refresh picks it up. Existing cards
either take the file's count (the default, so re-importing the same file
changes nothing) or gain its copies. The report is worded for the mode the
import ran in ("count set to the file's" or "copies added"), whatever the
control shows afterwards (Phase 6, decision 18), and a notice counts the
rows that went in, rows read less rows skipped ("Imported 1 row from …";
Phase 6, decision 20). The mode and the report last only while Settings is
open: reopened, it shows "Use the file's count" and no report or error
(Phase 6, decision 26). An import still running when Settings is closed finishes: the library
is loaded again and its notice appears. A file that is empty ("Empty
file"), holds only its header line ("No cards in the file") or is not a
Moxfield collection ("Not a Moxfield collection CSV: it needs Name, Edition
and Collector Number columns") is refused with the server's message in the
sheet, and nothing is stored. Imported cards have no scan photo: the
grid shows the printing's art and the detail hides the photo toggle.

Browser-side pipeline (`app/web/src/lib/`). Since Experiment 12 the browser
does not find the card: it decodes and shrinks each photo, off the page's
thread, and sends it to the server, which finds the card, straightens it
and answers with the cut-out (section 2), then identifies the cut-out as
before.
- `shrink-worker.ts` is the shrink worker, a worker of the page that holds
  no model: for each photo it is handed it runs `scan-pipeline.ts` and
  hands back the JPEG. Vite builds it into the page's own script
  (`?worker&inline`; its guide, "Web Workers": "If you wish to inline the
  worker as base64 strings, add the `inline` query"; the installed Vite
  keeps it as a string in the script and starts it from a `blob:` URL
  made of it), so a page
  always has the worker of the build it was loaded from, whatever build
  the server holds by the time the scanner is opened (Experiment 12, the
  fourth open point). It is started on first use.
- `scan-pipeline.ts` decodes the photo with its EXIF orientation applied,
  shrinks it to 2048 px on its longest side (`createImageBitmap` with
  `resizeQuality: 'high'`) and encodes it as a JPEG at quality 0.9 in an
  `OffscreenCanvas` (`convertToBlob`; MDN, OffscreenCanvas: "This feature
  is available in Web Workers"). The quality was chosen by measurement
  (Experiment 12, the third open point).
- `scan-client.ts` is the page's side: it hands each photo to the worker,
  sends the JPEG to `POST /api/find` (`api.find`), and gives the cut-out
  that comes back its card id and its preview URL. Of a photo with no card
  or several, only how many comes back: one photo is one card (Phase 6,
  decision 30).
- `scan-queue.ts` holds the scanner's scans in the order taken and their
  rules: one photo shrunk and found at a time, one identify request on its
  way at a time (the next photo is found meanwhile), a discarded scan's
  answer dropped, and what "Add N" takes. Plain functions over a list with
  the work handed in, unit-tested without a browser.

Until Experiment 12 the page's own worker, then also called the scan
worker (`scan-worker.ts`, a file of its own in the build), found and
straightened the card in the browser (Experiment 11): it loaded
`/models/card-detector.onnx` with onnxruntime-web (`yolo.ts`, the wasm
backend, on one thread), decoded its output (`yolo-decode.ts`) and warped
the card to 488x680 (`rectify.ts`) on `OffscreenCanvas`es. The decoding and
the homography moved to the server with their unit tests; `yolo.ts`,
onnxruntime-web and the page's scan worker are gone.

Scanner UI, scanning many cards in a row (2026-12-11; it replaces the
single-photo flow described after it, which is kept below as it was). The
owner asked to keep taking photos while identification runs in the
background, then say "done" and review them all. The scanner's first view
has two buttons: "Take a photo", a file input with `capture="environment"`
that opens the phone's camera directly, and "Choose photos", a file input
with `multiple`, for the library and for a desktop; on a desktop one or
several files can be dropped on the zone. Neither button is ever disabled
because photos are being worked on, and a drop is always taken. Every photo
joins a queue in the order it was taken (`lib/scan-queue.ts`, unit-tested):
one photo at a time is shrunk in the shrink worker, so the page goes on
answering meanwhile, and sent to the server, which finds and straightens
its card (Experiments 11 and 12); the server identifies one cut-out at a
time, so a device never has more than one find and one identify request on
its way, and the next photo is found while the one before is identified
(measured below). The server takes the finds of every device in turn, in
its find worker, and their identifies in turn, in its scan worker
(Experiments 10 and 12). Once there are scans the
first view shows a line with the counts ("5 photos, 2 being identified"), a
strip of the scans in the order taken (the cut-out card with a mark of its
state; it scrolls sideways and keeps the newest in view, where until
2026-12-13 it showed only the last five) and the button "Review 5", the
owner's "done". The foil switch in the header
applies to the photos taken while it is on. An HEIC photo stays a notice
under the zone (so did a detector that failed to load, until Experiment 12
left it no cause); "No card found" and "More than one card found", now
from the count the server answers, a failed find and a failed identify are
no longer notices but that scan's state. Kept for each scan: the
straightened 488x680 JPEG the server cut out and its object URL, the card
id, foil, the server's answer and the person's choice; the original photo
is let go as soon as the card is cut out (kept only while it waits, and
after a failed find, so that Try again can send it again), and the shrunk
photo once it is sent.

The list ("Review scans") has one row a scan, in the order taken: the
cut-out, then the printing (art, name, set and number, "Foil") or the state
in words (Identifying, Best guess, Not recognised, No card found with "Fill
the frame and keep the card flat.", More than one card found with "Scan one
card per photo.", Scan failed with its message), and "You already have this
card" where it applies. A row with a result opens the review views below,
unchanged but for the header's button, "Back to the list" where Close was;
Add or Discard there returns to the list without that row. What the person
chose for a scan (the printing, foil) is kept with the scan, not in the
review view, so the list shows it and going back does not lose it. So is an
Add on its way: the scan is marked as being added from the press until the
answer (`add` in `lib/scan-queue.ts`), its review's controls are held,
Back to the list among them, its row reads "Adding" and cannot be opened,
and "Add N" does not count it, whatever is closed or opened meanwhile; once
added it leaves the list, and if it fails it is as it was. A row
with no card or more than one can only be discarded; a failed scan has
"Try again" (the same cut-out sent again; when its find failed, as when the
server was stopped, the photo shrunk and sent again, without a reload) and Discard; a scan still being
identified can be discarded, and its answer is then dropped when it comes
(the next identify still waits for it). At the foot: "Scan more" (back to
taking photos, the list kept), "Discard all" (asks once, as Delete does)
and the primary "Add N". N counts the matches and the scans whose card the
person chose; a best guess or a scan not recognised is never taken by it.
It adds them one after another through the same request a single Add
makes, reads "Adding 3 of 12", takes each row away as it is added, and
stops at the first that fails with the usual error notice, the rest
staying; scans still being identified are left and go on updating. When
all are added, one notice: "Added 12 cards". An empty list is the first
view again. The same card twice is two rows; the server folds the second
add into the first as ×2.

Closing (Close, Escape, a press outside, a swipe down) only hides the
scanner. The scans, and the work on them, stay until the page is reloaded;
opening the scanner again shows the view it was hidden in (taking photos,
the list, or a scan's review), and while scans wait the button that opens
the scanner (the floating one, or the empty library's) shows how many. A
reload loses the scans not added, as it lost a review before. Nothing is
stored until Add or "Add N". This replaces two decisions of their time: a
photo dropped while another was worked on was refused (Phase 6, decision
31), and closing the scanner abandoned the photo it was working on (Phase
6, decision 13); both are marked replaced there.

Measured on the built app against the real server and index (headless
Chromium at the phone's size; twenty 12 MP photos chosen at once): Experiment
9 below, for the times and the page's memory; Experiment 11, for the page
answering while photos are worked on; Experiment 12, for the same with the
server finding the card, at four link rates.

Scanner UI before 2026-12-11 (superseded by the above): one action,
"Choose a photo", backed by a single file input.
On phones the system picker itself offers the camera, so there is no
in-page viewfinder: an earlier cut had a live `getUserMedia` preview with
a detection overlay and a separate "Take photo" capture input, and both
were removed as redundant (the live camera also only exists on https or at
`localhost`, which the LAN setup is not). The pick step reads "One card per
photo". The sheet shows the chosen photo while it is
processed, accepts drag-and-drop on desktop, and keeps any failure message on
screen until dismissed or the sheet is closed. Only the drop zone (the dashed
box around "Choose a photo") takes or refuses a photo, and it takes one only
when "Choose a photo" could be pressed (Phase 6, decision 31). At the pick
step it is highlighted while a photo is dragged over it and takes the photo
let go there. While a photo is worked on the button is disabled, and the zone
is not highlighted and answers the drag that it does not take it, so the
browser delivers no drop; nothing is sent, shown or noted for that photo.
Until then such a photo was worked on beside the first, both were sent to be
identified, and only one review was shown. One photo is one card (Phase 6,
decision 30): a photo in which more than one card is found is not taken. The
sheet says "More than one card found. Scan one card per photo." under the
photo and is back at its pick step, as it says "No card found. Fill the frame
and keep the card flat." for a photo with none; the notice stays until
dismissed, and nothing is sent to be identified or stored. Until that
decision a photo of several cards opened a review of each in turn ("Card 1 of
3"), with every card sent to be identified at the same moment; that review
was removed.
The foil toggle sits in the sheet header before the photo is chosen, and
keeps its setting while the app is open, through closing the sheet and
adding cards, until a reload.

Closing the sheet while a photo is being worked on abandons it: nothing it
would produce (a review, or a "More than one card found", "No card found"
or "Scan failed" notice) is shown later, and a photo closed during detection
is never sent for identification (Phase 6, decision 13). (Superseded on
2026-12-11: closing only hides the scanner, and the scans stay.) Once Add is
pressed, closing does not stop it: the card is stored and its notice
appears; this still holds, for Add and for "Add N".

In a review (reached from the list since 2026-12-11), "Wrong card" opens "Pick the printing" (the other
candidates), or "Find the card" (the card search) when there are none;
"Search instead" goes from the first to the second. Back from either
returns to the review (from "Find the card" too, not to "Pick the
printing"), and so does a pick, with foil still editable. A scan that was not recognised offers Search and
Discard, and "Show the closest guesses" when the index gave candidates.

Card detail: plus and minus send one copy more or one fewer
(`count_change`), never the total, so a screen showing an older count
cannot undo copies added on another device; the count shown once the
answer arrives is the server's (Phase 6, decision 12). Minus is disabled at
one copy, and the server refuses a change that would take the count below
1 or above 9999 ("Copies must stay between 1 and 9999"). While a change is
on its way, minus, plus, the foil switch, "Wrong card?", "Delete from
library", the delete question's two buttons and Back in "Change printing"
are disabled; they come back as soon as its answer is shown, so a second
tap on "One more copy" made after the first one's answer adds a second
copy. Close, the photo or art choice and the printings listed in "Change
printing" stay enabled. A change is
shown at once in the detail as a guess (its tile follows when the server
answers) and, if the request fails for any reason but "not found" (the card is
gone, below), put back: the guess lasts only until the change's `action` settles
(`createOptimistic`). The detail is reset (its main view and the default
photo or art choice) when it is closed or comes to show another card: when
another card is opened, or when a change folds this card into one already
held and the detail follows it. Any other change keeps the photo or art
choice and the delete question. A change (one copy more or fewer, the foil
switch, another printing picked) or a delete that the server answers with
status 404 means the card is gone, deleted or folded away on another device
(Phase 6, decision 29): the detail tells it by the status of the error
(`ApiError.status`, `lib/api.ts`), never by its words. An ordinary notice,
as "Removed …" is, says the card is gone by its name as the detail showed it
before the change ("Kor Outfitter was already removed.": the card's name,
not that of a printing just picked). The card is taken off the screen at
once, so its tile goes, the toolbar's count follows and the detail closes;
then the library is asked to load again the quiet way a return to the app
loads it. Taking the card off the screen is what makes this certain: when a
return's load is already on its way (a click that focuses a desktop window
starts one and presses the button), no second load starts, and that load's
answer is dropped because a change was made on this screen. Before the last
round of the decision only the load was asked for, and with a library of
1,700 cards over a 20 Mbit/s link the detail stayed open on the card, under
the notice, every time. Neither the server's message nor the card's id is
shown. Until the decision the notice was the server's own text ("Card", the
card's id, "not found"; or "Card not found"), and the card stayed on screen
until the library was next loaded. Every other failure is as it was: the
change shown at once is put back, the message the client makes of the
failure (the server's own text, or the client's when there is none, section
3) is shown as an error notice, and the card and its detail stay as they
were. "Wrong card?" opens "Change printing", the card search, whose
Back returns to the card. "Delete from library" asks "Delete this card and its photo?" for
a card with a photo and "Delete this card?" for one without (Phase 6,
decision 20); Cancel keeps the card.

The card search ("Change printing", and "Find the card" in a review) asks
the server 300 ms after the last keystroke, from two characters. "No
printings found for …" appears only once a search for the text in the
field has come back empty, never while the text is typed or the search
runs (Phase 6, decision 20).

Plain-http operation: the app is normally opened as `http://<lan-ip>:3000`
from a phone, which browsers treat as an insecure context, where
`crypto.randomUUID` does not exist. Ids therefore come from a
`getRandomValues`-based v4 UUID (`lib/ids.ts`). The first cut called
`crypto.randomUUID()` after detection, so on a phone every upload silently
died with a four-second toast. File inputs accept
`image/jpeg,image/png,image/webp` rather than `image/*`: with HEIC absent
from the accept list, iOS transcodes HEIC photos to JPEG on selection
(library and camera), which is the only dependency-free way to take iPhone
photos; a HEIC that still arrives gets an explanatory notice. Photos are
downscaled to 2048 px on the long side before they are sent, so 48 MP shots
stay within mobile canvas limits and travel as a JPEG of a few hundred
kilobytes. The shrink worker has at the LAN address all it uses: a worker
started from a `blob:` URL, `OffscreenCanvas` with `convertToBlob`, and
`createImageBitmap` with a resize (Experiment 12). Until then the browser
ran the detector, and the page there, not cross-origin isolated, has no
`SharedArrayBuffer`, so onnxruntime-web ran it on one thread, by its own
rule ("when crossOriginIsolated is false, SharedArrayBuffer is not
available so WebAssembly threads will not work. In this case, we will set
numThreads to 1", its `lib/backend-wasm.ts`): one reason the server runs
it now. A dismissed system picker fires a bubbling
`cancel` event on the input; the sheet only reacts to its own `cancel`
(Escape), otherwise closing the picker closed the sheet.

Visual design (`styles.css` tokens, `components/ui/*`): a slate palette
(`#1C2027` page, `#262B34` / `#303743` surfaces) rather than black, ink
`#EEF1F5`, muted `#98A2B3`, and one accent, foil gold `#E4B44A`, used only
where it carries meaning: the shutter and scan button, the detection
outline, foil markers, primary actions. Light mode keeps the same roles
(`#F0F2F5` page, gold darkened to `#A8791A` for contrast). System font with
a fixed scale (22/20/17/15/14/13/12) and tabular numerals; sentence case,
no all-caps labels. The shared motif is the card frame (`.card-frame`,
63:88, 10 px corners, thin inset edge) used for grid tiles, candidates,
review images and the empty-state / upload "slot" (`.card-slot`, dashed).
Layout: header (title + three icon actions on the phone; from 640 px two,
the search icon giving way to a search field at the start of the toolbar),
a slim toolbar holding the
count once (of cards, not copies: "40 cards", or "2 of 40" while a search or
a filter hides some; with no card in the list it is blank while the library
is loading, and says "No cards yet" only once it has loaded, as Phase 6,
decision 20 has it), a sort button naming the current order, and a filters button
with an active-count badge (active filters become a chip row beneath), a
catalogue of two to six columns by width (three on the phone) with captions
under the art. Filter facets are
toggle pills (`Chip`), colours carry a swatch, sets and artists are checkbox
lists with counts. A pill that is chosen shows as pressed, to the eye
and to assistive technology, and stays so while another value of the
same facet is chosen too. A list with no entry is not shown: an empty
library's filter sheet has no Set and no Artist section. Sheets
(`dialog.sheet`, native `<dialog>`) are
bottom sheets on phones (content-sized up to 92 % of the screen, rounded
top corners, grab handle, slide up, swipe down to close: the sheet follows
the finger when the touch starts on anything that cannot scroll up, and a
release past 96 px, or a quick flick longer than 24 px at over 0.6 px/ms,
closes it, while anything less springs back, a shorter flick included, as
Phase 6, decision 25 keeps it) and centred `fit-content` modals on wider screens where the
gesture is inert, with one action-bar convention everywhere: destructive on
the left as quiet red text, primary on the right in gold. Notices (toasts)
are a manual popover in the browser's top layer. The page has one layer of
them and every open sheet its own (`Dialog.tsx`): a modal sheet makes
everything outside it inert and is drawn above whatever was shown before
it, so the page's layer alone was hidden under a sheet opened after a
notice, and a tap on it reached what lay beneath. The sheet's own layer is
shown after the sheet opens, so a notice is always drawn on top of an open
sheet, and a tap on it only dismisses it (Phase 6, decision 17). Motion is
limited to the sheet entrance and respects `prefers-reduced-motion`.

A modal `<dialog>` does not keep the page behind it still: its backdrop is
not a scroll container, so wheel, keys and touch chain straight through to
the document (on the phone, a swipe over the dimmed area or over a part of
the sheet that cannot scroll moved the grid underneath). Two locks: while a
sheet is open the root is `overflow: hidden` (`:root:has(dialog.sheet[open])`,
with `scrollbar-gutter: stable` so desktop layout does not jump), and the
sheet's `touchmove` handler lets a move through only when a scrollable
region inside the sheet has room in that direction, otherwise it prevents
it. Verified in headless Chromium by computed style (the root is
`overflow: hidden` while a sheet is open and `visible` after) and by
dispatching cancellable touch moves at the sheet: moves on the backdrop,
the header and an exhausted body are prevented, a move on a body with room
is allowed, and a downward move on a part that cannot scroll drags the
sheet. Real swipes are sent to headless Chromium through the DevTools
session since Phase 6 (Experiment 1 there), where the integration tests
make them.

The on-screen keyboard is the other thing a fixed sheet gets wrong on
iOS: the keyboard shrinks only the visual viewport, the layout viewport
the sheet is anchored to stays full height, and Safari pans the page to
reveal the focused search field, pushing the sheet's top off-screen.
`lib/sheet-fit.ts` computes, from `window.visualViewport`, how far above
the layout viewport's bottom the sheet must sit and how tall it may be;
`Dialog.tsx` applies that as an inline `bottom` and a `--sheet-max`
variable on every viewport resize/scroll while a bottom sheet is open.
Verified in headless Chromium by shrinking the
reported viewport height to 560 px on a 932 px page: the sheet moved up
by 372 px, its panel capped at 515 px, and the card search's field stayed inside
the visible area; restoring the height put the sheet back on the edge.

A centred sheet (640 px and wider, the tablet among them) is placed in the
visible band too: `modalFit` gives an inline `top` and `bottom` and a
`--sheet-visible` height, to which `styles.css` caps the sheet, less its
1rem margins. It does so only on a page that is not pinch-zoomed
(`visualViewport.scale` 1): a pinch on a wider screen leaves the sheet
where it was, and the phone's bottom sheet follows a zoom as it always did.
Each fit clears all four values before setting those of the current layout,
so a sheet left open while the device turns takes the other layout's place.
When the keyboard comes up the sheet gets shorter, and a field low in it
would end up below what it still shows: on a resize that makes the visible
area shorter on a page that is not zoomed (`keyboardRose`), the focused
search field inside the sheet is scrolled back into sight
(`scrollIntoView({ block: 'nearest' })`). Only a search field, which every
text field in the sheets is: a chip or a checkbox keeps the focus after a
press, and a sheet must not jump to it when the window is resized or the
device turned; a pan or a zoom never scrolls the sheet (Phase 6, decision
19). The phone had the same fault for the filter sheet's two find boxes,
and it went with this. Verified in headless Chromium with the keyboard
simulated as above (`round(innerHeight × 0.586)` visible): on the tablet
(1032x1376) the Filters sheet went from 240–1136 to 16–790, and "Find a
set", tapped just as it came into sight, ended at 681.2–721.2 inside a
scrolling area ending at 721; the same held on the tablet on its side, the
phone, 1080p, 2K and 4K, for "Find an artist", and wherever the field was
tapped. Panned by 100 px the sheet followed, with its own scroll position
unchanged; with the keyboard gone it was back where it was. A pinch sent
through the DevTools session at the tablet, 1080p and 2K left the sheet
exactly where it was.

PWA: `manifest.webmanifest` + `sw.js` with two buckets (app shell
stale-while-revalidate; `/api` and `/scans` network-only). The shrink
worker makes no request of its own: its code is in the page's script. Until
Experiment 12 a third bucket kept the browser's detector, `/models/*` and
the runtime's wasm, cache-first (about 25 MB); the service worker's
`activate` deletes every cache but the app's, so a device that kept them
gives them back once the new service worker takes over: at 127.0.0.1,
during the first reload after the update to this build (the new service
worker activates about 3 s in). The page of the old build then cannot load
its detector, whose files have gone from the cache and from the server,
and cannot scan until it is reloaded once more; a page of the old build
left open at the LAN address fails its first scan the same way. This
happens once, at the update to this build (Experiment 12). A browser
registers a service worker only at `localhost` or over https, so over
plain http on the LAN the app can still be added to the home screen, but
nothing is cached by the worker and the app does not open while the
server is down.

Appearance: dark follows the OS by default; Settings offers System / Light /
Dark. The choice is kept in localStorage and mirrored as `data-theme` on the
root element by `lib/theme.ts`; an inline script in `index.html` applies the
stored value before first paint so a forced theme never flashes the other
palette. The light tokens are the base, the dark set applies under
`prefers-color-scheme: dark` unless light is forced, and again under
`[data-theme="dark"]`; `color-scheme` follows so form controls, scrollbars
and the dialog backdrop match, and the `theme-color` meta tracks the
resolved palette for the browser chrome.

### 2. Server -- Hono 5 on Node 26 (`app/server`)

One process, TypeScript run natively by Node (no build step). Hono routes
(`app.ts`) wire together plain modules. The API is one chained group of
routes, mounted at `/api`, whose type (`AppType`) the interface's client is
typed by (section 3); its four queries are checked by `hono/validator`, each
key read with `c.req.query(key)`, so that a key sent twice counts by its
first value (the validator's own `value` would hold an array for it). A
refusal is Hono's own `HTTPException`, made by the
helpers of `errors.ts` (`badRequest`, `notFound`, `conflict`), and `onError`
turns it, as it does the framework's (`bodyLimit`'s 413), into the JSON
`{ error, status }`:

| Module | Role |
|--------|------|
| `db.ts` | `node:sqlite` card store (WAL), nine columns; binds parameters and maps rows for the statements in `sql/` (upsert that folds in one statement, insert, list, partial update, delete, merge for folds that need a photo moved, transactions) |
| `sql/*.sql`, `sql.ts` | Every statement as its own file, named parameters (`:card_id`), read once at startup by `sql.ts`, which fails the process if one is missing. `schema.sql` and `printing-rule.sql` are the table and the one-row-per-printing index; `update.sql` is static, each column guarded by a `set_*` flag so an omitted field is left alone and an explicit NULL still clears. The count is never written whole: it moves by `count_change` (1 or -1) from the count the row holds, and the same statement matches no row when that would take it below 1 or above 9999, which the store answers with 400 "Copies must stay between 1 and 9999" |
| `library.ts` | Above the store for the cases involving a photo: addScan (photo saved first, then the row; a card that has a photo keeps it), change (an edit that collides folds in-transaction, carrying a copy more or fewer across), remove, and the one-time dedupeAll for databases from before the rule |
| `images.ts` | `DATA_DIR/scans/{card_id}.jpg`; keeps the set of ids that have a photo, so `has_photo` is free per card |
| `faiss.ts` | Parses the real `IndexFlatIP` header (fourcc `IxFI`, d, ntotal, nfloats), reads the vectors into shared memory, and searches with an unrolled typed-array inner-product loop, in the scan worker |
| `metadata.ts` | `card_metadata.parquet` via hyparquet (accepts `scryfall_id`/`id`, `set_code`/`set`, `mana_value`/`cmc`) into a `CardCatalog` keyed by `scryfall_id`; supplies the printing attributes attached to every card response, the face names of a two-faced printing among them (`face_names`) |
| `embedder.ts` | sharp: decode, 384x384 bicubic resize, `/127.5 - 1`; onnxruntime-node runs `siglip2-base.onnx`. Used in the scan worker |
| `identify.ts` | Starts the scan worker, reads the index once and gives it to the worker, and hands it the scans one at a time, in the order they arrive, each as soon as the scan before it is answered, failed or not (Experiment 10); `bestRows`, the top-k search with the 180-degree rotation retry, which the worker runs; turns the rows found into printings from the metadata; `indexed` is the number of printings (distinct Scryfall ids), not of index rows |
| `scan-worker.ts` | The scan worker, a worker thread of the same process (Phase 6, decision 38): loads the model, which stays loaded, and takes the index, then works through the scans it is given one at a time, the photo's preparation, the model's passes and the search all on its own thread; answers with the rows found, or with the failure (a refusal keeps its status) |
| `find.ts` | Finds the card in a photo (Experiment 12): sharp decodes the photo the page shrank, letterboxes it into the detector's 640 square (grey 114 border); onnxruntime-node runs `card-detector.onnx`; with exactly one card, the card is straightened to 488x680 and encoded as a JPEG at quality 90; else only how many. `createDetector` makes the detector's session (one thread per physical core, given; its CPU memory arena off) and refuses a model whose input and output are not the detector's (`images`, `output0`), as the encoder's session does, so that the server does not start on one; `startFindWorker` starts the find worker and hands it the photos, each answered by its number, as `startScanWorker` does for the scans |
| `find-worker.ts` | The find worker, a second worker thread beside the scan worker (Experiment 12): loads the detector, which stays loaded, and works through the photos it is given one at a time, in the order they arrive, the decoding, the detector's run and the straightening all on its own thread, so a photo is found while another is identified and the server's own thread only hands photos over |
| `yolo-decode.ts` | Decodes the detector's output (both the end-to-end `[1, 300, 7]` layout of the trained YOLO26 head and the raw `[1, 6, N]` YOLO11 layout), applies light NMS, and **normalises boxes to portrait** so the card's own frame determines corner order (the first cut ordered corners by smallest `y`, which rotated every counter-clockwise-tilted card by 90 degrees). In the browser until Experiment 12 |
| `rectify.ts` | Warps the card's four corners to 488x680 with a DLT homography and bilinear sampling, on the photo's RGB pixels (pure TypeScript; OpenCV.js was never needed). In the browser, on canvases, until Experiment 12 |
| `shutdown.ts` | The whole order of a stop, on SIGINT, SIGTERM or the scan worker or the find worker stopping by itself (`index.ts` only calls it): no new connection, the requests in flight answered; once they are, or at 3 s, both workers told to end and waited for, so that the work in their hands is answered and what still waits is refused; then the connections still open closed, the database closed, and only then the exit (Experiments 7 and 8) |
| `scan.ts` | `identifyScan` (thresholds, candidates; stores nothing) and `addScannedCard` (printing from the catalog, refused when the index does not hold it; hands the card + photo to the library) |
| `search.ts` | The card search. A "set code + collector number" query (`neo 172`, `NEO/172`, `plst tsp-157`) lists those printings first, every language, so a card can be found without its English name; the closest number comes first (the number exactly as typed, then the numbers that add the fewest characters to it, ties in number order). Then the names of the index by the shared name rule (`shared/fuzzy.ts`, section 3), closest first (the fewest typos, then the whole name, its first words, words in any order, inside a word or run together), ties by name, set and number; at most 50. Each printing is listed once: a set + number hit under the row whose number matched, a name hit under the first row the index holds for its id (its front face and first number: the row `CardCatalog.get` returns and a scan stores); it is found by each face's name and by both joined (`Front // Back`), at the closeness of its closest name |
| `csv.ts` | RFC 4180 parser; writers for the app's export and for Moxfield's layout (double-faced names joined from both faces by the catalog) |
| `moxfield.ts` | Moxfield import: every field is trimmed; set + collector number (language preferred) -> printing; a file's rows are summed per printing + foil and go through the database upsert (`upsert.sql` adds, `upsert-set.sql` sets); one transaction; rows the index does not know are skipped and reported |

Startup fails fast if any of the four provisioned files is missing, then,
in parallel, loads the metadata, reads the index (353 MB) into shared
memory for the scan worker, starts the scan worker, which loads the model
(about 1 s on the dev machine), and the find worker, which loads the
detector (about 0.3 s), and serves the SPA from `app/dist`. A start that
fails while a model loads ends the workers that started first and exits
with code 1. Its log line "Ready: 112782
printings indexed, 0 cards in library" counts printings, distinct Scryfall
ids, as `/api/health`'s `cards_indexed` does: the index's 114,829 rows hold
several rows for some printings: one per face of a two-faced card, one per
number of a renumbered printing, and for 89 printings the same name and
number twice (Phase 6, decision 20).

Printing attributes are never stored twice. SQLite keeps nine fields per
card (`card_id`, `scryfall_id`, `name`, `set_code`, `collector_number`,
`foil`, `count`, `created_at`, `updated_at`); artist, type line, rarity,
set name, colours, mana value and release date, and the printing's face
names (`face_names`: both faces of a two-faced card, front first; `null`
for a printing of one face), are joined in from the
in-memory catalog by `scryfall_id` on every response (`null` when the
index no longer holds the printing), so the library can never drift from the reference data and
filtering stays client-side. `has_photo` is attached the same way from the
image store, since imported cards have no scan. The former `artist` column was dropped by
mutating existing databases directly (`ALTER TABLE cards DROP COLUMN
artist`); there is no migration layer by decision.

### 3. Shared contract (`app/shared/`)

`api.ts` holds types only, imported with `import type` by both packages, so the request and
response shapes cannot drift between client and server.

Two modules hold the only shared code, and the library search in the
browser and the card search on the server both call each of them, so both
read the same text by the same rules: `set-number.ts` for "set code +
collector number", and `fuzzy.ts` for names. Which cards each shows depends
on what it searches: the library search also reads set codes and set names,
and each keeps, of what it searches, only the matches needing the fewest
typos: the cards the filters leave in one, the names of the whole index in
the other.

`set-number.ts` says what counts as "set code
+ collector number" and which printings it matches. Accepted: `neo 172`, `neo/172`,
`neo#172`, `neo:172` and `neo-172` (a hyphen only before a digit, so
`plst tsp-157` keeps its hyphenated number), in any case. The number may
be only its start, so results narrow as it is typed. The card search
lists the matches closest first, as a fuzzy search would: the number exactly as typed, then the numbers that add the fewest
characters to it, so `14` gives 140 before 1400, with ties in number
order. On the real index `10e 1` answers 1, 1★, 10 to 19, then 11★, 15★,
19★, 100 and on. Within one number English comes before other
languages; the app never shows a language, so where a printing with no
recorded language falls is left undecided and untested. Before Phase 6 each
search had its own rule and they disagreed on the hyphen, on partial
numbers and on unusual characters (decision 27 below).

`fuzzy.ts` is the name rule: the card search ranks with it and the library
search filters with it (decision 29 below). It has no dependency.
- **Words.** Apostrophes (`'` `‘` `’` `ʼ` `` ` `` `´`) and periods are taken
  out where they stand ("Lim-Dûl's" gives `duls`, "Ph.D." `phd`); then
  accents and case go (Unicode NFKD, combining marks dropped, lower case),
  and the text is split at every run of characters that are not a letter
  or a digit. A query is read the same way, so a phone's curly apostrophe is
  the straight one, and a query of marks alone (`--`) finds no name.
- **A typed word against a word of the name**: whole, its start, inside it,
  or within its typos. A typo is a letter left out, added or replaced, or two
  neighbours swapped. A typed word may hold none up to 3 letters, one at 4
  or 5, and two from 6.
- **A query against a name.** Every typed word must match some word of the
  name, in any order. Letters run together (a space or a hyphen left out:
  `limdul`, `lightningbolt`) count as one typo, when the words alone match
  nothing or need more than one. Closeness is typos × 4 plus the kind, lower being
  closer: 0 the whole name word for word, 1 its first words (the last
  perhaps only begun), 2 words or their starts in any order, 3 inside a word
  or run together.
- **What is shown.** Three levels: no typo; typos in whole words (and
  letters run together); also a typo in the last typed word read as only
  begun (`conutersp` for Counterspell). A level is tried only when the one
  before finds nothing, and within it only the names needing the fewest
  typos are kept, so a name typed right is never joined by the names a typo
  away from it, and is answered without a typo being measured at all.

The typo limits (one from 4 letters, two from 6) were measured on the real
index (Phase 6, decision 14): they are the shortest typed words at which a
tolerated typo still puts the card meant within the phone's first four rows
at least half the time. Before Phase 6 both searches matched a name's
accents and punctuation exactly, so "Lim-Dul" without its accent, "narset
parter" without its comma and a name typed with a curly apostrophe found
nothing, and the card search listed a two-faced card once per face and a
renumbered promo once per number (decisions 29 and 30 below).

The client (`web/src/lib/api.ts`) is Hono's own (`hc`, `hono/client`),
typed by the server's routes (`AppType`, `server/src/app.ts`), so a path,
a method, a query key or an answer the server does not have fails the type
check; the bodies it sends (a photo, a JSON patch, a CSV file) go as they
are, and it escapes a card id in a path itself, since `hc` does not. It
turns every failure into one error with
a message a person can read: the server's own `error` text when there is
one, "Request failed (status)" when there is not, "Network error. Is the
server running?" when nothing answered, and "Unexpected reply from the
server" for a success that is not JSON. The server never sends that last
case and the service worker never touches `/api/*`, so it can only come
from something in between, such as a proxy or a network's sign-in page.

### 4. Training-side exports (`training/scripts/`)

`export_siglip2_onnx.py` (vision tower + L2 normalise, input `pixel_values`
`[N,3,384,384]`, output `output_embedding` `[N,768]`) and
`export_yolo_onnx.py` (detector, input `images` `[1,3,640,640]`). Both
default to the repository's `data/models/`. The detector's export takes
the dataset's path out of the model's description: Ultralytics writes
"trained on" and the absolute path its trainer was given into the ONNX
metadata, which would carry the trainer's home directory to everyone
given the data bundle.

### 5. Authentication

None. Single-user; no user concept in the data model.

## Configuration

### Stack

| Layer | Choice | Rationale |
|-------|--------|-----------|
| UI | SolidJS 2.0 (`solid-js`, renderer `@solidjs/web`) + Tailwind v4 | Small runtime, fine-grained reactivity, JSX; no hooks rules; async data, actions and optimistic state built in |
| Build | Vite 8 + `@solidjs/vite-plugin` | Standard SPA build; builds the shrink worker into the page's script (`?worker&inline`) |
| Modals | Native `<dialog>` | Focus trapping and the top layer without a component kit; the app adds the scroll lock |
| Icons | `@lucide/solid` | Only remaining UI dependency |
| Detection | onnxruntime-node, on the server, in the find worker | The page only shrinks the photo; one runtime and one place for both models (Experiment 12). Until then onnxruntime-web (wasm) in the browser, on one thread, its model and wasm downloaded by each device |
| Server | Hono 5 on `@hono/node-server` 2 | ~14 KB typed router; its typed client (`hono/client`, the same package in `web/`) calls the API; adapters for other hosts exist should a cloud deployment want one |
| Runtime | Node 26 | Native TypeScript execution, built-in `node:sqlite` and test runner |
| Inference | onnxruntime-node + sharp | CPU execution provider, two sessions (the encoder in the scan worker, the detector in the find worker); libvips bicubic matches PIL; sharp decodes the photos the page sends |
| Parquet | hyparquet | Pure JS reader, snappy built in |
| Tooling | pnpm, Biome, `node --test` | `app/` is a pnpm workspace: `web/` and `server/` each list their own runtime dependencies; one install, one hoisted `node_modules`, one lockfile, one `tsconfig.json`, one linter, no framework for the unit tests (Playwright, a development dependency, runs the interface layer of Phase 6's integration tests; their server layer runs under `node --test`) |

### Server environment

| Variable | Default | Meaning |
|----------|---------|---------|
| `DATA_DIR` | the repository's `data/` | Root of all persistent state (gitignored; `/data` in the container) |
| `PORT` / `HOST` | `3000` / `0.0.0.0` | Listen address |
| `WEB_DIST` | `app/dist` | Built frontend; empty string = API only |

A pass through the model uses one thread per physical core, the
runtime's own default count, read by the server from `/proc/cpuinfo` (12
on the dev machine) and given to the runtime, which then pins none of its
threads; where the listing names no core, the runtime's default
(Experiment 10). In a container with a limit on its CPUs the count is no
more than the limit's whole CPUs, read from the `cpu.max` of the
process's own control group (Experiment 13). This is not a setting. Until 2026-12-12 it was as many
as the machine has cores, at most 8; the `EMBED_THREADS` variable that
once overrode that was removed in [Phase 6](phase6-validator.md). The
detector's run in the find worker is given the same count, and runs with
its CPU memory arena off, so that the runtime does not keep a run's
memory for the next (Experiment 12). Neither is a setting.

onnxruntime-node's telemetry is on by default: it uploads to Microsoft and keeps a device id under
`~/.cache`. The server's code switches it off with `ORT_DISABLE_TELEMETRY=1`, set on the main thread
before any session (`startScanWorker` and `startFindWorker`, and `createEmbedder`
for a session made on a main thread, as `make parity` makes one): a worker's setting
does not reach the runtime. It is not a setting. With both models loaded the server opens no connection
outside the machine (Experiment 12, traced as in the checklist's telemetry entry). The only host the
app asks outside itself is Scryfall's (`cards.scryfall.io`), for card art, from the browser.

A scan runs in two worker threads of the server's process, so that none
of it holds the server's own thread. The find worker (`find-worker.ts`,
Experiment 12) holds the detector: it decodes the photo the page sent,
finds the card and cuts it out. The scan worker (`scan-worker.ts`, Phase 6,
decision 38) holds the encoder, the one model of the identification,
loaded for as long as the server runs; the index is read once into shared
memory and given to it. Each takes its work one piece at a time, in the
order it arrives, from every device (Experiment 10), and the two work at
once, so one photo is found while another is identified. The server's
thread only hands photos over and turns the rows found into printings, so
every other request is answered meanwhile (Experiments 6 and 12). This is
not a setting. (Until 2026-12-12 two scan workers, each with a model of its
own, worked on two scans at once: Experiment 6, replaced by Experiment 10.
Until 2026-12-13 the browser found the card: Experiment 11, replaced by
Experiment 12.)

`make start`, `make dev` and the image set
`GLIBC_TUNABLES=glibc.malloc.mmap_threshold=131072`: glibc's malloc keeps
its mmap threshold at its own default instead of raising it when the
model's loading frees large buffers, so what is freed goes back to the
system (Experiment 10). glibc reads it as the process starts, so the
server's code cannot set it; a server started another way needs it in its
environment to get the same memory.

On SIGINT or SIGTERM the server stops taking connections and answers the
requests in flight. After at most 3 s it tells both workers to end: the
scan worker finishes the scan in its hand, which is answered, and the find
worker the photos it was given (at most one a device); a scan or a photo
given after that gets 503 "The server is stopping". Then it closes the
connections still open and the database, and exits (`shutdown.ts`). It
never exits while a worker is in its model's work: that makes
onnxruntime-node abort the process (Experiment 7). If either worker stops
by itself, the server stops the same way, with exit code 1.

### Data directory

```
DATA_DIR/
  cards.db                    -- SQLite (created on first run)
  scans/{card_id}.jpg         -- user photos (written by the server)
  index/card_index.faiss      -- REQUIRED (training pipeline)
  index/card_metadata.parquet -- REQUIRED (training pipeline)
  models/siglip2-base.onnx    -- REQUIRED (export_siglip2_onnx.py)
  models/card-detector.onnx   -- REQUIRED (export_yolo_onnx.py)
```

### REST API

All JSON except where noted. Errors are `{ error, status }`.

| Method | Path | Body / query | Response |
|--------|------|--------------|----------|
| GET | `/api/health` | | `{ ok, cards_indexed, library_size }`; `cards_indexed` counts printings (distinct Scryfall ids), not index rows |
| GET | `/api/library` | | `{ cards: CardEntry[] }` newest first, printing attributes attached |
| POST | `/api/find` | raw `image/jpeg` or `image/png` body (<= 12 MB): the photo, which the page sends shrunk to 2048 px as a JPEG | one card: `200 image/jpeg`, the card cut out and straightened, 488x680; none or several: `FindResponse` `{ found }` (nothing stored); 400 when the image cannot be read |
| POST | `/api/identify` | raw `image/jpeg` or `image/png` body (<= 12 MB) | `IdentifyResponse` (nothing stored); 400 when the image cannot be read |
| POST | `/api/cards?card_id=&scryfall_id=&foil=0|1` | the photo as body; `foil` may be left out (not foil) | `201 AddCardResponse`; 400 when `scryfall_id` is missing or not in the index, or `foil` is anything but `0` or `1`, and then nothing is stored |
| GET | `/api/cards/:id` | | `{ card }` |
| PUT | `/api/cards/:id` | partial `UpdateCardRequest`; copies change by `count_change` (1 or -1), never by a whole count | `{ card }`: another id if the change folded into an existing card; 400 when the printing is not in the index, or is cleared, or when the change would take the count below 1 or above 9999 |
| DELETE | `/api/cards/:id` | | `{ success: true }` (404 if absent) |
| GET | `/api/search?q=` | >= 2 chars; a name, or set code + collector number | `{ cards: ScryfallCard[] }` up to 50, number matches first, then names closest first; each printing once |
| GET | `/api/export?format=full\|moxfield` | | `text/csv` attachment; `full` (default) is the app's layout, `moxfield` is Moxfield's |
| POST | `/api/import?mode=set\|add` | Moxfield collection CSV body (<= 8 MB) | `ImportResponse` counts + unmatched names; 400 for an empty file, a file with only its header line, or one that is not a Moxfield collection, and then nothing is stored |
| GET | `/scans/:id.jpg` | | photo, `private, must-revalidate` |
| GET | `/*` | | SPA (`/assets/*`, whose names are hashed, immutable; every other file and the shell `no-cache`) |

Until Experiment 12, `GET /models/*` served the detector to the browser
(ONNX files, 1-day cache). The server keeps its models to itself now: a
request there is a 404, as for any file the build does not hold.

The server accepts exactly what the app sends and nothing beside it: a
photo is `image/jpeg` or `image/png`; `foil` is `0`, `1` or left out, and
any other value (`true`, `01`, an empty `foil=`) is refused with 400 `foil
must be "0" or "1"` before the photo is read, so nothing is stored (Phase 6,
decision 23); a card update carries `count_change`, and a whole `count` sent
anyway is ignored, like any field a client does not own. An import's `mode`
and an export's `format` are one of their two values or left out, and any
method on an unknown `/api` address answers the JSON 404 "No such
endpoint". Until Phase 6 the server
also took `application/octet-stream` and `foil=true`, and kept any `.wasm`
file for good wherever it sat; nothing used those, and they were removed.

`IdentifyResponse` = `{ confidence, similarity, candidates[5] }`;
`AddCardResponse` = `{ card, merged }` where `card` is the owning row when
the scan folded into a card already held. Candidates are returned for
every confidence level so the "wrong card" path can offer them before
falling back to search. `card_id` must match
`^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$` (it doubles as a file name).

### Scan decision

| Best similarity | Confidence | What the review offers |
|-----------------|------------|------------------------|
| >= 0.70 | CONFIDENT | the match, ready to add |
| >= 0.40 | AMBIGUOUS | the best guess, ready to add or correct |
| < 0.40 or no hits | NO_MATCH | Search or Discard, and "Show the closest guesses" when there are candidates; nothing can be added until a printing is chosen |

Every card has a printing. A scan that matches nothing is added by
searching for the card, or by picking one of the closest guesses when the
index gave any, and a card that is not in the index cannot be
added until the index is refreshed. The database says so too: two triggers
in `schema.sql` refuse a row without a `scryfall_id`, on insert and on
update. SQLite cannot add `NOT NULL` to an existing column, so triggers are
what a database from before the rule can be given; it gets them the next
time it is opened. Rows without a printing that such a database already
holds are not removed. Until Phase 6 a NO_MATCH scan could be added as an
"unidentified" card named "Unknown", and an import kept unknown rows the
same way; both were removed (decision 26 below).

If the best hit is below **0.90**, the image is embedded again rotated 180
degrees and the better orientation wins (Experiment 2).

Scanning is three calls. `POST /api/find` finds the card in the photo and
answers with it cut out (or with how many cards it found, when not one);
`POST /api/identify` runs the cut-out through the index and returns
confidence + candidates; nothing is stored by either. The review
works on a local draft (printing, foil) and `POST /api/cards` with the
photo as body writes the card once the user taps Add. Discarding or closing
the sheet before that leaves nothing behind, also while the photo is still
being worked on, so there is no row to roll
back and no orphaned photo; once Add is pressed, closing the sheet does not
stop the card being added. A photo is one card: a photo in which more than
one card is found is not taken, so nothing of it is identified or stored
(Phase 6, decision 30).

One row per printing + foil, always, and the database is what says so: a
unique index on `(scryfall_id, foil)` (`uq_cards_printing`, `db.ts`; it is
partial, a leftover from when a row could lack a printing). Adding a card is one upsert statement,
`INSERT … ON CONFLICT DO UPDATE` adding the counts and taking the newer
added date, so the outcome is atomic whatever else is writing (the
response carries the owning card and `merged: true`; before Add the review
says how many copies are already held and what Add makes it). A foil flip or corrected printing that
would land on a card already held folds into it inside the same
transaction, and an import folds into what is there (taking the file's
count, or adding its copies). The survivor keeps its id, takes
the newest added date so it sorts as recently added (after an import that
sets the file's count, only when it gained copies), and inherits the
folded row's photo if it had none; moving photos is the part the database
cannot do and is what `library.ts` is for. A database written before the
rule is folded once at startup and then gets the index; the review library
went from 1,650 rows to 1,619 that way. The card detail follows the card
if a change folds it into another. There is no merge button and no merge
endpoint: the data layer cannot hold two rows to merge.

### Container

`Dockerfile`: the build stages are `node:26-slim` with pnpm copied from
pnpm's own image (Node ships no Corepack since 25). Stage 1 installs
everything and builds `app/dist`. Stage 2 installs production dependencies
only and strips onnxruntime-node down to this platform's CPU binaries (the
package ships darwin/win32/linux builds for x64 and arm64; its install
script, which only downloads the CUDA and TensorRT providers, is not run:
`allowBuilds` in `pnpm-workspace.yaml`). Stage 3 is Google's distroless
`nodejs26-debian13` (Node and the libraries it needs, no shell, no package
manager), running `server/src/index.ts` as uid 1000, with
`GLIBC_TUNABLES=glibc.malloc.mmap_threshold=131072` in its environment
(Server environment, above). Port 3000, volume `/data`. No process
supervisor: there is one process. 252 MB since Experiment 12 (2026-12-13),
whose built interface is 0.3 MB without the browser's runtime; 267 MB
before it (2026-12-10; 317 MB on `node:24-slim` before that): Node itself
153 MB, the system libraries 28 MB, `node_modules` 71 MB, the built
interface 15 MB. No published base
that can be held at Node 26 gives a smaller image; Alpine cannot be used,
since onnxruntime-node has no build for its C library.

`make docker-export` builds the image and saves it with its tag as
`bundle/mtg-scanner-image-<date>.tgz` (`docker save`, gzipped: 85 MB for
the 252 MB image), for a machine that has Docker but not the repository;
`docker load -i` reads the file as it is.

`docker-compose.yml` gives the container 4 CPUs (`cpus`, a share of
processor time the kernel enforces, not cores set aside) and 2 GiB of
memory, with `memswap_limit` the same so that it has no swap on top; at
the memory limit the kernel ends the server and Compose starts it again.
The container holds 0.9 to 1.2 GiB, and a scan in it takes 0.76 s where
it takes 0.55 s without the CPU limit (Experiment 13).

## Experiments

### Experiment 1: Preprocessing parity between Node and the Python pipeline

#### Hypothesis
sharp's bicubic resize + `/127.5 - 1` normalisation reproduces the
torchvision `Resize(BICUBIC)` + `Normalize(0.5, 0.5)` path closely enough
that embeddings match the stored index vectors (cosine > 0.99).

#### Setup
- `app/server/scripts/check-parity.ts`, seed 1, 100 random indexed rows whose
  source image exists under `training/_data/scryfall/images`.
- Node embedding of the source JPEG vs the vector stored at that row (built
  on GPU under autocast fp16 by `build_embedding_index.py`).
- Top-1 self-retrieval over the full 107,782-vector index.

#### Results

| Metric | Value (N = 100) |
|--------|-----------------|
| Mean cosine vs stored vector | 0.99951 |
| Min cosine | 0.99673 (Zombie Master, sld #1460) |
| Top-1 self-match | 99 / 100 |
| Embed time per image | 255 ms (8 threads, CPU) |

The single rank-1 miss is a Secret Lair printing whose art is identical to
another indexed printing; its own vector still scores 0.9967.

#### Verdict
Adopted. Parity is established; the validation item left open since the
first Phase 5 cut is closed.

### Experiment 2: Rotation retry threshold

#### Hypothesis
Cards photographed upside down produce plausible but wrong matches above
the CONFIDENT threshold, so the retry must trigger on a stronger score than
0.7.

#### Setup
- Reference card `zen-21` rotated 180 degrees, scanned through `/api/scan`.
- Similarity distribution of correct matches on the Phase 4 real-photo eval
  (`_data/output/real_eval_siglip2_p16_384`, file names carry the score).

#### Results

| Case | Similarity |
|------|------------|
| Upside-down card, no retry | 0.791 -> wrong card ("Elesh Norn", CONFIDENT) |
| Upside-down card, retry below 0.9 | 0.996 -> correct card |

| Real-photo correct matches (N = 134) | Value |
|--------------------------------------|-------|
| Min / p5 / median / p95 / max | 0.764 / 0.857 / 0.897 / 0.923 / 0.942 |
| Below 0.90 (pay the retry) | 82 (61 %) |
| Below 0.85 | 3 |
| Wrong matches (N = 2) | 0.749, 0.756 |

#### Verdict
Adopted `ROTATION_RETRY_THRESHOLD = 0.9`: correctness on inverted cards for
one extra forward pass (~250 ms) on the weaker half of scans.

### Experiment 3: Scan latency and startup (dev machine, CPU)

#### Hypothesis
Single-process Node with in-process inference is fast enough that no
worker pool or separate service is warranted.

#### Setup
- Real index (107,782 x 768) + `siglip2-base.onnx`, `EMBED_THREADS = 8`.
- Sequential `POST /api/scan` with reference JPEGs; startup timed from the
  server log.

#### Results

| Measurement | Value |
|-------------|-------|
| Startup (index + metadata + model, parallel) | 0.9 s |
| `/api/scan` round trip, no retry | 253-269 ms (N = 6) |
| Of which brute-force search over 108K vectors | ~10 ms |
| `/api/search` (108K names) | 6 ms |
| Image size | 315 MB: node:24-slim base ~230 MB, onnxruntime linux/x64 44 MB, libvips 18 MB, frontend 14 MB. onnxruntime-node's npm package ships binaries for every OS/CPU plus GPU providers (283 MB); only this platform's CPU build is kept |

#### Verdict
Adopted as is. The old Rust server serialised scans on a mutex with one
intra-op thread; this one bounds concurrency at 2 and uses 8 threads.
(The bound of 2 was the `SCAN_CONCURRENCY` setting, removed in Phase 6.)
Superseded in Phase 6, decision 38: each pass held the server's one
thread, so every other request waited for it; the model and the search now
run in two worker threads of the same process (Experiment 6), and in one
since Experiment 10.

### Experiment 4: Browser pipeline end to end in headless Chromium

#### Hypothesis
The on-device pipeline (onnxruntime-web detector, portrait normalisation,
homography rectification) produces crops the server identifies correctly,
including for counter-clockwise tilts, and every review screen is reachable
from a real photo upload.

#### Setup
- `app/scripts/screenshot.mjs` drives headless Chromium over the DevTools
  protocol: 430x932 viewport, `prefers-color-scheme` emulation, a fresh
  profile per run (otherwise the service worker serves the previous build),
  file upload via `DOM.setFileInputFiles`, console/exception capture.
- `training/scripts/tools/make_test_scenes.py` composes phone-like scenes
  from Scryfall images on a wood background: single cards tilted +12 and
  -9 degrees, a 2x2 binder page, and an empty background.
- Server on port 3100 with the real index and models.

#### Results

| Scene | Detector (browser) | Server result | Screen reached |
|-------|--------------------|---------------|----------------|
| Fury Sliver, +12 deg (CCW) | 1 box, crop upright | 99 %, CONFIDENT | Match found; then Already in your library on rescan |
| Howling Banshee, -9 deg | 1 box, crop upright | 99 %, CONFIDENT | Match found; Pick the printing shows DDD 99 %, M10 98 %, GVL 95 %, J25 90 % |
| Binder 2x2 | 3 boxes (full-art Forest scored 0.10, below threshold) | 3 scans in parallel | Card 1 of 3 with duplicate merge |
| Empty background | 0 boxes | no request | "No card found" notice |

Reference detector confidences (Python onnxruntime, same letterbox): 0.988,
0.989, [0.984, 0.971, 0.784, 0.097], 0.0 respectively, so browser and
server runtimes agree on what is a card.

#### Verdict
Adopted. The CCW corner-order fix is confirmed on real crops; the full-art
land miss is a synthetic-scene limitation (it needs the real photo eval in
Phase 4 data, not a pasted scan). Screenshots of every screen (empty,
grid, detail, search, scanner, match, duplicate, batch, candidates, no
card; dark and light; phone and desktop) were reviewed before sign-off.
The binder page's review it reached ("Card 1 of 3") was removed in Phase 6
(decision 30): one photo is one card, and the same photo now gives the notice
"More than one card found. Scan one card per photo.", with nothing sent.

### Experiment 5: Moxfield round trip on a real collection

#### Hypothesis
Set code + collector number is enough to map a Moxfield collection export
onto index printings without name matching, and the library can be
exported back in a form Moxfield reads unchanged.

#### Setup
- The user's own Moxfield export: 1,613 rows, 1,078 distinct names, 243
  sets, 20 Japanese-language rows, foil values `foil` / `etched` / empty.
- `POST /api/import?mode=set` with the file, twice; then
  `GET /api/export?format=moxfield`, compared with the original on
  (edition, collector number, foil) with counts summed.

#### Results

| Step | Result |
|------|--------|
| First import | 1,613 rows -> 1,612 cards in 42 ms (two language-variant rows fold onto the same printing) |
| Second import, `set` mode | 0 added, all existing cards confirmed |
| Export vs original | 0 printings missing, 0 count differences, header byte-identical |
| Names | 34 double-faced cards came back as the front face only: the index names each face on its own row, while Moxfield (and Scryfall) write "Front // Back" -> the export now joins the faces from the catalog; 0 name differences after |
| Unmatched, first attempt | 1 row: `pmei 2026-1`. Scryfall renumbered nine magazine-insert promos (2026-01 -> 2026-1); the refreshed index carries both rows for the same id and the catalog had registered only the first (stale) number |

#### Verdict
Adopted. Matching by set + number needs no name heuristics on this
collection. The catalog now registers every set + number a printing has
had, so renumbered promos resolve by either number and the file imports
with nothing unmatched.

### Experiment 6: A scan in a worker thread, and one worker or two (Phase 6, decision 38)

#### Hypothesis
With the preparation of the photo, the model's passes and the search of the
index in a worker thread, nothing a scan does holds the server's own
thread: other requests are answered while scans are worked on in about the
time they take alone, and a scan itself takes no longer. A second worker,
with a model of its own, answers two scans that arrive together sooner than
one worker does, for the memory of a second model.

#### Setup
- Four servers, each a copy of `app/`: the server as it stood (a scan on
  the server's thread, one at a time); the change with one scan worker; with
  two, each reading the index for itself; and with two sharing one copy of
  the index, as kept. Each started API-only on a scratch data directory
  linked to the real index and models, with a library of 3,500 cards
  imported through the API (decision 32 of Phase 6).
- autocannon 9.0.0, one connection each: 300 `GET /api/library` alone; 100
  scans alone of a rectified card (the `m11 146` Scryfall reference, 143
  KB, one pass) and 100 of it turned upside down (two passes); `GET
  /api/library` for as long as two other connections send 50 scans each,
  the one-pass photo on one and the two-pass photo on the other. Two scans
  arriving together, as two devices send them: 50 pairs of each photo sent
  at once from two connections, the times of the first and the second
  answer.
- Node's `perf_hooks.monitorEventLoopDelay` (1 ms resolution) in the
  server's main thread, loaded with `--import`, read and started afresh
  around each of those runs. The start: from the process's spawn to its
  "Listening" line. Memory: `VmRSS` and `VmHWM` of the process; and
  apart, on an empty library, at "Listening" and after 40 scans sent one
  after another.
- The dev machine (Ryzen 9 5900X, 24 logical CPUs), busy with another job
  throughout: load average 20 to 42 over the runs, given below.

#### Results

Latencies in ms, p50 / p90 / p99 (max).

| Measure | As it stood | One worker | Two workers, an index each | Two workers, one index (kept) |
|---------|-------------|------------|----------------------------|-------------------------------|
| Library alone | 32 / 39 / 57 (62) | 33 / 38 / 53 (65) | 33 / 38 / 48 (59) | 28 / 37 / 48 (58) |
| Library while two connections scan | 467 / 648 / 752 (779) | 38 / 50 / 78 (141) | 39 / 56 / 84 (108) | 38 / 53 / 86 (137) |
| Library loads answered meanwhile | 200 in 80 s | 2,159 in 84 s | 1,662 in 69 s | 1,639 in 66 s |
| Main thread's loop delay during one-pass scans alone, p99 / max | 562 / 1,536 | 2.9 / 17 | 2.9 / 37 | 2.9 / 18 |
| Main thread's loop delay during two-pass scans alone, p99 / max | 634 / 790 | 2.8 / 61 | 2.9 / 85 | 2.9 / 36 |
| Main thread's loop delay while two connections scan, p99 / max | 708 / 780 | 76 / 137 | 80 / 113 | 82 / 133 |
| A scan alone, one pass | 489 / 600 / 771 (1,548) | 554 / 672 / 792 (836) | 543 / 676 / 725 (767) | 513 / 627 / 764 (801) |
| A scan alone, two passes | 1,055 / 1,260 / 1,385 | 975 / 1,229 / 1,366 | 1,083 / 1,304 / 1,464 | 1,034 / 1,199 / 1,355 |
| Pair of one-pass scans, first answered | 545 / 630 / 737 | 561 / 691 / 778 | 656 / 929 / 1,015 | 666 / 833 / 1,020 |
| Pair of one-pass scans, both answered | 1,108 / 1,239 / 1,444 | 1,133 / 1,316 / 1,422 | 680 / 986 / 1,174 | 720 / 902 / 1,031 |
| Pair of two-pass scans, first answered | 1,018 / 1,241 / 1,606 | 1,079 / 1,249 / 1,408 | 1,419 / 1,612 / 1,962 | 1,292 / 1,635 / 1,973 |
| Pair of two-pass scans, both answered | 2,132 / 2,399 / 2,736 | 2,085 / 2,352 / 2,591 | 1,545 / 1,758 / 1,995 | 1,421 / 1,715 / 1,995 |
| Start, spawn to listening | 2.0 s | 1.6 s | 2.0 s | 1.5 s |
| Resident at listening, 3,500 cards | 1,245 MB | 1,270 MB | 2,133 MB | 1,740 MB |
| Resident at the end; peak | 1,372; 1,438 MB | 1,370; 1,741 MB | 2,515; 2,640 MB | 2,148; 2,238 MB |
| Empty library: resident at listening; after 40 scans | 1,239; 1,329 MB | 1,236; 1,383 MB | 2,097; 2,309 MB | 1,768; 1,988 MB |
| Stop on SIGTERM | exit 0, 188 ms | exit 0, 221 ms | exit 0, 453 ms | exit 0, 273 ms; with the workers told to end, not terminated (kept): exit 0, 242 to 274 ms, three stops after a scan |
| Load average (1 min) over the run | 26 to 33 | 27 to 33 | 29 to 43 | 20 to 35 |

The library's own load is about 30 ms of the main thread's work for 3,500
cards (its delay p99 of 43 to 46 ms alone, in every column): that is not a
scan, and it stays. The scans from two connections in the second-last
column took 821 / 983 / 1,192 ms (one pass) and 1,313 / 1,694 / 1,841 ms
(two passes) each, against 1,600 to 2,146 ms with one worker. The memory
of the second worker is its model, 500 to 600 MB with the index shared (at
listening 1,740 against 1,270 MB with the library, 1,768 against 1,236 MB
without; after 40 scans 1,988 against 1,383 MB); each worker reading the
index for itself added 330 to 390 MB more.

#### Verdict
Adopted, with two workers sharing one index. With the scan off the server's
thread a library load while scans are worked on takes about what it takes
alone (p50 38 ms against 28 to 33 alone; 467 ms before), and the main
thread's longest stall during scans alone fell from 1,536 and 790 ms (one
and two passes) to 18 and 36 ms in the server as kept; a scan alone takes
as long as before, within the noise of a busy machine.
Two workers finish the pair of scans two devices send together sooner, both
answered at p50 720 against 1,133 ms (one pass) and 1,421 against 2,085 ms
(two passes), 32 to 36% sooner, for 500 to 600 MB more memory; the first of
the two is answered later, since the two passes share the machine: 666
against 561 ms and 1,292 against 1,079 ms, 19 to 20% later. Three more
runs of the same pairs came out alike; in all, the pair 17 to 36% sooner,
the first answer 19 to 53% later. Each worker reading the index for itself
cost another 330 to 390 MB for nothing, so the index is read once into
shared memory. Never more than two: at most two devices scan at once.
-- Replaced in part on 2026-12-12 by Experiment 10: one worker with one
model, the scans taken in turn; the scan off the server's thread stands.

### Experiment 7: A stop with scans in work, and a start that fails (decision 38)

#### Hypothesis
Since decision 38 the process ending while a scan worker is in its model's
work aborts it (onnxruntime-node's binding throws `Napi::Error`, SIGABRT,
every scan in work lost), as a worker ended from outside does. Two paths
did end it so: the stop's 3 s limit, which exited the process outright, and
a start that failed while the models loaded, which exited at once; both
were seen to abort. With the limit closing the
connections instead, the process exiting only once the workers have ended
(each after the work in its hand), and a failed start ending the workers
first, no stop and no failed start aborts, and the requests in flight are
answered up to the limit as before.

#### Setup
- Two copies of `app/server`: as decision 38 first left it, and with the
  fix (`shutdown.ts`: at the limit `server.closeAllConnections()`, the exit
  only after the workers' end and the database's close; `index.ts`: a
  start that fails ends the workers first). In both, a change for the
  probe only lets the metadata fail a set time into the start, while the
  models load.
- Each try a fresh server, API-only, on a scratch data directory linked to
  the real index and models, without core files; SIGTERM, then the exit
  (code or signal) and its time after the signal, what each request got,
  the abort's line in the log, and whether the database was closed (its
  `-wal` file gone).
- Stops: idle (3 tries); two scans at once on two connections, SIGTERM
  150 ms after (6); one scan on a connection kept alive, as a browser's,
  SIGTERM 150 ms after (3); two kept-alive connections each sending a scan
  as soon as the last is answered, SIGTERM 500 ms in (6). Starts failing
  300, 600 and 1,000 ms in (3 each).
- The dev machine, busy with other jobs throughout: load 25 to 30.

#### Results

| Stop | Before the fix | With the fix |
|------|----------------|--------------|
| Idle | exit 0, 188 to 288 ms (3 of 3) | exit 0, 214 to 242 ms (3 of 3) |
| Two scans | exit 0, 1.3 to 2.1 s, both answered (6 of 6) | exit 0, 1.2 to 1.8 s, both answered (6 of 6) |
| One scan, its connection kept alive | exit 0 at the limit, 3.2 s, the database not closed (3 of 3) | exit 0, 3.2 to 3.3 s, the database closed (3 of 3) |
| Two devices scanning without a pause | SIGABRT 3.4 to 3.8 s (5 of 6), exit 0 at 3.3 s (1); the database not closed | exit 0, 3.7 to 4.5 s (6 of 6); the database closed |
| Start failing 300, 600 or 1,000 ms in | SIGABRT (9 of 9) | exit 1 (9 of 9), once the models had loaded, 1.5 to 2.1 s after the spawn |

No abort with the fix in any try. At the limit the server's log shows the
scan in each worker's hand finished (200, its answer dropped).

#### Verdict
Adopted. The limit closes the connections in place of ending the process,
which exits only once its workers have ended and the database is closed,
and a start that fails ends the workers before it exits. A stop now takes
as long as the scans in the workers' hands at the limit, under 1.5 s more
here; a scan waiting or in work at the limit gets no answer, and the
database is closed, where before it was not. -- Superseded in part by
Experiment 8: a scan in work at the limit is answered again.

### Experiment 8: A scan in a worker's hand at the limit is answered (decision 38)

#### Hypothesis
Experiment 7's stop closed every connection at the 3 s limit, then waited
for the workers, so a scan in a worker's hand lost its answer though the
worker finished it. Telling the workers to end at the limit and waiting for
them before any connection is closed answers it, a scan still waiting is
refused with 503 "The server is stopping", and no stop aborts.

#### Setup
- Two copies of `app/server`: Experiment 7's stop, and `shutdown.ts` as
  kept. Experiment 7's probe: a fresh server each try, API-only, without
  core files, each answer as the client gets it. Two devices sending a
  two-pass scan at once on kept-alive connections, SIGTERM 150 ms after (6
  tries of each copy with processor priority, 6 without); two devices
  scanning without a pause, SIGTERM 500 ms in (4 of each).

#### Results

| Stop (load) | Experiment 7's stop | The stop as kept |
|------|---------------------|------------------|
| Two devices' two-pass scans (21 to 32) | both answered; exit 0, 3.19 to 3.30 s (12 of 12) | both answered; exit 0, 3.20 to 3.34 s (12 of 12) |
| Two devices scanning without a pause (26 to 31) | the scan in each device's hand at the limit reset (8 of 8); exit 0, 3.55 to 3.89 s | the scan in each device's hand at the limit answered 200 (8 of 8), the next each device sent refused, 503; exit 0, 3.60 to 3.86 s |

The unit test `shutdown.test.ts` holds the order with three requests
(answered before the limit, in a worker's hand at the limit, still open):
the workers told to end at the limit and waited for, then the
connections, the database and the exit.

#### Verdict
Adopted. The workers are told to end at the limit and waited for, so the
scan in each one's hand is answered and those still waiting are refused;
only then the connections, the database and the exit.

### Experiment 9: Scanning many cards in a row, and the next photo found while one is identified (2026-12-11)

#### Hypothesis
With the photos worked on in a queue, one identify request at a time per
device, the browser can find and straighten the next photo while the
server identifies the one before, and a session of twenty photos ends
sooner than when each photo waits for the one before to be identified,
with the page's memory bounded either way: one photo decoded at a time, and
for each scan only its cut-out kept.

#### Setup
The built app on scratch data (the real index and models linked; a library
of its own) and the real server, in headless Chromium at the phone's size
(440x956 at 3x, touch), over the LAN address. Twenty 12 MP phone photos
(the performance check's Inferno Titan and Kor Outfitter scenes, in turn)
chosen in one pick, once the detector had loaded; timed from the pick to
"20 photos" (all identified), with the page's JS heap sampled every 200 ms
(DevTools `Performance.getMetrics`), then "Review 20" and "Add 20". Two
builds: the queue as it is (the next photo found while one is identified),
and a variant built from it with one line changed so that a photo is found
only when no identify is on its way and no cut-out waits for one. Runs in
the order pipelined, sequential, sequential, pipelined, pipelined, on a
machine busy with other work (load average 31 to 39).

#### Results
| Build | All 20 identified | First result | Per photo | JS heap before / peak / after GC |
| ----- | ----------------: | -----------: | --------: | -------------------------------- |
| next photo found meanwhile | 14.8 s | 1.4 s | 0.72 s | 4.7 / 7.2 / 5.6 MiB |
| one photo at a time | 26.3 s | 1.3 s | 1.29 s | 4.7 / 11.8 / 5.6 MiB |
| one photo at a time | 34.7 s | 1.1 s | 1.72 s | 4.7 / 7.2 / 5.6 MiB |
| next photo found meanwhile | 21.4 s | 2.7 s | 1.06 s | 4.9 / 11.7 / 5.6 MiB |
| next photo found meanwhile | 25.0 s | 1.7 s | 1.22 s | 4.9 / 11.7 / 5.6 MiB |

The server's log showed the identify requests one after another. Each
cut-out is a JPEG of 98 to 115 kB, held as a Blob outside the JS heap (about
2 MB for twenty). The list of twenty was drawn in 0.1 to 0.25 s, and "Add
20" (all folding into two cards) took 150 to 345 ms from the press to the
frame that shows the list emptied.

#### Verdict
Adopted. Finding the next photo while one is identified ended every run
sooner than the one-at-a-time variant run beside it (14.8 to 25.0 s against
26.3 and 34.7 s, on a busy machine), and the page's memory did not grow with
it: the JS heap came back to 5.6 MiB after twenty scans in both builds. A
device still has one identify request on its way at a time.

### Experiment 10: One model in one worker, and the memory glibc keeps (2026-12-12)

#### Hypothesis
The owner asked why the server runs two scan workers, each with a copy of
the model (Experiment 6). ONNX Runtime's own way is one session that
several threads call: "Multiple threads can invoke the `Run()` method on
the same inference session object" (onnxruntime.ai, High level design, Key
design decisions). onnxruntime-node does not offer that: its `run()` calls
the native session on the calling thread, inside a `setImmediate`
(`onnxruntime-node/dist/backend.js`, lines 120 to 131, version 1.31.1),
so one session's runs are taken one after the other. Two separate reads of
the code of projects that use onnxruntime-node (21 and 25 projects): most
keep one session and take the calls in turn (Transformers.js,
fastembed-js, Joplin, IMG.LY's background removal); servers that must go on
answering put that one session in one worker thread (MiniSearch,
paperless-ai, echogarden's server, ChatLab) or in a child process
(LiveKit's agents, openclaw, massCode); one runs a pool of workers with a
session each (PostHog's image sidecar). Measured beside those reads:
several photos in one run no faster on this CPU, for more memory, and about 1.3 GB of the
process in glibc's malloc arenas: loading a model frees large buffers,
which raises malloc's dynamic mmap threshold, and what is freed under it
stays with the process. glibc's manual (Memory Allocation Tunables,
`glibc.malloc.mmap_threshold`): "If this tunable is not set, the default
value is set to '131072' bytes and the threshold is adjusted dynamically
to suit the allocation patterns of the program." and "If the tunable is
set, the dynamic adjustment is disabled and the value is set as static."
The owner decided: one model in one worker, the scans taken in turn, the
model kept loaded, and the threshold set to its own default.

Expected: every scan answered with the same card and score; a scan alone
no slower; scans arriving together about one scan's time each, in turn;
one model's memory less, and with the threshold fixed what the load frees
given back. The runtime's default number of threads for a pass ("INTRA
Threads Total = Number of physical CPU Cores", "Default: (not specified or
0)": onnxruntime.ai, Thread management) as fast as 8 or 12; and the
session's CPU memory arena off (`enableCpuMemArena: false`, a session
option onnxruntime-node takes: `onnxruntime-common`'s
`inference-session.d.ts`, line 102) less memory at no cost in time.

#### Setup
- Two servers, started in turn, each run alone through the measuring lock
  with processor priority: the server as it stood (two scan workers, 8
  threads each), from its sources as found, with the repository's
  `node_modules`; and the change, with `GLIBC_TUNABLES` as `make start`
  sets it. Each API only on a scratch data directory linked to the real
  index and models, with an empty library.
- Photos: the `m11 146` Scryfall reference (143 KB, one pass) and the same
  turned upside down (two passes). A scan alone: 20 of each, one after
  another; 40 scans in all, then the resident size (`VmRSS`). N scans at
  once (N = 2, 4, 8, 16) of the one-pass photo: one untimed round, then 5
  (3 for 16), the time to the last answer. Every answer compared with the
  photo's answer alone. The start: from the spawn to the "Listening" line.
- The image: built from each tree (`make docker-build` for the change),
  run as `make docker-run` runs it, on scratch data with the index and
  models mounted read-only; `docker stats` at listening, 30 s later, and
  after 40 scans; then health, a photo identified, a card added and read
  back with its photo, and the stop.
- The thread count and the arena on the change: the default, 8 and 12 (a
  scan alone and 8 at once), and the arena on and off (everything above),
  each in turn with the others; then the change with and without
  `GLIBC_TUNABLES` (a scan alone, 8 at once, the memory), in turn.
- Then the thread count and the arena were timed again, in two separate
  series, with the worker's thread moved by hand between cores, or held on one
  core so that its core could not decide a result; and the change as kept
  was started 8 times afresh, on the host and in the image.
- The dev machine (Ryzen 9 5900X, 12 cores, 24 logical CPUs), busy with
  other work as it usually is; load averages are given below.

#### Results

The threads of a pass, on the change without `GLIBC_TUNABLES`, every run
in turn with the others (load average 3 to 17). The median of the runs'
medians, and their range, in ms:

| Threads | Runs | A scan alone, one pass | A scan alone, two passes | 8 at once, the last answer |
|---------|-----:|------------------------|--------------------------|----------------------------|
| The runtime's default (12 here) | 10 | 268 (229 to 305) | 468 (455 to 582) | 2,148 (1,903 to 2,357) |
| 8 (the server as it stood) | 7 | 259 (256 to 263) | 509 (505 to 518) | 2,059 (2,040 to 2,096) |
| 12, set | 8 | 232 (231 to 303) | 455 (440 to 494) | 1,836 (1,810 to 2,150) |

A scan alone with the default came out at one of two speeds, about 230 or
about 300 ms. The runtime pins the threads of its default count, one to
each physical core but the first, which it leaves to the calling thread
(Thread management: "each session will start with the main thread on the
1st core (not affinitized). Then extra threads per additional physical
core are created, and affinitized to that core"). The calling thread here
is the scan worker's, and the system puts it on whatever core it likes.
Read from `/proc` every 2 ms while 20 scans ran: in two slow runs (295 and
296 ms) two of the server's threads were on one physical core in 92% and
67% of the samples of a pass, in a fast run (238 ms) in 10%. With the
worker's thread moved by hand, a scan takes about 230 ms
with it on the first core, left free, and about 302 ms with it on a core a
pinned thread holds; the speed follows the thread as the system moves it,
within a run as well as between runs, and is always the slow one while
the server's own thread is busy. Given a count, the runtime pins no thread
("if customer explicitly set the number of threads like showcased above,
there will be no affinity set to any of the created thread"; and "It is
normally best to not set thread affinity and let the OS handle thread
assignment for perf and power reasons"): with the count set to the 12
physical cores, 4 of 4 and 8 of 8 fresh servers of the two series ran at
the fast speed. (In the runs above, set to 12, 2 of 8 came out at 288 and
303 ms, at a load of 6 and 9, not explained; none of the 16 fresh starts
below did.) The default, 8 and 12 gave every scan the same card with
the same score; 24 threads, tried twice, did not (1.0001627 for 1.0001628),
and were slower.

The change as kept, the count read from `/proc/cpuinfo` (12), started 8
times afresh one after another (load 2 to 9): no thread pinned in any; a
scan alone 223 to 234 ms with one pass and 437 to 452 ms with two, 8 at
once 1,776 to 1,847 ms; every answer the same card with the same score.
Its image, 8 fresh containers one after another: the count read there too
(no thread pinned), a scan alone 225 to 232 ms with one pass and 436 to
444 ms with two, every answer the same as on the host.

The session's CPU memory arena (`enableCpuMemArena: false`). First timed
with the worker's thread free to move, three runs each, the arena's runs
landed on the two speeds above, which decided the comparison: on, 294 to
358 ms a pass alone; off, 243 to 251. Timed again in the two series
with the worker's thread held on one core, the arena off was slower on
every measure, by 2.5 to 3%, the ranges never overlapping:

| CPU memory arena | A scan alone, one pass | 16 at once | Page faults a scan | Memory |
|------------------|-----------------------:|-----------:|-------------------:|--------|
| On (the runtime's default) | 224 to 225 ms | 3.58 s | about 2,300 | |
| Off | 231 ms | 3.67 s | about 41,500 | 0 to 90 MiB less |

The cause, found by one of them: with the arena off and glibc's threshold
fixed at 128 KiB, every buffer over 128 KiB of every pass is a fresh
mapping, given back when it is freed, and faulted in again on the next.

`GLIBC_TUNABLES` alone, on the change with the arena off (as it then
was), in turn (load 5 to 10); medians of three runs each:

| `GLIBC_TUNABLES` | Start | One pass | Two passes | 8 at once | Resident: listening / after 40 scans / at the end / peak (MiB) |
|------------------|------:|---------:|-----------:|----------:|-----------------------------------------------------------------|
| Not set | 1,030 ms (1,026 to 1,052) | 244 | 471 | 2,034 | 1,339 / 1,379 / 1,408 / 1,442 |
| `glibc.malloc.mmap_threshold=131072` | 1,118 ms (1,110 to 1,122) | 238 | 469 | 2,118 | 1,051 / 1,084 / 1,114 / 1,178 |

Every answer was the same in both. The setting gives back about 290 MiB
of the one-worker server and costs about 90 ms of its start. In two more
starts of each, read from `/proc` at "Listening": 456,000 and 460,000
minor page faults with the setting against 387,000 and 406,000 without,
and 840 to 870 ms of system time against 750 to 780; what the load frees
is given back and the next buffer is faulted in again.

The server as it stood and the change as kept, in turn, in one sitting
(load 8 to 11); medians of three runs each, with their range:

| Measure | As it stood: two workers, 8 threads each | One worker, as `make start` starts it |
|---------|------------------------------------------|---------------------------------------|
| A scan alone, one pass | 259 ms (256 to 262) | 228 ms (228 to 230) |
| A scan alone, two passes | 500 ms (499 to 504) | 442 ms (434 to 444) |
| 2 at once, the last answer | 400 ms (398 to 401) | 444 ms (442 to 449) |
| 4 at once | 781 ms (779 to 781) | 905 ms (897 to 919) |
| 8 at once | 1,535 ms (1,528 to 1,561) | 1,802 ms (1,791 to 1,820) |
| 16 at once | 2,982 ms (2,870 to 3,088) | 3,643 ms (3,607 to 3,644) |
| Start, spawn to listening (10 starts each) | 1,077 ms (1,047 to 1,095) | 1,098 ms (1,081 to 1,111) |
| Resident at listening | 1,973 MiB (1,955 to 1,975) | 1,032 MiB (1,029 to 1,032) |
| Resident after 40 scans | 2,106 MiB (2,088 to 2,117) | 1,123 MiB (1,121 to 1,177) |
| Resident at the end; peak | 2,053; 2,153 MiB | 1,091; 1,210 MiB |
| Stop on SIGTERM | exit 0, 183 to 185 ms | exit 0, 100 to 103 ms |

Every answer, alone and at once, was the same card with the same score in
both. A stop with 12 scans sent at once (route
`2a.process.stop.sigterm-long-queue`, three tries): all 12 answered, one
after another about 0.24 s apart, the last in the worker's hand at the 3 s
limit, and exit 0 3.10 to 3.14 s after the signal.

The image, each run in turn, in the same sitting (load 4 to 9); `docker
stats`, two runs each:

| Image | Start, `docker run` to listening | At listening | Idle, 30 s on | After 40 scans | `docker stop` |
|-------|---------------------------------:|-------------:|--------------:|---------------:|---------------|
| As it stood | 1.35 and 1.37 s | 1.85 and 1.86 GiB | 1.72 and 1.74 GiB | 1.89 and 1.91 GiB | 0.40 and 0.41 s, exit 0 |
| The change (`make docker-build`) | 1.37 s | 948 and 970 MiB | 843 and 846 MiB | 939 and 942 MiB | 0.33 and 0.35 s, exit 0 |

In both, health answered, the page was served, the photo was identified
(Inferno Titan, m11 146, 1.0001628, CONFIDENT), a card was added and read
back with its photo, byte for byte. The image of the change runs
`GLIBC_TUNABLES` from its environment: its glibc (2.41) lists
`glibc.malloc.mmap_threshold: 0x20000` (`ld-linux-x86-64.so.2
--list-tunables`), the image as it stood `0x0`, the dynamic default.

#### Verdict

Adopted (decision 36). One model in one worker answers every scan as two
did, the same card with the same score, and a scan alone sooner (228
against 259 ms, one pass). Scans arriving together are answered one after
another: two at once, as the owner's two devices may send them, are both
answered in 444 ms against 400, and 16 in 3.6 s against 3.0. The process
holds about half the memory: 1,123 against 2,106 MiB after 40 scans, and
the image 939 to 942 MiB against 1.89 to 1.91 GiB in `docker stats`. Of
that, the glibc setting is about 290 MiB (measured alone above); the rest
is the second worker and its model. The start is about 20 ms longer (1.10
against 1.08 s), the setting's page faults.

Threads: one per physical core, the runtime's own default count, but
given, so that the runtime pins no thread and a pass does not run slow
when the system puts the worker's thread on a pinned core. 8 was slower.
The count is not typed in: `embedder.ts` counts the distinct pairs of
`physical id` and `core id` in `/proc/cpuinfo` (Node counts only logical
CPUs), 12 here and in the image; where it names no core, the option is
left out and the runtime's default holds. The first verdict, the default,
was taken on runs whose speed was the core the worker's thread happened
to be on.

The CPU memory arena: left on, the runtime's default. The first verdict,
off, rested on runs that the two speeds decided; held on one core, off is
2.5 to 3% slower for 0 to 90 MiB, so by the rule set for it (no slower
beyond the noise) it is not taken.

### Experiment 11: A photo prepared off the page's thread (2026-12-12)

Superseded in part by Experiment 12 (2026-12-13): the detector, the
reading of pixels and the straightening moved to the server, and the
page's worker described here, then called the scan worker, gave way to
the shrink worker, which only decodes, shrinks and encodes the photo. What
still holds of it: a photo's work on the page runs in a worker, never on
the page's thread, and `2b.cards.scans.answers` states it. What follows
describes the build of 2026-12-12.

#### Hypothesis

The owner tried scanning many cards in a row (Experiment 9) and found the
whole interface frozen while photos were worked on. Two measurements, made
apart, showed why. Each photo's preparation ran on the page's own
thread as one task that never gave the thread back: the shrink of the
decoded photo, the detector's run (onnxruntime-web's wasm, one synchronous
call, 75 to 85% of the task), the reading of pixels and the straightening.
The queue ran one photo's task after another, so for most of a batch no
frame was drawn and no press was answered. The same task was in the
single-photo scanner before, hidden behind its waiting screen, and opening
the scanner cost one more, the detector loading. With the photo's whole
preparation in a module worker of the app's own, and the detector loaded
there, no long task of the scan is left on the page, a press made while
photos are worked on is answered as on a page at rest, the time to a
result does not change, and every cut-out, and so every identification,
is the same.

#### Setup

- Two builds of the interface: the tree as it was (the photo prepared on
  the page's thread) and the change. Each built by Vite, served by the
  real server on scratch data (the real index and models linked), and
  opened in headless Chromium 158 at the phone's size (440x956 at 3x,
  touch) over the LAN address, plain http, as a phone opens it.
- A measuring script: fifteen photos chosen at once (the
  integration photos in turn, among them one with no card and the binder
  page; the 12 MP phone photos; the 48 MP ones), with the processor
  unslowed and slowed four and six times by DevTools' throttling
  (`Emulation.setCPUThrottlingRate`, what the Performance panel's 4x and
  6x send). Presses go through the DevTools session 0.7 s apart, whatever
  the page is doing: in one run "Take a photo" once and then the foil
  switch, in a second "Review" once and then drags of the list. The page
  reports Long Tasks, its frames (`requestAnimationFrame`), Event Timing
  (an interaction's longest entry), the first scroll after a drag and the
  app's marks; the identify requests' bodies are hashed (SHA-256) with
  their answers.
- DevTools' throttling slows the page's thread, not a dedicated worker's
  (a probe showed it first; here, the change's times to a result at 4x
  and 6x, which do not grow). After the change the slowed rows show a slow
  phone's page while the worker runs at the desktop's speed, so their
  times to a result are not a slow phone's.
- Each run alone through the machine's measuring lock, with processor
  priority; the load average was 23 to 32 from other work.

#### Results

Each cell is before -> after (one figure where both are the same). The
longest task is the page's longest Long Task in the first-view run / in
the list run. "No frame" is the share of the batch spent in gaps of more
than 100 ms between two frames. A press is its Event Timing duration, from
the touch to the next frame painted: "Take a photo" once, the foil switch
(median / longest of the batch's presses), "Review" once. For the drags
of the list (median / longest): the wait from a drag's first touch until
the page handled it, and until the list's first scroll event (counted only
for the drags made before the list reached its end). The results are
timed from the pick by the app's own marks.

| Photos | Slowed | Longest task, ms | No frame | Take a photo, ms | Foil switch, ms | Review, ms | Drag handled, ms | List scrolled, ms | First result, ms | Last result, ms |
| ------ | -----: | ---------------: | -------: | ---------------: | --------------: | ---------: | ---------------: | ----------------: | ---------------: | --------------: |
| none (at rest) | 1x | 291 -> 0 | 5% -> 0% | - | 32 / 32 -> 24 / 32 | - | - | - | - | - |
| none (at rest) | 4x | 0 | 0% | - | 32 / 40 | - | - | - | - | - |
| none (at rest) | 6x | 0 | 0% | - | 32 / 48 -> 40 / 40 | - | - | - | - | - |
| scenes | 1x | 420 / 401 -> 0 / 0 | 76% -> 0% | 80 -> 32 | 312 / 616 -> 32 / 40 | 72 -> 40 | 240 / 571 -> 9 / 19 | 267 / 608 -> 51 / 51 | 802 -> 818 | 6,436 -> 6,400 |
| scenes | 4x | 1,570 / 1,600 -> 0 / 0 | 88% -> 0% | 872 -> 40 | 680 / 1,576 -> 32 / 40 | 840 -> 48 | 787 / 2,332 -> 23 / 42 | 1,207 / 1,907 -> 70 / 70 | 3,186 -> 867 | 23,804 -> 6,332 |
| scenes | 6x | 2,299 / 2,305 -> 0 / 0 | 90% -> 0% | 1,664 -> 64 | 1,232 / 4,232 -> 40 / 72 | 1,440 -> 88 | 869 / 2,156 -> 22 / 28 | 775 / 1,476 -> 62 / 62 | 4,925 -> 700 | 35,729 -> 6,340 |
| 12 MP | 1x | 545 / 546 -> 0 / 0 | 75% -> 0% | 448 -> 32 | 272 / 488 -> 32 / 40 | 496 -> 88 | 152 / 365 -> 14 / 29 | 140 / 308 -> 68 / 68 | 1,182 -> 990 | 9,315 -> 8,940 |
| 12 MP | 4x | 1,906 / 1,916 -> 0 / 0 | 89% -> 0% | 1,216 -> 64 | 776 / 1,840 -> 32 / 40 | 1,352 -> 64 | 817 / 1,904 -> 18 / 28 | 457 / 1,158 -> 59 / 59 | 3,967 -> 1,098 | 30,514 -> 9,309 |
| 12 MP | 6x | 2,955 / 2,946 -> 0 / 56 | 90% -> 0% | 2,104 -> 40 | 1,304 / 2,832 -> 40 / 80 | 2,264 -> 96 | 1,230 / 2,677 -> 23 / 71 | 2,497 / 4,600 -> 71 / 71 | 6,111 -> 990 | 46,614 -> 9,254 |
| 48 MP | 1x | 529 / 576 -> 0 / 0 | 57% -> 0% | 32 -> 40 | 176 / 304 -> 32 / 40 | 56 -> 48 | 105 / 503 -> 6 / 26 | 29 / 63 -> 58 / 58 | 1,440 -> 1,103 | 11,122 -> 11,339 |
| 48 MP | 4x | 2,038 / 1,955 -> 0 / 0 | 83% -> 0% | 1,296 -> 56 | 808 / 1,880 -> 32 / 56 | 1,480 -> 96 | 832 / 1,967 -> 17 / 25 | 734 / 1,433 -> 57 / 57 | 4,355 -> 1,214 | 33,485 -> 11,900 |
| 48 MP | 6x | 3,018 / 3,258 -> 0 / 73 | 85% -> 0% | 2,448 -> 56 | 1,136 / 2,832 -> 48 / 72 | 2,160 -> 96 | 1,209 / 3,278 -> 18 / 49 | 1,109 / 2,508 -> 113 / 113 | 6,436 -> 1,034 | 49,719 -> 10,912 |

After the change the only long tasks, at 6x and in the list runs (56 ms;
73 and 59 ms), are the press on "Review" drawing the list: their long
animation frame names the click (`DIV#root.onclick`, Solid's delegated
handler). Before, the longest frame of every batch was the photo's task,
which the browser could only name "Promise.resolve" at a place in the
bundle. Unslowed, where the photo is prepared at the same speed in both,
the times to the first and to the last result are the same within the
runs' spread (after against before: first 818 against 802 ms, 990
against 1,182, 1,103 against 1,440; last 6.4 against 6.4 s, 8.9 against
9.3, 11.3 against 11.1).

- **The cut-outs and the identifications.** In every one of the nine
  batches of the first-view runs, each identify request carried the same
  bytes before and after the change, in the same order (120 requests in
  all, of 7 distinct cut-outs), and each got the same card and confidence;
  the photos without a card or with more than one gave no request in
  either. The 7 cut-outs, sent once more to a server of their own: Inferno
  Titan (m11 146) at 0.9823, 0.9816 and 0.9811, Kor Outfitter (zen 21) at
  0.9857, 0.9805 and 0.9793, Azusa's Many Journeys (neo 172) at 0.9825,
  every one CONFIDENT; the same bytes give the same scores.
- **Opening the scanner.** Before, opening it cost the page one task of
  291 ms, the detector's session made on the page's thread; after, none.
- **The build.** The page's own script went from 269.0 to 189.2 kB (91.7
  to 64.1 kB gzipped): onnxruntime-web and the detector left it for the
  worker's file, 80.5 kB. The runtime's loader and wasm are the same files.
- **What a person sees.** A whole session on each tree's development
  build (Vite's dev server in front of the real server, the phone's size,
  the LAN address) went through the same states and words: the HEIC
  notice, photos by "Take a photo" and "Choose photos", one without a
  card, the binder page, an identify refused and tried again, a review
  and Add, "Add N", a scan discarded while it was worked on, a close and
  a reopen, and the model refused ("The card detector did not load:
  Failed to fetch"). With the worker's own script refused, the notice is
  "The card detector did not load: The scanner did not start", which
  only the change can say. Neither session logged a warning or an error
  of the app or of SolidJS, only the browser's own line for a request the
  session refused. The change adds, in development only, one
  more pair of Vite's own debug lines per page ("[vite] connecting..."
  and "[vite] connected."): Vite rewrites onnxruntime-web's dynamic import
  of its loader with a helper from its client, and in a module worker
  that client is a copy of its own (`dist/node/chunks/node.js` of the
  installed Vite, lines 27930 to 27951; only a classic worker gets the
  helper inlined). The built app has no such client.
- **The service worker.** At 127.0.0.1, where it registers, the worker's
  requests (its script, the runtime's loader, the wasm and the model) are
  answered by the service worker; after a reload the wasm and the model
  come from its cache without the network, and the worker's script and
  the loader from its cache, refreshed in the background, as the page's
  own scripts are.
- **Memory.** The renderer's resident memory at its peak in a batch (the
  worker is a thread of the renderer) is about the same: unslowed, 639 MiB
  before and 673 after with the scenes, 873 and 849 with 12 MP photos,
  1,225 and 1,187 with 48 MP ones (one page through all the runs of a
  build, so each row holds what the runs before it left).

The performance check's new item (`scanner-press`, its manual
`app/integ/perf/README.md`) states the same in the check's own setting, a
library of 3,500 cards behind the scanner: the foil switch tapped 50
times (Event Timing, ms), each run of the check's session alone through
the lock, its server, library and browser made afresh for each build.

| Setting | Before: p50 / p90 / p99 | After: p50 / p90 / p99 |
| ------- | ----------------------- | ---------------------- |
| nothing worked on | 24 / 32 / 64 | 24 / 32 / 48 |
| while 12 MP photos are worked on | 336 / 520 / 560 | 48 / 64 / 120 |

Before, 43 of the 50 presses made while photos were worked on took 104 ms
or more (Event Timing's default threshold for an entry it reports); after,
one did. After, a press while photos are worked on takes twice what it
takes at rest at the median (the page meanwhile draws each result coming
in, and the worker shares the processor), a seventh of what it took
before.

The integration test `2b.cards.scans.answers`
(`app/integ/web/scans-answers.spec.ts`, at all five viewports) states
what a person needs in the browser's own measure, with nothing typed in:
three photos chosen at once, and from just before they are chosen in the
open scanner until every photo has its result the browser reports no long
task of the page's thread (the Long Tasks API: "any uninterrupted period
where the main UI thread is busy for 50ms or longer", MDN). Its title said
"from the scanner's opening" until 2026-12-13, which it never watched (it
starts watching once the scanner is open). Run against an earlier build
of the worker, which was not kept, the same test failed three
times in five when the harness ran its five tests side by side on a
loaded machine (long tasks of 163 to 176 ms). Here the file was run whole by the harness,
five tests at once on a machine already loaded by other work (load
average 45 to 60), five times on each tree in turn: on the tree as it was
every test of every run failed (25 of 25; long tasks of 52 to 2,182 ms),
on the change every test of every run passed (25 of 25). Its form was
first tried with probes run the same way, which also pressed the foil
switch through the DevTools session and recorded each long animation
frame (five whole runs on each tree, at load averages of 50 to 63):
before, every one of the 25 tests saw the photos hold the page (0.4 to
2.1 s a photo) and presses wait up to 2.2 s; after, in 25 tests with a
photo scanned first and 15 without (three runs of the cold form), no long
task and no long animation frame, presses at most 128 ms. Why the earlier
build failed was not established (no copy of it was made); this build
never failed it.

The ways tried and not taken, from the runs that looked for the cause (the same
script, 12 MP batches, longest task on the page unslowed / at 4x / at 6x;
the tree as it was: 547 / 1,933 / 2,944 ms):

| Way | What it does | Longest task | Why not |
| --- | ------------ | -----------: | ------- |
| onnxruntime-web's own proxy worker (`env.wasm.proxy = true`) | the runtime runs the model in a worker of its own | - | fails in this build as it is ("document is not defined" in its worker) |
| the same, with the runtime in a chunk of its own | only the model's run leaves the page | 156 / 423 / 606 ms | the decoding, the reading of pixels and the straightening stay: the page still blocks for each photo |
| yielding to the page between the steps | the steps as separate tasks | 348 / 1,343 / 1,910 ms | the model's run is one call that cannot be split |
| wasm threads, WebGPU | the model faster | - | neither exists over plain http at a LAN address: the page is not cross-origin isolated (no `SharedArrayBuffer`, even with the COOP and COEP headers sent) and has no `navigator.gpu` |

The two earlier builds of the worker, made before this one and not kept,
set Vite's `worker.format` to `'es'`. Without
it (Vite's default is `'iife'`, its `index.d.ts`: "Output format for
worker bundle @default 'iife'") the worker is built as one file that
runs as the module worker it is started as, and a probe of five photos
gave the same bytes and answers as the `'es'` build, so the setting is
not made.

#### Verdict

Adopted (decision 37). With the photo prepared in the worker nothing of a
photo's work holds the page: no long task is left of it, unslowed or
slowed six times (the only ones, at 6x, are a press on "Review" drawing
the list, 56 to 73 ms), where before each photo held the page for 0.4 to
0.6 s unslowed, 1.6 to 2.0 s at 4x and 2.3 to 3.3 s at 6x, and for 57 to
90% of a batch no frame was drawn. A press while photos are worked on is
answered as on a page at rest on the empty library of the script's runs,
and in twice that at the median beside the performance check's 3,500
cards (48 against 24 ms; 336 before); the time to a result is unchanged
where both builds ran at the same speed (unslowed). Every cut-out is the
same bytes, so every identification is the same, and the page holds no
more memory. Nothing a person sees is otherwise different: the same
states, notices and controls, and one new wording for a worker whose
script does not load. What the slowed rows cannot say is how fast a slow
phone's worker prepares a photo: DevTools' throttling does not reach the
worker.

Superseded in part on 2026-12-13 (Experiment 12, decision 38): the
detector and the straightening left the page's worker for the server, and
with them the worker's file of its own, its model and its runtime; the
notice of a worker whose script does not load went with the detector's.
The photo's decoding and shrinking stay off the page's thread, in the
shrink worker.

### Experiment 12: The server finds the card (2026-12-13)

#### Hypothesis

The owner asked whether the detector should move to the server, so that
the server holds the whole pipeline and can do the work for several
photos at once. Two scratch builds of the move, not kept, were each
measured against the tree as it was, and both came out in its favour;
the owner then chose: the server finds the card (the
detector, the decoding of its output, the straightening, the 488x680 JPEG
cut-out) and identifies it as before; the page decodes each photo and
shrinks it to 2048 px, as it did, off its thread, in a small worker with
no model, and uploads that. Both scratch builds put the detector in a worker
thread of its own beside the scan worker: onnxruntime-node runs a
session's `run()` on the thread that calls it, so in the scan worker
finds and identifies would take turns (fifteen photos 2.5 to 4.6 s
slower, measured on a scratch build), and on the server's own thread every request would
wait. Expected: the same states and words in the scanner; the page
answering as in Experiment 11; a scan no slower over the LAN, and a
page's first scan much sooner, with no model and wasm to download; the
same identifications; and no outside connection.

The scratch builds left four points open, settled here: what holds the 140 to
250 MB the server kept after a batch of finds; the detector's thread
count, chosen as 2 in one scratch build and 4 in the other on a machine busy with
other work; whether identification is the same on the route as built
(the page's shrunk JPEG found on the server, against the cut-out the
browser made before); and how the page's worker reaches the browser, since
the worker of Experiment 11, a file of its own with a new name at each
build fetched when the scanner first opened, left a page unable to scan
after a new build until a second reload.

#### Setup

- Two trees: the tree as it was when the work began (the browser finds
  the card), exported from git into a scratch folder with the
  repository's `node_modules` linked, and the change. Each built by Vite
  and served by its own server, started as `make start` starts it
  (`GLIBC_TUNABLES` set), on scratch data (the real index and models
  linked; an empty library of its own).
- The dev machine (Ryzen 9 5900X, 12 cores, 24 logical CPUs): load
  average 0.7 when the work began, nothing running but this work and a
  video encoder taking about a fifth of one core throughout, except where
  a build in the IDE the machine's owner keeps open took up to five cores
  for a while (named below where it fell in a run). Every run that
  measures a time alone through the measuring lock, with processor
  priority.
- Photos: the 5 integration photos; the performance check's phone photos
  (12 MP, 12 MP turned over, 48 MP, a second card at 12 MP); 120 Scryfall
  references, each alone in a scene at a random tilt (seeded); the owner's
  136 real 12 MP phone photos (`training/_data/real_source`, HEIC made
  JPEG at quality 90 with their orientation applied) with their ground
  truth; and a 48 MP photo made by enlarging one of them.
- The shrunk photos: every photo shrunk in Chromium by the calls the page
  makes (`createImageBitmap` with the photo's orientation, a resize with
  `resizeQuality: 'high'` to 2048 px, an `OffscreenCanvas`,
  `convertToBlob` as `image/jpeg`) at qualities 0.8, 0.85, 0.9, 0.95 and
  1. The built page's find requests for 18 photos of every set were the
  same bytes as these files at 0.9.

#### Results

**What the server keeps after a batch of finds.** A scratch copy of the
change with a route that asks each thread for its own figures (after a
garbage collection, or with libvips' cache dropped, when asked), and
glibc's own count (`malloc_stats`, and `malloc_trim(0)`, called through
`gdb`); each server fresh, measured 90 s after "Listening" (at rest: the
first runs, measured 4 s after it, still held the start's own garbage,
about 100 MiB), then after 40 finds of real 12 MP photos shrunk at 0.9 and
40 identifies of their cut-outs, then 90 s later with nothing asked; the
tree as it was given the same 40 identifies. Resident size, MiB:

| Server | At rest | After 40 finds | After the identifies too | 90 s later | After a GC in every thread | And libvips' cache dropped | And `malloc_trim(0)` |
| ------ | ------: | -------------: | -----------------------: | ---------: | -------------------------: | -------------------------: | -------------------: |
| The tree as it was (identifies only) | 929 | - | 1,067 | 1,066 | - | - | - |
| The change, the detector's memory arena on | 966 | 1,114 | 1,171 | 1,170 | 1,144 | 1,140 | 1,113 |
| The change, the detector's memory arena off | 964 | 1,054 | 1,081 | 1,080 | 1,064 | 1,059 | 1,037 |

What holds it, by those figures:

- The detector session's CPU memory arena, about 90 MiB after a batch:
  onnxruntime keeps the largest a run of the detector needed, for the
  next (1,170 against 1,080 MiB, the arena the only difference; glibc
  counts 139 MiB fewer allocated with it off). It is the session option
  `enableCpuMemArena` (`onnxruntime-common`'s `inference-session.d.ts`).
- Buffers waiting to be collected, the photo's decoded pixels (9 MiB at
  2048x1536), the detector's input (4.7 MiB), the cut-outs and the
  requests' bodies: right after 40 finds, 38 to 69 MiB of external memory
  in the find worker's isolate and up to 56 MiB in the server's own.
  V8 collects them by itself within a minute at rest: in the first runs,
  1,275 MiB after 40 finds came down to 1,081 within 60 s (the start's
  own garbage, about 100 MiB, among it), the find worker's external
  memory from 69 to 5 MiB and the server's from 56 to 7. This, with the
  start's garbage, is what the scratch builds' figures, read right after
  a batch and against a server just started, held besides the arena.
- Memory glibc keeps free in its heaps, which `malloc_trim(0)` gives back:
  22 to 27 MiB. libvips' operation cache: 4 MiB.
- The scan worker's own: the tree as it was keeps 137 MiB more after 40
  identifies than at rest (929 to 1,066); the change does not alter it.

So the detector's session runs with its arena off (`enableCpuMemArena:
false`, `find.ts`). In the sitting below, with one thread per core, a find
alone took 99 and 99 ms with it off against 96 and 95 with it on, fifteen
photos from one device 6.32 and 6.04 s against 6.10 and 6.09, and the
server held 1,074 and 1,112 MiB at the end against 1,217 and 1,221. With
it off, the change holds 35 MiB more than the tree as it was at rest (964
against 929) and 14 MiB more 90 s after a batch of 40 (1,080 against
1,066). Experiment 10 kept the encoder's arena on, where turning it off
cost 2.5 to 3% of every pass for 0 to 90 MiB; here it is the whole of what
the find worker keeps, and its 3 ms a find are no part of what a person
waits for: the batch is not the slower.

**The detector's threads.** One sitting through the lock, each
arrangement a fresh server (the scratch copy, the count given by a
variable read nowhere else), in turn and then again in the reverse order;
the encoder's threads as built (12). For each: a find alone (real 12 MP
photos shrunk at 0.9, 3 untimed then 20, the median), an identify alone
(their cut-outs, most of them two passes, the median), fifteen photos from
one device through the page's two lanes (the identifies' own median
beside), and fifteen from each of two devices at once, with
`GET /api/health` every 25 ms meanwhile. First pass / second:

| Detector threads | A find alone, ms | An identify alone, ms | Identify in the batch, ms | One device, 15 photos, s | Two devices, 15 each, s | `/api/health` longest, ms | Resident at the end, MiB |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| the runtime's default | 93 / 97 | 439 / 446 | 455 / 454 | 6.29 / 6.28 | 12.66 / 12.53 | 5 / 9 | 1,177 / 1,187 |
| 12, one per physical core | 96 / 95 | 443 / 449 | 452 / 442 | 6.10 / 6.09 | 12.91 / 12.54 | 23 / 5 | 1,217 / 1,221 |
| 6 | 92 / 91 | 520 / 450 | 591 / 454 | 8.07 / 6.23 | 16.83 / 12.67 | 6 / 11 | 1,192 / 1,205 |
| 4 | 110 / 92 | 553 / 451 | 579 / 471 | 7.41 / 6.52 | 13.99 / 12.68 | 4 / 14 | 1,203 / 1,183 |
| 2 | 106 / 103 | 471 / 452 | 534 / 537 | 7.07 / 7.22 | 14.64 / 12.80 | 8 / 6 | 1,175 / 1,198 |
| 1 | 128 / 127 | 444 / 451 | 457 / 442 | 6.36 / 6.24 | 12.78 / 12.55 | 8 / 4 | 1,258 / 1,244 |
| 12, arena off | 99 / 99 | 446 / 446 | 457 / 439 | 6.32 / 6.04 | 12.56 / 12.39 | 7 / 6 | 1,112 / 1,074 |
| the runtime's default, arena off | 103 / 102 | 444 / 437 | 443 / 443 | 6.13 / 6.04 | 12.30 / 12.53 | 22 / 6 | 1,119 / 1,103 |

The first pass of 6 and 4 threads (and of 2, in part) ran while a build
of the IDE the machine's owner keeps open, not this work, took up to five
cores (load average 14, against 9 to 11 for the rest): their second pass
is the one to read. A find hardly depends on the count from two threads
up, 91 to 103 ms, and takes 127 with one. Fifteen photos take 6.0 to 6.5 s from one device and 12.3 to 12.9 s
from two, whatever the count, except with 2 threads: 7.1 and 7.2 s in
both passes, the identifies beside the finds slower (534 and 537 ms
against about 450). A sitting of its own afterwards, to see whether the
runtime's threads waiting for work by spinning (the session's
`session.intra_op.allow_spinning`, on by default) were the cause, did not
bring it back: 2 threads took 6.38 and 6.24 s spinning, as by default,
and 6.07 and 6.18 s not, against 6.42 and 6.40 s, and 6.09 and 6.25 s,
for 12; the identifies in the batch 440 to 462 ms in all eight runs. Its
cause is not established, and nothing is changed for it; spinning stays
as the runtime has it. The server's own thread answered within 23 ms
throughout. So the fewer threads the scratch builds chose, 2 or 4, are no faster
here, where nothing else holds the processor. The count is set as the
encoder's is: one per physical core read from `/proc/cpuinfo`
(`coreThreads`, 12 here), given, so that the runtime pins none of its
threads (Experiment 10); as fast as the runtime's default (a find 95 and
96 against 93 and 97 ms; fifteen photos 6.10 and 6.09 against 6.29 and
6.28 s), and one rule for both sessions.

**The comparison: the cut-outs and the identifications.** Every photo
cut out both ways: in Chromium by the page's worker of the tree as it was
(its built file, served by that tree's server), and by the changed
server's `POST /api/find` from the photo shrunk at each quality; both
cut-outs identified by the changed server's `POST /api/identify` (the
identification is the same code in both trees).

| Quality of the shrunk photo | Sent: median of the real photos / largest of all, KiB | Found the same | Same card (of 264 cut out both ways) | Same confidence | References: same card (of 120) | Right card: before -> after (of 263 with a truth) |
| ---: | ---: | ---: | ---: | ---: | ---: | --- |
| 0.8 | 528 / 631 | 266 of 266 | 250 | 264 | 115 | 194 -> 189 |
| 0.85 | 619 / 740 | 266 | 252 | 264 | 116 | 194 -> 194 |
| 0.9 | 774 / 922 | 266 | 257 | 264 | 120 | 194 -> 198 |
| 0.95 | 1,093 / 1,292 | 266 | 257 | 264 | 120 | 194 -> 194 |
| 1 | 2,517 / 2,895 | 266 | 255 | 264 | 120 | 194 -> 194 |

At 0.9, every photo has as many cards found as before (none, one or
several), and every identification has the same confidence. The same
card in 257 of 264: all 3 integration scenes, all 5 phone photos and all
120 references; 129 of the 136 real photos. Of the 7 that change, 4
become the photo's own printing where they were not (klr 9, pneo 271s,
zen 229, prm 82816), 2 change from one wrong printing to another, and 1
loses its own printing (mkc 265 for a 2x2 reprint of the same art, 0.9054
against 0.9063); the count of right cards also gains a reference whose
printing, the same both ways, the index lists under two numbers (ana 36).
The score of the same card moves by a median of -0.0019, at most 0.018.
0.9 is the lowest quality at which every reference is the same card as
before; the real photos change by about as many at every quality (7 to 9
of 136, mostly the same ones), so it is not the JPEG that changes them
(below); 0.95 and 1 change no more and send 1.4 and 3.3 times the bytes.
A photo of pure noise at the
largest size the shrink leaves (2048x2048) is 3.3 MiB at 0.9, so the
12 MiB limit on an upload stays as it is.

How the cut-outs differ: against the browser's, the server's differ by a
median of 4.5 levels of 255 a pixel on the references (PSNR 29.8 dB) and
16.0 on the real photos (18.3 dB), at every quality alike, so not by the
JPEG. The cause is the drawing of the photo into the detector's 640
square: sharp's default kernel (lanczos3, as built) averages a wide
window of the photo into each pixel, where the browser's canvas
(`drawImage` at its default smoothing) comes out as a 2x2 bilinear sample
does, so on the busy real photos the detector's box lands a few pixels
apart. Shown
by drawing the square on the server the other ways, the real photos (136)
and the references (120), against the browser's cut-outs:

| Drawing of the square | Real: mean difference, PSNR | Real: same card, right card (today 79) | References: mean difference, PSNR | References: same card, right card (today 108) |
| --- | --- | --- | --- | --- |
| sharp lanczos3 (as built) | 16.0, 18.3 dB | 129, 82 | 4.5, 29.8 dB | 120, 109 |
| sharp cubic | 16.7, 18.0 dB | 125, 79 | 4.4, 29.7 dB | 119, 109 |
| sharp linear | 18.6, 17.2 dB | 126, 82 | 5.6, 27.5 dB | 119, 109 |
| sharp nearest | 12.0, 20.8 dB | 130, 79 | 4.2, 30.8 dB | 118, 108 |
| a 2x2 sample of each pixel, as the canvas draws it | 5.0, 28.6 dB | 130, 78 | 2.8, 34.9 dB | 118, 106 |

Sampled as the canvas samples, the cut-outs come within 5 levels of the
browser's; the identifications are not the better for it (78 and 106
right against 82 and 109), so sharp's default stays. Every confidence was
the same in every row.

**How the page's worker reaches the browser.** Vite's guide ("Web
Workers") offers the worker as a file of its own (`new Worker(new
URL(...))` or `?worker`) or inlined into the page's script
(`?worker&inline`); the installed Vite 8.4.2 builds an inlined worker as a
string of the page's script and starts it from a `blob:` URL made of it
(`dist/node/chunks/node.js`, lines 27500 to 27535). A worker started when
the app loads would still be a file of its own, which a page left open
across a new build, or one the service worker answers from an older
build, asks for by its old name once it has to start it again. Inlined,
the worker comes with the page's script, whichever build that is. The
reproduction of the fault, run on both trees: a page open on one build, the
server restarted on a second build in which one string of the code the
worker runs is changed (an error message of the photo's preparation), then
the scanner opened for the first time and a photo chosen:

| Setting | The tree as it was | The change |
| ------- | ------------------ | ---------- |
| At the LAN address (no service worker), the page left open across the new build | "The card detector did not load: The scanner did not start"; the photo "Scan failed", and Try again too; three requests for the old worker file, each a 404; scans again only once the page is reloaded | Inferno Titan; the worker started from a `blob:` URL; nothing asked of the server but the find and the identify |
| At 127.0.0.1 (the service worker), the page reloaded after the new build, the old page served from its cache | The same failure: the old worker file a 404 through the service worker; scans again only at a second reload | Inferno Titan, as above |
| At 127.0.0.1, a photo scanned on the old build first | Inferno Titan (the old worker file was in the service worker's cache) | Inferno Titan |

The update to this build, from the build before it, is the one time a
page is still left unable to scan: a page of the build before, left open
or reloaded once, asks for the browser's detector and runtime, which this
build no longer serves or keeps, and one more reload settles it (PWA,
above).

A worker whose script is refused (only possible in development, where
Vite serves the worker as a module of its own) makes that photo's scan
fail ("Scan failed", "The scanner did not start"), and Try again works
once the script is let through, without a reload.

**A scan from end to end.** One sitting through the lock, both trees in
turn at each rate, the order turned round from one rate to the next: the
built app at the phone's size (headless Chromium, 440x956, touch, no
service worker) at the LAN address, served by its own tree's server,
started as `make start` starts it on scratch data and left 60 s at rest
first; DevTools' network throttling, up and down alike, at 300, 100 and
30 Mbit/s (2 ms latency) and none. The owner's real 12 MP photos (HEIC
made JPEG at quality 90) and the 48 MP one. Times are the app's own
marks, `scan:chosen` to `scan:shown`. For each: the first scan of a
fresh page (nothing cached, the scanner just opened); on a warm page, one
12 MP photo three times (the median) and the 48 MP photo twice; fifteen
12 MP photos chosen at once while the foil switch is tapped every 0.7 s
through the DevTools session (the page's long tasks; each tap's longest
event by Event Timing, 8 ms where none reached its 16 ms threshold); the
server's resident memory at rest, its peak every 100 ms during the
fifteen, and 60 s after.

| Link | Tree | First scan of a fresh page, s | One 12 MP photo, s (median of 3) | The 48 MP photo, s (two runs) | Fifteen 12 MP photos: first / last result, s | Long tasks of the page | Taps during the fifteen: median / longest, ms (taps) | Server, MiB: at rest / peak / 60 s after |
| --- | --- | ---: | ---: | ---: | ---: | ---: | --- | --- |
| none | as it was | 1.28 | 0.84 | 1.01, 0.99 | 0.91 / 7.31 | 0 | 32 / 48 (10) | 932 / 1,077 / 1,029 |
| none | the change | 0.80 | 0.73 | 0.88, 0.84 | 0.81 / 6.93 | 0 | 32 / 80 (10) | 961 / 1,192 / 1,065 |
| 300 Mbit/s | as it was | 1.98 | 1.00 | 1.13, 1.09 | 0.91 / 7.31 | 0 | 32 / 48 (10) | 932 / 1,083 / 1,027 |
| 300 Mbit/s | the change | 0.80 | 0.76 | 0.89, 0.86 | 0.89 / 7.06 | 0 | 32 / 48 (10) | 964 / 1,198 / 1,062 |
| 100 Mbit/s | as it was | 3.63 | 1.06 | 1.54, 1.17 | 1.11 / 8.66 | 0 | 32 / 64 (12) | 929 / 1,079 / 1,026 |
| 100 Mbit/s | the change | 0.87 | 0.79 | 0.99, 0.93 | 0.85 / 7.58 | 0 | 32 / 96 (11) | 963 / 1,187 / 1,063 |
| 30 Mbit/s | as it was | 7.90 | 0.84 | 0.99, 0.96 | 1.01 / 7.33 | 0 | 32 / 32 (10) | 929 / 1,078 / 1,026 |
| 30 Mbit/s | the change | 1.02 | 0.96 | 1.16, 1.11 | 1.08 / 8.78 | 0 | 32 / 48 (12) | 964 / 1,196 / 1,065 |

Every run's fifteen rows were fifteen results, none failed. The run of the
tree as it was at 100 Mbit/s fell while the IDE of the machine's owner
started (load average 1.9 to 4.3). The first run, of the tree as it was
unthrottled, began at 10.5, as the sitting before it ended, and ended at
1.9; the rest ran between 1.2 and 2.5.

- **The first scan of a page** no longer waits for the detector and the
  runtime's wasm (10.0 and 14.8 MB): 0.80 to 1.02 s at every rate, against
  1.28 s unthrottled and 7.90 s at 30 Mbit/s.
- **A photo on a warm page**, split into its stages by the app's marks and
  Resource Timing (a sitting of its own: the same three photos on four
  pages a tree, unthrottled and at 300 Mbit/s in turn). The page's own
  work before the first request went from 332 to 362 ms (the detector's
  run in the page's worker) to 120 to 125 ms (the shrink); the find
  request takes 111 to 122 ms unthrottled and 136 to 139 at 300 Mbit/s
  (94 to 119 of it the server's); the identify is the same call as before.
  So by its stages a single photo comes about 0.1 s sooner on a fast link
  (0.11 to 0.27 s in the sitting), and 0.12 s later at 30 Mbit/s, where
  the shrunk photo's upload (about 770 KiB) takes about 0.2 s. The tree as
  it was took longer to identify in some runs (the server's part 475 to
  596 ms for a photo that took 451 to 456 on the change), which is why
  its one-photo times do not follow the rate. Its server alone identifies
  as fast (456 against 461 ms, the same cut-out, the two servers asked in
  turn); the browser's threads were near idle during an identify in both
  trees (16 to 43 ms on a processor in all, read from `/proc` every 5 ms);
  an identify while one other thread is busy throughout takes a quarter
  longer (567 against 461 ms), and one after a pause no longer (452
  against 444). What was busy in those runs was not established.
- **Fifteen photos** come 0.38 s sooner unthrottled and 0.25 s sooner at
  300 Mbit/s (1.08 s at 100, where the tree as it was ran beside the IDE's
  start), and 1.45 s later at 30 Mbit/s, where the link carries each
  photo at about 770 KiB rather than its cut-out of about 110 KiB.
- **The page answers** as before: no long task in any run, the taps
  answered in 32 ms at the median, the longest 48 to 96 ms (32 to 64
  before).
- **The server** holds 29 to 35 MiB more at rest, 108 to 118 more at the
  peak of fifteen photos, and 35 to 39 more 60 s after.

**The container.** Each tree's image built by `make docker-build`, run as
`make docker-run` runs it but on scratch data (the real index and models
mounted read-only into an empty data folder), one after the other through
the lock: `docker stats` 60 s after it listens; one scan (the change: the
find of the shrunk m11 146 photo, 200 `image/jpeg`, then the identify of
its cut-out, Inferno Titan m11 146 at 0.9820, CONFIDENT; the tree as it
was, whose page finds the card, the identify of a cut-out), the card added
(201) and its photo read back byte for byte; 40 scans of real 12 MP photos
one after another; `docker stats` at once and 60 s later; `docker stop`.

| Image | Size | At rest | After 40 scans | 60 s later | `docker stop` |
| --- | ---: | ---: | ---: | ---: | ---: |
| The tree as it was | 267 MB | 842 MiB | 1,021 MiB | 970 MiB | 0.40 s |
| The change | 252 MB | 872 MiB | 1,116 MiB | 969 MiB | 0.34 s |

The image is 15 MB smaller: the built interface no longer holds the
runtime's wasm. The container holds 30 MiB more at rest, 95 MiB more right
after the batch, and the same 60 s later.

**No outside connection.** The server as `make start` starts it, with an
empty scratch `HOME`, traced with `strace -f` (connect, sendto, sendmsg,
and the threads started) through a find, an identify, an add, 20 s with
nothing asked, and SIGTERM: 54 threads followed, the find worker's and the
scan worker's among them; no `connect` at all, no lookup, nothing written
under `HOME`. The same with the switch taken out of a scratch copy's code,
as a check that the trace sees it: two lookups through the system's
resolver, a connection to 4.150.223.104 port 443, and the runtime's
device id under `HOME/.cache/Microsoft/DeveloperTools/.onnxruntime`.

**What a person sees.** The development build through a whole session on
each tree (Vite's dev server in front of the real server, the phone's
size, the LAN address): the same states and words (the HEIC notice, photos
by "Take a photo" and "Choose photos", one without a card, the binder
page, an identify refused and tried again, a review and Add, "Add N", a
scan discarded while worked on, a close and a reopen); a find refused,
then Try again once let through; no warning or error of the app or of
SolidJS, only the browser's own line for each request the session
refused. The change logs one pair of Vite's debug lines a page ("[vite]
connecting..." and "[vite] connected."), where the tree as it was logged
two (its worker loaded a copy of Vite's client, Experiment 11). With the
built app, a file that is not a photo fails as before ("Scan failed", "The
source image could not be decoded."), and a server stopped and started
again on its port fails the find and then, at Try again, finds and
identifies the card without a reload. "The card detector did not load"
has no cause left and is gone.

#### Verdict

Adopted (decision 38): the server finds the card, and the page only
shrinks the photo.

- A page's first scan no longer waits for the detector and the runtime:
  0.80 to 1.02 s at every rate, against 1.28 s unthrottled and 7.90 s at
  30 Mbit/s. A photo on a warm page comes about 0.1 s sooner on a fast
  link and 0.12 s later at 30 Mbit/s; fifteen come 0.25 to 0.38 s sooner
  from 300 Mbit/s up and 1.45 s later at 30 Mbit/s, where the link carries
  the shrunk photo (about 770 KiB) rather than the cut-out (about 110
  KiB). The page answers as before: no long task, taps answered in 32 ms
  at the median.
- Every photo has as many cards found as before and every identification
  the same confidence; the same card for every integration, phone and
  reference photo (128) and for 129 of the 136 real ones, 198 right
  against 194 of the 263 with a truth. The cut-outs differ from the
  browser's by the drawing of the detector's square (sharp's lanczos3
  against the canvas's bilinear sample), not by the JPEG; drawn as the
  canvas draws it they come within 5 levels and are identified no better,
  so sharp's default stays. The photo is sent at quality 0.9, the lowest
  at which every reference is the same card.
- What the server kept after a batch of finds was the detector's CPU
  memory arena (about 90 MiB; now off), buffers V8 collects within a
  minute, and glibc's free heap. It now holds about 35 MiB more than
  before at rest, 14 to 39 MiB more a minute after a batch, and 108 to
  118 MiB more at the peak of fifteen photos; the container 30 MiB more at
  rest and the same 60 s after 40 scans.
- The detector has one thread per physical core, given, as the encoder
  has; fewer were no faster here.
- From this build on, a new build no longer leaves a page unable to scan:
  the shrink worker is part of the page's script. The update to this build
  itself does, once, until one more reload.
- With both models loaded the server opens no connection outside the
  machine. The image is 252 MB, 15 MB smaller.

Not established: how long a real phone takes to shrink a 12 or 48 MP
photo (every run used the desktop's Chromium, and DevTools' processor
throttling does not reach a worker, Experiment 11); what slowed the identifies of
the tree as it was in some end-to-end runs; and why 2 detector threads
made a batch slower in the threads sitting and not in the one after it.

### Experiment 13: A limit on the container's CPUs, and the threads (2026-12-13)

#### Hypothesis

The Compose file was given limits: 4 CPUs and 2 GiB. The server starts one
thread per physical core for each model, read from `/proc/cpuinfo`, and in
a container that file still lists the machine's cores (12 here). Expected:
twelve threads a model inside a share of 4 CPUs use the share up early in
each period and are stopped by the kernel for the rest of it, so a scan
takes much longer than 4 CPUs need make it; with as many threads as the
limit, less so.

#### Setup

- The image on scratch data (the real index and models mounted
  read-only), each arrangement started twice, in turn, in one sitting on
  the dev machine at rest: without limits; with the Compose file's limits,
  started by Compose itself; and, before any change to the server, with
  the same limits and a `/proc/cpuinfo` of four cores mounted in its
  place, so that the server started four threads a model.
- Twelve real 12 MP phone photos, shrunk to 2048 px as the page sends
  them: each found (`POST /api/find`) and its cut-out identified
  (`POST /api/identify`), eight one at a time, then all twelve as the
  page's queue sends them (one find and one identify on their way at a
  time), twice.
- The kernel's own count of the container's stops: `nr_throttled` and
  `throttled_usec` in its control group's `cpu.stat`.
- Then the same after the change, the image rebuilt.

#### Results

Before the change (two starts of each; times are medians of a start):

| Arrangement | Find | Identify | One photo | Twelve photos | Periods the kernel stopped it in | Time stopped, all threads |
|-------------|------|----------|-----------|---------------|----------------------------------|---------------------------|
| No limit | 102 / 101 ms | 442 / 454 ms | 557 / 554 ms | 5.1 to 5.6 s | none | none |
| 4 CPUs, twelve threads a model | 143 / 149 ms | 1,254 / 1,228 ms | 1,397 / 1,373 ms | 15.5 to 16.0 s | 441 of 465, 431 of 457 | 382 s, 377 s |
| 4 CPUs, four threads a model | 101 / 104 ms | 663 / 660 ms | 768 / 770 ms | 7.8 to 8.3 s | 81 of 244, 64 of 252 | 8.5 s, 8.6 s |

After the change, the server reading the limit itself:

| Arrangement | Find | Identify | One photo | Twelve photos | Periods the kernel stopped it in | Threads of the process |
|-------------|------|----------|-----------|---------------|----------------------------------|------------------------|
| No limit | 104 / 103 ms | 459 / 450 ms | 561 / 553 ms | 5.0 to 5.2 s | none | 39 |
| The Compose file's limits | 105 / 106 ms | 661 / 663 ms | 759 / 769 ms | 7.8 to 8.0 s | 72 of 245, 78 of 246 | 23, 22 |

Compose applies the limits as written: the container reports 4 CPUs and
2 GiB for memory and for memory with swap. Its memory stayed between 0.94
and 1.18 GiB in every arrangement.

#### Verdict

Adopted (decision 39). With a thread per core of the machine inside a
share of 4 CPUs the kernel stopped the container in about 95% of its periods and
a scan took two and a half times as long as without a limit; with as many
threads as the limit, 1.4 times. The server now takes the limit from the
`cpu.max` of its own control group and starts no more threads than its
whole CPUs; without a limit, and outside a container, nothing changes.
onnxruntime's documentation says its default is the machine's physical
cores and does not speak of containers; Node's
`os.availableParallelism()` follows a pinning to processors, not a share
of time, so neither gives the count.

## Validation

1. **Functional**: scan a card from the phone camera -> correct match in the library.
2. **Multi-card**: binder page -> every card reviewed through the batch flow. (Superseded in Phase 6, decision 30: one photo is one card, and a photo in which more than one card is found is not taken; the scanner says "More than one card found. Scan one card per photo." and nothing is sent or stored.)
3. **Edit flow**: correct a wrong match via candidates or search.
4. **Cross-device**: iPhone Safari, Android Chrome, desktop Chrome.
5. **PWA**: added to the home screen; at `localhost` or over https, the app shell cached by the service worker, and until Experiment 12 the detector model too (over plain http on the LAN no worker registers, so nothing is cached by one).
6. **Parity**: Node embeddings vs Python-built index (Experiment 1).
7. **Container**: `docker run` with mounted `/data` serves the app and scans.
8. **Fail-fast**: server exits with a clear message if a required file is missing.
9. **Moxfield round trip**: import the real collection export, re-import, export, compare (Experiment 5).
10. **Folding**: on the review library (1,650 rows written before the rule) startup folded 31 rows into 1,619; a scan of an owned printing raised its count with the review reading "It's now ×7"; "Wrong card" moved that one copy to the other printing and left the review open with foil still editable; Discard took the copy back out, leaving every count as before. (This was the scan-first review, since superseded: a scan now stores nothing until Add, the review says how many copies are held and what Add makes it, and Discard has nothing to take back.)

Automated: `make check` runs typecheck, Biome, 225 server tests (store,
FAISS format, the one-row-per-printing library service, identify/add, the
scans worked on one at a time in the order they arrive, the scan worker on
a model and an index made by the test, the find with the detector stood
in for, the find worker on a detector made by the test, a worker's
errors brought back to the server's thread, detector
decoding/orientation, homography, no card cut out of a photo of several,
catalog enrichment, both searches
and the name rule, HTTP routes incl. validation, body limits, static files and traversal, the
request log, the client's requests against the routes, CSV parse/write,
Moxfield import, image preprocessing, the count of cores, configuration) and 80 web tests
(the photo's downscale, the scanner's queue, UUID fallback, library filters/sort/URL
state, the library store, the API client, theme, notices, the sheet's fit, owned-printing lookup), and
compares their coverage with the baseline. The defects these tests found, and what was done about each,
are recorded in [Phase 6](phase6-validator.md). `make parity` runs
Experiment 1.

## Checklist

### First cut (React + TanStack Start, Rust axum) -- superseded
- [~] TanStack Start + React + Nitro frontend -- Superseded: meta-framework, SSR, router, and Radix removed; one-screen app did not use them
- [~] Rust `shared` + `server` workspace (axum, sqlx, ort, arrow) -- Superseded: ML pipeline duplicated in a second language and drifting; replaced by `server/`
- [~] In-container 2-week Scryfall refresh (cron_update) -- Superseded: skipped placeholder filtering and wrote a non-FAISS file; rebuilds now happen in the Python pipeline only
- [~] `web/public/ort` vendored wasm -- Superseded: Vite emits the runtime's own wasm/loader
- [~] OpenCV.js loader -- Removed: pure-TS homography is the only rectifier
- [~] Base64 JSON scan upload -- Superseded: raw image body

### Frontend
- [x] SolidJS SPA with Vite + Tailwind v4 (`web/`), native dialogs, URL search/sort state
- [x] Library grid with photo/art toggle, count/foil badges, image fallback
- [x] Card detail: optimistic count, foil toggle, change printing via search, delete with confirm
- [~] "Unidentified" badge on the grid and the detail, "Identify this card", "Add as unidentified" on a scan that matches nothing, and the "Needs identifying" filter -- Removed in Phase 6: every card has a printing (decision 26 below)
- [~] Scanner live viewfinder with detection overlay -- Removed: the phone's picker offers the camera, and getUserMedia needs https
- [~] Scanner: single "Choose a photo" action (picker offers camera on phones, drag-and-drop on desktop), preview, foil toggle, single and batch flows -- Superseded: one photo is one card (Phase 6, decision 30)
- [x] Scan review for CONFIDENT / AMBIGUOUS / NO_MATCH with candidates-first correction; a corrected printing returns to the review (foil can still be set); nothing is stored until Add
- [~] Every scan created a row + photo up front, edited in place by the review -- Superseded: identify first, add on confirmation (no row to roll back, closing the sheet adds nothing)
- [~] Per-copy edits (`copies` on PUT/DELETE) so a folded scan could still be corrected -- Removed with the above: the review edits a draft, not a row
- [~] Separate "already in your library" screen driven by the server's scan-time flag -- Superseded: it missed foil flips, corrections, ambiguous matches and imported cards
- [~] Client-side duplicate detection with an "Add to ×N+1" button and a merge row in the card detail -- Superseded the same day: the data layer now folds duplicates itself, so there is nothing to merge by hand
- [x] Detector decoding for end-to-end YOLO26 output; portrait normalisation fixes CCW-tilt corner order
- [x] Export CSV link, error toasts, dark mode
- [x] PWA manifest + service worker (v2 buckets)
- [x] Unit tests for decoding/NMS/orientation and homography (8 tests then, 15 after Phase 6)
- [x] Design pass: token system, card-frame motif, segmented sort (replaces native select), single count, one upload action, consistent sheet header/footer (Experiment 4 screenshots)
- [x] Headless-Chromium review tooling (`app/scripts/screenshot.mjs`, `make_test_scenes.py`); full upload-to-review flow verified in the browser
- [x] Plain-http (LAN) support: UUID fallback, persistent failure notice, photo preview, 2048 px downscale, HEIC handled via the accept list -- verified by loading the app through the LAN address in headless Chromium (insecure context)
- [x] Bottom sheets on phones, fit-content modals on desktop, toasts in the top layer; picker-cancel no longer closes the sheet (verified by dispatching the input's `cancel` event)
- [x] Swipe down to close on phone sheets (native `<dialog>` kept; ~60 lines of touch handling, no component library) -- verified in headless Chromium with synthetic `TouchEvent`s: slow 40 px drag springs back, drag from a scrolled list scrolls instead, 220 px drag closes, desktop layout ignores the gesture
- [x] The page behind an open sheet no longer scrolls: root `overflow: hidden` via `:has()` plus a touch guard that only lets moves through to a scrollable region inside the sheet -- verified by computed style and synthetic touch events (real swipes came with Phase 6, Experiment 1)
- [x] Sheets follow the visual viewport so the on-screen keyboard no longer pushes them off-screen (`lib/sheet-fit.ts`, unit-tested; wiring verified with a shrunken viewport in headless Chromium)
- [x] Search by set code + collector number in the "wrong card" / identify flows, language independent
- [x] One set + number rule for the library search and the card search (`shared/set-number.ts`) -- verified on the real index (`m11-146`, `m11 14` and `sld 681Φ` answered in 11 to 43 ms) and in headless Chromium at 430x932 and 1280x900 in both themes
- [x] Library filters (colour, mana value, rarity, type, printing, copies, set, artist) in a sheet with live result count, active-filter chips, a search over names and sets inside the filter scope, six sorts in a sort sheet; `lib/filters.ts` covered by 11 unit tests; screenshots reviewed on phone and desktop, dark and light
- [x] Card detail shows set name, type line, rarity, mana value and artist from the catalog
- [x] Settings sheet: Moxfield CSV / full CSV downloads, Moxfield import with count mode and a result summary; photo-less cards show art or an empty frame (Experiment 5 screenshots on phone and desktop)
- [x] Appearance setting (System / Light / Dark) persisted and applied before first paint; verified in headless Chromium with the OS emulated the opposite way and across a reload
- [x] Copies change by one: plus and minus send `count_change`, never the total, and show the count the server answers; the delete question names the photo only for a card that has one (Phase 6, decisions 12 and 20) -- verified by unit tests and in headless Chromium at the phone, the tablet and 1080p in both themes, with another device changing the count through the API
- [~] Closing the scanner abandons the photo it is working on; a card whose Add was pressed is still added (Phase 6, decision 13) -- Superseded on 2026-12-11 by scanning many cards in a row: closing only hides the scanner, the scans stay (an Add pressed still completes). Verified then in headless Chromium at the phone, the tablet and 1080p: closed during detection or identification, for one card or a binder page, nothing waits on reopening and no identify request follows the close
- [x] Notices drawn above an open sheet, a tap on one only dismissing it (Phase 6, decision 17) -- verified in headless Chromium at all five viewports of Phase 6, by the colour drawn at the notice and the element found at its centre
- [x] The import report worded for the mode it ran in, the notice counting the rows that went in, the mode and the report gone once Settings closes (Phase 6, decisions 18, 20 and 26) -- verified in headless Chromium at the phone, the tablet and 1080p
- [x] The toolbar count blank while an empty library loads; "No printings found" only once a search has come back empty (Phase 6, decision 20) -- verified in headless Chromium at the phone, the tablet and 1080p, with the requests held back
- [x] Centred sheets follow the visual viewport too, and the focused search field is brought back into sight when the keyboard comes up; a pinch-zoom on a wider screen leaves the sheet where it was (Phase 6, decision 19) -- `lib/sheet-fit.ts` unit-tested; verified in headless Chromium with the keyboard simulated at the tablet, the tablet on its side, the phone, 1080p, 2K and 4K, and with a real pinch sent through the DevTools session
- [x] The library loaded again when the app comes back into view, kept in a store by card id, so that a card that did not change keeps its tile and an open card detail keeps what it shows; a change that fails put back (from a copy taken before it until the move to SolidJS 2; since, the detail's guess, an optimistic value, goes when the change's action settles) (Phase 6, decision 24) -- the reload rule unit-tested (`lib/library.ts`); verified in headless Chromium at the phone, the tablet and 1080p in both themes, with a real return by window focus and a simulated `visibilitychange`
- [x] Library search by the shared name rule (`shared/fuzzy.ts`), only the fewest typos shown, a set name read by its words, a two-faced card found by either face (Phase 6, decisions 14 and 28) -- unit-tested; seen in headless Chromium at the phone, the tablet and 1080p in both themes, by the name rule and by a two-faced card's back face, a typo of it, its front face and both faces
- [x] A reload opens the page at its top: `history.scrollRestoration` set to `manual` in `index.tsx` before the first render (Phase 6, decision 21) -- verified in headless Chromium: without the line the reloaded page came back at the old scroll position in 19 of 80 runs at 2K and 4K, with it in none of 80; sorting with the page scrolled, the view kept in the address and a return to the tab unchanged at all five viewports
- [x] One photo is one card (Phase 6, decision 30; still so, but since 2026-12-11 "More than one card found" is that scan's state in the list, not a notice, and the single "Choose a photo" became two buttons): the scanner keeps its single "Choose a photo" action (picker offers camera on phones, drag-and-drop on desktop), preview and foil toggle, and its pick step reads "One card per photo"; a photo in which more than one card is found is not taken ("More than one card found. Scan one card per photo.", kept until dismissed, the scanner back at its pick step; nothing of the photo cut out, sent or stored); the review of a page (`BatchReview`, "Card 1 of 3", Skip, Try again, the end summary, "Scan more") removed -- verified by a unit test (`lib/scan-pipeline.ts`: nothing of a photo of several cards is cut out), by the integration test `2b.cards.scanner.choose.several`, which passed at all five viewports and failed at the phone under each of four breaks (the page's first card reviewed; its cards sent to be identified and the answers dropped; the notice gone by itself after three seconds; the notice faded to opacity 0 and left in the page, which the scanner's other notice tests now fail under too), and in headless Chromium against the real server at 430x932 and 1280x900 in both themes: the notice under the photo, no identify request in the server's log, nothing stored, and a photo of one card chosen next reviewed and added
- [~] A dropped photo is taken only when "Choose a photo" could be pressed (Phase 6, decision 31): while a photo is worked on, the drop zone is not highlighted and answers a drag that it does not take it, so no drop arrives and nothing is sent, shown or noted -- Superseded on 2026-12-11 by scanning many cards in a row: a drop is always taken and joins the queue. Verified then by the integration tests `2b.cards.scanner.drag.over`, `2b.cards.scanner.drop` and `2b.cards.scanner.drop.while-working`, which drive a real drag of the file through the DevTools session and passed at 1080p, 2K and 4K; at 1080p, `drop.while-working` failed under the app as it was before the decision, under the zone taking the drag while a photo is worked on (the drop's own check kept), and under a notice shown for such a drag, the other two passing each time; with the dragover's condition turned round, `drag.over` and `drop` failed (no drop taken at the pick step) and `drop.while-working` too (the zone taking the drag mid-work); and in headless Chromium at 1280x900 against the real server, with real drops of a file sent through the DevTools session: at the pick step the zone is highlighted and the photo taken; while a photo is worked on the zone is not highlighted, and the photo shown, the address and the one identify request stay as they were until the first photo's review; on a review, which has no drop zone, a drop changes nothing
- [x] A change or a delete of a card that is gone (Phase 6, decision 29): the server's 404, told by `ApiError.status` (`isNotFound`, `lib/api.ts`) and never by its words, gives the ordinary notice "<name> was already removed." with the card's own name, takes the card off the screen at once (`library.remove`: the tile goes, the toolbar's count follows, the detail closes) and asks for the library to be loaded again the quiet way a return loads it (`reload`, `lib/library.ts`); every other failure is as it was -- in the last round, verified by the integration test `2b.library.return.gone-during-load` (One fewer copy answered 404 while a return's load is held: the notice, the tile gone, the detail closed and "3 cards" before the load is let through and after), which passed at all five viewports and failed at the phone and 1080p under the app as it was before the round (no removal); by `2b.cards.detail.count-plus.fail.real-404`, added beside the minus route, which alone failed at the phone and 1080p with the rule left out for One more copy; by the five routes' shared test now also asserting the notice drawn in the theme's ink colour and not the error colour (all ten tests at the phone and 1080p failed with the notice made an error notice) and the toolbar reading "1 card" (those ten and `gone-during-load` failed with the count left as it was); `detail-b-gone` and `library-return-race` passed whole, 50 tests; `detail-b-refused` and `library-return-detail` passed at the phone and 1080p; and in the real app at 1920x1080 with 1,700 cards over a 20 Mbit/s link (a throttling proxy and a script), one click that focuses the window and presses One fewer copy left the detail open in 5 of 5 runs before the round and closed it in 10 of 10 after, the 404 read before the return's load every time. In the first round, verified by a unit test (a 404 with or without the server's error is "not found"; a 500 or a 400 whose words say "not found", and a request nothing answered, are not); by the integration tests `2b.cards.detail.count.fail.real-404`, `foil.fail.real-404`, `printing.fail.real-404` and `delete.fail.real-404`, which passed at all five viewports and each failed at 1080p under the server's message shown in place of the name, under it shown beside the name, and under no load of the library, with the printing test alone failing under the name of the printing picked, while the four `fail.500` tests failed under the rule applied to every failure; and in headless Chromium against the real server at 430x932 and 1280x900 in both themes, the card deleted by a request of another device and each of the five actions (one copy more, one fewer, the foil switch, another printing picked, delete) tried from its detail still open: the 404, the one notice by the card's name, one load of the library, the tile gone, "1 card" in the toolbar and the detail closed; a 500 still showed "Internal server error" and kept the card and its detail
- [x] User Timing marks for the performance check (Phase 6, decision 37): eleven one-line marks and the end marks' helper `lib/marks.ts`, which sets a mark after the frame that shows the result -- verified by the check reading every flow's measure, by a slowdown put into a scan and the card search's debounce taken out showing in their measures, by Chromium's traces (no end mark before the frame that paints the result), by a unit test (`web/test/marks.test.ts`), and by the integration tests of the marked flows (764 pass)
- [x] Frontend cleanup, nothing seen or done differently: what nothing used removed (image kinds left from the removed viewfinder, the detector's unread box fields and options, styles Tailwind's preflight already sets, unused props, types, exports, guards and a build setting); `capitalize`, the list-facet type, the dark palette and `Dialog`'s fit written once; the review's confidence derived, not kept; casts replaced by types -- verified with `make check` (286 tests), `make integ` on everything (2,257 tests), `make ui` (22 screens against the references) and the eleven timing marks in place
- [~] A photo prepared off the page's thread (decision 37, Experiment 11), after the owner found the interface frozen while photos were worked on: the photo's whole preparation (decoding and shrinking, the detector's input and run, the straightening, the JPEG) in a module worker of the app's own (`lib/scan-worker.ts`, the page's side `lib/scan-client.ts`), the detector loaded there, the canvases `OffscreenCanvas`es; the page keeps the queue and the interface; no change to the server, the service worker or Vite's settings -- Superseded in part on 2026-12-13 by the server finding the card (decision 38, the line below): the page's worker only shrinks the photo, and the detector and the straightening are the server's. Verified then by Experiment 11 (the measuring script on both builds at the phone's size over the LAN address, unslowed and slowed four and six times: no long task of a photo's work left on the page, presses answered as at rest, the times to a result unchanged, the 120 cut-outs the same bytes with the same answers); by the performance check's new item `scanner-press`, run on both through the check's own session (while 12 MP photos are worked on, the foil switch p50 336 ms before and 48 after, 24 at rest); by the new integration test `2b.cards.scans.answers` (no long task while three photos are worked on), which failed at every viewport in each of five whole runs of its file on the tree as it was and passed at every viewport in each of five on the change, five tests at once on a machine at load 45 to 60; by the development build through a whole session on both trees (the same states and notices; no warning or error; Vite's own debug lines once more per page in development, from the worker); at 127.0.0.1 the worker's script, the runtime's loader and wasm and the model served by the service worker after a reload; by pictures of a batch in progress at 430x932 and 1920x1080 in both themes; `make check` (294 tests, the coverage baseline moved up where the change left fewer lines uncovered); `make integ` on everything (layer 2a 240 tests, layer 2b 2,110, all passed, the new test among them; the tests that hold or refuse the detector's model by routing its request, and `2b.sw.scanner-models`, pass with the worker making that request); the route check; and `make ui` (14 screens match; the 9 that scanning many cards in a row altered differ, the same 9 by the same pixels on the tree as it was, two of them with no reference, which the run was kept from saving)
- [x] The server finds the card (decision 38, Experiment 12): the page decodes and shrinks each photo to 2048 px and encodes it as a JPEG at quality 0.9 in the shrink worker (`lib/shrink-worker.ts`, built into the page's script with `?worker&inline`, no model), uploads it to `POST /api/find` and keeps the cut-out that comes back (`lib/scan-client.ts`, `api.find`); onnxruntime-web, `yolo.ts`, the page's worker file, the detector's notice and the service worker's model bucket removed; the queue, the states, the notices and Try again as before -- verified by Experiment 12 (the page's long tasks, presses and times to a result against the tree as it was at four link rates; the comparison of the cut-outs and identifications over 266 photos; the reproduction of a page left unable to scan by a new build, before and after, at the LAN address and at 127.0.0.1); by `2b.cards.scans.answers`, which still fails at every viewport on a variant whose page holds its thread 100 ms a photo (long tasks of 103 to 107 ms) and passes on the change; by the development build through a whole session on both trees; by pictures of a batch in progress, the list and the notices at 440x956 and 1920x1080 in both themes; `make check` (305 tests, 225 server and 80 web; the coverage baseline accepted for the server's four new files, none with a line uncovered, and for `shrinkPhoto`'s 11 lines, which run only in a browser and are reached by layer 2b; the browser's `yolo.ts` and `rectify.ts`, with 126 lines uncovered, are gone); `make integ` on everything (layer 2a 239 tests, layer 2b 2,110, all passed; a first whole run failed 71 tests of five files whose record of the requests that could store something counted the find, which stores nothing as the identify stores nothing, and they passed once it was left out with the identify); after a review, `2a.cards.find.meanwhile` dropped, `2a.cards.identify.meanwhile` given a file of 10 MiB (it failed in 3 of 3 runs on a copy whose server identifies on its own thread, where with the page's script it had passed), and the three files changed then (`cards-identify-meanwhile.test.ts`, `scanner-choose.spec.ts`, `scanner-identify-fail.spec.ts`) each passed in 3 of 3 runs; the route check (1,221 routes, 2,348 tests naming 708); `make ui` (14 screens match; the 9 of the scanner that scanning many cards in a row altered differ, two of them with no reference, which the run was kept from saving); `make parity` (mean cosine 0.99948, 98 of 100 first, as before); the server refusing to start on a detector it cannot load, or on the encoder in its place; the image (252 MB) through a scan on scratch data; a trace of the server with both models (no outside connection)
- [x] Scanning many cards in a row (decision 35): "Take a photo" and "Choose photos", a drop always taken, every photo queued in order (`lib/scan-queue.ts`), one identify request at a time per device with the next photo found meanwhile, the count line, the strip of the scans (every scan, scrolling sideways, the newest in view), "Review N", the list (a row a scan, each state in words, Try again, Discard, "Discard all" asked once, "Scan more", "Add N" with its progress, its stop at a failure and its one notice), the review views opened from a row with "Back to the list", the person's choice and an Add on its way kept with the scan, a close that only hides the scanner, and the count on the scan button; two timing marks added (`scan-add-all:pressed`, `scan-add-all:shown`) -- verified by the queue's unit tests (`web/test/scan-queue.test.ts`, 10: the order, one find and one identify at a time, a discard of a scan in work, Try again, what "Add N" takes, an Add on its way not sent twice) and `make check` (294 tests); by `make integ` on everything (layer 2a 240 passed, layer 2b 2,095 passed) with the scanner's and the review's tests restated, one helper (`scanToReview`) in place of the copies of "a photo, then its review", and 18 new routes (photos in a row, several in one pick and in one drop, every state of a row, Review while identifying, a correction kept, "Add N" and its fold and its failure, Try again, Discard of one and of all, close and reopen, the count on the scan button, two devices, foil per photo, an Add kept through a close and a reopen, Back held while adding); the route check; `make ui` (the 7 screens this change alters differ, the 14 others match); in headless Chromium against the real server on scratch data, built and in development, at 440x956 and 1920x1080 in both themes, a whole session: photos in a row, one without a card, a best guess corrected, "Add N", a close and a reopen (Experiment 9 for a session of twenty)


### Server
- [x] Hono app with all routes, JSON errors, body limits, card-id validation, cache headers
- [x] `node:sqlite` store with partial update and the fold primitive
- [x] All SQL in `server/src/sql/*.sql` with named parameters, loaded once at startup; the partial update made static with per-column flags so nothing is built from strings; the import's fold logic moved into two upsert statements (add / set)
- [~] One row per printing + foil enforced in `library.ts` with a fold on every boot -- Superseded the next day: the rule belongs to the database
- [x] One row per printing + foil enforced by a partial unique index; adds are a single upsert; a colliding edit folds in-transaction; databases from before the rule are folded once and then indexed; survivor takes the newest added date and the photo if it had none
- [x] `POST /api/identify` + `POST /api/cards` (photo body) replace the single scan endpoint
- [~] `POST /api/merge` -- Removed: nothing left to merge by hand
- [x] Real FAISS `IndexFlatIP` header parsing + top-k search
- [x] hyparquet metadata loader (both column conventions)
- [x] sharp + onnxruntime-node embedder; parity verified (Experiment 1)
- [x] Rotation retry (Experiment 2)
- [~] Concurrency gate: at most `SCAN_CONCURRENCY` passes at once, 2 by default -- Superseded: the setting is removed (Phase 6, decision 33)
- [~] One scan at a time, in the order they arrive (Phase 6, decision 33) -- Superseded by Phase 6, decision 38 (the line below)
- [~] A scan does not hold the server (Phase 6, decision 38): two scan workers do a scan's work off the server's thread; a stop waits for them at its limit, then closes the connections, the database and the process -- verified by Experiments 6 to 8 and tests -- Superseded in part on 2026-12-12: one scan worker with one model, not two (the line below); a scan still does not hold the server, and the stop is as it was
- [x] One model in one worker (decision 36, Experiment 10): one scan worker with one session, one thread per physical core read from `/proc/cpuinfo` and given so that the runtime pins none, the scans of every device taken in turn; `GLIBC_TUNABLES=glibc.malloc.mmap_threshold=131072` in `make start`, `make dev` and the image -- verified by Experiment 10 (the server as it stood and the change in turn: every answer the same card and score, alone and up to 16 at once; half the memory; 8 fresh servers and 8 fresh containers at one speed, no thread pinned; the image built by `make docker-build` and run on scratch data: health, the page, a photo identified, a card added and read back with its photo, the stop); by the unit tests of the turn, each failing under a break of it (the scans let in at once; a failed scan holding the next), and of the counting of cores; `make check` (294 tests); `make parity` (mean cosine 0.99948, minimum 0.99764, 98 of 100, as before); integration layer 2a (240 tests) and the 45 files of 2b that scan (633 tests), with 10 routes of the maps restated, and the route check; and `make start`, `make dev` and `make dev-server` on scratch data, each server holding the setting in its environment
- [x] The find on the server (decision 38, Experiment 12): `POST /api/find` (a JPEG or PNG under the 12 MiB limit; the cut-out's JPEG for one card, `FindResponse` `{ found }` for none or several; 400 for bytes that are not an image), the find worker (`find-worker.ts`, started by `startFindWorker` in `find.ts`) with the detector beside the scan worker, its start and stop beside the scan worker's in `index.ts` and `shutdown.ts`, the detector's decoding (`yolo-decode.ts`) and the homography (`rectify.ts`) moved from the interface with their unit tests, `GET /models/*` and `modelsDir` removed, the telemetry switch set before the detector's session too; the detector's session given one thread per physical core (`coreThreads`) and its CPU memory arena off, both by the measurements of Experiment 12 -- verified by unit tests (the find with the detector stood in for: the letterbox, the box taken back into the photo, the cut-out the right way up, none or several not cut out, bytes that are not a photo refused; the find worker on a detector made by the test: nothing of a find on the main thread, photos at once each answered, the close, no telemetry, a detector it cannot load or another model in its place; the route; the client; the stop with both workers); integration routes `2a.cards.find.scenes` and `2a.static.api-only.api`, and `2a.cards.identify.meanwhile` given a file of 10 MiB to download in place of the detector model the server no longer serves (the page's script, about 190 KB, which it downloaded first, was too small for the order to show: the test passed on a server that identifies on its own thread; a find held the thread too briefly for any order to show, so no such test is kept for it); `strace -f` of the server through a find, an identify and an add (no connection out, nothing under `HOME`; with the switch taken out, the runtime's lookups and connection seen); the image built and run on scratch data
- [~] Ranked name search (exact > prefix > word start > substring) -- Superseded in Phase 6: it matched a name's accents and punctuation exactly and listed a printing once per face or number; replaced by the fuzzy name search below
- [x] RFC 4180 CSV export (now with set name, rarity, colours, mana value)
- [x] Fuzzy name search shared with the library search (`shared/fuzzy.ts`), each printing listed once and found by every face (Phase 6, decisions 14 and 15) -- unit-tested; the 95 card-search cases of the search's design pass on the real index; seen in headless Chromium at the phone, the tablet and 1080p in both themes
- [x] `face_names` on every card, from the index like the other attributes (Phase 6, decision 28) -- unit-tested; seen in `/api/library` on the real server
- [x] `update.sql` moves the count by `count_change` and refuses a change that would take it below 1 or above 9999; `foil` refused unless `0`, `1` or left out; the start log and `cards_indexed` count printings, not index rows (Phase 6, decisions 12, 20 and 23) -- unit-tested; checked on the real server: two devices' counts kept, every refused value storing nothing, "Ready: 112771 printings indexed"
- [x] Fail-fast startup; graceful shutdown
- [x] `CardCatalog`: printing attributes joined from the index metadata by `scryfall_id` on every response; `artist` column dropped from SQLite (existing databases mutated in place, no migration layer)
- [x] Moxfield import (`POST /api/import`, one transaction, `set`/`add` modes, language-aware printing lookup, renumbered printings) and export (`?format=moxfield`); `has_photo` from the image store -- verified on the real 1,613-row collection (Experiment 5)
- [~] Unidentified cards: placeholder rows for NO_MATCH scans and for import rows the index does not know -- Removed in Phase 6 (decision 26 below)
- [x] Every card has a printing: `POST /api/cards` refuses a missing `scryfall_id`, `PUT` refuses a cleared one, an import skips rows the index does not know, and two triggers in `schema.sql` refuse such a row in the database, new or old -- verified on the real server, on a copy of the 1,726-card library written before the rule, and in headless Chromium at 430x932 and 1280x900 in both themes
- [x] 225 tests with `node --test` (65 at the end of this phase, the rest added in Phase 6 and since); `check-parity.ts`
- [x] Backend cleanup, nothing the server does changed: the added card's answer built once, code nothing used removed, casts replaced by types, a printing's public fields and the required files listed once -- verified by `make check` (283 tests) and `make integ` on everything (2,257 tests)
- [x] Frontend moved to SolidJS 2 (`solid-js` 2.0.5, `@solidjs/web`, `@solidjs/vite-plugin`, `@lucide/solid`), the framework's own in place of what the app did by hand: `class` arrays, the card search as an async memo with `Loading` and `Errored`, changes as actions with an optimistic value, the library's first load in an async store -- verified by `make check` (282 tests), `make ui`, `make integ` (2,257 tests) and `make perf` against the commit (Phase 6, "the frontend moved to SolidJS 2")
- [x] Hono 5 (`hono` ^5.0.0, `@hono/node-server` ^2.1.11), the framework's own in place of what the server did by hand: refusals are Hono's `HTTPException` (the app's `HttpError` removed), a photo is read with `c.req.bytes()` and the handlers' helpers take Hono's `Context`, the API is one chained group whose four queries `hono/validator` checks, and the interface calls it through Hono's typed client (`hc<AppType>`; `hono` is a dependency of `web` too, and the built script grew from 250,806 to 255,552 bytes, 85,371 to 87,229 gzipped) -- verified by `make check` (282 tests), the same 107, 492 and 44 requests answered alike before and after each step but the first, a wrong path, query key and method in `api.ts` each failing the type check, `make integ` (2,257 tests), `make ui` (22 screens against the references) and the library seen in headless Chromium at 430x932 and 1280x900 in both themes
- [x] Three answers change with Hono 5, all by the framework, none a request the app sends and none serving a file: a method other than GET or HEAD on a served file, `/` or `/index.html` is Hono's plain `404 Not Found`, where it got the file (`serveStatic` serves GET and HEAD only since `@hono/node-server` 2.1.5); a path holding an encoded line feed is routed like any other (Hono 5's router), so `/api/nope%0Afake` is the API's JSON 404 with one log line (the path in it as sent, next line) and a page path gets the shell; a raw backslash in a request path is the adapter's 400 with no body, before the app, where it was read as a slash (2.1.6, GHSA-jpvv-r467-5p4w). `2a.cards.scans.traversal` takes either refusal, and twelve routes on the maps record the new answers, observed on the real server on Hono 4 and Hono 5 at the same code
- [x] No telemetry from onnxruntime-node: the server's code sets `ORT_DISABLE_TELEMETRY=1` on the main thread before any session, in `startScanWorker` (the server and the scan-worker tests) and in `createEmbedder` (a session made on a main thread: `make parity`, the embedder tests); set in a scan worker it does nothing -- verified by a unit test for each place, each failing with its switch taken out (run with no network and no resolver); by `strace -f` of the server as `make start`, `make dev` and the integration harness start it, through an identify, an add and SIGTERM: no `connect`, no lookup, nothing in the scratch `HOME` (with the switch out, the same trace shows the device id written when the sessions are made and lookups of `mobile.events.data.microsoft.com` 9 s later); by `make check` (284 tests), `make parity`, integration layer 2a (240 tests) and the scan files of 2b (119 tests), each leaving its scratch `HOME` without a telemetry folder; and in headless Chromium, the built interface opened, a card scanned and added and Settings opened, at the LAN address and at 127.0.0.1: no request outside the app's origin but the card's art from `cards.scryfall.io`
- [x] The request log prints a path as it was sent, still percent-encoded (`new URL(c.req.url).pathname`, as Hono's own logger prints it), not `c.req.path`, which Hono decodes: once Hono 5 routed a path holding a line feed, one request such as `GET /api/x%0AGET%20/api/library%20200%200.4ms%0AGET%20/api/health` wrote three lines, two of them request lines nobody sent, and a "SIGTERM received" line could be forged the same way. The format `METHOD path status N.Nms` and the query left out are as before, and the 500 line names the path the same way; a `%20`, `%5c` or `%00` in a path now shows as sent -- verified on the real server (each such request one line, the app's own requests logged as before, every answer the same), the same 107, 492 and 44 requests answered alike before and after, `make check` (282 tests), `make integ` (2,257 tests) and the route check; seven routes on the maps corrected from that run

### Packaging
- [x] `app/` as a pnpm workspace (web/ and server/ own their runtime deps; one hoisted node_modules, one lockfile, one tsconfig, Biome), Makefile (`install`, `dev`, `start`, `check`, `parity`, `docker-*`)
- [x] Dockerfile (single process, node:24-slim, GPU providers stripped) + compose; container verified with real data
- [~] Export scripts and the server defaulted to `~/.config/mtg-scanner` -- Superseded: a settings directory is the wrong home for 700 MB of data; everything now defaults to the repository's gitignored `data/`, where the data actually lived
- [x] Data bundle: `make bundle` packs the four provisioned files into one `.tar.gz` (about 540 MB; the encoder weights do not compress) and `make unbundle` restores it into `DATA_DIR`, so a second machine skips the training pipeline; shared as a download, not in git. Since 2026-12-14 the archive names no owner (`--owner=0 --group=0 --numeric-owner`; plain `tar` wrote the packer's user name into every entry), and the detector model in it no longer carries the path of the dataset it was trained on (`strip_dataset_path` in `export_yolo_onnx.py`; the graph and weights unchanged)
- [x] Image export: `make docker-export` builds the image and saves it as `bundle/mtg-scanner-image-<date>.tgz` (`docker save`, gzipped, 85 MB); the archive holds the image just built, tagged `mtg-scanner:local`, and `docker load -i` loads it (2026-12-13)
- [x] Limits in the Compose file (decision 39, Experiment 13): 4 CPUs and 2 GiB with no swap on top; the server's threads follow the CPU limit of its control group (`cpuLimit`, `readCpuMax`, `sessionThreads` in `embedder.ts`, with a unit test), so a scan under the limit takes 0.76 s, not 1.4 s
- [x] Delete the untracked `backend/` directory (Rust axum server, 25 GB `target/`) -- removed
- [x] Node 26 (`engines` `>=26` in `app/` and `app/server/`; 26 is the LTS line since 2026-10-28), with no change to the code. What the release notes of 25 and 26 hold for it: Node no longer ships Corepack (25.0.0), so pnpm 12 comes from pnpm's own installer, a native program that runs the Node on the PATH; `DatabaseSync` keeps its name, since `Database` (26.11.0) is a documentation-only deprecation (DEP0210) that Node 26 before 26.11 does not have; SQLite's defensive mode is on by default (25.5.0, and already in 24.14.0); type stripping is stable (25.2.0, 24.12.0) and `--experimental-transform-types` is gone (26.0.0), which the code, `erasableSyntaxOnly`, never used; `fetch` is Undici 8 (26.0.0); coverage leaves out erased TypeScript lines (26.3.0), which changed no count -- verified on 26.15.0: `pnpm install --frozen-lockfile` (nothing changed), `make check` (284 tests; the coverage table the same as on 24.16.0, line for line), `make integ` (2,257 tests), the route check, `make ui` (22 screens against the references), `make parity` (the same figures as on 24.16.0), and the server as `make start` and `make dev` start it, through an identify, an add and SIGTERM; no warning from Node anywhere, as on 24.16.0
- [x] Container on distroless Node 26 (`gcr.io/distroless/nodejs26-debian13`), 267 MB where `node:24-slim` gave 317: the build stages on `node:26-slim` with pnpm from pnpm's own image, onnxruntime-node's install script (the 285 MB CUDA and TensorRT download) not run (`allowBuilds`), tests and tooling kept out of the build context, `ORT_DISABLE_TELEMETRY=1` in the image as in the code -- verified with the image on scratch data: health, the page, its script, the wasm and the detector model served, a photo identified (Inferno Titan, m11 146), a card added and read back with its photo, uid 1000, `docker stop` in 0.6 s; a trace of the container's process through start and a scan shows no outgoing connection (Container, above, for the other bases tried)

## Conclusion

The Phase 5 deliverable is one Node process that serves a SolidJS PWA,
finds cards in one worker thread of its own and identifies them in
another (identification since Phase 6, decision 38, with two workers
until Experiment 10; finding since Experiment 12),
packaged as a 252 MB container with a single
mounted data directory. The browser takes and shrinks the photos; the
server finds, straightens, embeds, searches, and persists. (Until
Experiment 12 the browser detected and rectified.)

Decisions (numbered from the first cut; 18+ are the finalisation):
1-17. As in the first cut: image toggle persisted locally; entries not
grouped; no pagination; scan always inserts and the client resolves
duplicates; lean record without stored URLs; placeholder rows for NO_MATCH;
client-generated ids with DB-before-image ordering; foil chosen by the
user; search debounce 300 ms / min 2 chars; front face only; no manual add;
unidentified badge; fail-fast startup; single container; one exposed port.
18. **Backend language**: TypeScript on Node, not Rust. The ML pipeline is
    Python; a second implementation of preprocessing, index format, and
    Scryfall filtering had already diverged. Node is the runtime the
    frontend needs anyway.
19. **No meta-framework**: plain Vite SPA + Hono server instead of TanStack
    Start or SolidStart. SSR, file routing, and server functions had no
    use in a one-screen app and put a bundler between the server and its
    native modules.
20. **SolidJS over React**: same JSX, smaller runtime, no hooks rules; the
    ecosystem gap that pushed the project to React was Radix, which native
    `<dialog>` replaced.
21. **Hono over raw `node:http`**: routing, JSON, static files, and body
    limits for 14 KB, plus adapters for other hosts if ever needed.
22. **No in-process index refresh**: rebuilds need the GPU and the
    placeholder detector; they stay in the Python pipeline and the server
    restarts to pick them up.
23. **Rotation retry below 0.9** (Experiment 2) and **candidates on every
    scan** so corrections rarely need a search.
24. **Partial `PUT /api/cards/:id`**: the first cut required every field and
    the client sent only `count`, so count edits could never have worked.
25. **Raw image bodies for `/api/scan`** instead of base64 JSON.
26. **No unidentified cards** (Phase 6; it replaces
    "placeholder rows for NO_MATCH" and "unidentified badge" in 1-17).
    Every card has a printing. A scan that matches nothing is added by
    searching for the card or by picking one of the closest guesses, an
    import skips the rows the index does not
    know and lists them, and the database refuses a row without a
    printing. A card that is missing from the index waits for an index
    refresh; nothing stands in for it meanwhile.
27. **One set + number rule for both searches** (Phase 6, decision 7).
    The library search and the card search read the query with
    the same shared code, so they cannot drift apart again. The card
    search gained partial numbers and any character in a number; the
    library search gained the hyphen form.
28. **Copies change by one** (Phase 6, decision 12). Plus and minus send
    `count_change`, one copy more or one fewer than the server holds, and
    `update.sql` applies it to the count the row holds and, in the same
    statement, refuses a change that would take it below 1 or above 9999. A screen showing an older count
    can no longer overwrite copies added on another device. The request
    carries no whole count, since nothing in the app sends one.
29. **One fuzzy name rule for both searches** (Phase 6, decision 14).
    `shared/fuzzy.ts` (section 3): case, accents and punctuation do not
    count, words come in any order, a small typo is forgiven (none up to 3
    letters, one from 4, two from 6, limits measured on the real index),
    only the fewest typos are shown, and the card search lists the closest
    first (the library keeps the sort chosen). Like the
    set + number rule, one module read by both searches, so they cannot
    drift apart. No new dependency.
30. **Each printing once, by any of its names** (Phase 6, decisions 15 and
    28). The card search lists a printing once (a set + number hit under
    the row whose number matched, a name hit under the first row the index
    holds for it), and finds it by each face and by both joined. The
    server sends each library card the printing's face names, taken from
    the index like the other attributes, and the library search reads them
    the same way. No schema change; the stored name, which the tile and the
    sort show, is unchanged. Of "front face only" in 1-17 this leaves the
    stored name, which the tile, the detail and the sort use: both searches
    read every face.
31. **The library loads again when the app comes back into view** (Phase 6,
    decision 24), as query libraries do, so a screen left open shows the
    current state. The list is kept in a store reconciled by card id, so a
    card that did not change keeps its tile, and an open card detail what
    it shows. No new dependency.
32. **One photo is one card** (Phase 6, decision 30). A photo in which
    more than one card is found is not taken: the scanner says "More than
    one card found. Scan one card per photo." and nothing is sent or
    stored. The review of a binder page, card by card with every card sent
    to be identified at once, was removed with everything only it used.
    The server is unchanged: `/api/identify` answers one card, and its
    `SCAN_CONCURRENCY` gate stays, since two devices can still scan at the
    same moment. (The setting was removed afterwards: decision 33 below.)
    (Replaced in part on 2026-12-11 by decision 35: a photo of more than
    one card is still not sent or stored, but it is no longer a notice;
    its row in the list says "More than one card found" with "Scan one
    card per photo.")
33. **`SCAN_CONCURRENCY` removed** (Phase 6, decision 33). Each pass of
    the model held the server's one thread while it ran, so the setting
    changed which of two scans waited, not how long; scans were then
    worked on one at a time. (Superseded in part by 34.)
34. **A scan does not hold the server** (Phase 6, decision 38). A scan's
    work, the photo made into the model's input, the model's passes and the
    search of the index, runs in a scan worker, a worker thread of the same
    process with a model of its own; the server reads the index once into
    memory the workers share, hands each photo over and answers everything
    else meanwhile. The number of workers is one constant, `SCAN_WORKERS`:
    two, measured against one (Experiment 6), since with two a pair of
    scans arriving together is finished sooner (the first of the two
    answered later), for 500 to 600 MB more; never more, as at most two
    devices scan at once. A third scan waits for one of the two, in the
    order they arrive. (The two replaced on 2026-12-12 by decision 36: one
    worker, one model, scans taken in turn; `SCAN_WORKERS` is gone.)
    If a worker stops by itself, the server stops too,
    with exit code 1. Nothing ends the process while a worker is in the
    model's work, which would abort it: a stop ends the workers first, each
    once the scan in its hand is done and answered, and so does a start
    that fails.
    Node's own `node:worker_threads`, no new dependency. (This replaces "one
    scan at a time" of 33.)
35. **Scanning many cards in a row** (2026-12-11, the owner's order). The
    person keeps taking photos while earlier ones are identified, then
    reviews them all in a list and adds them, each with its own Add or all
    matches and chosen cards with "Add N". Every photo joins a queue in the
    browser (`lib/scan-queue.ts`): one photo found at a time, one identify
    request on its way at a time per device, the next photo found
    meanwhile (Experiment 9). Two buttons, "Take a photo" (the camera) and
    "Choose photos" (several); closing the scanner keeps the scans until a
    reload (the owner's two choices). "No card found", "More than one card
    found" and a failed identify are a scan's state, not notices. Nothing
    is stored until Add or "Add N"; the server is unchanged. This replaces
    Phase 6, decisions 13 (closing abandons the photo) and 31 (a drop
    refused while a photo is worked on); decision 32 (one photo is one
    card) stands. No new dependency.
36. **One model in one worker** (2026-12-12, the owner's decision;
    Experiment 10). The scan worker of decision 34 stays, so a scan still
    never holds the server's thread, but there is one, with one session,
    loaded for as long as the server runs, and the scans of every device
    are taken in turn, in the order they arrive. The session runs one
    thread per physical core, the count read from the system and given, so
    that the runtime pins none of its threads. Where the server is started for use
    (`make start`, `make dev`, the image) glibc's mmap threshold is fixed
    at its own default, `GLIBC_TUNABLES=glibc.malloc.mmap_threshold=131072`,
    so that the memory the model's loading frees goes back to the system;
    glibc reads it as the process starts, so it is not in the server's
    code. This replaces the two workers of decision 34.
37. **A photo is prepared in a worker of the app's own** (2026-12-12;
    Experiment 11). The owner found the whole interface frozen while
    photos were worked on: each photo's preparation (its decoding and
    shrinking, the detector's run, the reading of pixels, the
    straightening, the JPEG) ran on the page's thread as one task, and
    the queue of decision 35 ran them back to back. It now runs in a
    module worker (`lib/scan-worker.ts`), the web platform's own way,
    which Vite builds as a file of its own; the page keeps the queue and
    everything a person sees, and gets back the cut-out JPEG. The
    detector is loaded in the worker too. The cut-outs are the same
    bytes as before, so the identifications are the same. No new
    dependency, and no change to the server or the service worker.
    (Superseded in part on 2026-12-13 by decision 38: the detector and
    the straightening moved to the server; the page's worker only
    shrinks the photo, and it is built into the page's script.)
38. **The server finds the card** (2026-12-13, the owner's decision;
    Experiment 12). The page decodes each photo with its orientation
    applied, shrinks it to 2048 px on its longest side and encodes it as
    a JPEG at quality 0.9, off its thread, in the shrink worker, a worker
    that holds no model and that Vite builds into the page's own script;
    it uploads the JPEG (`POST /api/find`). The server finds the card in
    it in the find worker, a worker thread of its own beside the scan
    worker, so that one photo is found while another is identified,
    straightens it and answers with the 488x680 cut-out, which the page
    keeps, shows in the strip and the list, sends to be identified and,
    on Add, to be stored, all as before; of a photo with no card or
    several it answers how many. Nothing is stored before Add, and the
    server keeps nothing between requests. The queue keeps its shape: one
    photo shrunk and found at a time, one identified at a time, the two
    overlapping. The browser downloads no model and no runtime, and the
    service worker keeps none: onnxruntime-web, `yolo.ts`, the page's
    worker file of its own and `GET /models/*` are gone, and the decoding
    of the detector's output and the homography live on the server. The
    three workers each have a name: the shrink worker (the page's), the
    find worker and the scan worker (the server's). This replaces the
    detector and the straightening of decision 37; the photo's work stays
    off the page's thread. No new dependency.
39. **Limits on the container, and threads within them** (2026-12-13,
    the owner's decision; Experiment 13). The Compose file gives the
    container 4 CPUs and 2 GiB of memory with no swap on top. The server
    starts no more threads for a model than the whole CPUs its control
    group may use (`cpu.max`), and never more than the physical cores:
    with the machine's twelve inside a share of 4 CPUs a scan took 1.4 s,
    with four 0.76 s, against 0.55 s without a limit. Not a setting.

Carried forward to a cloud deployment, when one is planned: the same Hono
app in a managed container; the data directory maps to object storage
plus a managed database, behind small store interfaces that keep the
local implementations for development.
