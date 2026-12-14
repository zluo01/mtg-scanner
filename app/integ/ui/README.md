# Screenshot check (Phase 6, category 4)

`make ui` renders every screen of the interface at the phone, the tablet and 1080p, in both themes, and
compares each with its reference saved on this machine, by Playwright's own visual comparison
(`expect(page).toHaveScreenshot()`). The design is `docs/phase6-validator.md`, Components, "4. UI
consistency guardrail". It runs on the integration harness (`../README.md`) and keeps its rules.

```
screens.spec.ts       The library, the screens and how each is reached, the screenshot.
playwright.config.ts  The harness's runner settings and the references' folder.
run.ts                make ui: the build and the photos, then Playwright.
__screenshots__/      The references, a folder per Chromium version. Git ignores it.
```

## Running

```sh
make ui            # compare every screen with its reference; with none for this Chromium, save them
make ui UPDATE=1   # save every screen anew as its reference, once a person has looked at the differences
```

It needs what `make integ` needs: `DATA_DIR` with the index and models, Chromium, the `learning`
environment and the Scryfall images under `training/_data`. It is not part of `make check` nor of
`make integ`. A run takes about two minutes.

## What it renders

A library of Magic 2011 1 to 30 (counts 1 to 4, every fifth foil) and Inferno Titan added by a scan, with
its photo. All card art is the harness's one stand-in picture. Each screen at the phone, the tablet and
1080p (2K and 4K draw 1080p's layout), dark and light:

| Screen                                        | What it shows                                                                            |
| --------------------------------------------- | ---------------------------------------------------------------------------------------- |
| `library-empty`                               | A new library                                                                            |
| `library`                                     | The grid: counts, foil badges, the scan button                                           |
| `library-photos`                              | Your photos shown, the photo switch pressed                                              |
| `library-filtered`                            | Three filter chips, the count badge, "6 of 31"                                           |
| `library-no-matches`                          | A search within a filter that matches nothing                                            |
| `library-search`                              | The phone's search field with a word typed (the phone only)                              |
| `sort`, `filters`, `filters-lists`            | The two sheets; the filters with some set, and scrolled down to the Set and Artist lists |
| `settings-imported`                           | An import's result with a skipped row, and its notice                                    |
| `settings-refused`                            | An import refused, with the server's message                                             |
| `scanner`, `scanner-working`                  | Taking photos, with no scan yet; one photo being identified                              |
| `scanner-scans`                               | Taking photos, the strip of seven scans, each in another state, the newest in view       |
| `scans-list`                                  | The list of those seven scans: a row in each state, "Add 1"                              |
| `review-match`, `review-guess`, `review-none` | Match found for a card held, Best guess, Not recognised (each opened from the list)      |
| `review-printings`, `review-find`             | Pick the printing; Find the card before a word is typed                                  |
| `detail`, `detail-delete`, `detail-printing`  | A card with its photo; the delete confirmation; Change printing                          |

## A failure

The comparison is Playwright's own, with its default tolerance: a pixel counts as different when its
colour is off by more than the tool's default `threshold` (0.2), and a pixel it takes for an anti-aliased
edge is not counted. A screen with any differing pixel fails its test, and the run fails. The output
names the screen and gives three pictures, in the run's folder
`<scratch>/run-<pid>/playwright/screens-<screen>/`: `<screen>-<size>-<theme>-expected.png` (the
reference), `-actual.png` (this run) and `-diff.png` (the changed pixels in red, the anti-aliased ones
left out in yellow). They stay until a later run of the harness starts.

When the difference is the change you meant, `make ui UPDATE=1` saves every screen as its reference.
Look at the differences first.

The tolerance lets a small change of colour through: text made a little lighter, a sheet a little greyer,
and in the dark theme a tile without its picture (`docs/phase6-validator.md`, Open decisions, entry 42).

## The references

They fit one browser and the system's fonts, so they are kept on the machine, by Chromium version
(`__screenshots__/chromium-<version>/`). After a browser update the first run saves a new set and says so
in one line (`ui: no references for this Chromium; saved them in ...`); the folder of the old version can
be deleted. After a font update, look at the differences, then run with `UPDATE=1`.
