# Phase 6: Validator

**Status**: All four categories are built. Categories 1 and 2: the unit
suite went from 92 tests to 282, and the integration suite holds 2,257 tests
for 691 routes, on the real server and in Chromium (`make integ`).
Category 3: the performance check (`make perf`) is built, and so is the
change it led to, a scan taken off the server's thread (decision 38);
its first medians are recorded. Category 4: the screenshot check
(`make ui`) is built and reviewed: 22 screens at three sizes in both
themes.

## Objective

Decide pass or fail for any change to the application without a person
reading the code. The code may be written by a model and may be poor, so
the validator trusts nothing inside it. It judges the running app from
outside, used the way a user uses it: the real server, a real browser,
real device sizes.

Principle: **one reference environment, judged from outside**. Headless
Chromium, made deterministic, is the ground truth. Four categories each
answer one question, and together they give one pass or fail.

| Category | Question | Runs in |
|----------|----------|---------|
| 1. Local function unit tests | Is each function right? | `node --test` |
| 2. Runtime integration tests | Does the app work when it is actually used? | Two layers on the real server: requests sent straight to it, and headless Chromium driving the interface |
| 3. Runtime performance guardrail | Is it still fast? | The same two layers |
| 4. UI consistency guardrail | Does it still render correctly at each device size? | Headless Chromium, three sizes, both themes |

## Methodology

Each category is built by model agents in four stages. Every agent starts
with no context beyond a written brief and the repository, so no stage
inherits the conclusions of the one before it. A stage is carried out by a
group of agents; verification and review are each done twice, by two
groups that never see each other's results.

| Stage | Groups | What the group does | May change |
|-------|--------|---------------------|------------|
| Scan | 1 | Reads every source and test file in scope and runs coverage, then writes claims: a missing test, a wrong test, or a defect. Each claim carries its location, its evidence and the test that would settle it | Nothing |
| Verify | 2, independent | Tries to refute each claim, by reading the code and by running it | Nothing |
| Write | 1 | Adds or corrects tests for the claims that survived | Test files only |
| Review | 2, independent | First learns the current workflow: reads how the app works end to end, traces each feature under test through the source from the request or user action to the result, and writes that down. Only then judges every changed test on four questions. Does it test something: it fails when the code it guards is broken, tried in a private copy of the app. Does it cover something: real behaviour that no other test already checks. Does it state the expected behaviour: the result the documentation, comments or API contract call for, never simply what the code returns today, and no existing expectation altered to make a test pass. Is it clean and simple: readable at a glance, no helpers, abstractions or fixtures beyond what the assertion needs. It must also pass under `make check` | Nothing |

Rules:

- A group has agents for the backend (`app/server`) and for the frontend
  (`app/web`), and the backend is split further when its share is large:
  by claim list when verifying, by the test files each agent owns when
  writing, so no two writers touch the same file. The scan group has one
  more agent that covers the whole app, so rules mirrored between the two
  sides are read together.
- A claim reaches the write stage only when both verify groups confirm it.
- A test states the expected behaviour. When a change deliberately alters
  that behaviour, the test changes with the code. What is never allowed is
  changing an expectation only to make a failing test pass: when code and
  test disagree and no behaviour change was intended, the code is wrong.
- A test that either review group fails on "tests something" or
  "expected behaviour" goes back to its writer: on correctness one
  reviewer is enough. On "covers something" and "clean and simple" a test
  goes back when both groups fail it; when the two groups disagree, a
  new group of zero-context agents judges the disputed tests and its
  verdict decides. Rewrites are then reviewed by two new groups, not the
  ones that reviewed the first time.
- Every change to a test goes through the process, however small: there
  is no direct fix that skips review. That includes the changes the
  orchestrating session made itself while the owner ruled on the open
  decisions; they are reviewed by two groups like any other.
- Whoever verifies, reviews or judges reads the code associated with the
  change thoroughly before ruling: every source file the change touches
  or the tests exercise, in full and not in excerpts, and the code that
  calls it or is called by it. Each lists in its report what it read.
- The agents run on Claude Opus 5.5 (`claude-opus-5-5`) from 2026-11-29,
  on the owner's instruction, and the orchestrating session starts them
  as the process needs them. The exception is a judge: the final say on
  a disagreement goes to the latest Fable model. Every agent up to and
  including review groups L and M ran on Fable 5.2; the two judges of
  group N ran on Opus 5.5, before the exception was made. The token
  table names the model on each row.
- Source files are not changed. A correct test that fails against the
  code as it stands is kept as a `todo` test that names the defect, so
  `make check` stays green and the defect stays on record.
- Results pass between stages as files in a work directory outside the
  repository (claims, verdicts, change logs, reviews), read by path, so
  nothing is lost by being retold.
- No limit is typed in. Every limit a check uses (the number of runs,
  the timing noise) is measured from a baseline first, and the
  measurement is recorded here. The screenshot comparison keeps its
  tool's default tolerance (decision 42).
- A case that real use cannot reach is not worth the owner's time. A
  space at the end of a card name, ten thousand copies of one printing:
  where nothing states what must happen in such a case, or the app gets
  it wrong, it is listed once and left, with no ruling asked for, no fix
  and no test. Only what a person using the app can actually meet is
  brought to the owner. Guarding the rest is over-engineering.
- Nothing is guessed. A question that the code, the documents and the
  owner's rulings do not answer goes to two independent agents, with a
  judge where they disagree, and their consensus is what is brought to
  the owner.
- A rule the app follows that no test guards gets a test. That is never
  a question for the owner.

The main session is the one that wrote this document, briefs the
agents, keeps the tables, works through the decisions with the owner and
makes the changes that follow. Its token use is tracked here, apart from
the agents', which are listed under each category. Each row is the
session's running total when the reading was taken.

| Reading taken | Model | Input tokens | Cache write tokens | Cache read tokens | Output tokens | Cost so far (USD) |
|---------------|-------|--------------|--------------------|-------------------|---------------|-------------------|
| End of the first agent run of category 1 | `claude-fable-5-2` | 576 | 1,165,235 | 125,763,640 | 373,374 | 58.74 |
| Open decisions under way, after judge group K | `claude-fable-5-2` | 1,193 | 1,884,139 | 272,685,482 | 740,323 | 114.31 |
| Category 1 reviews converged, groups V and W | `claude-fable-5-2` | 1,429 | 2,078,032 | 336,242,151 | 869,733 | 135.30 |
| Category 1 finished; mapping of category 2 started | `claude-fable-5-2` | 1,535 | 2,192,546 | 375,928,091 | 958,219 | 148.61 |
| Mapping of category 2, five of six agents back | `claude-fable-5-2` | 1,600 | 2,233,175 | 398,104,456 | 983,413 | 154.70 |
| Mapping of category 2 finished | `claude-fable-5-2` | 1,639 | 2,249,673 | 411,441,159 | 996,599 | 158.16 |
| Verify stage of category 2 judged | `claude-fable-5-2` | 1,755 | 2,454,162 | 418,992,638 | 1,053,795 | 165.23 |
| Category 2 rulings listed for the owner | `claude-fable-5-2` | 1,785 | 2,526,425 | 422,994,938 | 1,086,007 | 168.48 |
| Category 2 rulings decided; fixes started | `claude-fable-5-2` | 1,981 | 2,931,203 | 448,178,247 | 1,168,048 | 183.27 |
| Fixes written; their review, the harness and the search design under way | `claude-fable-5-2` | 2,080 | 3,020,092 | 465,678,538 | 1,218,141 | 190.20 |
| Fixes and harness reviewed; three judges at work | `claude-fable-5-2` | 2,206 | 3,152,433 | 492,284,217 | 1,289,242 | 200.48 |
| Integration tests being written and reviewed; fixes in their later rounds | `claude-fable-5-2` | 2,486 | 3,468,640 | 571,886,309 | 1,441,578 | 227.56 |
| Most integration tests written; their reviews under way | `claude-fable-5-2` | 3,292 | 4,903,931 | 778,213,885 | 1,799,379 | 306.11 |
| Every integration test written; first reviews of every chunk back; work resumed after a usage limit and a restart | `claude-fable-5-2` | 4,146 | 7,073,955 | 962,681,328 | 2,136,963 | 391.23 |
| The reviews' corrections, grouped into two writing tasks, written, reviewed and accepted | `claude-fable-5-2` | 4,386 | 8,907,204 | 988,415,398 | 2,275,272 | 431.24 |
| Category 2 finished: the bound measured, the whole suite passing, the record written | `claude-fable-5-2` | 4,534 | 9,020,067 | 1,014,611,916 | 2,335,785 | 440.71 |
| Ruling 30 (one photo, one card) written and under review | `claude-fable-5-2` | 4,602 | 9,492,809 | 1,025,479,302 | 2,365,169 | 451.62 |
| Rulings 30 and 31 accepted; the bound measured again and the whole suite passing | `claude-fable-5-2` | 4,712 | 10,050,046 | 1,047,912,809 | 2,405,196 | 466.63 |
| Ruling 29 (a card that is gone) written and under review | `claude-fable-5-2` | 4,742 | 10,077,923 | 1,054,820,650 | 2,421,862 | 469.12 |
| Ruling 29 accepted; the whole suite passing with all three late rulings in | `claude-fable-5-2` | 4,814 | 10,128,492 | 1,073,446,771 | 2,449,102 | 474.75 |
| Category 2 committed; category 3's scan back, its verification started | `claude-fable-5-2` | 4,874 | 10,812,140 | 1,088,695,799 | 2,474,995 | 489.77 |
| Category 3's list verified and ruled on; the scan setting being removed | `claude-fable-5-2` | 4,902 | 11,553,497 | 1,096,580,046 | 2,503,662 | 504.36 |
| The scan setting's removal accepted; the performance check built and in its pilot | `claude-fable-5-2` | 4,988 | 11,614,568 | 1,121,372,267 | 2,530,333 | 511.36 |
| The performance check rebuilt as one script (decisions 36 to 39) and under review; the worker threads (decision 38) built and reviewed once | `claude-fable-5-2` | 5,432 | 15,204,342 | 1,214,469,287 | 2,783,170 | 597.53 |
| The script and the server's requests of the performance check accepted; the worker threads in their fifth round, one question before a judge; the interface's items in their third | `claude-fable-5-2` | 5,718 | 15,431,956 | 1,265,748,458 | 2,893,226 | 615.84 |
| The interface's items accepted, and with them the whole performance check; the worker threads in their tenth round | `claude-fable-5-2` | 5,942 | 15,647,879 | 1,322,722,528 | 3,019,556 | 635.74 |
| The worker threads in their eleventh round (read on 7 December at 12:55) | `claude-fable-5-2` | 5,978 | 15,687,963 | 1,333,784,567 | 3,044,555 | 639.59 |
| The test of a second stop ruled on; the investigation of the tiles (decision 34) started (read on 7 December at 16:13) | `claude-fable-5-2` | 6,124 | 16,051,927 | 1,368,272,888 | 3,139,822 | 656.13 |
| The uncommitted work cleaned of what nobody needs, and the cleanup reviewed (read on 7 December at 19:02) | `claude-fable-5-2` | 6,376 | 16,309,712 | 1,398,952,952 | 3,276,925 | 671.87 |
| The whole suite passing and the baseline saved; the tiles' CSS rule built, found to freeze the first Tab and taken out; the cause of the freeze found and shown (read on 7 December at 22:53) | `claude-fable-5-2` | 6,484 | 16,854,351 | 1,419,287,227 | 3,329,777 | 686.77 |
| Category 3 finished: the tiles left as they are (decision 34), the record written (read on 7 December at 23:13) | `claude-fable-5-2` | 6,506 | 16,872,819 | 1,423,911,730 | 3,342,257 | 688.49 |
| Category 4 built; the cause of its differing renders found and shown; the tolerance decided (read on 8 December at 14:02) | `claude-fable-5-2` | 6,638 | 19,322,080 | 1,453,055,770 | 3,420,581 | 736.64 |
| Category 4 reviewed, its findings fixed, the record written (read on 8 December at 17:46) | `claude-fable-5-2` | 6,698 | 20,056,686 | 1,470,366,724 | 3,457,215 | 753.32 |
| Category 4 finished: the whole suite passing; the four categories committed (read on 8 December at 18:37) | `claude-fable-5-2` | 6,714 | 20,063,249 | 1,474,684,951 | 3,462,445 | 754.50 |
| The frontend cleaned and checked by the four categories (read on 8 December at 23:32) | `claude-fable-5-2` | 6,832 | 20,941,029 | 1,508,625,318 | 3,514,871 | 777.43 |
| The frontend cleanup committed; the backend read (read on 9 December at 01:18) | `claude-fable-5-2` | 6,896 | 20,985,678 | 1,528,710,343 | 3,542,036 | 783.25 |
| The backend cleanup applied, reviewed and committed (read on 9 December at 04:21) | `claude-fable-5-2` | 6,988 | 21,055,828 | 1,559,872,178 | 3,586,927 | 792.40 |
| The frontend moved to SolidJS 2 (read on 9 December at 16:15) | `claude-fable-5-2` | 7,266 | 23,029,449 | 1,589,713,252 | 3,755,451 | 836.69 |
| The server upgraded to Hono 5 (read on 9 December at 19:21) | `claude-fable-5-2` | 7,340 | 23,087,684 | 1,600,479,519 | 3,786,194 | 841.01 |
| Every dependency at its latest version (read on 10 December at 03:14) | `claude-fable-5-2` | 7,420 | 24,001,283 | 1,613,438,881 | 3,829,145 | 859.93 |
| No telemetry, Node 26, a smaller container (read on 10 December at 05:39) | `claude-fable-5-2` | 7,528 | 24,121,637 | 1,636,848,135 | 3,894,948 | 869.17 |
| Many cards scanned in a row; the card found on the server (read on 13 December at 19:47) | `claude-fable-5-2` | 7,946 | 27,811,375 | 1,730,422,362 | 4,121,102 | 955.97 |
| Limits on the container; the index refreshed; personal details erased and the project audited for them (read on 14 December at 18:12) | `claude-fable-5-2` | 8,394 | 29,301,967 | 1,805,641,015 | 4,347,681 | 1,003.93 |

Cost everywhere in this document is the list-price equivalent, not an
invoice. Rates per million tokens for Fable 5.2: input $8, cache write
$10 (5-minute, used by the agents) or $16 (1-hour, used by the main
session), cache read $0.20, output $40. For Opus 5.5: input $4, cache
write $5 (5-minute), cache read $0.20, output $20. The cost of the whole
effort is the last row above plus the agents' totals of each category:

| Part | Cost (USD) |
|------|------------|
| 1. Unit tests | 609.94 |
| 2. Integration tests | 4,813.81 |
| 3. Performance guardrail | 1,448.90 |
| 4. UI consistency guardrail | 310.52 |
| Frontend cleanup | 56.29 |
| Backend cleanup | 43.80 |
| SolidJS 2 | 283.30 |
| Hono 5 | 161.40 |
| Dependencies | 38.61 |
| Telemetry, Node 26, container | 67.55 |
| Many cards in a row, and the card found on the server | 591.71 |
| Limits, the index, personal details | 10.49 |
| All agents | 8,436.32 |
| The main session, at its last reading | 1,003.93 |
| The whole effort (read on 14 December at 18:12) | 9,440.25 |

### Category 1: local function unit tests

#### Run record

One row per stage, added as each stage finishes.

| Stage | Result | Left open |
|-------|--------|-----------|
| Scan | 111 issues found: 76 missing tests, 21 wrong tests, 14 defects | 29 of them repeat another, leaving 82 distinct |
| Verify | 109 correct, 0 wrong | 2 disputed: one group says the behaviour is intended |
| Write | 129 tests added, 13 existing tests changed; the suite went from 92 tests to 221 | 6 issues deferred, 3 need the owner's decision |
| Review, group A | 147 tests reviewed: 117 correct, 30 need a rewrite, 0 missing | Of the 30: 16 over-engineered, 10 cover nothing new, 4 assert something not specified, 0 fail to test anything |
| Review, group B | 147 tests reviewed: 127 correct, 20 need a rewrite, 1 missing | Of the 20: 16 over-engineered, 4 cover nothing new, 1 asserts something not specified, 0 fail to test anything. Missing: the parquet loader, which needs a binary fixture |
| Review, both groups | 113 tests correct for both, 34 need a rewrite | 16 failed by both groups, 14 by group A only, 4 by group B only |
| Rewrite | 25 tests rewritten, 9 deleted, 3 added, 4 moved to the file they belong in; the suite is at 222 tests (212 pass, 10 `todo`, 0 fail) | The rewrites go to two new review groups |
| Review of rewrites, group C | 40 tests reviewed: 35 correct, 5 need a rewrite, 4 missing | Of the 5: 3 over-engineered, 2 no longer catch a break they caught before |
| Review of rewrites, group D | 40 tests reviewed: 38 correct, 2 need a rewrite, 4 missing | Both over-engineered |
| Review of rewrites, both groups | 34 tests correct for both, 6 need a rewrite, 5 checks lost in the rewrite | 3 of the 5 lost checks and 1 of the 6 tests were found by both groups |
| Third pass | 5 lost checks restored, 3 tests corrected; the suite is at 224 tests (214 pass, 10 `todo`, 0 fail) | 3 remarks on style made by one group only are left for the owner |
| Review of third pass, group E | 12 tests reviewed: 10 correct, 2 need a rewrite, 0 missing | Both over-engineered; one of them in lines older than this work |
| Review of third pass, group F | 12 tests reviewed: 11 correct, 1 needs a rewrite, 0 missing | Over-engineered |
| Review of third pass, both groups | Every restored check confirmed back by both groups; 1 test needs a rewrite for both | The check on the add response sits in a test about the export and gets its own test |
| Fourth pass | 1 test added for the add response, the export test put back as it was; the suite is at 225 tests (215 pass, 10 `todo`, 0 fail) | |
| Review of fourth pass, groups G and H | 1 test reviewed by each: correct for both, 0 need a rewrite, 0 missing | Both note the same thing: the test calls the function, so the name the route itself sends is no longer checked |
| Fifth pass | The same case moved to a test that goes through the route; the suite stays at 225 tests (215 pass, 10 `todo`, 0 fail) | |
| Review of fifth pass, groups I and J | 1 test reviewed by each: correct for both, 0 need a rewrite, 0 missing | Nothing; the run ends here |
| End state of the first run | 225 tests, up from 92: 159 server and 66 web; 215 pass and 10 are `todo` tests pinning 9 confirmed defects; lines covered 92.8 %, branches 97.4 %, functions 93.7 % of the files the tests load | See Validation and Open decisions |
| Judges, group K | Later, under the owner's rule for disagreements: 4 tests the earlier groups had split on were judged on "clean and simple". 3 fail (the chips test, the static-routes test, "update validation"), 1 passes (the set-options test) | The 3 go back to a writer, then to two new review groups |
| Rewrite after the judges | 3 tests rewritten as ordered: one check moved between the two chip tests, the traversal block given a test of its own, three leftover lines deleted from "update validation"; the suite is at 230 tests, all passing | Goes to two new review groups, L and M, together with every test the orchestrating session had changed directly since the first run: 17 server test files and 4 web test files |
| Review, group L | 83 tests reviewed: 78 correct, 5 need a rewrite, 6 missing | |
| Review, group M | 79 tests reviewed: 72 correct, 6 need a rewrite, 6 missing | Both groups fail 5: the partial-number order test, the attribute-facets test, the set-options fixture, the Moxfield import test and a misplaced comment in a helper. They split on 2, which go to judges (group N). 6 distinct lost checks are to be restored: the `pmps08 a1_2007` query; one row per printing in the card search; an old row without a printing served and exported; `colors` null for a card without attributes; old rows without a printing not counted as duplicates; and such a row given a printing |
| Judges, group N | The 2 tests groups L and M split on, judged on Opus 5.5: both fail. The older card-search test covers nothing its neighbours do not and is to be deleted; the `parseView` test's line about the removed filter's URL key is to get a test of its own | 7 rewrites and 6 lost checks go to the writers |
| Rewrite after groups L, M and N | 7 tests rewritten (1 of them deleted, 1 split in two) and 6 lost checks restored, by two writers on Opus 5.5; the suite is at 234 tests (166 server, 68 web), all passing. The order of partial number matches is no longer pinned, since nothing specifies it | Goes to two new review groups, Q and R |
| Review, group Q | 13 tests reviewed (9 server, 4 web): 11 correct, 2 need a rewrite, 0 missing | |
| Review, group R | 13 tests reviewed (9 server, 4 web): 12 correct, 1 needs a rewrite, 0 missing | The frontend tests have converged: both groups pass all 4. On the server, group Q fails 2 on correctness, which is enough: the "no language counts as English" test pins a rule written nowhere, and the gone-printing test checks 4 of the 7 attributes. The groups split on 1, a database test that gained an assertion about a second rule; it goes to a judge on Fable 5.2 (group S). No check is missing |
| Judges, group S | The database test fails "clean and simple": its title names one rule and an assertion checks the other. The fix is the title only | 3 rewrites go to a writer: that title, all seven attributes in the gone-printing test, and the "no language counts as English" test deleted because nobody has decided that rule |
| Rewrite after groups Q, R and S | Those 3 rewrites made; the suite is at 233 tests, all passing | |
| The owner's order rule | The owner ruled on the order of partial number matches: closest first, as a fuzzy search lists them (the number as typed, then the fewest characters added, ties in number order). The sort in `search.ts` and the Phase 5 text were changed to say so, and a writer made the partial-number test state the order as a sequence, with a fixture that tells it from plain number order and plain text order. The owner also noted that the app never shows a language, so where a printing with no recorded language falls stays undecided and untested | Both rounds go to two new review groups, V and W, who must first read the code in full |
| Review, group V | 4 tests reviewed (3 changed, 1 removed): 3 correct, 0 need a rewrite, 0 missing | |
| Review, group W | 4 tests reviewed (3 changed, 1 removed): 3 correct, 0 need a rewrite, 0 missing | Both groups pass everything and agree the removed test lost no check that still applies. Each listed the files it read in full. The reviews have converged |
| State after the reviews converged | 233 tests (165 server, 68 web), all passing, none `todo`; lines covered 92.83 %, branches 97.68 %, functions 93.84 % of the 30 source files the tests load. Every test changed since the first run has been through a writer or the owner's ruling and two independent review groups | Remarks the reviewers left that are not verdicts are listed under Validation |
| Generated CSV round trip | On the owner's decision the write-then-read check over generated inputs is written for CSV only: 2 tests added by a writer | Goes to review groups Y and Z |
| Review, groups Y and Z | 2 tests reviewed by each: 2 correct, 0 need a rewrite. Each found breaks that only these tests catch, confirmed that 67 and 41 generated cards are the fewest that meet the stated criteria, and saw the same result over 25 runs | The cases nothing settles are listed under Validation for the owner |
| End state of category 1, 2026-11-29 | 235 tests (167 server, 68 web), all passing, none `todo`, under the coverage floor in `make check` | |

#### Model and token use

| Category | Stage | Agent | Model | Input tokens | Cache write tokens | Cache read tokens | Output tokens | Cost (USD) |
|----------|-------|-------|-------|--------------|--------------------|-------------------|---------------|------------|
| 1. Unit tests | Scan | Frontend | `claude-fable-5-2` | 72 | 506,934 | 5,975,182 | 142,094 | 11.95 |
| 1. Unit tests | Scan | Whole app | `claude-fable-5-2` | 112 | 926,783 | 13,536,480 | 177,864 | 19.09 |
| 1. Unit tests | Scan | Backend | `claude-fable-5-2` | 90 | 280,127 | 8,226,522 | 148,703 | 10.40 |
| 1. Unit tests | Verify, group B | Frontend claims | `claude-fable-5-2` | 94 | 507,951 | 7,233,795 | 124,493 | 11.51 |
| 1. Unit tests | Verify, group A | Backend claims from the backend scan | `claude-fable-5-2` | 84 | 588,472 | 7,948,476 | 141,277 | 13.13 |
| 1. Unit tests | Verify, group A | Frontend claims | `claude-fable-5-2` | 100 | 504,765 | 8,003,981 | 138,674 | 12.20 |
| 1. Unit tests | Verify, group A | Backend claims from the whole-app scan | `claude-fable-5-2` | 104 | 590,749 | 9,856,822 | 142,007 | 13.56 |
| 1. Unit tests | Verify, group B | Backend claims from the whole-app scan | `claude-fable-5-2` | 134 | 600,342 | 13,085,472 | 152,095 | 14.71 |
| 1. Unit tests | Verify, group B | Backend claims from the backend scan | `claude-fable-5-2` | 114 | 632,396 | 12,288,546 | 173,756 | 15.73 |
| 1. Unit tests | Write | Backend: database, library, CSV, import | `claude-fable-5-2` | 76 | 296,436 | 8,544,856 | 98,800 | 8.63 |
| 1. Unit tests | Write | Backend: routes, scan, config, ids | `claude-fable-5-2` | 114 | 328,634 | 14,328,934 | 111,309 | 10.61 |
| 1. Unit tests | Write | Backend: index, search, embedding | `claude-fable-5-2` | 102 | 315,016 | 12,416,192 | 111,568 | 10.10 |
| 1. Unit tests | Write | Frontend | `claude-fable-5-2` | 132 | 332,775 | 14,864,643 | 151,002 | 12.34 |
| 1. Unit tests | Review, group A | Frontend tests | `claude-fable-5-2` | 118 | 673,062 | 15,186,776 | 165,400 | 16.38 |
| 1. Unit tests | Review, group A | Backend tests: index, search, embedding | `claude-fable-5-2` | 102 | 353,237 | 11,563,968 | 150,623 | 11.87 |
| 1. Unit tests | Review, group A | Backend tests: routes, scan, config, ids | `claude-fable-5-2` | 108 | 463,331 | 14,443,901 | 175,989 | 14.56 |
| 1. Unit tests | Review, group A | Backend tests: database, library, CSV, import | `claude-fable-5-2` | 102 | 681,472 | 14,494,690 | 188,187 | 17.24 |
| 1. Unit tests | Review, group B | Backend tests: routes, scan, config, ids | `claude-fable-5-2` | 104 | 412,156 | 12,988,603 | 168,499 | 13.46 |
| 1. Unit tests | Review, group B | Backend tests: index, search, embedding | `claude-fable-5-2` | 130 | 441,537 | 19,460,186 | 163,045 | 14.83 |
| 1. Unit tests | Review, group B | Frontend tests | `claude-fable-5-2` | 96 | 462,759 | 14,728,163 | 187,330 | 15.07 |
| 1. Unit tests | Review, group B | Backend tests: database, library, CSV, import | `claude-fable-5-2` | 108 | 591,329 | 13,861,855 | 173,041 | 15.61 |
| 1. Unit tests | Rewrite | Backend: index, search, embedding | `claude-fable-5-2` | 50 | 399,213 | 9,009,708 | 37,633 | 7.30 |
| 1. Unit tests | Rewrite | Frontend | `claude-fable-5-2` | 54 | 454,003 | 10,815,209 | 53,641 | 8.85 |
| 1. Unit tests | Rewrite | Backend: routes, scan, config, ids | `claude-fable-5-2` | 64 | 467,637 | 13,133,707 | 60,685 | 9.73 |
| 1. Unit tests | Rewrite | Backend: database, library, CSV, import | `claude-fable-5-2` | 48 | 421,975 | 8,675,449 | 64,557 | 8.54 |
| 1. Unit tests | Review of rewrites | Four agents started on the wrong scope and stopped | `claude-fable-5-2` | 56 | 415,700 | 1,718,480 | 10,095 | 4.90 |
| 1. Unit tests | Review of rewrites, group C | Backend tests: index, search, embedding | `claude-fable-5-2` | 102 | 270,338 | 9,619,320 | 92,097 | 8.31 |
| 1. Unit tests | Review of rewrites, group C | Backend tests: database, library, CSV, import | `claude-fable-5-2` | 118 | 316,866 | 12,795,971 | 108,710 | 10.08 |
| 1. Unit tests | Review of rewrites, group D | Backend tests: database, library, CSV, import | `claude-fable-5-2` | 84 | 318,548 | 9,291,966 | 116,795 | 9.72 |
| 1. Unit tests | Review of rewrites, group D | Frontend tests | `claude-fable-5-2` | 120 | 338,812 | 13,901,579 | 123,186 | 11.10 |
| 1. Unit tests | Review of rewrites, group D | Backend tests: index, search, embedding | `claude-fable-5-2` | 128 | 276,982 | 11,873,595 | 118,371 | 9.88 |
| 1. Unit tests | Review of rewrites, group D | Backend tests: routes, scan, config, ids | `claude-fable-5-2` | 138 | 372,592 | 16,284,222 | 144,560 | 12.77 |
| 1. Unit tests | Review of rewrites, group C | Frontend tests | `claude-fable-5-2` | 112 | 404,686 | 14,476,809 | 165,516 | 13.56 |
| 1. Unit tests | Review of rewrites, group C | Backend tests: routes, scan, config, ids | `claude-fable-5-2` | 144 | 428,475 | 18,833,532 | 173,173 | 14.98 |
| 1. Unit tests | Third pass | Backend: routes, scan, config, ids | `claude-fable-5-2` | 38 | 497,671 | 8,559,484 | 10,703 | 7.12 |
| 1. Unit tests | Third pass | Backend: database, library, CSV, import | `claude-fable-5-2` | 24 | 452,650 | 4,569,998 | 12,891 | 5.96 |
| 1. Unit tests | Third pass | Frontend | `claude-fable-5-2` | 38 | 522,034 | 8,783,785 | 35,857 | 8.41 |
| 1. Unit tests | Review of third pass, group F | Backend changes | `claude-fable-5-2` | 94 | 250,943 | 8,081,940 | 74,594 | 7.11 |
| 1. Unit tests | Review of third pass, group E | Frontend changes | `claude-fable-5-2` | 78 | 264,874 | 7,376,308 | 95,158 | 7.93 |
| 1. Unit tests | Review of third pass, group E | Backend changes | `claude-fable-5-2` | 100 | 278,159 | 9,639,365 | 96,724 | 8.58 |
| 1. Unit tests | Review of third pass, group F | Frontend changes | `claude-fable-5-2` | 80 | 280,780 | 7,611,943 | 99,739 | 8.32 |
| 1. Unit tests | Fourth pass | Backend: routes, scan, config, ids | `claude-fable-5-2` | 26 | 512,602 | 5,753,949 | 8,881 | 6.63 |
| 1. Unit tests | Review of fourth pass, group H | The one new test | `claude-fable-5-2` | 94 | 146,694 | 5,697,812 | 42,951 | 4.33 |
| 1. Unit tests | Review of fourth pass, group G | The one new test | `claude-fable-5-2` | 92 | 142,458 | 5,138,472 | 46,360 | 4.31 |
| 1. Unit tests | Fifth pass | Backend: routes, scan, config, ids | `claude-fable-5-2` | 22 | 525,778 | 4,844,040 | 7,316 | 6.52 |
| 1. Unit tests | Review of fifth pass, group I | The one new test | `claude-fable-5-2` | 76 | 131,296 | 4,208,950 | 29,912 | 3.35 |
| 1. Unit tests | Review of fifth pass, group J | The one new test | `claude-fable-5-2` | 60 | 132,046 | 3,165,659 | 33,416 | 3.29 |
| 1. Unit tests | Judges, group K | Two disputed frontend tests | `claude-fable-5-2` | 46 | 123,567 | 1,980,754 | 54,087 | 3.80 |
| 1. Unit tests | Judges, group K | Two disputed route tests | `claude-fable-5-2` | 42 | 147,686 | 2,207,335 | 34,834 | 3.31 |
| 1. Unit tests | Rewrite after the judges | The three tests the judges failed | `claude-fable-5-2` | 72 | 129,690 | 3,502,135 | 33,501 | 3.34 |
| 1. Unit tests | Review of the direct changes, group L | Routes and HTTP | `claude-fable-5-2` | 88 | 264,735 | 8,558,753 | 89,507 | 7.94 |
| 1. Unit tests | Review of the direct changes, group L | Database, library, import | `claude-fable-5-2` | 186 | 532,228 | 22,803,329 | 151,115 | 15.93 |
| 1. Unit tests | Review of the direct changes, group L | Search, identify, config | `claude-fable-5-2` | 58 | 215,807 | 4,317,509 | 76,090 | 6.07 |
| 1. Unit tests | Review of the direct changes, group L | Frontend | `claude-fable-5-2` | 68 | 232,466 | 6,039,016 | 85,884 | 6.97 |
| 1. Unit tests | Review of the direct changes, group M | Routes and HTTP | `claude-fable-5-2` | 114 | 297,599 | 12,122,045 | 105,365 | 9.62 |
| 1. Unit tests | Review of the direct changes, group M | Database, library, import | `claude-fable-5-2` | 110 | 261,314 | 9,900,922 | 97,613 | 8.50 |
| 1. Unit tests | Review of the direct changes, group M | Search, identify, config | `claude-fable-5-2` | 74 | 199,267 | 5,558,396 | 63,052 | 5.63 |
| 1. Unit tests | Review of the direct changes, group M | Frontend | `claude-fable-5-2` | 76 | 265,908 | 6,706,463 | 106,346 | 8.25 |
| 1. Unit tests | Judges, group N | The disputed card-search test | `claude-opus-5-5` | 36 | 91,108 | 1,048,354 | 34,902 | 1.36 |
| 1. Unit tests | Judges, group N | The disputed `parseView` test | `claude-opus-5-5` | 18 | 64,591 | 438,654 | 7,681 | 0.56 |
| 1. Unit tests | Rewrite after groups L, M and N | Server tests: 4 rewrites, 6 lost checks restored | `claude-opus-5-5` | 92 | 217,760 | 7,759,617 | 51,830 | 3.68 |
| 1. Unit tests | Rewrite after groups L, M and N | Frontend tests: 3 rewrites | `claude-opus-5-5` | 40 | 93,172 | 1,703,980 | 20,034 | 1.21 |
| 1. Unit tests | Review of that rewrite, group Q | Server tests | `claude-opus-5-5` | 84 | 185,886 | 5,610,062 | 60,211 | 3.26 |
| 1. Unit tests | Review of that rewrite, group Q | Frontend tests | `claude-opus-5-5` | 60 | 102,146 | 2,533,818 | 32,454 | 1.67 |
| 1. Unit tests | Review of that rewrite, group R | Server tests | `claude-opus-5-5` | 140 | 200,132 | 11,163,947 | 54,816 | 4.33 |
| 1. Unit tests | Review of that rewrite, group R | Frontend tests | `claude-opus-5-5` | 52 | 98,523 | 2,090,517 | 36,016 | 1.63 |
| 1. Unit tests | Judges, group S | The disputed database test | `claude-fable-5-2` | 28 | 100,169 | 1,042,619 | 21,449 | 2.07 |
| 1. Unit tests | Rewrite after groups Q, R and S | Three server tests | `claude-opus-5-5` | 44 | 95,043 | 1,574,045 | 18,749 | 1.17 |
| 1. Unit tests | Rewrite for the owner's order rule | The partial-number test | `claude-opus-5-5` | 56 | 79,236 | 2,112,071 | 26,605 | 1.35 |
| 1. Unit tests | Review of the last two rewrites, group V | The four server tests | `claude-opus-5-5` | 88 | 192,616 | 6,672,174 | 42,999 | 3.16 |
| 1. Unit tests | Review of the last two rewrites, group W | The four server tests | `claude-opus-5-5` | 92 | 179,544 | 6,448,248 | 46,121 | 3.11 |
| 1. Unit tests | Generated CSV round trip | The two tests and their generator | `claude-opus-5-5` | 72 | 170,212 | 4,311,453 | 78,153 | 3.28 |
| 1. Unit tests | Review of the CSV tests, group Y | The two tests | `claude-opus-5-5` | 48 | 126,943 | 2,376,473 | 50,013 | 2.11 |
| 1. Unit tests | Review of the CSV tests, group Z | The two tests | `claude-opus-5-5` | 46 | 126,113 | 2,251,084 | 49,573 | 2.07 |
| 1. Unit tests | All stages | The 68 agents above, together | 53 on `claude-fable-5-2`, 15 on `claude-opus-5-5` | 6,166 | 24,307,536 | 629,733,068 | 6,578,277 | 609.94 |

One row per agent, with two exceptions that make 74 rows of 68 agents:
the four writers' use is split by pass (Write, Rewrite, and the third to
fifth passes), and four short reviews share the row "Review of
rewrites". The main session's own use is tracked in the table under
Methodology, with the rates.

### Category 2: runtime integration tests

The four stages and the rules above hold. What
changes is what each stage works on: in category 1 the scan read code
and wrote claims about tests; here it explores the running app and
writes a map of routes.

| Stage | Groups | What the group does | May change |
|-------|--------|---------------------|------------|
| Scan (mapping) | 1, of six agents | Reads its area's code in full, then tries every route against the real app and writes the map: one entry per route, with what must happen, where that is specified and what was observed | Nothing |
| Verify | 2, independent, of six agents each | Reads all of the app's source, then answers three questions for every route: does it repeat when tried again; is its expectation really stated where the map says; and can a person using the app meet it (in ordinary use, only in an unusual circumstance, or never). For every possible defect: tries to refute it | Nothing |
| Owner | | Rules on each route a person can meet whose expectation nothing states, and on each confirmed defect a person can meet: fix, or leave. What a person cannot meet is listed and left | |
| Write | 1 | Writes a test for every route that has an expectation, by the coverage rule of Components, section 2 | Test files only |
| Review | 2, independent | The four questions, after reading the code in full | Nothing |

The owner's instruction for the mapping was to exhaust the routes: for
the server every API and every combination of input, for the interface
every action a person can take, at every viewport, including what a
refresh does.

The six mapping agents:

| Agent | Layer | Area |
|-------|-------|------|
| Server: cards | 2a | `/api/library`, `/api/identify`, `/api/cards` and `/api/cards/:id`, `/scans/:id.jpg`: every class of input, against every state of the library, with order and concurrency |
| Server: other | 2a | `/api/search`, `/api/import`, `/api/export`, `/api/health`, `/models/*`, static files and the single-page fallback, the error shape, body limits, cache headers, the request log |
| Server: process | 2a | The process from start to stop: the data directory in every state, the metadata file in every shape, every environment variable, restart, shutdown, load on the scan gate |
| Interface: library | 2b | Header, search, sort, filters, chips, grid, empty states, the photo or art preference, the address bar |
| Interface: cards | 2b | The card detail sheet and the whole scan flow: scanner, review of one card, review of a page, the card search, what goes wrong, what is stored and when |
| Interface: shell | 2b | Settings, import and export, appearance, every sheet's opening and closing, keyboard, touch, the on-screen keyboard, resizing, notices, offline and the service worker, first load |

How a mapping agent works:

- It reads in full every source file of its area and the code that
  calls it, and lists what it read. A route counts as observed only if
  the agent tried it.
- It runs the real server process on a scratch data directory of its
  own, on its own port, with the real index and models linked in. The
  owner's library and photos are never opened. The web app is built
  once beforehand, and the test photos are generated once by the seeded
  scene script.
- The interface agents drive the Chromium already installed with
  Playwright, from an install outside the repository, at the five
  viewports of Configuration: touch (taps, and swipes sent through the
  DevTools session) at the phone and the tablet, mouse and keyboard at
  the other three. Card art is answered from a local file, so nothing is
  fetched from the internet.
- The app is opened through the machine's LAN address, an insecure
  context as on the phone. `127.0.0.1`, a secure context, is used only
  where the service worker is the subject.
- A route is one transition: from a state, by one action, to a state.
  Its map entry holds an id, the state, the action, the class of input,
  what must happen, the source of that expectation, the stored state it
  reads and writes, the ways a write can fail, what was observed, and
  for interface routes the viewports it was tried at.
- What must happen comes from the documentation, a code comment, the API
  contract or an owner's ruling, never from what the app does. A route
  nothing specifies is marked unspecified and goes to the owner. A route
  whose observation contradicts its specification is recorded as a
  possible defect; the agent fixes nothing.

The agents run on Opus 5.5; a judge, where two groups disagree, runs on
the latest Fable model.

#### Run record

One row per stage, added as each stage finishes.

| Stage | Result | Left open |
|-------|--------|-----------|
| Mapping | 2026-11-29, six agents: 1,219 routes on the maps, 1,213 of them tried against the real app; 307 have no stated expectation; 25 possible defects. The table below has each agent's numbers | Every possible defect is a claim until two groups have verified it. Six routes could not be tried: three in the server's cards area, a real pinch zoom, and two scan results that need the candidates altered |
| Verify, groups A and B | Twelve agents, one per map in each group, each trying every route again on its own server. 1,212 of the 1,219 routes repeat for both groups. The groups agree on whether the expectation is stated for 1,187 routes, and on whether a person can meet the route for 1,154: 237 never, 917 reachable. Of the 25 possible defects, 24 reproduce for both groups and neither could judge the start-up time on a busy machine. The second table below has the numbers map by map | 98 routes on which the groups disagree go to judges, one judge per map. Findings that only one group made are claims until a judge or the other group has checked them |
| Judges of the verify groups | Six judges on the latest Fable model, one per map, decided all 98 routes (101 points: 4 on repeats, 44 on stated, 53 on reach), each after reading all of the source and running what the decision needed. With their decisions every route has one verdict: 1,213 of 1,219 repeat; the expectation is stated for 888, stated only in part for 16, not stated though the map gave one for 26, and unspecified for 289; a person can meet 938 and cannot meet 281. That leaves 731 routes stated and reachable, 157 stated but out of a person's reach (129 of them on the server), 207 not fully stated that a person can meet, and 124 not stated and out of reach | Of the 207, what can happen in real use is in Open decisions, from 12; the rest are left, as are the 124. Five findings were made by one agent only and went to a check of their own |
| Check of claims made by one agent | Two agents, independent, each read all of the source and tried to refute five claims on its own server. Both confirmed all five, with the same conditions: the server's behaviour on a full disk (two of its five parts only while the database's log has to grow), the detector not loading again once the scanner has been opened with the server unreachable (only when the browser holds no cached copy of it), a notice drawn under a sheet opened after it, an error and old results left on screen in the card search, and both searches matching a name's accents and punctuation exactly. The two agreed on every part, so no judge was needed. A sixth claim, that the test harness switches off the browser's limit on fast address rewrites, was checked in Playwright's own source | The two that can happen in real use, the notice under a sheet and the searches, are in Open decisions |
| Evaluation of the 129 routes the app never sends | Two agents, independent, each read the server, the client and every server test, and gave each of the 129 stated-but-unreachable server routes a verdict: a test of its own, covered by another test, or left. They agreed on 119 and on the answer, some and not all. A judge on the latest Fable model decided the other 10 and checked 30 of the agreed ones by breaking the code in a scratch copy. Result: 3 get a test, 110 are covered (28 of the 30 sampled had a test that failed for the break), 16 are left | Open decision 22. The sample also found four values that no unit test sends (`mode=`, `format=`, a wrong method on `/api/*`, `foil=01`) and one route whose named test does not guard it |
| Owner | Rulings 12 to 23, one by one: nine fixes, one left, the unwritten behaviour of entry 21 accepted as it is, three tests for the routes the app never sends, and the four untested values | |
| Rulings applied to the 207 routes | Two agents, independent, said for each of the 207 not fully stated routes which ruling settles it. They agreed on 205. A judge on the latest Fable model decided the rest and checked 38 of the agreed ones against the code, all right. Result: 143 left, 41 accepted as they are, 11 set by a fix, 8 tested for the part that is stated | 4 routes need the owner's word, as three questions: an import of a file with only the header line, a flick shorter than 24 px, and an import result still shown after Settings is reopened |
| Fix | Two writers, one on the server and one on the interface, carried out rulings 12, 13, 17 to 20 and 23 and the unit test of ruling 22. `make check` passes with 239 tests, each new or changed test fails with its fix undone, and each fix was seen in the real app at the phone, the tablet and 1080p in both themes | The search (rulings 14 and 15) waits for its design, made twice from measurements on the real index and then judged. Two groups are reviewing the fixes |
| Review of the fixes; rulings 24 to 28 | Two independent groups reviewed each fix after reading the code in full, and a fix went back to its writer until both groups of a round found nothing to change: the server fix, and the interface fix over four rounds. The reviews and the test writers raised five more questions, which the owner ruled on (entries 24 to 28); the interface writer carried out 24 and 26 in those rounds | |
| The search (rulings 14, 15 and 28) | The name rule was designed twice from measurements on the real index and judged, then written in `shared/fuzzy.ts` and used by both searches; the library's search reads each face of a two-faced card (ruling 28). Five rounds, the last passed by both its reviewers. Every line holding logic in `shared/fuzzy.ts`, `server/src/search.ts`, the library search in `web/src/lib/filters.ts` and ruling 28's lines in `server/src/metadata.ts` was changed one way at a time and the unit tests run against each change; in `shared/fuzzy.ts` every number was also made one more and one less and every comparison one looser and one tighter. Of 487 changes, 417 fail a unit test. Of the 70 that fail none, 63 change nothing a search can show; 3 differ only at 24 typos or more in one query; 1 is a check the route makes before the search, which no query from the app reaches; 1 is ruled out by the index's own data (no two names or set codes differ only by case or accents); 1 is the order of a printing with no recorded language, left by the owner; 1 is a type the typecheck refuses | |
| The harness | Built in `app/integ/` with nine proving tests, and reviewed by two independent groups over eight rounds, with a judge where they differed (Components, section 5). Its manual is `app/integ/README.md` | |
| Write, in chunks | The routes to test were cut into 21 chunks, 7 of the server and 14 of the interface, each with one writer who read the code in full and wrote one test per route, per viewport in the interface, each seen to fail under a break of the app made for it. Where a route's expectation had been changed by a ruling, the writer restated the route on the map | |
| Review, in chunks | Two independent reviewers per chunk, each making a break of its own for every route and reading the code in full. Chunks whose findings were few went back to their writer at once; every other finding was collected | |
| Unit tests the reviews found missing | Nine rounds by one writer and two reviewers a round: rules that only a unit test can reach (the scan gate's places, what an update changes, the fold of an older library, the photo's downscale). For the gate the reviewers wrote variants of it, broken and correct, and ran the tests against each; one break in nine timings is caught by no test (Validation) | |
| Corrections, in two tasks | Everything still asked for after the chunks' first reviews was grouped into two writing tasks with one pair of reviewers each: 60 items on the interface tests in ten areas, and 9 on the harness, one server test and the unit tests. Both pairs found every item done. Their own findings were a last round of 13 small items on the interface tests, checked by the same pair, and wording in the manual | |
| An interface defect found by the tests | Entry 21 lists the scroll position among what a reload drops. A reviewer's runs showed the reloaded page back at its old position 2 times in 17 at 2K and 4K: the browser restored it whenever the library arrived in time. One line, `history.scrollRestoration = 'manual'` before the first render, makes the rule hold: 19 failures in 80 runs without it, none in 80 with it, and two reviewers reproduced both | |
| The bound measured, and the whole suite run | 2026-12-04. The bound was measured by the rule of Components, section 5, with the suite complete: six jobs at once, two rounds, 180.7 s (61.6 s under the earlier rule, with which the suite was written). Most of it is the load tests' longest wait, 147 to 164 s when six jobs send their bursts together and 19.2 s alone. Then `make integ` on everything, six tests at once: layer 2a, 248 tests in 101 files, passed in 233 s; layer 2b, 2,125 tests in 167 files, passed in 31 minutes; the check of the maps against the tests clean. The maps hold 1,252 routes: 722 have a test (in 2b one per viewport the action exists at), 185 are covered by another route's test, each shown by a break, and 345 are left. `make check` passes with 278 unit tests (195 server, 83 web) and the coverage baseline of 34 files. A first run of the whole suite failed one test of 2,373 for a fault of the test's own, a helper that read an answer after its test had ended; the helper was corrected in the two files that had it | Entry 29 of Open decisions waits for the owner. One clause of one route is not tested: that Add works again after the server is started again on the same port |
| One photo, one card (rulings 30 and 31) | 2026-12-04 and 05. One writer and one pair of reviewers. The scanner takes a photo only when exactly one card is found in it, and a dropped photo only when "Choose a photo" could be pressed; the review of a page of cards is removed. Both reviewers saw it in the real app at the phone and a desktop size in both themes, with real drags. 32 routes that existed only through a page went from the maps with their tests; two routes and their tests were added (a photo of several cards; a photo dropped while another is worked on). With one photo in work per device and at most two devices, the bursts of scans the server's load tests sent are ones no person sends: their five files are deleted, four of their routes are covered by unit tests, each shown by a break, and the fifth is left. Two faults of the tests came out in the review: a notice that fades to nothing by itself passed, because the browser tool counts a transparent element as visible, so seven tests of a notice now also ask whether it can be seen; and the drop tests fired a drop event of their own, which a browser never delivers once the page has refused the drag, so they now drive a real drag | |
| A card that is gone (ruling 29) | 2026-12-05. One writer and one pair of reviewers, two rounds. A change or a delete answered "not found" shows the card's name in an ordinary notice, takes the card off the screen at once and asks for the library to be loaded again. Both reviewers saw each of the five actions in the real app at the phone and a desktop size in both themes. Their first round found the first form of the fix failing in real use: one click on "One fewer copy" in a desktop window that was not focused also starts the load of a return, and with a library of 1,700 cards over a slowed link the "not found" answer came first, the reload did nothing and the detail stayed open on a card that was gone (8 of 11 tries for one reviewer, 10 of 10 for the other). The card is now removed on the screen itself, whatever becomes of the load: 30 of 30 tries closed, over both reviewers' runs. Six routes and their tests state the ruling: minus, plus, the foil switch, another printing, Delete, and a return's load on its way | |
| The bound measured again, and the whole suite run | 2026-12-05. With the binder page and the load tests gone a job is six events, and the bound came out at 12.7 s (six jobs at once, two rounds; the slowest single event an identify request of 5.0 s); it was measured after rulings 30 and 31 and before ruling 29, which changes nothing the job does. `make integ` on everything under that bound, six tests at once, after each of the two: the last run, with all three rulings in, passed layer 2a, 243 tests in 96 files, in 183 s, and layer 2b, 2,017 tests in 157 files, in 28 minutes, with the check of the maps against the tests clean. The maps hold 1,226 routes: 694 have a test, 187 are covered by another test, and 345 are left. `make check` passes with 280 unit tests (195 server, 85 web) and the coverage baseline of 34 files | |

The mapping, agent by agent:

| Agent | Routes on the map | Tried | Expectation unspecified | Possible defects |
|-------|-------------------|-------|-------------------------|------------------|
| Server: cards | 144 | 141 | 29 | 5 |
| Server: other | 309 | 309 | 106 | 5 |
| Server: process | 137 | 137 | 70 | 3 |
| Interface: library | 194 | 194 | 39 | 1 |
| Interface: shell | 173 | 172 | 27 | 7 |
| Interface: cards | 262 | 260 | 36 | 4 |
| All six | 1,219 | 1,213 | 307 | 25 |

The verification, map by map. "Agree" counts the routes on which groups
A and B gave the same answer; for reach, the same side of the line
between never and reachable.

| Map | Routes | Repeat for both | Agree on stated | Agree on reach | Both: never | Both: reachable | To the judge |
|-----|--------|-----------------|-----------------|----------------|-------------|-----------------|--------------|
| Server: cards | 144 | 141 | 143 | 132 | 66 | 66 | 13 |
| Server: other | 309 | 309 | 297 | 282 | 108 | 174 | 36 |
| Server: process | 137 | 135 | 137 | 130 | 28 | 102 | 9 |
| Interface: library | 194 | 194 | 182 | 189 | 17 | 172 | 17 |
| Interface: cards | 262 | 260 | 258 | 255 | 17 | 238 | 13 |
| Interface: shell | 173 | 173 | 170 | 166 | 1 | 165 | 10 |
| All six | 1,219 | 1,212 | 1,187 | 1,154 | 237 | 917 | 98 |

#### Model and token use

| Category | Stage | Agent | Model | Input tokens | Cache write tokens | Cache read tokens | Output tokens | Cost (USD) |
|----------|-------|-------|-------|--------------|--------------------|-------------------|---------------|------------|
| 2. Integration tests | Mapping | Server: cards | `claude-opus-5-5` | 114 | 622,147 | 10,285,173 | 148,018 | 8.13 |
| 2. Integration tests | Mapping | Server: other | `claude-opus-5-5` | 150 | 401,111 | 18,144,123 | 164,406 | 8.92 |
| 2. Integration tests | Mapping | Server: process | `claude-opus-5-5` | 190 | 404,629 | 25,092,055 | 165,996 | 10.36 |
| 2. Integration tests | Mapping | Interface: library | `claude-opus-5-5` | 194 | 784,113 | 24,786,127 | 154,129 | 11.96 |
| 2. Integration tests | Mapping | Interface: shell | `claude-opus-5-5` | 162 | 412,523 | 21,027,101 | 146,131 | 9.19 |
| 2. Integration tests | Mapping | Interface: cards | `claude-opus-5-5` | 386 | 645,402 | 79,666,797 | 206,158 | 23.29 |
| 2. Integration tests | Mapping | The six agents above, together | `claude-opus-5-5` | 1,196 | 3,269,925 | 179,001,376 | 984,838 | 71.85 |
| 2. Integration tests | Verify, group A | Server: cards | `claude-opus-5-5` | 142 | 438,958 | 19,280,727 | 154,613 | 9.14 |
| 2. Integration tests | Verify, group A | Server: other | `claude-opus-5-5` | 162 | 533,121 | 25,890,005 | 160,522 | 11.05 |
| 2. Integration tests | Verify, group A | Server: process | `claude-opus-5-5` | 278 | 514,835 | 48,451,828 | 179,849 | 15.86 |
| 2. Integration tests | Verify, group A | Interface: library | `claude-opus-5-5` | 188 | 509,926 | 29,880,024 | 154,801 | 11.62 |
| 2. Integration tests | Verify, group A | Interface: cards | `claude-opus-5-5` | 252 | 680,931 | 56,618,292 | 180,624 | 18.34 |
| 2. Integration tests | Verify, group A | Interface: shell | `claude-opus-5-5` | 234 | 484,947 | 38,426,285 | 148,174 | 13.07 |
| 2. Integration tests | Verify, group B | Server: cards | `claude-opus-5-5` | 148 | 439,261 | 20,663,672 | 142,575 | 9.18 |
| 2. Integration tests | Verify, group B | Server: other | `claude-opus-5-5` | 156 | 572,523 | 26,082,800 | 165,941 | 11.40 |
| 2. Integration tests | Verify, group B | Server: process | `claude-opus-5-5` | 158 | 490,915 | 23,382,157 | 173,186 | 10.60 |
| 2. Integration tests | Verify, group B | Interface: library | `claude-opus-5-5` | 190 | 492,208 | 29,061,544 | 155,134 | 11.38 |
| 2. Integration tests | Verify, group B | Interface: cards | `claude-opus-5-5` | 302 | 730,513 | 76,049,473 | 214,412 | 23.15 |
| 2. Integration tests | Verify, group B | Interface: shell | `claude-opus-5-5` | 198 | 471,557 | 28,495,511 | 157,865 | 11.21 |
| 2. Integration tests | Verify | The twelve agents above, together | `claude-opus-5-5` | 2,408 | 6,359,695 | 422,282,318 | 1,987,696 | 156.00 |
| 2. Integration tests | Judge of the verify groups | Server: cards | `claude-fable-5-2` | 124 | 435,459 | 18,358,527 | 133,985 | 13.39 |
| 2. Integration tests | Judge of the verify groups | Server: other | `claude-fable-5-2` | 104 | 754,664 | 16,755,513 | 186,248 | 18.35 |
| 2. Integration tests | Judge of the verify groups | Server: process | `claude-fable-5-2` | 164 | 755,212 | 29,280,352 | 177,560 | 20.51 |
| 2. Integration tests | Judge of the verify groups | Interface: library | `claude-fable-5-2` | 78 | 608,577 | 9,875,251 | 115,381 | 12.68 |
| 2. Integration tests | Judge of the verify groups | Interface: cards | `claude-fable-5-2` | 74 | 361,676 | 9,375,518 | 83,726 | 8.84 |
| 2. Integration tests | Judge of the verify groups | Interface: shell | `claude-fable-5-2` | 76 | 631,388 | 8,829,747 | 121,286 | 12.93 |
| 2. Integration tests | Judge of the verify groups | The six judges above, together | `claude-fable-5-2` | 620 | 3,546,976 | 92,474,908 | 818,186 | 86.70 |
| 2. Integration tests | Check of claims made by one agent, group A | The five claims | `claude-opus-5-5` | 194 | 382,126 | 24,276,914 | 105,136 | 8.87 |
| 2. Integration tests | Check of claims made by one agent, group B | The five claims | `claude-opus-5-5` | 136 | 390,261 | 16,166,230 | 97,101 | 7.13 |
| 2. Integration tests | Evaluation of the 129 routes, group A | The 129 routes | `claude-opus-5-5` | 104 | 1,259,671 | 11,483,949 | 168,630 | 11.97 |
| 2. Integration tests | Evaluation of the 129 routes, group B | The 129 routes | `claude-opus-5-5` | 122 | 928,976 | 17,344,815 | 175,735 | 11.63 |
| 2. Integration tests | Judge of the evaluation | The 10 disputed routes, the 3 chosen and a sample of 30 | `claude-fable-5-2` | 140 | 540,947 | 22,243,702 | 163,065 | 16.38 |
| 2. Integration tests | Fix | Server: count change, foil, two wordings, three unit tests | `claude-opus-5-5` | 174 | 404,160 | 23,801,878 | 100,554 | 8.79 |
| 2. Integration tests | Fix | Interface: scanner, notices, import result, tablet keyboard, wordings, reload on focus, scroll position on reload (five rounds) | `claude-opus-5-5` | 790 | 4,030,896 | 199,933,921 | 432,891 | 68.80 |
| 2. Integration tests | Rulings applied to the 207 routes, group A | The 207 routes | `claude-opus-5-5` | 78 | 372,576 | 8,086,796 | 97,547 | 5.43 |
| 2. Integration tests | Rulings applied to the 207 routes, group B | The 207 routes | `claude-opus-5-5` | 74 | 379,867 | 8,697,942 | 95,395 | 5.55 |
| 2. Integration tests | Judge of the rulings applied | The 6 open routes, the flagged readings and a sample of 38 | `claude-fable-5-2` | 74 | 806,946 | 8,891,336 | 133,134 | 15.17 |
| 2. Integration tests | Review of the fixes, group A | The server fixes | `claude-opus-5-5` | 190 | 1,115,865 | 25,064,600 | 93,127 | 12.46 |
| 2. Integration tests | Review of the fixes, group A | The interface fixes | `claude-opus-5-5` | 210 | 1,004,527 | 29,269,813 | 111,595 | 13.11 |
| 2. Integration tests | Review of the fixes, group B | The server fixes | `claude-opus-5-5` | 176 | 1,135,378 | 23,392,633 | 79,464 | 11.95 |
| 2. Integration tests | Review of the fixes, group B | The interface fixes | `claude-opus-5-5` | 220 | 1,014,104 | 31,744,815 | 125,808 | 13.94 |
| 2. Integration tests | Design of the fuzzy search, A | Rule, measurements, prototype | `claude-opus-5-5` | 526 | 1,484,141 | 99,340,571 | 325,431 | 33.80 |
| 2. Integration tests | Design of the fuzzy search, B | Rule, measurements, prototype | `claude-opus-5-5` | 480 | 2,287,467 | 80,119,392 | 281,126 | 33.09 |
| 2. Integration tests | Harness | The harness and nine proving tests (eight rounds) | `claude-opus-5-5` | 2,074 | 10,176,311 | 506,652,922 | 1,109,132 | 174.40 |
| 2. Integration tests | Covering tests named | The 84 covered routes | `claude-opus-5-5` | 116 | 660,140 | 13,653,410 | 137,435 | 8.78 |
| 2. Integration tests | Review of the harness, A | The harness and nine proving tests | `claude-opus-5-5` | 172 | 454,836 | 25,949,483 | 135,325 | 10.17 |
| 2. Integration tests | Review of the harness, B | The harness and nine proving tests | `claude-opus-5-5` | 210 | 476,729 | 31,380,969 | 138,636 | 11.43 |
| 2. Integration tests | Judge of the reviews of the fixes | The interface fixes | `claude-fable-5-2` | 198 | 575,325 | 36,249,658 | 174,458 | 19.98 |
| 2. Integration tests | Judge of the reviews of the harness | The harness | `claude-fable-5-2` | 160 | 805,482 | 25,968,689 | 156,327 | 19.50 |
| 2. Integration tests | Judge of the two designs | The fuzzy search | `claude-fable-5-2` | 356 | 974,022 | 92,226,525 | 379,390 | 43.36 |
| 2. Integration tests | Review, group A | Unit tests round 1 | `claude-opus-5-5` | 302 | 371,136 | 37,649,318 | 123,643 | 11.86 |
| 2. Integration tests | Review, group B | Unit tests round 1 | `claude-opus-5-5` | 156 | 331,038 | 16,474,914 | 105,177 | 7.05 |
| 2. Integration tests | Review, group A | Unit tests round 2 | `claude-opus-5-5` | 178 | 421,056 | 21,688,693 | 149,970 | 9.44 |
| 2. Integration tests | Review, group B | Unit tests round 2 | `claude-opus-5-5` | 166 | 406,008 | 20,326,865 | 141,140 | 8.92 |
| 2. Integration tests | Review, group A | Unit tests round 3 | `claude-opus-5-5` | 188 | 383,965 | 21,550,878 | 151,819 | 9.27 |
| 2. Integration tests | Review, group B | Unit tests round 3 | `claude-opus-5-5` | 192 | 368,797 | 23,184,855 | 140,477 | 9.29 |
| 2. Integration tests | Review, group A | Interface fixes round 2 | `claude-opus-5-5` | 274 | 479,871 | 45,271,180 | 153,961 | 14.53 |
| 2. Integration tests | Review, group B | Interface fixes round 2 | `claude-opus-5-5` | 250 | 475,263 | 41,798,882 | 142,821 | 13.59 |
| 2. Integration tests | Review, group A | Interface fixes round 3 | `claude-opus-5-5` | 256 | 410,904 | 38,519,734 | 111,652 | 11.99 |
| 2. Integration tests | Review, group B | Interface fixes round 3 | `claude-opus-5-5` | 256 | 420,128 | 38,006,977 | 134,724 | 12.40 |
| 2. Integration tests | Review, group A | Harness round 2 | `claude-opus-5-5` | 240 | 447,339 | 33,701,552 | 117,909 | 11.34 |
| 2. Integration tests | Review, group B | Harness round 2 | `claude-opus-5-5` | 182 | 411,125 | 23,093,090 | 111,999 | 8.91 |
| 2. Integration tests | Review, group A | Tests S1 | `claude-opus-5-5` | 198 | 455,359 | 31,732,239 | 139,393 | 11.41 |
| 2. Integration tests | Review, group B | Tests S1 | `claude-opus-5-5` | 300 | 475,940 | 55,280,454 | 132,993 | 16.10 |
| 2. Integration tests | Review, group B | Search fix | `claude-opus-5-5` | 218 | 485,099 | 35,115,599 | 131,038 | 12.07 |
| 2. Integration tests | Write | Tests: card update, delete, library, pairs (two rounds) | `claude-opus-5-5` | 530 | 2,261,508 | 132,311,092 | 224,301 | 42.26 |
| 2. Integration tests | Write | Tests: the Moxfield import (two rounds) | `claude-opus-5-5` | 386 | 1,414,482 | 80,953,851 | 217,645 | 27.62 |
| 2. Integration tests | Write | Tests: export, log, models, static files (two rounds) | `claude-opus-5-5` | 326 | 1,005,657 | 63,764,068 | 183,974 | 21.46 |
| 2. Integration tests | Write | Tests: library filters, chips, count, empty states (three rounds) | `claude-opus-5-5` | 638 | 2,142,707 | 181,728,894 | 269,663 | 52.46 |
| 2. Integration tests | Review, group A | Search fix | `claude-opus-5-5` | 222 | 524,355 | 36,665,157 | 142,738 | 12.81 |
| 2. Integration tests | Review, group A | Interface fixes round 4 | `claude-opus-5-5` | 396 | 926,364 | 68,115,440 | 147,867 | 21.21 |
| 2. Integration tests | Review, group B | Interface fixes round 4 | `claude-opus-5-5` | 228 | 442,761 | 33,246,620 | 129,574 | 11.46 |
| 2. Integration tests | Review, group A | Tests S2 | `claude-opus-5-5` | 358 | 523,344 | 70,048,482 | 173,263 | 20.09 |
| 2. Integration tests | Review, group B | Tests S2 | `claude-opus-5-5` | 204 | 1,681,632 | 29,625,121 | 128,037 | 16.89 |
| 2. Integration tests | Review, group A | Tests S3 | `claude-opus-5-5` | 384 | 2,844,892 | 75,219,923 | 216,896 | 33.61 |
| 2. Integration tests | Review, group B | Tests S3 | `claude-opus-5-5` | 282 | 811,455 | 52,673,141 | 176,040 | 18.11 |
| 2. Integration tests | Review, group A | Harness round 3 | `claude-opus-5-5` | 334 | 379,268 | 44,859,383 | 141,376 | 13.70 |
| 2. Integration tests | Review, group B | Harness round 3 | `claude-opus-5-5` | 366 | 466,719 | 61,188,006 | 174,697 | 18.07 |
| 2. Integration tests | Write | Tests: library sheets, sort, viewports, header, grid (three rounds) | `claude-opus-5-5` | 862 | 2,455,059 | 279,930,309 | 361,454 | 75.49 |
| 2. Integration tests | Write | Tests: card detail, first half (two rounds) | `claude-opus-5-5` | 484 | 5,035,793 | 99,940,261 | 228,726 | 49.74 |
| 2. Integration tests | Write | Tests: the server process (environment, start, stop, restart) (two rounds) | `claude-opus-5-5` | 626 | 1,372,247 | 163,564,437 | 340,335 | 46.38 |
| 2. Integration tests | Write | Tests: card add, identify, photos, get (four rounds) | `claude-opus-5-5` | 672 | 2,621,375 | 171,904,144 | 280,839 | 53.11 |
| 2. Integration tests | Fix | Fuzzy search in both searches (five rounds) | `claude-opus-5-5` | 966 | 4,736,955 | 216,847,527 | 672,970 | 80.52 |
| 2. Integration tests | Judge of the reviews of the harness, round 3 | The harness | `claude-fable-5-2` | 106 | 870,458 | 17,923,461 | 198,308 | 20.22 |
| 2. Integration tests | Judge of the reviews of the tests | Tests S2 | `claude-fable-5-2` | 202 | 544,800 | 38,665,949 | 159,758 | 19.57 |
| 2. Integration tests | Judge of one disputed point | Tests S1 round 2 | `claude-fable-5-2` | 236 | 806,930 | 42,069,019 | 133,063 | 21.81 |
| 2. Integration tests | Judge of the reviews of the unit tests | Unit tests round 4 | `claude-fable-5-2` | 274 | 582,606 | 56,258,852 | 228,539 | 26.22 |
| 2. Integration tests | Review, group A | Tests S5 | `claude-opus-5-5` | 320 | 1,036,105 | 63,216,910 | 186,268 | 21.55 |
| 2. Integration tests | Review, group B | Tests S5 | `claude-opus-5-5` | 372 | 907,284 | 66,332,303 | 149,995 | 20.80 |
| 2. Integration tests | Review, group A | Tests S6 | `claude-opus-5-5` | 324 | 1,378,089 | 54,771,899 | 166,916 | 21.18 |
| 2. Integration tests | Review, group B | Tests S6 | `claude-opus-5-5` | 426 | 1,045,955 | 89,967,294 | 214,096 | 27.51 |
| 2. Integration tests | Review, group A | Tests U3 | `claude-opus-5-5` | 244 | 980,735 | 43,100,381 | 152,100 | 16.57 |
| 2. Integration tests | Review, group B | Tests U3 | `claude-opus-5-5` | 464 | 1,728,881 | 127,962,528 | 203,420 | 38.31 |
| 2. Integration tests | Review, group A | Tests U5a | `claude-opus-5-5` | 350 | 1,166,660 | 75,928,744 | 181,402 | 24.65 |
| 2. Integration tests | Review, group B | Tests U5a | `claude-opus-5-5` | 410 | 1,216,561 | 102,650,917 | 189,416 | 30.40 |
| 2. Integration tests | Review, group A | Tests U2 | `claude-opus-5-5` | 332 | 3,676,463 | 66,751,147 | 158,247 | 34.90 |
| 2. Integration tests | Review, group B | Tests U2 | `claude-opus-5-5` | 394 | 1,605,415 | 94,925,693 | 177,867 | 30.57 |
| 2. Integration tests | Review, group A | Tests S1 round 2 | `claude-opus-5-5` | 250 | 461,448 | 41,965,020 | 121,305 | 13.13 |
| 2. Integration tests | Review, group B | Tests S1 round 2 | `claude-opus-5-5` | 236 | 480,573 | 42,355,194 | 135,696 | 13.59 |
| 2. Integration tests | Review, group A | Tests S1 round 3 and S5 round 2 | `claude-opus-5-5` | 252 | 553,034 | 52,841,216 | 123,594 | 15.81 |
| 2. Integration tests | Review, group B | Tests S1 round 3 and S5 round 2 | `claude-opus-5-5` | 262 | 953,240 | 45,561,788 | 134,991 | 16.58 |
| 2. Integration tests | Review, group A | Tests S2 and S3 round 2 | `claude-opus-5-5` | 218 | 462,672 | 37,631,498 | 105,422 | 11.95 |
| 2. Integration tests | Review, group B | Tests S2 and S3 round 2 | `claude-opus-5-5` | 342 | 510,069 | 57,323,455 | 106,111 | 16.14 |
| 2. Integration tests | Review, group A | Tests U2 round 2 | `claude-opus-5-5` | 354 | 1,116,362 | 65,584,385 | 107,264 | 20.85 |
| 2. Integration tests | Review, group B | Tests U2 round 2 | `claude-opus-5-5` | 252 | 575,499 | 55,228,734 | 117,432 | 16.27 |
| 2. Integration tests | Review, group A | Unit tests round 4 | `claude-opus-5-5` | 334 | 1,060,286 | 62,627,260 | 189,051 | 21.61 |
| 2. Integration tests | Review, group B | Unit tests round 4 | `claude-opus-5-5` | 352 | 1,150,582 | 73,628,801 | 223,555 | 24.95 |
| 2. Integration tests | Review, group A | Unit tests round 5 | `claude-opus-5-5` | 222 | 539,499 | 39,595,931 | 159,426 | 13.81 |
| 2. Integration tests | Review, group B | Unit tests round 5 | `claude-opus-5-5` | 186 | 425,845 | 26,238,425 | 135,296 | 10.08 |
| 2. Integration tests | Review, group A | Search fix round 2 | `claude-opus-5-5` | 154 | 822,874 | 22,814,215 | 140,172 | 11.48 |
| 2. Integration tests | Review, group B | Search fix round 2 | `claude-opus-5-5` | 148 | 465,251 | 21,368,787 | 128,156 | 9.16 |
| 2. Integration tests | Review, group A | Search fix round 3 and entry 28 | `claude-opus-5-5` | 256 | 542,807 | 48,632,493 | 148,217 | 15.41 |
| 2. Integration tests | Review, group B | Search fix round 3 and entry 28 | `claude-opus-5-5` | 266 | 592,901 | 54,066,876 | 177,262 | 17.32 |
| 2. Integration tests | Review, group A | Harness round 4 | `claude-opus-5-5` | 332 | 412,602 | 46,297,077 | 151,412 | 14.35 |
| 2. Integration tests | Review, group B | Harness round 4 | `claude-opus-5-5` | 266 | 392,338 | 37,172,996 | 120,362 | 11.80 |
| 2. Integration tests | Review, group A | Harness round 5 | `claude-opus-5-5` | 318 | 365,736 | 39,868,606 | 120,920 | 12.22 |
| 2. Integration tests | Review, group B | Harness round 5 | `claude-opus-5-5` | 256 | 382,536 | 32,869,160 | 116,623 | 10.82 |
| 2. Integration tests | Write | Tests: the card search at the server (two rounds) | `claude-opus-5-5` | 494 | 2,279,058 | 129,268,320 | 303,408 | 43.32 |
| 2. Integration tests | Write | Tests: the library's search | `claude-opus-5-5` | 574 | 6,324,524 | 144,706,247 | 251,216 | 65.59 |
| 2. Integration tests | Write | Tests: library address, loading, images, return to the tab | `claude-opus-5-5` | 514 | 1,158,482 | 131,444,187 | 229,762 | 36.68 |
| 2. Integration tests | Write | Tests: settings, first load, history, keyboard (two rounds) | `claude-opus-5-5` | 664 | 2,749,710 | 183,495,079 | 270,545 | 55.86 |
| 2. Integration tests | Write | Tests: every sheet | `claude-opus-5-5` | 424 | 1,179,872 | 105,684,799 | 212,478 | 31.29 |
| 2. Integration tests | Write | Tests: the card search sheet | `claude-opus-5-5` | 340 | 582,016 | 73,240,953 | 180,764 | 21.17 |
| 2. Integration tests | Write | Tests: a page of cards, pairs of actions | `claude-opus-5-5` | 354 | 1,359,603 | 82,163,674 | 230,308 | 27.84 |
| 2. Integration tests | Write | Tests: scan review, first half | `claude-opus-5-5` | 368 | 589,765 | 84,911,739 | 159,627 | 23.13 |
| 2. Integration tests | Write | Unit tests the reviews found missing (nine rounds) | `claude-opus-5-5` | 1,674 | 8,956,677 | 357,649,637 | 1,014,387 | 136.61 |
| 2. Integration tests | Write | Tests: shell, theme, notices, on-screen keyboard (two rounds) | `claude-opus-5-5` | 758 | 5,977,806 | 220,278,751 | 317,962 | 80.31 |
| 2. Integration tests | Write | Tests: card detail, second half (two rounds) | `claude-opus-5-5` | 676 | 1,641,313 | 157,222,185 | 243,100 | 44.52 |
| 2. Integration tests | Write | Tests: the scanner sheet | `claude-opus-5-5` | 430 | 708,535 | 109,760,818 | 213,126 | 29.76 |
| 2. Integration tests | Write | Tests: scan review, second half | `claude-opus-5-5` | 400 | 2,685,264 | 90,479,019 | 205,237 | 35.63 |
| 2. Integration tests | Write | Tests: server metadata, old libraries, load (two rounds) | `claude-opus-5-5` | 438 | 1,182,590 | 92,386,170 | 244,685 | 29.29 |
| 2. Integration tests | Review, group A | Tests S4 | `claude-opus-5-5` | 448 | 982,877 | 107,639,906 | 205,682 | 30.56 |
| 2. Integration tests | Review, group B | Tests S4 | `claude-opus-5-5` | 362 | 7,115,866 | 63,135,022 | 192,799 | 52.06 |
| 2. Integration tests | Review, group A | Tests U10 | `claude-opus-5-5` | 472 | 5,966,778 | 96,453,607 | 175,659 | 52.64 |
| 2. Integration tests | Review, group B | Tests U10 | `claude-opus-5-5` | 410 | 6,444,055 | 89,720,427 | 176,645 | 53.70 |
| 2. Integration tests | Review, group A | Search fix round 4 | `claude-opus-5-5` | 198 | 604,367 | 19,669,210 | 138,590 | 9.73 |
| 2. Integration tests | Review, group B | Search fix round 4 | `claude-opus-5-5` | 280 | 594,245 | 55,678,874 | 170,078 | 17.51 |
| 2. Integration tests | Review, group A | Tests U4 | `claude-opus-5-5` | 448 | 555,504 | 93,937,519 | 183,651 | 25.24 |
| 2. Integration tests | Review, group B | Tests U4 | `claude-opus-5-5` | 422 | 5,760,999 | 80,772,911 | 186,108 | 48.68 |
| 2. Integration tests | Review, group A | Tests U1 | `claude-opus-5-5` | 484 | 635,634 | 115,228,752 | 193,311 | 30.09 |
| 2. Integration tests | Review, group B | Tests U1 | `claude-opus-5-5` | 378 | 8,319,089 | 88,276,065 | 191,030 | 63.07 |
| 2. Integration tests | Review, group A | Tests U5a round 2 and U2 round 3 | `claude-opus-5-5` | 322 | 613,217 | 75,384,682 | 160,842 | 21.36 |
| 2. Integration tests | Review, group B | Tests U5a round 2 and U2 round 3 | `claude-opus-5-5` | 376 | 619,885 | 85,500,469 | 217,459 | 24.55 |
| 2. Integration tests | Review, group A | Tests U11 | `claude-opus-5-5` | 276 | 5,078,115 | 43,028,978 | 137,559 | 36.75 |
| 2. Integration tests | Review, group B | Tests U11 | `claude-opus-5-5` | 324 | 5,071,618 | 72,105,371 | 177,247 | 43.33 |
| 2. Integration tests | Review, group A | Harness round 6 | `claude-opus-5-5` | 332 | 389,789 | 43,745,139 | 155,877 | 13.82 |
| 2. Integration tests | Review, group B | Harness round 6 | `claude-opus-5-5` | 312 | 404,388 | 45,973,758 | 153,890 | 14.30 |
| 2. Integration tests | Review, group A | Tests U9 | `claude-opus-5-5` | 380 | 6,341,220 | 86,243,620 | 180,534 | 52.57 |
| 2. Integration tests | Review, group B | Tests U9 | `claude-opus-5-5` | 424 | 4,576,713 | 88,198,203 | 184,528 | 44.22 |
| 2. Integration tests | Review, group A | Tests U8 | `claude-opus-5-5` | 432 | 721,305 | 118,697,406 | 203,318 | 31.41 |
| 2. Integration tests | Review, group B | Tests U8 | `claude-opus-5-5` | 440 | 669,048 | 114,528,990 | 213,167 | 30.52 |
| 2. Integration tests | Review, group A | Tests U12 | `claude-opus-5-5` | 416 | 1,194,674 | 111,830,348 | 214,757 | 32.64 |
| 2. Integration tests | Review, group B | Tests U12 | `claude-opus-5-5` | 414 | 4,133,998 | 91,086,821 | 192,272 | 42.73 |
| 2. Integration tests | Review, group A | Unit tests round 6 | `claude-opus-5-5` | 230 | 423,153 | 29,525,954 | 168,389 | 11.39 |
| 2. Integration tests | Review, group B | Unit tests round 6 | `claude-opus-5-5` | 166 | 402,597 | 21,304,890 | 111,602 | 8.51 |
| 2. Integration tests | Review, group A | Tests U7 | `claude-opus-5-5` | 426 | 2,809,927 | 95,524,229 | 217,537 | 37.51 |
| 2. Integration tests | Review, group B | Tests U7 | `claude-opus-5-5` | 444 | 696,482 | 121,283,691 | 206,603 | 31.87 |
| 2. Integration tests | Review, group A | Search fix round 5 | `claude-opus-5-5` | 284 | 360,820 | 35,108,109 | 150,179 | 11.83 |
| 2. Integration tests | Review, group B | Search fix round 5 | `claude-opus-5-5` | 300 | 488,109 | 48,310,524 | 148,255 | 15.07 |
| 2. Integration tests | Review, group A | Tests S6 round 2 | `claude-opus-5-5` | 388 | 3,220,995 | 58,301,468 | 169,591 | 31.16 |
| 2. Integration tests | Review, group B | Tests S6 round 2 | `claude-opus-5-5` | 364 | 901,127 | 76,311,244 | 167,222 | 23.11 |
| 2. Integration tests | Review, group A | Tests S7 | `claude-opus-5-5` | 392 | 554,488 | 84,003,479 | 171,707 | 23.01 |
| 2. Integration tests | Review, group B | Tests S7 | `claude-opus-5-5` | 400 | 4,712,825 | 63,354,520 | 172,048 | 39.68 |
| 2. Integration tests | Review, group A | Harness round 7 | `claude-opus-5-5` | 220 | 304,536 | 22,544,543 | 129,990 | 8.63 |
| 2. Integration tests | Review, group B | Harness round 7 | `claude-opus-5-5` | 216 | 414,270 | 23,879,528 | 166,590 | 10.18 |
| 2. Integration tests | Write | Documents for the accepted fixes | `claude-opus-5-5` | 166 | 541,788 | 30,510,394 | 98,635 | 10.78 |
| 2. Integration tests | Review, group A | Unit tests round 7 | `claude-opus-5-5` | 166 | 471,049 | 23,505,685 | 138,347 | 9.82 |
| 2. Integration tests | Review, group B | Unit tests round 7 | `claude-opus-5-5` | 194 | 380,996 | 24,002,799 | 183,808 | 10.38 |
| 2. Integration tests | Review, group B | Documents | `claude-opus-5-5` | 148 | 531,529 | 22,869,862 | 102,748 | 9.29 |
| 2. Integration tests | Review, group A | Documents | `claude-opus-5-5` | 132 | 487,437 | 19,404,850 | 106,359 | 8.45 |
| 2. Integration tests | Judge of one disputed point | Tests S6 round 2 | `claude-fable-5-2` | 142 | 396,663 | 19,778,303 | 148,039 | 13.84 |
| 2. Integration tests | Review, group C | Documents round 2 | `claude-opus-5-5` | 140 | 392,701 | 15,799,913 | 83,739 | 6.80 |
| 2. Integration tests | Review, group D | Documents round 2 | `claude-opus-5-5` | 136 | 404,166 | 16,559,318 | 99,596 | 7.33 |
| 2. Integration tests | Review, group B | Unit tests round 8 | `claude-opus-5-5` | 216 | 446,277 | 31,940,920 | 165,945 | 11.94 |
| 2. Integration tests | Review, group A | Unit tests round 8 | `claude-opus-5-5` | 216 | 504,794 | 37,676,495 | 160,148 | 13.26 |
| 2. Integration tests | Review, group A | Tests S4 and S7 round 2 | `claude-opus-5-5` | 208 | 527,818 | 39,754,553 | 130,530 | 13.20 |
| 2. Integration tests | Review, group B | Tests S4 and S7 round 2 | `claude-opus-5-5` | 170 | 462,629 | 25,751,770 | 125,724 | 9.98 |
| 2. Integration tests | Review, group A | Tests U5b | `claude-opus-5-5` | 296 | 639,326 | 68,032,116 | 155,451 | 19.91 |
| 2. Integration tests | Review, group B | Tests U5b | `claude-opus-5-5` | 364 | 655,036 | 89,873,273 | 175,302 | 24.76 |
| 2. Integration tests | Review, group A | Tests U6a and U6b | `claude-opus-5-5` | 366 | 1,924,526 | 96,823,480 | 251,435 | 34.02 |
| 2. Integration tests | Review, group B | Tests U6a and U6b | `claude-opus-5-5` | 510 | 1,287,965 | 116,436,233 | 247,401 | 34.68 |
| 2. Integration tests | Review, group B | Harness round 8 | `claude-opus-5-5` | 352 | 936,695 | 58,431,279 | 226,922 | 20.91 |
| 2. Integration tests | Review, group A | Harness round 8 | `claude-opus-5-5` | 304 | 994,824 | 49,320,033 | 229,696 | 19.43 |
| 2. Integration tests | Review, group A | Unit tests round 9 | `claude-opus-5-5` | 232 | 499,971 | 40,871,148 | 151,709 | 13.71 |
| 2. Integration tests | Review, group B | Unit tests round 9 | `claude-opus-5-5` | 190 | 1,135,586 | 28,783,794 | 172,517 | 14.89 |
| 2. Integration tests | Review, group A | Scroll fix | `claude-opus-5-5` | 204 | 687,662 | 28,876,230 | 91,319 | 11.04 |
| 2. Integration tests | Review, group B | Scroll fix | `claude-opus-5-5` | 264 | 456,749 | 43,328,612 | 117,968 | 13.31 |
| 2. Integration tests | Write | Corrections to the interface tests, from every first review (one task, two rounds) | `claude-opus-5-5` | 1,338 | 2,235,055 | 314,042,467 | 580,589 | 85.60 |
| 2. Integration tests | Write | Corrections to the harness, one server test and the unit tests (one task) | `claude-opus-5-5` | 236 | 483,347 | 38,094,285 | 143,950 | 12.92 |
| 2. Integration tests | Review, group A | Harness, server and unit-test corrections | `claude-opus-5-5` | 358 | 1,086,362 | 69,537,714 | 195,646 | 23.25 |
| 2. Integration tests | Review, group B | Harness, server and unit-test corrections | `claude-opus-5-5` | 280 | 518,904 | 48,583,642 | 169,996 | 15.71 |
| 2. Integration tests | Review, group A | Interface-test corrections and three earlier rounds (two rounds) | `claude-opus-5-5` | 802 | 1,395,985 | 180,457,499 | 292,248 | 48.92 |
| 2. Integration tests | Review, group B | Interface-test corrections and three earlier rounds (two rounds) | `claude-opus-5-5` | 916 | 1,494,341 | 218,311,256 | 310,438 | 57.35 |
| 2. Integration tests | Review, group B | The three earlier rounds (helper started by the reviewer above) | `claude-opus-5-5` | 692 | 649,916 | 146,843,019 | 198,321 | 36.59 |
| 2. Integration tests | Fix | One photo, one card (rulings 30 and 31): the app, its tests, maps and documents (three rounds) | `claude-opus-5-5` | 748 | 3,113,334 | 207,857,884 | 277,654 | 62.69 |
| 2. Integration tests | Review, group A | One photo, one card (three rounds) | `claude-opus-5-5` | 494 | 1,799,212 | 103,223,920 | 178,083 | 33.20 |
| 2. Integration tests | Review, group B | One photo, one card (three rounds) | `claude-opus-5-5` | 580 | 1,907,423 | 129,591,557 | 203,293 | 39.52 |
| 2. Integration tests | Fix | A card that is gone (ruling 29): the app, its tests, maps and documents (two rounds) | `claude-opus-5-5` | 326 | 1,049,072 | 63,578,699 | 160,487 | 21.17 |
| 2. Integration tests | Review, group A | A card that is gone (two rounds) | `claude-opus-5-5` | 344 | 1,489,242 | 60,024,714 | 155,805 | 22.57 |
| 2. Integration tests | Review, group B | A card that is gone (two rounds) | `claude-opus-5-5` | 410 | 1,009,026 | 75,199,814 | 154,079 | 23.17 |
| 2. Integration tests | All stages so far | The 197 agents above, together | 181 on `claude-opus-5-5`, 16 on `claude-fable-5-2` | 65,456 | 265,095,380 | 13,258,535,030 | 36,513,183 | 4,813.81 |

One row per agent. The figures are a reading of the session's records
taken on 7 December at 12:55, when none of these agents was running. An agent that
is sent back for another round keeps one row, which shows all its
rounds up to the reading. The main session's own use is tracked in the
table under Methodology, with the rates.

### Category 3: runtime performance guardrail

The rules above hold. The stages are fewer and the groups smaller, as
the later part of category 2 was run: one task, one pair of reviewers.

| Stage | Agents | What is done | May change |
|-------|--------|--------------|------------|
| Scan | 2, one per layer | Reduces the tested routes of its layer to the behaviours a check should time: the distinct pieces of work a person waits for. For each, from the code: what its cost depends on, the two ends real use gives each variable, how a check triggers it and sees its end, and a first measurement at each end. Every tested route is accounted for, under a behaviour or as having no cost of its own | Nothing |
| Verify | 2, independent, each over both layers | Reads the code in full and tries to refute the lists by measuring: a variable that does not move the time, work no behaviour holds, a range end that is not real use | Nothing |
| Owner | | Approves what is timed and at which sizes | |
| Build | 1 for the server's requests, 1 for the interface's items, then 1 pair of reviewers for each | The check, `make perf`: one script that measures the working tree once, saves the first run as the baseline and shows later runs against it (Components, 3) | The check, and the marks in the app's source that the interface's flows are measured between |

#### Run record

| Stage | Result | Left open |
|-------|--------|-----------|
| Scan | 2026-12-05, two agents. The server's 243 tested routes come down to 10 behaviours (37 routes have no cost of their own), the interface's 451 to 17 (71 have none). First measurements were taken at a library of 1 card and of 1,726, on the phone's viewport and at 4K, with the processor at full speed and slowed four times. Three things they show before any check exists: a scan's model run holds the server's one thread for about 270 ms a pass, and every other request waits for it; `SCAN_CONCURRENCY` changes which of two scans waits, not how long both take; and in the interface the size of the library moves almost every behaviour, because every tile is in the page (about 22,000 nodes at 1,726 cards) | The numbers are a first look, taken while the machine was encoding video. Two groups are verifying both lists |
| Verify, groups A and B | Two agents, independent, each read the code in full and measured both lists again on servers of its own, the two ends of a variable always interleaved because the machine was busy throughout. They agree with each other and with the substance of the lists, and correct the ranges: the library's high end stopped at today's 1,726 cards and every time that depends on it grows in a straight line (measured again at 3,452); a scan's small photo must be a phone's 12 megapixels, since only a photo over 2,048 px runs the resize every real scan runs; a request that waits behind another device's scan is one behaviour, not a variable of eight (it is the model's pass on the one thread, whatever the request); the photo switch's high end is every card with a photo; the interface's export is the server's, a download link. Neither found work a person waits for that no behaviour holds. The list as corrected: 11 behaviours of the server, 16 of the interface | How large a library the check covers is the owner's |
| Owner | Rulings 32 to 39 (Open decisions): a library of about 3,500 cards and no smaller one; the `SCAN_CONCURRENCY` setting removed; every tile in the page acted on once the check exists; no slowed processor; the server benchmarked with `autocannon` and compared by `autocannon-compare`; the interface by the browser's own measurements, 50 runs an item, compared by `ttest`; a scan must not hold the server; the check reports and does not fail by a verdict | |
| The scan setting removed (ruling 33) | 2026-12-05 and 06. One writer and one pair of reviewers, two rounds. The gate of places in `identify.ts` gave way to one scan at a time, in the order scans arrive, the turn handed on after a success and after a failure alike; the setting is read by nothing. Both reviewers tried the real server with the variable left set to 4: two photos sent at the same moment were answered one after the other, and a scan behind one that failed was let in. The two unit tests of the new rule fail under every break the reviewers made of it and pass every correct server they wrote. The setting's five routes went from the maps. The second round was wording, in the comment above the tests, in one test's title and in the documents | The whole integration suite is run again once the build's measurements are done |
| Build: the script and the server's requests | 2026-12-06 and 07. One builder and one pair of reviewers, six rounds. A first build ran three copies of the app side by side with a pilot and statistics of its own and took hours for a pass; it was replaced by one script, `app/integ/perf/run.ts` (decisions 36 and 39). The server part of a pass takes about 7 minutes. What the reviews found and what was done: the check's scratch library sat in `/tmp`, a RAM disk, so a write was timed at about a tenth of its real time (a card changed in 0 ms against 8 to 9 ms on disk), and it now sits on a real disk under the user's cache directory; with a fixed number of requests the comparison package's verdict and the requests per second follow `autocannon`'s whole-second clock, not the server, and the figures to read are the latency percentiles; the delete was measured as half adds and is now 1,000 deletes; the server's memory was not recorded and is now, once ready and after the last request (about 1,790 and 2,550 MiB resident). The last three rounds were figures and wording in the manual | |
| Build: the interface's items | 2026-12-06 and 07. One builder and one pair of reviewers, six rounds. A first build timed the interface with a probe of its own and was replaced by the browser's own measurements (decision 37): `app/integ/perf/behaviours-web.ts` and `measures.ts`, with eleven marks in the app's source: seven set where an action is taken, four set through one helper once the frame that shows the result is painted. The interface part of a pass takes about 33 minutes, a whole pass about 40. What the reviews found and what was done: the end of a flow was marked when the result was in the page, before it was laid out and painted (the import of 3,500 rows read 728 ms where it was on screen after 1,216), and is now marked after the painted frame, never before it and usually within about a millisecond after it, later by 21 to 48 ms where the page has tasks queued; the first of an item's 50 runs was often another state (a page's first scan 1,471 ms against 875), so an item now has untimed runs first, one each way where it goes back and forth, and starts on a page that has finished loading what it shows; the proof of the marks agreed with them by construction and was replaced by figures from Chromium's traces; the unit test of the helper let a mark set inside the frame through and now waits for a task of its own. Two runs of unchanged code gave 7 of the 30 items a word, the scans by up to 27% (decision 39). The first timed run of an item was at the top of its 50 more often than chance in the saves before the page was waited for; it moves an item's mean by under about 1%, no cause was found that held | The baseline is saved again, with nothing else running on the machine, once the change of decision 38 is accepted |
| A scan off the server's thread (decision 38) | 2026-12-06 and 07. The model and the search of the index moved into two worker threads, and the stop into `shutdown.ts`, which waits for the workers before it closes anything. On the real server the library loads in 38 ms while two connections scan, where it took 467 ms (Phase 5, Experiment 6), and a stop with scans in work exits 0 with the scan in each worker's hand answered (Experiments 7 and 8) | |
| The cleanup | 2026-12-07. Fourteen rounds of review of that change had grown guards, tests and pages of text for cases no person meets. Two auditors listed them, three agents took them out and two reviewers checked the result. The stop's unit test went from 231 lines to one plain test of 72; two tests of removed settings and a request no device sends went, with their routes; the performance check's manual went from 451 lines to 130 and its scratch folders to one; Phase 5 lost about 160 lines. The reviewers found one fault, in the new test (it passed a stop that does not wait for the workers), and it was fixed. `make check` passes with 286 unit tests, and `make integ` with 240 tests of layer 2a and 2,017 of layer 2b | Reviews are held to three kinds of finding: broken or untrue, lost and needed, still there and not needed |
| Every tile in the page (decision 34) | 2026-12-07. Two investigators, apart, looked up the ways of showing a long list and measured them with the check; both came to `content-visibility: auto` on each tile. Built, it froze the first Tab on a fresh page for about 22 s. Two more investigators, apart, found and showed the cause (Open decisions, entry 34). The rule was taken out again and the tiles stay as they are | Before anything is suggested for a behaviour that is not explained, its cause is found and shown |

#### Model and token use

| Category | Stage | Agent | Model | Input tokens | Cache write tokens | Cache read tokens | Output tokens | Cost (USD) |
|----------|-------|-------|-------|--------------|--------------------|-------------------|---------------|------------|
| 3. Performance guardrail | Scan | Server: the behaviours to time | `claude-opus-5-5` | 118 | 357,961 | 12,137,998 | 122,230 | 6.66 |
| 3. Performance guardrail | Scan | Interface: the behaviours to time | `claude-opus-5-5` | 374 | 1,024,258 | 61,678,766 | 196,200 | 21.38 |
| 3. Performance guardrail | Verify, group A | Both lists of behaviours | `claude-opus-5-5` | 140 | 416,670 | 19,180,201 | 125,467 | 8.43 |
| 3. Performance guardrail | Verify, group B | Both lists of behaviours | `claude-opus-5-5` | 176 | 427,762 | 25,006,459 | 126,085 | 9.66 |
| 3. Performance guardrail | Fix | The scan setting removed (ruling 33): the server, its tests, maps and documents (two rounds) | `claude-opus-5-5` | 348 | 978,031 | 63,310,409 | 182,946 | 21.21 |
| 3. Performance guardrail | Review, group A | The scan setting removed (two rounds) | `claude-opus-5-5` | 436 | 909,593 | 77,345,879 | 162,647 | 23.27 |
| 3. Performance guardrail | Review, group B | The scan setting removed (two rounds) | `claude-opus-5-5` | 516 | 3,124,834 | 96,444,828 | 205,204 | 39.02 |
| 3. Performance guardrail | Build | The performance check: the script (`make perf`) and its server requests by `autocannon`; a first design was built and replaced (six rounds) | `claude-opus-5-5` | 2,306 | 15,867,637 | 657,948,661 | 899,300 | 228.92 |
| 3. Performance guardrail | Build | The performance check: its interface items (LCP, Event Timing, User Timing; 50 runs an item) (six rounds) | `claude-opus-5-5` | 1,288 | 12,667,192 | 295,125,631 | 562,785 | 133.62 |
| 3. Performance guardrail | Fix | A scan must not hold the server (decision 38): the model and the index search in worker threads | `claude-opus-5-5` | 2,552 | 11,027,816 | 656,462,267 | 1,361,131 | 213.66 |
| 3. Performance guardrail | Review, group A | The worker threads (decision 38) | `claude-opus-5-5` | 2,036 | 13,275,241 | 506,764,244 | 911,533 | 185.97 |
| 3. Performance guardrail | Review, group B | The worker threads (decision 38) | `claude-opus-5-5` | 1,994 | 10,301,901 | 480,386,539 | 883,810 | 165.27 |
| 3. Performance guardrail | Review, group A | The performance check: the script and its server requests (six rounds) | `claude-opus-5-5` | 566 | 2,439,934 | 120,041,519 | 287,277 | 41.96 |
| 3. Performance guardrail | Review, group B | The performance check: the script and its server requests (six rounds) | `claude-opus-5-5` | 464 | 3,115,224 | 82,198,197 | 231,688 | 36.65 |
| 3. Performance guardrail | Review, group A | The performance check: its interface items (six rounds) | `claude-opus-5-5` | 770 | 3,692,706 | 215,267,492 | 383,317 | 69.19 |
| 3. Performance guardrail | Review, group B | The performance check: its interface items (six rounds) | `claude-opus-5-5` | 770 | 6,280,305 | 213,255,467 | 380,225 | 81.66 |
| 3. Performance guardrail | Judge | The worker threads: whether a gap in the test of the stop must be closed | `claude-fable-5-2` | 212 | 473,113 | 26,298,470 | 169,884 | 16.79 |
| 3. Performance guardrail | Judge | The worker threads: the test of a second stop, and a stop that acts late | `claude-fable-5-2` | 388 | 527,346 | 61,992,382 | 266,363 | 28.33 |
| 3. Performance guardrail | Scan | Every tile in the page (decision 34): the established ways, tried and measured; investigator A | `claude-opus-5-5` | 678 | 471,725 | 100,437,532 | 197,703 | 26.40 |
| 3. Performance guardrail | Scan | Every tile in the page (decision 34): the established ways, tried and measured; investigator B | `claude-opus-5-5` | 636 | 485,583 | 94,336,046 | 207,916 | 25.46 |
| 3. Performance guardrail | Scan | The cleanup: what nobody needs in the uncommitted work; auditor X | `claude-opus-5-5` | 76 | 233,357 | 5,280,303 | 51,204 | 3.25 |
| 3. Performance guardrail | Scan | The cleanup: what nobody needs in the uncommitted work; auditor Y | `claude-opus-5-5` | 86 | 246,891 | 6,914,324 | 56,452 | 3.75 |
| 3. Performance guardrail | Fix | The cleanup: the server tests and comments | `claude-opus-5-5` | 104 | 170,907 | 6,913,327 | 62,166 | 3.48 |
| 3. Performance guardrail | Fix | The cleanup: the integration tests, the route maps and the performance check | `claude-opus-5-5` | 172 | 552,686 | 16,502,710 | 79,027 | 7.65 |
| 3. Performance guardrail | Fix | The cleanup: the documents | `claude-opus-5-5` | 120 | 210,709 | 8,675,295 | 56,766 | 3.92 |
| 3. Performance guardrail | Review, group A | The cleanup | `claude-opus-5-5` | 200 | 591,099 | 20,480,718 | 87,215 | 8.80 |
| 3. Performance guardrail | Review, group B | The cleanup | `claude-opus-5-5` | 220 | 336,540 | 26,053,331 | 98,492 | 8.86 |
| 3. Performance guardrail | Build | Every tile in the page (decision 34): the CSS rule built and tried; taken out again | `claude-opus-5-5` | 244 | 327,013 | 25,687,928 | 126,889 | 9.31 |
| 3. Performance guardrail | Scan | Every tile in the page (decision 34): the cause of the first Tab taking 22 s; investigator A | `claude-opus-5-5` | 302 | 314,874 | 27,766,028 | 147,253 | 10.07 |
| 3. Performance guardrail | Scan | Every tile in the page (decision 34): the cause of the first Tab taking 22 s; investigator B | `claude-opus-5-5` | 208 | 261,832 | 15,277,450 | 96,580 | 6.30 |
| 3. Performance guardrail | All stages so far | The 30 agents above, together | 28 on `claude-opus-5-5`, 2 on `claude-fable-5-2` | 18,500 | 91,110,740 | 4,025,170,401 | 8,725,755 | 1,448.90 |

One row per agent, read from the session's records on 7 December at
22:53, when none of these agents was running.

### Category 4: UI consistency guardrail

The rules above hold, with fewer stages still. What the check should be
was found out before anything was built, by two investigators working
apart; one agent built it; and a behaviour nobody could explain had its
cause found and shown, again by two investigators apart, before anything
was decided about it.

#### Run record

| Stage | Result | Left open |
|-------|--------|-----------|
| Scan | 2026-12-07 and 08. Two investigators, apart, each came to Playwright's own visual comparison as one command with saved references, and to dropping the November design's measured checks and its "server unreachable" screen. Each rendered a handful of screens again and again (160 and 300 renders): identical. Breaks put in: a button's colour and a font size pass every test of category 2 and are caught by the comparison | What is the owner's: where the references are kept, which sizes |
| Owner | Decisions 40 and 41: the references on the machine, not in git; the phone, the tablet and 1080p | |
| Build | 2026-12-08. One builder: `make ui`, 21 screens and 122 screenshots, about 1.6 minutes a run, 14 MB of references. Compared exactly, three screens that change inside an open sheet did not always render the same (7 of 108 renders) | The cause |
| Cause | 2026-12-08. Two investigators, apart: Chromium's partial raster (Components, section 4), steered on purpose by both, shown from Chromium's and Skia's source and on plain pages. One's first account of the focus ring's corner did not survive the other's runs and was replaced by one that predicted them | |
| Owner | Decision 42: the tool's default tolerance on every screen. The check then passed four runs in a row | The review |
| Review | 2026-12-08. Two reviewers, apart, held to three kinds of finding. Both found a saved reference of the dark library with tiles lacking their picture, and its cause: the tool's wait for two equal screenshots judges by the same tolerance, within which a dark tile with its picture and one without are equal. Both found the filter sheet's Set and Artist lists on no screenshot. Fixed: the pictures on screen are waited for before each screenshot, and a 22nd screen shows the lists. Their breaks showed what the tolerance passes (decision 42); a pixel allowance was measured beside it, and the owner kept the tolerance most projects use. The references were saved anew and four runs passed | |

#### Model and token use

| Category | Stage | Agent | Model | Input tokens | Cache write tokens | Cache read tokens | Output tokens | Cost (USD) |
|----------|-------|-------|-------|--------------|--------------------|-------------------|---------------|------------|
| 4. UI consistency guardrail | Scan | What the check should be: the established way, the screens, breaks put in, renders compared; investigator A | `claude-opus-5-5` | 808 | 514,465 | 159,734,668 | 177,179 | 38.07 |
| 4. UI consistency guardrail | Scan | What the check should be: the established way, the screens, breaks put in, renders compared; investigator B | `claude-opus-5-5` | 472 | 479,963 | 76,543,579 | 157,079 | 20.85 |
| 4. UI consistency guardrail | Build | The screenshot check (`make ui`) | `claude-opus-5-5` | 424 | 508,167 | 75,326,017 | 189,916 | 21.41 |
| 4. UI consistency guardrail | Scan | Why renders of one build differ by a few pixels: the cause found and shown; investigator A | `claude-opus-5-5` | 1,156 | 2,139,342 | 270,351,173 | 475,575 | 74.28 |
| 4. UI consistency guardrail | Scan | Why renders of one build differ by a few pixels: the cause found and shown; investigator B | `claude-opus-5-5` | 774 | 2,095,551 | 162,876,384 | 396,719 | 50.99 |
| 4. UI consistency guardrail | Review, group A | The screenshot check | `claude-opus-5-5` | 344 | 398,640 | 44,359,547 | 142,598 | 13.72 |
| 4. UI consistency guardrail | Review, group B | The screenshot check; a pixel allowance measured | `claude-opus-5-5` | 1,864 | 935,954 | 406,267,336 | 262,818 | 91.20 |
| 4. UI consistency guardrail | All stages | The 7 agents above, together | 7 on `claude-opus-5-5` | 5,842 | 7,072,082 | 1,195,458,704 | 1,801,884 | 310.52 |

One row per agent, read from the session's records on 8 December at
17:46, when none of these agents was running.

### The four categories used: a cleanup of the frontend

The first change made under all four categories. Nothing a person sees
or does was to change.

#### Run record

| Stage | Result | Left open |
|-------|--------|-----------|
| Scan | 2026-12-08. Two investigators, apart, read all of `app/web/src` (39 files, 3,847 lines) for code nothing uses, the same thing written twice and casts a type would remove: 13 and 15 claims, eleven of them the same, each tried in a scratch copy. Neither found a module worth splitting | |
| Fix | Sixteen applied one at a time; the two that were judgement calls, each a few lines longer, were taken out again on the owner's word, leaving fourteen. 3,847 to 3,755 lines; the built JavaScript 173,058 to 172,201 bytes, the CSS 30,966 to 30,621 | |
| Review | Two reviewers, apart, for each claim: nothing changed in what the app does or shows, and each better than before | |
| The four categories | `make check` passes, coverage better in three files; `make integ` passes, 240 and 2,017 tests; `make ui` passes, 22 screens. `make perf`, against the baseline of the day before, showed the cleaned code a median of 13% slower over the interface's items; the unchanged code measured the same night was 15% slower, and the server's requests, which the cleanup does not touch, 12 to 18% slower in all three runs. Cleaned against unchanged the same night, the interface's items differ by a median of 0.0% (-6.7% to +5.1%). On the fourteen that were kept, `make check`, `make ui` and the whole of `make integ` were run again and pass (2026-12-09) | |

#### Model and token use

| Category | Stage | Agent | Model | Input tokens | Cache write tokens | Cache read tokens | Output tokens | Cost (USD) |
|----------|-------|-------|-------|--------------|--------------------|-------------------|---------------|------------|
| Frontend cleanup | Scan | The frontend read whole; each claim tried in a scratch copy; investigator A | `claude-opus-5-5` | 340 | 404,510 | 48,785,030 | 130,946 | 14.40 |
| Frontend cleanup | Scan | The frontend read whole; each claim tried in a scratch copy; investigator B | `claude-opus-5-5` | 310 | 681,311 | 35,392,087 | 124,688 | 12.98 |
| Frontend cleanup | Fix | The sixteen claims applied one at a time; documents and route maps | `claude-opus-5-5` | 262 | 1,126,437 | 31,170,074 | 135,737 | 14.58 |
| Frontend cleanup | Review, group A | Each claim: anything changed, and better than before | `claude-opus-5-5` | 176 | 315,627 | 17,751,899 | 123,951 | 7.61 |
| Frontend cleanup | Review, group B | Each claim: anything changed, and better than before | `claude-opus-5-5` | 162 | 303,135 | 14,491,256 | 115,141 | 6.72 |
| Frontend cleanup | All stages | The 5 agents above, together | 5 on `claude-opus-5-5` | 1,250 | 2,831,020 | 147,590,346 | 630,463 | 56.29 |

One row per agent, read from the session's records on 8 December at
23:32, when none of these agents was running.

The backend (`app/server/src` and `app/shared`, 2,718 lines) was read
the same way by two investigators, apart. Both found it tidy: eight and
nine small claims, and `app.ts` one thing. Five were applied: the added
card's answer built once, `created_at` out of the store's update, code
nothing used, casts a type removes, two lists written once. Two
reviewers, apart, found one of them changing what the server does in
states made by hand (a photo removed without the check that it is
there; the scans folder made in one place), and that part was put back.
2,718 to 2,670 lines; `make check` (283 unit tests), `make ui` and the
whole of `make integ` pass (2026-12-09).

| Category | Stage | Agent | Model | Input tokens | Cache write tokens | Cache read tokens | Output tokens | Cost (USD) |
|----------|-------|-------|-------|--------------|--------------------|-------------------|---------------|------------|
| Backend cleanup | Scan | The backend read whole; each claim tried in a scratch copy; investigator A | `claude-opus-5-5` | 276 | 404,687 | 39,358,199 | 106,535 | 12.03 |
| Backend cleanup | Scan | The backend read whole; each claim tried in a scratch copy; investigator B | `claude-opus-5-5` | 296 | 421,454 | 44,895,766 | 130,277 | 13.69 |
| Backend cleanup | Fix | The five claims applied one at a time; documents and route maps | `claude-opus-5-5` | 232 | 359,029 | 25,798,284 | 107,786 | 9.11 |
| Backend cleanup | Review, group A | Each claim: anything changed, and better than before | `claude-opus-5-5` | 124 | 239,330 | 10,662,288 | 68,371 | 4.70 |
| Backend cleanup | Review, group B | Each claim: anything changed, and better than before | `claude-opus-5-5` | 134 | 205,887 | 9,782,777 | 64,334 | 4.27 |
| Backend cleanup | All stages | The 5 agents above, together | 5 on `claude-opus-5-5` | 1,062 | 1,630,387 | 130,497,314 | 477,303 | 43.80 |

Read on 9 December at 04:21.

### The four categories used: the frontend moved to SolidJS 2

The first change under the four categories that was meant to change the
code's shape: SolidJS 1.9 to 2.0.5, with what the app did by hand given
to the framework where it provides it. `make perf` is what found its
two faults.

#### Run record

| Stage | Result | Left open |
|-------|--------|-----------|
| Scan | 2026-12-09. Two investigators, apart, read SolidJS 2's documentation and its guide for moving from 1.x, and each made the move in a scratch copy, a commit a step: first what must change to run on 2, then each thing the app did by hand that the framework provides. Both copies passed the unit tests, the 22 screens and the 2,017 tests of the interface | |
| Fix | Eight steps in the repository: runs on 2 (`solid-js` 2.0.5 with `@solidjs/web`, `@solidjs/vite-plugin` and `@lucide/solid`); `class` given arrays, `cn` gone; the context without its wrapper; writable derived signals for the effect that reset the card's sheet; the card search as an async memo with `Loading` and `Errored`; a change, a delete and an Add as actions with an optimistic store over the library; the library loaded by an async store; `flush()` before a focus | |
| The four categories, first | `make check`, `make ui` and the interface's 2,017 tests passed. `make perf`, against the commit measured the same morning, did not: opening the app, the library's search and filter, a delete and an Add 20 to 41% slower, and after an import into a loaded library the list shown ten seconds late | |
| Cause | Two investigators, apart, each with a reproduction outside the app. The ten seconds: `refresh` of an async store whose rows have readers; when the answer lands, SolidJS 2.0.5 rescans every reader's dependencies once per field read, which grows with the square of the rows (3,500 rows: one task of 4 to 5 s on a quiet machine, the page frozen; the framework alone, 2.4 to 5.7 s). The slower items: an optimistic store chained over the list made every read of a card's field cost 4 to 5 times a plain store's, and `class` arrays on what each tile draws cost one `classList.add` a name. The runtime alone (the first step) was level with 1.9, and all eleven marks at the same point of their flows | |
| Fix, second | The reload after an import written through the store's setter with `reconcile`, as the reload on return is; the optimistic store over the list replaced by one optimistic value in the card's sheet; one class string on `CardImage` and `Badge` | |
| Review | Two reviewers, apart, of the move and then of the second fix. The move: two sentences no longer true, a memo and a cleanup nothing needed, listeners removed the 1.x way, casts that `Match` replaces. The second fix: Close did nothing while a change was on its way, because the sheet's `open` read the optimistic card; put right | |
| The four categories, last | `make check` passes, 282 tests; the coverage baseline saved anew, `lib/library.ts` from 58 to 79 uncovered lines, all in `createLibrary`, which needs a browser. `make ui` passes, 22 screens. `make integ`: 240 of 240, and 2,016 of 2,017; the one, `2b.cards.review.ambiguous.search` at the tablet, was the test's own race, made to fail on 1.9 as well: it pressed Back while the card search's first answer was on its way, and from 640 px the sheet grows with the list, so the press lands on a result. The test now waits for the answer and passes. `make perf`, the commit and then the tree (the card search and the scans, which the move does not touch, within 5% of each other): opening +1.7%, the library's search -1.1% and +0.9%, the filter -2.3% and +3.8%, the sort -19%, a card's change -31%, a delete +3.8%, an Add -9% and -24%, an import of one row +1.2%, of 3,500 rows into an empty library +18% | The +18%: the price of the library's first load staying in the framework's async store; the owner took it as it is (2026-12-10). A press on Back that lands on a result when the answer arrives under it, on 1.9 and on 2 alike, was left as it is |

A person sees three things differently: after a failed card search the
message stays until the next answer arrives; a first load of the library
that fails shows "Can't reach the server" with "Try again", where it
showed a spinner for ever; and the tile behind an open sheet shows a new
count when the server answers, not at the press. The built JavaScript
went from 172,201 to 250,803 bytes (58 to 85 kB gzip).

#### Model and token use

| Category | Stage | Agent | Model | Input tokens | Cache write tokens | Cache read tokens | Output tokens | Cost (USD) |
|----------|-------|-------|-------|--------------|--------------------|-------------------|---------------|------------|
| SolidJS 2 | Scan | The documentation read, the move made in a scratch copy; investigator A | `claude-opus-5-5` | 598 | 2,076,818 | 138,338,642 | 218,943 | 42.43 |
| SolidJS 2 | Scan | The documentation read, the move made in a scratch copy; investigator B | `claude-opus-5-5` | 630 | 1,580,393 | 162,252,811 | 272,341 | 45.80 |
| SolidJS 2 | Fix | The eight steps, then the second fix; documents and route maps | `claude-opus-5-5` | 540 | 2,651,559 | 122,538,895 | 232,018 | 42.41 |
| SolidJS 2 | Review, group A | The move, then the second fix | `claude-opus-5-5` | 466 | 2,234,785 | 97,503,028 | 169,400 | 34.06 |
| SolidJS 2 | Review, group B | The move, then the second fix | `claude-opus-5-5` | 292 | 1,840,026 | 48,343,796 | 125,046 | 21.37 |
| SolidJS 2 | Scan | The cause of the slower items and of the import's ten seconds; investigator A | `claude-opus-5-5` | 850 | 668,507 | 198,465,563 | 291,031 | 48.86 |
| SolidJS 2 | Scan | The cause of the slower items and of the import's ten seconds; investigator B | `claude-opus-5-5` | 730 | 682,864 | 167,463,431 | 253,060 | 41.97 |
| SolidJS 2 | Scan | The cause of the one test that failed | `claude-opus-5-5` | 160 | 252,427 | 14,267,777 | 114,104 | 6.40 |
| SolidJS 2 | All stages | The 8 agents above, together | 8 on `claude-opus-5-5` | 4,266 | 11,987,379 | 949,173,943 | 1,675,943 | 283.30 |

Read on 9 December at 16:15.

### The four categories used: the server upgraded to Hono 5

Hono 4.13 to 5.0.0 and `@hono/node-server` 2.1.1 to 2.1.11, with what the
server did by hand given to the framework where it provides it.

#### Run record

| Stage | Result | Left open |
|-------|--------|-----------|
| Scan | 2026-12-09. Two investigators, apart, read Hono 5's documentation, its guide for moving from 4 and the adapter's release notes, and each made the upgrade in a scratch clone, a commit a step. Both: the server runs on the new versions with no change to its code, and three of its answers change with them (Phase 5, checklist) | |
| Fix | Five steps: the two packages; Hono's `HTTPException` in place of the server's own `HttpError`; `c.req.bytes()` and Hono's `Context` in place of a conversion and two types written by hand; the test and twelve route maps that described the three answers, each from the real server on Hono 4 and on 5; the interface's client as Hono's typed client (`hc`), the API one chained group with `hono/validator` on its four queries. The server's answers were probed before and after each step (107, 492 and 44 requests): none differs but the three | |
| Review | Two reviewers, apart: each step better than before, and one fault, shown by each with a run. Hono 5 routes a path that holds a line feed, and the request log printed the decoded path, so one request wrote several log lines, among them lines for requests nobody sent. Put right: the log prints the path as it was sent, as Hono's own logger does | |
| The four categories | `make check` passes, 282 tests. `make integ` passes, 240 and 2,017 tests. `make ui` passes, 22 screens (run before the log's line was put right, which changes nothing the interface shows). `make perf`, the commit before and then the tree: the server's requests level (a scan identified in 480 and 484 ms, the library loaded in 58 and 53, a card search in 11 and 9), opening the app +0.6%, the scans -4.6% to +0.5%; items the upgrade cannot touch (the photo switch, the Filters sheet) moved by up to 10% between the two runs, and no item moved by more | Kept by hand, since Hono has nothing for it or its own would change an answer: the stop routine, the log's format, the cache header, the check of a JSON body |

The built JavaScript went from 250,806 to 255,552 bytes (85.4 to 87.2 kB
gzip): the typed client.

#### Model and token use

| Category | Stage | Agent | Model | Input tokens | Cache write tokens | Cache read tokens | Output tokens | Cost (USD) |
|----------|-------|-------|-------|--------------|--------------------|-------------------|---------------|------------|
| Hono 5 | Scan | The documentation read, the upgrade made in a scratch clone; investigator A | `claude-opus-5-5` | 322 | 1,350,629 | 47,344,265 | 129,336 | 18.81 |
| Hono 5 | Scan | The documentation read, the upgrade made in a scratch clone; investigator B | `claude-opus-5-5` | 1,624 | 664,712 | 443,314,772 | 278,091 | 97.55 |
| Hono 5 | Fix | The five steps, then the log's line; documents and route maps | `claude-opus-5-5` | 416 | 1,927,046 | 68,938,225 | 167,523 | 26.77 |
| Hono 5 | Review, group A | The upgrade, step by step, and the log's line | `claude-opus-5-5` | 192 | 611,465 | 21,334,855 | 70,339 | 8.73 |
| Hono 5 | Review, group B | The upgrade, step by step, and the log's line | `claude-opus-5-5` | 234 | 587,412 | 24,098,836 | 89,241 | 9.54 |
| Hono 5 | All stages | The 5 agents above, together | 5 on `claude-opus-5-5` | 2,788 | 5,141,264 | 605,030,953 | 734,530 | 161.40 |

Read on 9 December at 19:21.

### The four categories used: every dependency at its latest version

2026-12-10. The twelve packages of `app/` that were behind, one at a
time, each after its own release notes were read, with `make check` and
what the package reaches run before the next: `sharp` 0.35.6,
`@playwright/test` 1.65.2, `tailwindcss` and `@tailwindcss/vite` 4.3.5,
`hyparquet` 1.34.3, `vite` 8.4.2, `onnxruntime-node` and
`onnxruntime-web` 1.31.1, `@biomejs/biome` 2.6.10, `@types/node` 26,
`ttest` 4.0.0, `typescript` 7.0.2, and pnpm 12.28.0 (`packageManager`).
None needed a change to the app's code, and none was put back. Biome 2.6
formats Markdown, so the three manuals under `app/integ/` went through
its formatter, and three of its newly recommended rules misread test
code in six places, each now with a `biome-ignore` and its reason.

On the last state: `make check` passes, 282 tests; `make integ` passes,
240 and 2,017 tests; `make ui` passes, 22 screens; `make parity` is the
same before and after `onnxruntime` (mean 0.99948, 98 of 100); the
container image builds and identifies a photo. `ttest` 4 gives the
performance check the same figures from the baseline's 61 pairs of
samples. The scanner's wasm file is 887 kB bigger (`onnxruntime-web`),
the built JavaScript 255,552 to 257,830 bytes. `make perf` was not run
on these before the commit.

| Category | Stage | Agent | Model | Input tokens | Cache write tokens | Cache read tokens | Output tokens | Cost (USD) |
|----------|-------|-------|-------|--------------|--------------------|-------------------|---------------|------------|
| Dependencies | Fix | The twelve packages, one at a time, each with its checks | `claude-opus-5-5` | 986 | 510,225 | 161,947,863 | 183,420 | 38.61 |

Read on 10 December at 03:14.

### The four categories used: no telemetry, Node 26, a smaller container

2026-12-10. Three changes, kept apart (Phase 5, checklist, has each in
full).

- **No telemetry.** Weighing the container's image brought it out:
  `onnxruntime-node` uploads to Microsoft once in every process and keeps
  a device id, on by default. Two investigators, apart, each traced the
  server's connections and found the same; the switch works only from
  the main thread, so the server's code sets it there, with a test for
  each place that fails without it. The interface asks no other host for
  anything but card art.
- **Node 26**, the LTS line since October, with no change to the code:
  `make check` (284 tests), `make integ` (240 and 2,017), `make ui` (22
  screens) and `make parity` pass on 26.15.0 as on 24.
- **The container**, 317 MB to 267 MB, on Google's distroless Node 26.
  The two investigators built and ran every base that can be held at
  Node 26: none is smaller (Node 26's own binary is 26 MB bigger than
  24's, and Alpine cannot run `onnxruntime-node`).

`make perf` was not run on these before the commit, nor on the
dependencies; the baseline is still the one of 8 December.

| Category | Stage | Agent | Model | Input tokens | Cache write tokens | Cache read tokens | Output tokens | Cost (USD) |
|----------|-------|-------|-------|--------------|--------------------|-------------------|---------------|------------|
| Telemetry, Node 26, container | Scan | The image weighed, every base built and run, the server's connections traced; investigator A | `claude-opus-5-5` | 518 | 862,475 | 65,687,565 | 274,667 | 22.95 |
| Telemetry, Node 26, container | Scan | The image weighed, every base built and run, the server's connections traced; investigator B | `claude-opus-5-5` | 632 | 882,094 | 100,530,625 | 310,997 | 30.74 |
| Telemetry, Node 26, container | Fix | The switch and its tests; Node 26 and every check on it | `claude-opus-5-5` | 268 | 772,622 | 36,124,531 | 138,729 | 13.86 |
| Telemetry, Node 26, container | All stages | The 3 agents above, together | 3 on `claude-opus-5-5` | 1,418 | 2,517,191 | 202,342,721 | 724,393 | 67.55 |

Read on 10 December at 05:39.

### The four categories used: many cards scanned in a row, and the card found on the server

2026-12-11 to 13. Four changes to the scan, one on top of the other
(Phase 5 has each in full: Experiments 9 to 12, decisions 35 to 38).

- **Many cards in a row** (decision 35). Photos are taken or chosen one
  after another and worked on meanwhile; a list shows every scan with its
  result, and one press adds those that are ready.
- **One model in one worker** (decision 36). The pool of scan workers,
  each with its own copy of the model, gave way to one worker that takes
  the scans in turn, as the projects that run `onnxruntime-node` on a
  server do, and glibc was told to give back what loading the model
  leaves. The container at rest went from 1.72 to 1.74 GiB down to 843
  to 846 MiB.
- **The page kept free** (decision 37). The owner's first use found the
  whole interface frozen while photos were worked on. None of the four
  categories had seen it: every test ran on a fast desktop, and the
  harness's actions wait for the page's thread. The photo's preparation
  went into a worker of the page, and two checks now state it: an
  integration test on the browser's long tasks
  (`2b.cards.scans.answers`) and an item of the performance check, a
  press while photos are worked on (`scanner-press`).
- **The server finds the card** (decision 38). Both ways were built and
  measured side by side, and the owner chose the server: the page only
  shrinks the photo and uploads it, the server finds the card in a worker
  of its own and identifies it as before. The browser no longer
  downloads the detector and its runtime (25 MB); a fresh page's first
  scan takes 0.8 to 1.0 s where it took 1.3 to 7.9 s; the container's
  image went from 267 to 252 MB and its memory at rest from 842 to
  872 MiB. On a 30 Mbit/s link fifteen photos take 8.8 s where they took
  7.3 s, the upload being larger.

On the last state (commit `f6567bf`): `make check` passes, 305 tests;
`make integ` passes, 238 and 2,110 tests, and the route check with it;
`make ui` passes, 23 screens, the references of the nine scanner screens
that changed saved anew; the container image builds, and finds and
identifies photos. The performance baseline was saved again there, 49
items (the two that served the detector and its runtime to the browser
gone; a find and two presses new). Against the baseline of the day
before, a 12 MP scan went from 590 to 456 ms and a page's first scan from
851 to 492 ms; the two runs are a day apart, so that is a direction and
not a measure.

| Category | Stage | Agent | Model | Input tokens | Cache write tokens | Cache read tokens | Output tokens | Cost (USD) |
|----------|-------|-------|-------|--------------|--------------------|-------------------|---------------|------------|
| Many cards in a row | Scan | How the scanner should take many photos; investigator A | `claude-opus-5-5` | 110 | 300,440 | 10,322,273 | 55,382 | 4.67 |
| Many cards in a row | Scan | How the scanner should take many photos; investigator B | `claude-opus-5-5` | 114 | 285,980 | 9,882,563 | 47,075 | 4.35 |
| Many cards in a row | Fix | The scanner, the queue, their tests and documents | `claude-opus-5-5` | 832 | 1,500,136 | 222,176,518 | 366,765 | 59.27 |
| Many cards in a row | Review, group A | The scanner and the queue | `claude-opus-5-5` | 206 | 397,424 | 27,765,734 | 78,691 | 9.11 |
| Many cards in a row | Review, group B | The scanner and the queue | `claude-opus-5-5` | 254 | 403,490 | 33,710,789 | 95,950 | 10.68 |
| Many cards in a row | All stages | The 5 agents above, together | 5 on `claude-opus-5-5` | 1,516 | 2,887,470 | 303,857,877 | 643,863 | 88.08 |
| One model in one worker | Scan | The server's memory measured, and how other projects run the model in parallel; investigator A | `claude-opus-5-5` | 626 | 4,253,187 | 91,882,516 | 256,322 | 44.77 |
| One model in one worker | Scan | The server's memory measured, and how other projects run the model in parallel; investigator B | `claude-opus-5-5` | 554 | 2,643,381 | 69,921,617 | 204,842 | 31.30 |
| One model in one worker | Fix | One scan worker, the thread count, glibc's setting; tests and documents | `claude-opus-5-5` | 1,022 | 1,331,020 | 243,979,470 | 296,687 | 61.39 |
| One model in one worker | Review, group A | The one worker and its measurements | `claude-opus-5-5` | 324 | 623,852 | 36,363,013 | 123,018 | 12.85 |
| One model in one worker | Review, group B | The one worker and its measurements | `claude-opus-5-5` | 620 | 409,260 | 94,004,894 | 170,294 | 24.26 |
| One model in one worker | All stages | The 5 agents above, together | 5 on `claude-opus-5-5` | 3,146 | 9,260,700 | 536,151,510 | 1,051,163 | 174.57 |
| The page kept free | Scan | The cause of the frozen interface, and the ways out tried; investigator A | `claude-opus-5-5` | 376 | 1,512,274 | 48,499,943 | 198,067 | 21.22 |
| The page kept free | Scan | The cause of the frozen interface, and the ways out tried; investigator B | `claude-opus-5-5` | 466 | 1,297,503 | 67,346,962 | 210,193 | 24.16 |
| The page kept free | Fix | The page's worker, the two checks, documents | `claude-opus-5-5` | 1,186 | 1,053,540 | 317,058,871 | 302,212 | 74.73 |
| The page kept free | Review, group A | The page's worker and the two checks | `claude-opus-5-5` | 382 | 726,042 | 45,773,427 | 141,861 | 15.62 |
| The page kept free | Review, group B | The page's worker and the two checks | `claude-opus-5-5` | 404 | 399,661 | 56,596,624 | 141,265 | 16.14 |
| The page kept free | All stages | The 5 agents above, together | 5 on `claude-opus-5-5` | 2,814 | 4,989,020 | 535,275,827 | 993,598 | 151.87 |
| The server finds the card | Scan | Both ways built and measured side by side; investigator A | `claude-opus-5-5` | 308 | 346,043 | 36,751,673 | 162,594 | 12.33 |
| The server finds the card | Scan | Both ways built and measured side by side; investigator B | `claude-opus-5-5` | 446 | 405,048 | 57,608,240 | 201,562 | 17.58 |
| The server finds the card | Fix | The find and its worker, the page's shrink, tests, checks and documents; then the reviews' corrections | `claude-opus-5-5` | 1,864 | 1,891,071 | 481,790,357 | 572,429 | 117.27 |
| The server finds the card | Review, group A | The find, by hand and through the scanner | `claude-opus-5-5` | 258 | 512,954 | 46,224,018 | 137,992 | 14.57 |
| The server finds the card | Review, group B | The find, by hand and through the scanner | `claude-opus-5-5` | 280 | 499,496 | 50,708,685 | 140,121 | 15.44 |
| The server finds the card | All stages | The 5 agents above, together | 5 on `claude-opus-5-5` | 3,156 | 3,654,612 | 673,082,973 | 1,214,698 | 177.19 |
| All four changes | All stages | The 20 agents above, together | 20 on `claude-opus-5-5` | 10,632 | 20,791,802 | 2,048,368,187 | 3,903,322 | 591.71 |

Read on 13 December at 19:47.

### The four categories used: limits, a refreshed index, no personal details

2026-12-13 and 14. Work of the main session, with agents only to read
documentation and to audit.

- **Limits on the container** (Phase 5, decision 39, Experiment 13): 4
  CPUs and 2 GiB in the Compose file, and the server's threads within the
  CPU limit. `make check` passes, 306 tests; the container measured
  before and after.
- **The index refreshed** (Phase 1, Validation): 114,818 to 114,829
  rows. `make parity` and the whole of `make integ` pass on it (238 and
  2,110 tests).
- **Personal details.** The owner found their home directory's path in
  the repository. It and the machine's LAN address had come in with the
  first commit of Phase 6, in a file the measuring script writes and in
  the route maps' notes; both were taken out there and the commits after
  it replayed, before any of them was pushed. Two auditors, apart, then
  went through every file of every commit, the built interface, the
  container image and the data bundle: the repository, its history and
  the image hold none; the data bundle did, in the detector model's
  description (written by the exporting library) and in the archive's
  owner fields, both now gone (Phase 5, checklist, Packaging).

| Category | Stage | Agent | Model | Input tokens | Cache write tokens | Cache read tokens | Output tokens | Cost (USD) |
|----------|-------|-------|-------|--------------|--------------------|-------------------|---------------|------------|
| Limits, the index, personal details | Scan | Five pages of documentation read (Hono's client, Compose's limits, onnxruntime's threads, Biome's Solid rules and plugins), priced at the Opus rate | `claude-haiku-5-5` | 36 | 268,566 | 414,107 | 19,964 | 1.82 |
| Limits, the index, personal details | Review, group A | Every file, commit and shipped artefact searched for personal details | `claude-opus-5-5` | 226 | 192,942 | 12,267,852 | 60,976 | 4.64 |
| Limits, the index, personal details | Review, group B | Every file, commit and shipped artefact searched for personal details | `claude-opus-5-5` | 168 | 192,525 | 9,565,647 | 57,456 | 4.03 |
| Limits, the index, personal details | All stages | The 7 agents above, together | 5 on `claude-haiku-5-5`, 2 on `claude-opus-5-5` | 430 | 654,033 | 22,247,606 | 138,396 | 10.49 |

Read on 14 December at 18:12.

## Components

### 1. Local function unit tests

One function or class at a time, with no server process, no data
directory and no browser. This is what `make check` runs.

The first run of the Methodology took the suite from 92 tests to 225
(159 server, 66 web); the Run record has each stage. What is left:

- **Still not covered**: the parquet loader in `metadata.ts` and
  `index.ts`, the process start. Both belong to layer 2a. No parquet
  file is committed for a unit test (owner's decision).
- **Deliberately not unit-tested**: code that needs a DOM, a canvas or the
  service worker (`yolo.ts`, `scan-pipeline.ts` but for the one function
  named below, the canvas half of `rectify.ts`, `sw.js`, every
  component). It goes to the browser layers. A unit test may stand in
  for one browser global with trivial behaviour, such as `fetch` or
  `localStorage`, in about fifteen lines; nothing that imitates the DOM.
  The downscale of a photo to 2048 px on its long side (`fileToBitmap`
  in `scan-pipeline.ts`) is arithmetic on a size that no browser test
  can see, so it has a unit test, with `createImageBitmap` stood in for
  by sizes alone.
- **Generated inputs, for CSV only** (the owner's decision): a
  write-then-read check over generated inputs is a unit test for CSV,
  where a wrong character silently corrupts an import or an export. For
  the URL view and for set + number it is not written: the unit tests
  already carry their awkward examples, and the integration tests of
  category 2 take both through the real app. For that to hold, the
  routes there that carry a value through the URL or a search must use
  awkward real values (an artist with a comma, a set name with an
  ampersand, a collector number with a letter or a star).
- **Guardrail, part of `make check`**: a coverage floor
  per file, measured with Node's built-in coverage, so a new function
  cannot land untested. No percentage is typed in: the floor is each
  file's coverage on the last accepted run, kept in
  `app/baselines/coverage.json`. What is compared is the count of
  uncovered lines, branches and functions, not the percentage: deleting
  tested code lowers a percentage while leaving nothing untested
  (`filters.ts` went from 96.47 % to 96.34 % of branches with the same
  three uncovered). `make coverage` (`app/scripts/coverage.mjs`) runs the
  unit tests under coverage and fails when a file's uncovered count
  rises, when a source file is not in the baseline, or when a file in the
  baseline is no longer loaded by any test; `pnpm coverage --update`
  accepts the current counts. A file that tests load more than once has
  one record per load: a line or function counts as covered when any
  load ran it, and its branches are those of the load that left the
  fewest uncovered, because Node numbers branches afresh in each load.

`app/baselines/` is where measured baselines are kept, so they outlive
the session that measured them. It holds the coverage baseline. The
performance check keeps its own beside its script,
`app/integ/perf/baseline.json`. The screenshot check keeps its
references on the machine, not in git (section 4).

### 2. Runtime integration tests

Two layers. Both run against the real server process on a scratch
`DATA_DIR` holding the real index and models; neither uses a stand-in.

| Layer | Driven by | Question |
|-------|-----------|----------|
| 2a. Backend | HTTP requests sent straight to the server, from a Node script | Does the server do the right thing for every request, in every state it can be in? |
| 2b. Interface and backend | Headless Chromium at the five viewports of Configuration, with touch input at the phone and the tablet | Does a person get the right result through the interface, and do the screen and the server agree? |

Each layer has its own job. 2a owns the server alone: every endpoint,
every kind of input, what is stored afterwards, and the cases only a
direct request can reach (a malformed request, a repeated request, two at
once, a photo that cannot be saved). 2b owns what a person does and sees,
and does not repeat 2a's inputs; when a 2b test fails and 2a passes, the
fault is in the interface. 2a differs from the route tests in category 1:
those call the app in-process with a stand-in identifier, while 2a starts
the real process with the real model, index and files.

2a also owns the start of the process, and with it the parquet loader.
The real metadata file covers the normal case on every start. The cases
it cannot reach (older column names, attribute columns that are missing,
a required column that is missing) use small parquet files generated per
run by the training environment, and the server is started on each.

**Routes are discovered, not listed.** Agents map the app before any test
is written:

- For 2a: every endpoint, every class of input it accepts or refuses, and
  every state of the library it can meet (empty, the printing owned, owned
  in the other foil, with and without a photo).
- For 2b: every screen and sheet state and every action available in it,
  read from the component code and confirmed by crawling the running app,
  activating every enabled control in every state reached.

The result is a map of states and the transitions between them, kept in
the repository. Everything of the integration tests lives in
`app/integ/`: `routes/` holds the maps, one JSON file per map with each
route's verdicts (does it repeat, is it stated, can a person meet it);
`server/` holds the tests of layer 2a and `web/` those of layer 2b. Only
the validator reads the maps; the app never does. Paths through an app
have no end, so "every route" is defined on the map:

1. every transition, at least once;
2. every pair of transitions that touch the same stored state, in both
   orders;
3. for every transition that writes, each way it can fail.

Each route gets a test that asserts the expected behaviour, taken from
the documentation, the code comments or the API contract. Where those are
silent the route goes on a list for the owner; what the app happens to do
today is not pinned. Every route on the map says what is done with it:
a test of its own, another route's test that covers it, or left, with
the reason. A route to be tested that has no test, or a test that names
no route, fails the check. A route that
carries a value through the URL or through a search uses an awkward real
value from the index, since these routes are what guards the URL view
and the set + number rule against a character they mishandle.

The map and the tests are produced with the Methodology above: the scan
is the mapping, two groups verify that each route is real and its
expectation specified, one group writes, two groups review.

After every route the database is compared with the scans directory (one
row per printing + foil, a photo file for each card that claims one and
no others, name, set and number matching the printing id), and in 2b the
grid is compared with `/api/library`.

A missing index or model file needs no test of its own: the server does
not start, so the run fails.

### 3. Runtime performance guardrail

The same two layers as category 2, on the same real server: 3a times
requests sent straight to the server, 3b times the interface in headless
Chromium.

**Behaviours are discovered, not listed.** What is timed comes from the
routes on the maps that category 2 produces: 3a from the routes of 2a,
3b from those of 2b, and the server's start counts as a route. Many
routes run the same costly code, and many cost nothing a person waits
for, so the routes are reduced to behaviours: the distinct pieces of
work a person waits for. For each the agents find, from the code, what
its cost depends on (the size of a photo, a first scan against a later
one, a weak match, two devices at once) and time it under the
conditions real use has. The library is the size the owner set, about
3,500 cards, and no smaller one; the processor is not slowed, since a
slowed run measures the same code (decisions 32 and 35). Time and memory
are recorded on every run.

**One command, and the first run is the baseline.** `make perf` starts
one server of the working tree on a scratch library of 3,500 cards and
measures every behaviour once. With no saved file the results are saved
as the baseline, `app/integ/perf/baseline.json`; with one, every figure
is shown against it. `UPDATE=1` saves a new baseline. The script is
`app/integ/perf/run.ts` and its manual `app/integ/perf/README.md`.

- **The server** is benchmarked with `autocannon`, used as its manual
  documents (decision 36): one call for each request, sending a fixed
  number of requests (1,000; 100 for a scan, the import of the whole
  library and a file of megabytes) on two connections, the owner's two
  devices. The result the tool returns is the measurement: the latency
  percentiles and the requests per second. A saved result and a new one
  are compared by `autocannon-compare`, the package of the tool's
  author. The server's start is timed over ten starts.
- **The interface** is measured by the browser's own measurements
  (decision 37), each item 50 times. A saved run and a new one are shown
  with the change of the mean and its 95% confidence interval, computed
  by the `ttest` package.
- **A report, not a gate.** Two runs of unchanged code differ by up to
  about 15% for a request and up to 27% for a scan in the interface on
  the machine the check runs on (decision 39). The check prints its
  table and the comparisons and never fails by a verdict.

Medians are still recorded here for each accepted change, as history.
The only numbers on record are Phase 5 Experiment 3 (startup 0.9 s, scan
round trip 253-269 ms, `/api/search` 6 ms). They were taken against
`/api/scan`, which `/api/identify` has since replaced, and against
107,782 vectors where the index now has 114,818 rows.

### 4. UI consistency guardrail

`make ui` renders 22 screens, every state a person sees whose drawing
differs from the others', at the phone, the tablet and 1080p (2K and 4K
draw 1080p's layout), in light and dark, and compares each with its
reference by Playwright's own `expect(page).toHaveScreenshot()`, on the
harness of category 2. Code and manual: `app/integ/ui/`.

- The first run on a Chromium saves the references and says so; later
  runs compare; `UPDATE=1` saves them anew, once a person has looked.
  They stay on the machine, not in git (the owner's decision), a folder
  per Chromium version: a reference fits one browser and its fonts.
- The comparison is the tool's, with its default tolerance (`threshold`
  0.2), as most projects have it (the owner's decision); a difference
  beyond it fails the run. Compared exactly, about 6 of 100 renders of
  three screens differed, in 6 to 39 pixels at a rounded edge or in a
  few columns of a scaled photo: Chromium redraws only the changed
  rectangle of a tile and keeps two copies of each, so which drawing is
  on screen depends on timing. The default takes that in, and with it
  small changes of colour (Open decisions, entry 42).
- A library of 31 cards, all card art the harness's stand-in picture;
  nothing masked. Before each screenshot the pictures on screen are
  waited for: the tool's own wait for two equal screenshots judges by
  the same tolerance, and in the dark theme a tile with its picture and
  one without are within it. The tool stops animations; at 1080p the
  mouse is moved off what it pressed; the import's notice is kept by
  holding the page's clock.

Superseded: the November design measured each screen in the page and
compared it with the last accepted commit, rendered beside it, within a
measured tolerance. Two investigations (2026-12-07) found its breakpoints
and sheets tested by category 2 and the rest caught by a screenshot
comparison. Dropped, with its "server unreachable" screen (never drawn).

### 5. Browser harness

Categories 2 to 4 drive a real Chromium with Playwright (the owner's
decision, 2026-11-29). It is one development dependency, approved for
these categories only, and it replaces the plan below.

What the checks need, and where it comes from:

| Need | Playwright |
|------|------------|
| Waiting for a condition, in place of fixed sleeps | Built in |
| Assertions and a pass or fail exit code | Built in |
| Network capture, and request interception (to drop a response and to serve card art locally) | Built in |
| Touch input | Taps built in; a swipe goes through the same DevTools commands as Experiment 1 |
| Timing collection | Through the page and the DevTools session |
| A loop over viewports and themes | Built in |

The viewports stay the ones in Configuration, given to Playwright as
plain numbers. `app/scripts/screenshot.mjs` stays as the tool for looking
at the app by hand (`skills/verify-ui`). Playwright drives the Chromium
already installed, without downloading its own. Checked 2026-11-29 from
a scratch install outside the repository: Playwright 1.65.1 launched
Chromium 157.0.8103.78 through `executablePath`, at 440x956 with scale
factor 3 and touch, through the LAN address (an insecure context, as on
the phone). It intercepted the two card-art requests, opened a card by a
tap, dismissed the sheet by a real swipe sent through the DevTools
session, and saw the API calls of a reload. The dependency was added to
the repository with the harness (`@playwright/test` 1.65.1, pinned).

The harness as built is `app/integ/`; its manual, which every test
writer follows, is `app/integ/README.md`. What it settles for every
test:

- **One real server per test, on scratch data.** A test starts the
  server process on a data directory of its own that links `DATA_DIR`'s
  index and models. The web app is built once per run, outside
  `app/dist`, and the test photos are generated per run by the seeded
  scene script.
- **One bound, measured and not typed in.** Every awaited event has the
  same bound, read from `app/integ/measured.json`; no test passes a
  timeout or waits a fixed time. `harness/measure.ts` measures it on the
  machine. A job is one test's worth of work: a server's start, an
  identify request, opening the app, a scan, an add and the server's
  stop. Rounds
  of as many jobs at once as memory allows are taken, one round and
  then as many again as have been taken, until no single event of the
  new rounds is past the longest whole job of the rounds before. The
  bound is that longest job: no single wait may take longer than a whole
  test's worth of work has taken. The rule replaced one built on the
  single largest event, which moved from 3.5 to 61.6 s between
  measurements of one machine; the study is in
  `app/integ/stopping-rule.json`.
- **Something that must not happen is looked for on the page's clock.**
  A test that expects a sheet to stay open, or nothing to be sent or
  stored, takes the page's clock before the action and runs it out with
  the harness's helper before it looks, so that a timer or a fade the
  action started has ended. The helper refuses a page whose clock was
  not installed. With the clock installed the page reads a touch
  event's time from the clock, so a gesture whose speed decides keeps
  the real clock.
- **Places.** As many tests run at once on the machine as the bound was
  measured at, shared by every run that reads the same measurement.
- **After every route** the database is compared with the scans
  directory, and in 2b the grid with `/api/library`.
- **The check of the maps against the tests** ends every run: a route to
  be tested with no test, a test that names no route, and a test run at
  a viewport its route does not list each fail the run.

Three things the harness does that a person's browser does not, the
first two found in the verify stage of category 2 and the third in the
review of the harness; a test must allow for each:

- Playwright starts Chromium with `--disable-ipc-flooding-protection`
  (in its list of default switches), which turns off the browser's limit
  on how often a page may rewrite its address. The library search writes
  the address on every keystroke, so a test of the address under fast
  typing passes in the harness for a reason that is not true of a real
  browser. A judge saw 200 of 260 characters reach the address with the
  switch removed. Such a test launches without that switch.
- `page.route` turns the browser's HTTP cache off for the page. A test
  about what a reload fetches again blocks card art by a host rule at
  launch, not by `page.route`.
- Playwright starts Chromium with `--disable-back-forward-cache`, so a
  page left by a navigation and come back to with Back or Forward is
  always loaded again, where a person's browser may show it as it was
  left. A test says nothing of a page restored from that cache.

Superseded plan: `screenshot.mjs` was to gain all of the above itself
through DevTools protocol calls, with no new dependency. Most of that
list is what Playwright already does.

The unit tests need no framework beyond Node's own runner (`node:test`,
`node:assert`, its mocks and its coverage). Vitest was considered and
set aside: its gain is testing components in a simulated browser, and
the interface is tested in a real one against the real server.

Unit tests stay in `make check`; categories 2 to 4 each have a Makefile
target that needs `DATA_DIR` and Chromium (`make integ`, `make perf`,
`make ui`).

## Configuration

### Reference environment

| Setting | Value |
|---------|-------|
| Browser | Headless Chromium (157.0.8103.78 when Experiment 1 ran), fresh profile per run |
| Server | The real process on a scratch `DATA_DIR`: the real index and models, a new database and scans directory |
| Origin | The machine's LAN address, not `127.0.0.1`. The phone opens the app over plain http, an insecure context (Phase 5, plain-http operation); Chromium treats `127.0.0.1` as a secure one |
| Photos | Generated at the start of each run by `training/scripts/tools/make_test_scenes.py` from a committed list of scenes; no photo is stored. The script is seeded: two runs gave byte-identical files (checked 2026-11-28). It reads the Scryfall image folder under `training/_data`, which is not in git |

### Viewports

| Device | Viewport (CSS px) | Scale factor | Card grid |
|--------|-------------------|--------------|-----------|
| iPhone 16 Pro Max | 440x956 | 3 | 3 columns |
| iPad Pro 13 | 1032x1376 | 2 | 5 columns |
| 1080p | 1920x1080 | 1 | 6 columns |
| 2K | 2560x1440 | 1 | 6 columns |
| 4K | 3840x2160 | 1 | 6 columns |

The phone and the tablet are Chrome DevTools' own device presets, with
the size and scale factor from its device list (`EmulatedDevices.ts`,
read 2026-11-28). A preset is only those numbers, and the script sets
them over the protocol. DevTools has no desktop presets, so the other
three rows are plain sizes. The column counts were measured in headless
Chromium.

`screenshot.mjs` fixes the scale factor at 2 today; at that setting a 4K
capture would be 7680x4320. Two layouts of the card grid are not in the
matrix: two columns (below 400 px, measured at the iPhone 16 preset,
393x852) and four columns (640 to 1023 px, measured at the iPad Mini
preset, 768x1024).

### Determinism

- Card art loads from `cards.scryfall.io`; those requests are intercepted
  and served from local files.
- Reduced motion is emulated, which the stylesheet already honours, so no
  sheet is captured mid-animation.
- The app uses the system font, so screenshots from two machines cannot
  be compared: the references of category 4 belong to the machine and
  its Chromium (Components, section 4).

## Experiments

### Experiment 1: A real swipe in headless Chromium

#### Hypothesis
Raw touch input sent through the DevTools protocol reaches the page as
trusted events and operates the sheet's swipe-to-close, so the gesture can
be tested without events dispatched from page script.

#### Setup
- Chromium 157.0.8103.78, `--headless=new`, 430x932 at scale factor 2,
  touch emulation on (`Emulation.setTouchEmulationEnabled`).
- Fresh build served by the real server on a scratch data directory with
  the real index (114,818 rows) and an empty library.
- The Sort sheet opened (top 560 px, height 372 px), then
  `Input.dispatchTouchEvent`: a touch start on the sheet header, moves,
  and a touch end. A capturing listener recorded what the page received.

#### Results

| Input | Result |
|-------|--------|
| 300 px down in ten 30 px moves, 16 ms apart | 12 events (start, 10 moves, end), all trusted; `translateY(150px)` on the sheet after the fifth move; sheet closed |
| 60 px down in six 10 px moves, 80 ms apart | Sheet stayed open |
| `Input.synthesizeScrollGesture` (touch, 300 px) | The command answered; its effect on the sheet was not checked |

#### Verdict
Adopted: sheet gestures are tested with `Input.dispatchTouchEvent`. This
supersedes the Phase 5 note, repeated in `skills/verify-ui`, that headless
Chromium does not answer gesture synthesis and real swipes cannot be
exercised; both are corrected when the harness gains its touch step.

## Validation

Starting point, 2026-11-28: `make check` passes with 92 tests (65 server,
27 web).

Behaviour observed with that suite green. Rows 1 to 6 were run in-process
against the app with the test helpers, not yet in the browser; rows 7 and
8 used the pure functions and the real index metadata (114,818 rows,
112,771 printings).

| # | Probe | Observed | After category 1 |
|---|-------|----------|------------------|
| 1 | `POST /api/identify` with undecodable bytes | 500 | Owner's decision: fixed. A decode failure answers 400 "The image could not be read"; the test is an ordinary test now. Checked on the real server with the real model: garbage bytes and a truncated JPEG get that 400 with no stack trace in the log, a valid JPEG still gets 200, and nothing is stored |
| 2 | `PUT /api/cards/:id` with a `scryfall_id` the index does not know | 200; the row points at a printing that does not exist | Owner's decision: fixed. The route refuses an unknown printing with 400 "Unknown printing …", the check the add route already had; clearing the printing is still allowed. The test is an ordinary test now, and one was added for a change to a known printing. Checked on the real server: a made-up id answers 400 and the card is unchanged, a real printing and a cleared printing answer 200, and "Wrong card?" in the app still changes the printing |
| 3 | `PUT` with only a new `scryfall_id` | The id changes; name, set and number stay those of the old printing | Both verify groups: documented behaviour of a partial update. No test |
| 4 | `POST /api/cards` repeated with the same `card_id` after the first folded | 201 again and a second copy | Owner's decision: left as it is. It needs a reply lost just as a scan folds, and the count is put right with the minus button. Its `todo` test is removed |
| 5 | Moxfield export then import in set mode, library holding a Japanese printing | An English row is added beside it (the export writes "English" for every card) | The verify groups disagreed on whether it is a defect. Owner's decision: left as it is. The export does not keep the language; a card written as English is still the same card. No test was written for it |
| 6 | Photo write fails on a scan that folded | The count is restored; `created_at` stays moved to the time of the scan | Owner's decision: fixed by changing the order. The photo is saved first and the row added after, so a failed save stores nothing and there is no undo; if the row cannot be added, the photo is removed. Both tests are ordinary tests now, and two were added (photo removed when the row is refused; two scans of one new printing at once leave one card and one photo). Checked on the real server: with the scans folder read-only, a scan of an imported card answers 500 and its count, added date and photo flag are unchanged; a scan of a new card leaves no row; writable again, the scan folds and the card gains the photo |
| 7 | URL view written then parsed, artist `Smith, John` | Two artists, `Smith` and ` John`; 20 artist names in the index contain a comma | Owner's decision: fixed. A comma or a percent sign inside a value is escaped in the address; the test is an ordinary test now. Checked in headless Chromium on real data: ticking "Edward P. Beard, Jr." writes `?artist=Edward+P.+Beard%252C+Jr.`, and loading that address at 430x932 and 1280x900 in both themes shows the one card and the chip |
| 8 | Set + number search pattern over the index | 5 of 113,312 set + number pairs are rejected, for example `sld 681Φ` and `pmps08 a1_2007` | Owner's decision: left as it is. Four of the five need a Greek letter nobody types on a phone, and all five are found by name. Its `todo` test is removed. Later overtaken: the rule both searches now share (open decision 7) accepts any character in a number, so these five are found; `sld 681Φ` was checked on the real index |

The scan found three more defects, each reproduced by both verify groups
and held by a `todo` test until its ruling:

| # | Defect | Where | Owner's ruling |
|---|--------|-------|----------------|
| 9 | Re-importing an unidentified row from a file with an older date moves its added date backwards | `moxfield.ts` | Fixed: the row takes the later of its own date and the file's, as identified cards already did; the test is an ordinary test now. Checked on the real server: an older file adds its copies and leaves the date, a newer file moves it forward |
| 10 | `createEmbedder` throws when no thread count is given; latent, since both callers pass one | `embedder.ts` | Fixed by removing the option, on the owner's decision. The model always uses as many threads as the machine has cores, at least 1 and at most 8 (`EMBED_THREADS` in `embedder.ts`), and the `EMBED_THREADS` environment variable is gone; nothing in the repository set it. The test is an ordinary test now, and one pins the rule. Checked with the real model: `make parity` passes (mean cosine 0.99948, 8 threads), and the server identifies in about 0.27 s whether or not the old variable is set. (The rule replaced on 2026-12-12: one thread per physical core, the count read from `/proc/cpuinfo` and given to the runtime, the runtime's default where it cannot be read; the test of the old rule gone, one of the counting added; Phase 5, Experiment 10) |
| 11 | A set is labelled by its code when the first of its cards listed has no set name | `filters.ts` | Fixed: a set takes its name from any of its cards that has one; the test is an ordinary test now. Checked in headless Chromium on real data, with an unidentified row of the set listed first: the filter sheet lists "Masters Edition II" and the chip reads the same at 430x932 and 1280x900 in both themes |

A `todo` test asserts the correct behaviour, fails today for the stated
reason, and does not fail the run. When the defect is fixed the test
passes and its `todo` mark is removed.

End of category 1, 2026-11-28: `make check` passes with 225 tests (159
server, 66 web): 215 pass, 10 are `todo`, none fails. No source file was
changed. Coverage of the files the tests load: 92.8 % of lines, 97.4 % of
branches, 93.7 % of functions.

The owner then rules on each defect in turn, and the table above records
each ruling. Rows 4, 5 and 8 are left as they are, and the tests for
rows 4 and 8 removed; rows 1, 2, 6, 7, 9, 10 and 11 are fixed. The
suite stood at 227 tests (161 server, 66 web): all passing, none `todo`.

**Unidentified cards removed.** Working through the open decisions, the
owner ruled that a card without a printing should never exist. Until
then a scan that matched nothing could be added as "Unknown", and an
import kept the rows the index did not know. Now `POST /api/cards`
refuses a missing printing, `PUT` refuses a cleared one, an import skips
unknown rows and lists them, two triggers make the database refuse such a
row, and the "Needs identifying" filter, the badge and "Add as
unidentified" are gone (Phase 5, decision 26). Row 9 above no longer has
a subject. The tests were rewritten with the change: those that expected
unidentified cards were removed or restated, and each new rule has one.

| Check | Result |
|-------|--------|
| `make check` | 226 tests (160 server, 66 web), all pass |
| Each rule broken in turn in a scratch copy (add without a printing accepted, cleared printing accepted, triggers removed, import storing an unknown row, the fold no longer skipping old rows) | Every break fails 1 to 5 tests |
| Real server, new database | Add without a printing: 400, no row and no photo. Cleared printing: 400, card unchanged. Import with one unknown row: 1 added, 1 unmatched and not stored |
| Real server on a copy of the owner's library (1,726 cards, written before the rule) | Starts and serves all 1,726; a count change works; the copy has both triggers and refuses a direct insert without a printing. The real file's checksum is unchanged |
| Headless Chromium, 430x932 and 1280x900, both themes | "Only show" holds one chip; the detail reads "Wrong card?"; a scan relabelled NO_MATCH in the page shows "Not recognised" with Search and Discard only; Search, then a pick, then Add stores the card as that printing with its photo |

The real model rarely answers NO_MATCH, so for the browser check the
page relabelled the server's real answer; the sheet itself is the app's
own. A database that already holds rows without a printing keeps them:
they are not removed, and whether they should be is with the owner.

Coverage baseline, measured 2026-11-29 when the review rounds had
converged, over the 30 source files the tests load:
92.83 % of lines, 97.68 % of branches, 93.84 % of functions. 24 files are at 100 % of lines. The six below:

| File | Lines | Branches | Functions | Not covered |
|------|-------|----------|-----------|-------------|
| `web/src/lib/rectify.ts` | 52.91 % | 100 % | 62.50 % | 84-104, 111-166, 169-172 |
| `server/src/metadata.ts` | 71.35 % | 100 % | 70.59 % | 52-58, 63-65, 69-113 |
| `server/src/embedder.ts` | 77.55 % | 84.21 % | 80.00 % | 45-46, 78-97 |
| `web/src/lib/theme.ts` | 80.60 % | 77.78 % | 66.67 % | 29-36, 46-50 |
| `web/src/lib/url-state.ts` | 86.67 % | 100 % | 84.62 % | 9-12 |
| `server/src/sql.ts` | 95.12 % | 75.00 % | 100 % | 35-36 |

A file no test loads does not appear in this report at all: the
components, `index.ts` and the scripts are checked by categories 2 to 4.
The same measurement is kept as counts in `app/baselines/coverage.json`:
177 lines, 15 branches and 13 functions uncovered across the 30 files.

Remarks the last review groups left that are not verdicts, for the
owner or for the later categories:

- No test says that a card whose printing the index no longer holds
  stays under its set in the Set filter. Both frontend reviewers noted
  it; nothing documents the behaviour either way.
- On a row without a printing in an older database, a change to its
  count or foil is refused by the database and reaches the client as a
  500; giving it a printing another card holds, together with a count,
  does the same. Open decision 11 leaves such rows as they are, and no
  test pins the refusal.
- In the old-database test one insert reuses a card id the file already
  holds, so without the trigger it would still be refused, by the
  primary key; only the message tells the two refusals apart.
- Two filter chips (copies, foil) clearing every other filter when
  removed would fail no test.
- A reviewer found the Settings sheet still saying that unknown import
  rows "are kept as needs identifying"; that text was corrected and
  checked in the browser.
- Three cases the generated CSV tests leave out because nothing settled
  them. The owner has since ruled on each:
  - Spaces or line breaks at the ends of a Moxfield field: the importer
    trims every field, and that is intended. Real names, set codes and
    numbers never have them; only a hand-edited file could.
  - A count above 9999: left as it is. The limit is checked on each row
    of a file and on an edit, but not on a sum, so one more copy added
    onto 9999 makes 10000, and the app's own export of that library is
    then refused by its import (reproduced on a scratch server). It
    needs ten thousand copies of one printing.
  - An empty value against a missing one in the full export: left as it
    is. Both are written as an empty field; the app never reads that
    file back.

End of category 2, 2026-12-05: `make check` passes with 280 unit tests
(195 server, 85 web), and `make integ` with 2,260 integration tests: 243
of layer 2a in 96 files and 2,017 of layer 2b in 157 files, the 2b
tests one per viewport at which their route's action exists. The run
takes about 30 minutes at six tests at once. The app was changed where
the owner ruled a fix or a removal (Open decisions, entries 12 to 31)
and once more where the tests showed that a behaviour accepted as it
stood did not hold (a reload and the scroll position).

The coverage baseline holds 34 files now (318 lines, 16 branches and 21
functions uncovered in all). The four added since category 1 are
`shared/fuzzy.ts`, with nothing uncovered, and `web/src/lib/library.ts`,
`scan-pipeline.ts` and `yolo.ts`, whose uncovered lines run only in a
browser and are reached by layer 2b.

**A broken scan gate that no test catches.** The reviewers of the unit
tests wrote variants of the scan gate (`identify.ts`), broken and
correct, to see the gate's tests refuse the first and accept the second.
Run against the final tests on 2026-12-04: of 84 broken variants 75 fail
a test, four of them by never ending, and 9 pass; of 68 correct
variants 66 pass. The nine are one break in nine timings: when a place
is given back the gate frees it and wakes the waiting scan, which then
takes a place without looking again. One scan too many gets through
only if a new scan arrives between the release and the waiting scan's
turn, and no request from outside can arrive in that window. The writer
and three reviewers found no test of it that types in no number of
turns and fails no correct gate, so it stands here as the one known
break of the gate that the tests do not catch. The two correct variants
that fail wake the waiting scan with a timer that does not keep the
process alive, which the reviewers agreed a test may refuse.

Superseded: that gate is gone (decisions 33 and 38); the scans at once
and their order are tested in `identify.test.ts`.

The validator is itself validated when each row ruled a defect fails the
category it belongs to before the fix and passes after it.

## Checklist

### Design
- [x] Four categories and one reference environment fixed (this document)
- [x] Real swipe through the DevTools protocol confirmed (Experiment 1)
- [x] Methodology fixed: scan, verify twice, write, review twice, by agents with no shared context

### Harness
- [~] Wait-for-condition, assertions, exit code, network capture and interception, and the viewport and theme loop built into `screenshot.mjs` -- Superseded: Playwright provides them
- [x] Playwright drives the installed Chromium (checked from a scratch install: tap, real swipe, request interception, reload)
- [x] Playwright added to the repository as a development dependency (`@playwright/test` 1.65.1, pinned); it drives the installed Chromium and downloads none
- [x] Touch input: taps through Playwright, swipes through the DevTools session (`swipe()` in `app/integ/harness/web.ts`); `skills/verify-ui` and the Phase 5 note on swipes corrected -- verified by the swipe tests of category 2, which fail when the sheet's rules are broken
- [x] The harness of category 2 in `app/integ/` (`harness/`, `run.ts`, the manual `README.md`): built with nine proving tests and reviewed by two groups over eight rounds; `make integ` runs both layers and the check of the maps against the tests
- [x] Timing collection: the performance check of category 3, `app/integ/perf/` (the server's requests by `autocannon`, the interface by the browser's own measurements), on the harness's server, photos and browser
- [x] Makefile target for category 3: `make perf` (`UPDATE=1` saves a new baseline)
- [x] Makefile target for category 4: `make ui` (`UPDATE=1` saves the references anew)

### 1. Unit tests
- [x] First run of the Methodology: 111 issues found, 109 verified, 225 tests in the suite after five write passes, the last one passed by both review groups with nothing to change (Run record)
- [x] Tests for the modules not covered at the start, the parquet loader excepted
- [~] Parquet loader unit test -- Superseded: no binary fixture is committed; the loader is tested in layer 2a
- [x] Write-then-read check over generated inputs for CSV: two tests with a 12-line fixed-seed generator, the full export through the parser (67 cards) and the Moxfield export through the importer (41 cards), each count the first at which the hardest single-column break is caught; both review groups pass them and found breaks only they catch (a parser that trims, a line break inside quotes lost, a count written with a thousands separator)
- [~] The same for the URL view and set + number -- Left to category 2 on the owner's decision; its routes use awkward real values
- [x] Coverage baseline per file in `app/baselines/coverage.json` (30 files; 177 lines, 15 branches and 13 functions uncovered in all), written and compared by `make coverage`; the same over three repeated runs; four breaks in a scratch copy each fail it (a test file deleted, another deleted, an untested function added, a failing test)
- [x] Coverage floor made part of `make check`: the coverage run executes every unit test, so it stands in for the plain test step there (`make test` still runs the tests alone); `make check` takes about 8 seconds

### 2. Integration tests
- [x] Scratch `DATA_DIR`; photos generated per run: every test's server runs on a data directory of its own that links the index and the models, and each run builds the web app and generates its photos first -- seen in every run's first two lines
- [x] 2a: start of the process on the real metadata file and on parquet files generated per run (`server/process-*.test.ts`; the generated files come from the training environment through `harness/metadata.py`)
- [x] 2a: map of the server's routes (endpoints, inputs, library states): three maps in `app/integ/routes/`, 590 routes at the mapping
- [x] 2b: map of the interface's routes (screen states and actions), confirmed by crawling the running app: three maps, 629 routes at the mapping; 1,221 routes on the six maps today, each with its verdicts and what is done with it (tested, covered by another route's test, or left, with the reason)
- [x] A test for every route under the coverage rule; map and tests checked against each other: 2,257 tests for 691 routes, each seen by its writer to fail under a break of the app made for it, and checked by two independent reviewers with breaks of their own; 186 more routes covered by another test -- verified 2026-12-07 by `make integ` on everything: 240 tests of layer 2a and 2,017 of layer 2b pass, and the check finds no route without a test and no test without a route
- [x] Database and scans directory compared after each route, and the grid in 2b (the harness does it at the end of every test; `app/integ/README.md`, "After every route")

### 3. Performance guardrail
- [x] Behaviours taken from the route maps of category 2, each with the variables its cost depends on: 11 of the server and 16 of the interface, by two agents and checked by two more who measured them again (Run record)
- [x] `make perf`, the server's requests: one `autocannon` call for each, the first run saved as the baseline, later runs shown against it and compared by `autocannon-compare`; the server's start over ten starts and its memory once ready and after the last request -- verified by two independent reviewers over six rounds, each with measuring runs of its own: every request is the one its name says and the library is 3,500 cards and photos again after it; a slowdown and a speed-up put in on purpose show the right way round (the export slowed by 35 ms a request went from 61 to 131 ms, a faster library load from 55 to 11 ms); no server of the check opened the repository's library or scans (56 servers watched); a failed start or a failed request ends the run with an error
- [x] `make perf`, the interface's items: 30 items, each by Largest Contentful Paint, its Event Timing entry or a User Timing measure between marks the app sets; 50 runs an item, after untimed runs and on a page that has finished loading what it shows; shown against the baseline with the change of the mean and its 95% interval -- verified by two independent reviewers over six rounds, each with measurements of its own: no end mark came before the painted frame in 75 traced runs; a slowdown and a speed-up put in on purpose show the right way round by about their size (150 ms put into a reload came out as +154 ms, the card search's debounce cut by 200 ms as -193 and -204 ms); the 44 integration files of the flows that got marks pass (764 tests)
- [x] Medians recorded on the current index: `app/integ/perf/baseline.json`, saved on 2026-12-07 by one run of the whole check with nothing else of the work running (33.9 min). The library loads in 51 ms; a scan from each of two devices at once is answered in 476 ms (one pass) or 917 ms (two); the server starts in 1.39 s; the app opens in 1.00 s; a sort of 3,500 cards takes 536 ms
- [x] `SCAN_CONCURRENCY`: measured by three agents (two scans at once answered at about 0.6 and 1.2 s at 1, at about 0.8 and 1.1 s at the default of 2: it changes which scan waits, not how long both take) and removed on the owner's decision 33; the server then worked on one scan at a time (two, in worker threads, since decision 38; one, in one worker thread, since 2026-12-12, Phase 5, Experiment 10) -- verified by two reviewers on the real server
- [x] A scan does not hold the server (decision 38): the model and the index search in two worker threads (one since 2026-12-12: Phase 5, Experiment 10), and a stop that waits for them -- verified on the real server (the library loaded in 38 ms while two connections scan, where it took 467 ms; a stop with scans in work exits 0 with each scan in hand answered: Phase 5, Experiments 6 to 8), and by `make check` and `make integ` on everything, 2026-12-07
- [x] Every tile in the page (decision 34): the documented CSS way tried, measured and not adopted; the tiles stay as they are
- [x] The server's memory: read by `make perf` once the server is ready and again after its last request, and shown saved -> now. In the baseline, 1,867 and 2,643 MiB resident, with two scan workers each holding a model (decision 38); one since 2026-12-12 (Phase 5, Experiment 10), and the check's server is started without the `GLIBC_TUNABLES` of `make start` and the image. No figure is asserted, since a figure would be a typed-in limit

### 4. UI consistency guardrail
- [x] Every screen reachable by script: the 22 states a person sees whose drawing differs from the others', reached with the harness's helpers, at the phone, the tablet and 1080p in both themes, 128 screenshots (`app/integ/ui/screens.spec.ts`) -- verified 2026-12-08 by `make ui` on the tree: one run saved the references and the next four passed every screen, about 1.5 minutes a run; by two independent reviewers, each with breaks of its own in a scratch copy (a button's colour, a font size, a moved button, four columns at the tablet: each failed the screens it touches); `UPDATE=1` accepted a change and the next run passed. What the tolerance lets pass is in Open decisions, entry 42
- [~] Measured checks at five viewports, both themes -- Superseded: Playwright's visual comparison at the phone, the tablet and 1080p (the owner's decision; Components, section 4)
- [~] Card art served locally; baseline screenshots rendered from the last accepted commit in the same run; tolerance from repeated renders of one build -- Superseded: card art is the harness's stand-in picture; the first run saves the references, kept on the machine by Chromium version; the comparison has the tool's default tolerance (Open decisions, entry 42)

## Open decisions

The eleven from the design and category 1 are decided; each entry
records the owner's ruling and what was done about it. Those from
category 2 follow them, numbered from 12; all are decided,
and what was done about each is in the run record of category 2.

1. Decided: every defect in Validation has the owner's ruling beside it.
2. Decided: the phone and the tablet are Chrome DevTools' presets,
   iPhone 16 Pro Max and iPad Pro 13 (see Viewports). 393x852 is not
   added.
3. Decided: neither figure is chosen by hand. The screenshot tolerance
   comes from repeated renders of one build (category 4). For the
   timings of category 3 this gave way to decisions 36, 37 and 39: the
   counts are the owner's (1,000 requests of each kind, 50 runs of each
   interface item) and the check reports without a threshold. For the
   screenshots it gave way to decision 42.
4. Decided: the floor is each file's measured coverage on the last
   accepted run, not a chosen percentage (category 1; first baseline in
   Validation).
5. Decided: neither is stored. The photos are generated at the start of
   each run, and the baseline screenshots are rendered from the last
   accepted commit in the same run (Configuration; category 4). For the
   screenshots this gave way to decision 40.
6. Decided: no parquet file is committed. The metadata loader is tested
   in layer 2a, on the real file and on small files generated per run.
7. Decided, part by part. This was the behaviour the documentation did
   not settle, which the tests therefore left unpinned. Two questions went away with unidentified cards
   (whether such a row passes the set facet, and where a card with no
   set sorts). An aborted search needs no ruling: it shows nothing, and
   layer 2b tests that. A 2xx reply that is not JSON is decided and
   done: the client shows "Unexpected reply from the server" in place of
   the parser's own error (one test; seen in headless Chromium at both
   sizes and in both themes). The `special` and `bonus` rarities are
   decided and done: they had no filter chip and sorted after commons,
   because two lists of four rarities were typed in by hand. One list of
   all six now gives the chips, which are always shown, and the Rarity
   sort, rarest first in Scryfall's order (two tests; three breaks each
   caught; seen in headless Chromium with one real card of each rarity).
   The owner's library holds 16 `special` cards. The two set + number
   patterns are decided and done: the owner ruled that the two searches
   be unified, so one shared rule (`shared/set-number.ts`) now reads the
   query for both, and a test runs the same queries (eleven now) through the
   library search and the card search and expects the same printings
   (four breaks each caught; on the real index the card search answers
   `m11-146`, `m11 14` and `sld 681Φ` in 11 to 43 ms; the library search
   box was checked in headless Chromium at both sizes and in both
   themes). Nothing under this decision is open. The suite is at 229
   tests (162 server, 67 web).
8. Decided: removed. Three things the server accepted that nothing used
   (`application/octet-stream` as an image, `foil=true` beside `foil=1`,
   and a cache rule for `.wasm` files outside `/assets/`) are gone, and
   their tests now expect the refusal (three breaks each caught; on the
   real server octet-stream answers 400, `foil=true` adds a non-foil
   card, the build's `.wasm` under `/assets/` is still immutable, and a
   scan in headless Chromium still finds its card).
9. Decided: the review rule is the owner's and is now in the Methodology.
   A fail on "tests something" or "expected behaviour" from either group
   means a rewrite. On the other two questions a disagreement between
   the groups goes to a new group of judges. The run had ended on a rule
   of the orchestrator's own (a rewrite on those two questions only when
   both groups failed the test), which left four disputes unsettled, all
   on "clean and simple": the chips test, the set-options test, the
   static-routes test and "update validation". They went to a judge
   group; its verdicts are in the Run record.
10. Decided. The reviewers found seven gaps outside the tests they were
    given: places where a break in the code failed no test. All were
    gaps in the tests, not defects in the app. The owner ruled on each:

    | Gap | Ruling | What was done |
    |-----|--------|---------------|
    | An artist option with the wrong value | Close | The artist test compares whole options; a lower-cased value fails it |
    | `ApiError` no longer extending `Error` | Close | The client test also asserts the message the app shows; the break fails it |
    | A gate release that wakes a waiter and frees a slot as well | Close | "bounds concurrency" sends a second burst; the break fails it |
    | A box envelope of half the right size | Close | One assertion in the `boxIoU` test replaces two; it fails for that bug and three other breaks of the envelope |
    | The order of cards added at the same moment | Drop | It arises only for an import file without dates, and the order within such a batch does not matter |
    | The photo store creating nested folders | Drop | The server creates the scans folder itself first and never relies on it |
    | The 50-result test's rows sharing one printing id | Drop | An unrealistic fixture; no break hides behind it |

    Each closed gap was checked by making the break in a scratch copy and
    seeing exactly one test fail. Two more gaps, about unidentified
    cards, went away with them. One possible defect, seen only in a
    sandbox, is left for layer 2b: opening `/manifest.webmanifest` in a
    tab may replace the service worker's cached app shell.
11. Decided: left as it is. A database written before every card needed
    a printing may hold rows without one. They are kept and never folded
    together; such a card can be given a printing or deleted, and a
    change to its count or foil is refused by the database. Nothing is
    removed when the database is opened. No new card without a printing
    can be made, since cards are added through the app and the server
    and the database both refuse one. The owner's own library has none.

### Category 2

Each entry is what happens in use and the owner's ruling on it. Every
one was reproduced by at least two independent agents.

12. Two devices and a count. Plus and minus send the new total, worked
    out from what that screen last loaded. A desktop still showing x3
    after the phone made it x7 sends 4, and the phone's copies are gone.
    Decided: fix. Plus and minus send the change, not the total.
13. Closing the scanner while it is working on a photo does not stop
    it. The review of that photo is waiting the next time the scanner
    opens. Decided: fix. Closing abandons the photo. (Replaced on
    2026-12-11 by scanning many cards in a row, Phase 5, Components 1:
    closing only hides the scanner; the scans and the work on them stay
    until the page is reloaded.)
14. Both searches match a name's characters exactly. "Lim-Dul" without
    its accent, "narset parter" without its comma, and a name typed with
    a curly apostrophe find nothing. Decided: fix, with a fuzzy name
    search written in the shared module and used by both searches: case,
    accents and punctuation ignored, words in any order, small typos
    tolerated, closest match first. No new dependency.
15. The name search lists one printing twice: a two-faced card once per
    face, a renumbered promo once per number. Decided: fix. Each
    printing is listed once.
16. A photo of something that is not a card, when the detector takes it
    for one, always comes back as "Match found" for Feldon, Ronom
    Excavator (`prm 105726`), whose reference image in the index is
    damaged. Decided: left. The review shows the photo beside the match,
    and the user decides what to add.
17. Notices and sheets. A notice already showing is hidden under a
    sheet opened after it. A tap on a notice that lies over a sheet goes
    through it: it closes the sheet on a desktop and presses what is
    underneath on the phone. Decided: fix. A notice is always on top,
    and a tap on it only dismisses it.
18. After an import, switching the Add or Set control rewrites the
    result already shown ("copies added" becomes "count set to the
    file's"). Decided: fix. The result keeps the wording of the import
    that produced it.
19. On a tablet the filter sheet's "Find a set" field ends up under the
    on-screen keyboard (seen with the keyboard simulated). Decided: fix.
    The tablet is one of the viewports, and every viewport is supported.
20. Wording, a word or a line each. Decided: fix all five.
    - "No cards yet" is shown while the library is still loading;
    - the card search says "No printings found" before it has searched;
    - "Delete this card and its photo?" is asked for a card that has no
      photo;
    - the import notice counts skipped rows as imported ("Imported 3
      rows" when 2 were skipped);
    - the start log says "114818 printings indexed", which is the number
      of index rows; there are 112,771 printings.
21. Behaviour that works and is written nowhere. Decided: accepted as it
    is. What the app does today becomes the expectation, is written into
    Phase 5 and is tested. Closing abandons anything not yet confirmed;
    once Add is pressed, the card is added. It is: what a reload keeps (the view in the address and the
    two preferences) and drops (open sheets, the scroll position); the
    phone's Cancel clearing the search; the count being of cards, not
    copies; the clear buttons and Reset; the filter sheet's find boxes;
    sorting keeping the scroll position; an import finishing after
    Settings is closed; two quick taps on "One more copy" adding two; a
    review closed during Add still storing the card; where Back leads
    inside "Wrong card?" and the search; the scanner's Foil choice
    lasting until a reload; the "Show the closest guesses" link of a scan that
    was not recognised; a file that is not a Moxfield collection being
    refused with a message and nothing stored. ("Closing abandons
    anything not yet confirmed" replaced on 2026-12-11 for the scanner by
    scanning many cards in a row, Phase 5, Components 1: closing only
    hides the scanner and its scans stay until a reload; an Add pressed
    still completes.)
    Behaviour of the same kind that turned up later, while the tests
    were written, is handled the same way without a new decision, under
    the rule that a rule the app follows gets a test: it is written into
    Phase 5 and tested. Two such turned up: an empty library's filter
    sheet shows no Set and no Artist section; a filter pill that is
    chosen shows as pressed, and stays so while another value of the
    same facet is chosen too. One item of the list did not hold as it
    was written: a reload did not always drop the scroll position,
    because the browser put the old position back whenever the library
    arrived in time. The app now makes it so (Phase 5; run record).
22. Requests the app itself never sends. For 129 server routes the
    contract says what a hand-made request gets (a missing field answers
    400). Two independent agents and a judge evaluated whether each
    needs an integration test, and agree: not all.
    - 110 are already covered: a unit test of category 1, or the test of
      another route, runs the same line of code and fails if the rule is
      broken. A second test against the real process would show nothing
      more.
    - 3 get a test, because nothing guards them today: an address that
      tries to leave the photo folder (only the real process runs that
      code); an import that fails part-way storing nothing (as a unit
      test); the start on an index file with the older column names.
    - 16 are left: the app gets them wrong in a case nobody meets, the
      owner has already left them, or the expectation is too loose to
      assert.
    Decided: the 3 tests, and nothing for the rest. With the tests
    written and decisions 30 and 31 carried out, the maps hold 136 such
    routes, among them four more forms of the address that tries to
    leave a folder and the bursts of scans that no person sends any
    more: 3 have a test, 114 are covered and 19 are left.
23. Four values that no unit test sends, found by the judge of entry 22
    in its sample: an import with an empty `mode=`, an export with an
    empty `format=`, a POST, PUT or DELETE to an unknown `/api` address,
    and an add with `foil=01`. The first three are refused as they
    should be (400, 400, 404). The fourth was accepted and stored as not
    foil, because the server read anything but the text `1` as not foil.
    Decided: a unit test for each of the four, and `foil` is `0`, `1` or
    left out; any other value is refused with 400.
24. A screen left open shows old counts. With the phone having taken a
    card from x2 to x1, the desktop still shows x2; minus there is
    refused by the server, and the desktop goes on showing x2. Decided:
    fix, the way query libraries do it. The app loads the library again
    whenever its tab or window comes back into focus, so that every
    screen shows the current state. No new dependency.
25. A quick flick shorter than 24 px leaves a phone sheet open, though
    Phase 5 says only that a flick over 0.6 px/ms closes it. Decided:
    kept as it is. Phase 5 states the 24 px minimum.
26. After an import, closing Settings and opening it again still shows
    that import's result and the chosen mode. Decided: fix. They are
    gone once Settings has been closed.
27. A Moxfield file with only its header line (an empty collection) is
    refused with "No cards in the file". Decided: left, with no test.
    Nobody imports an empty collection.
28. The library's search does not find a two-faced card by the name of
    its back face, because the server sends the library only the front
    face's name; the card search finds it by either face. Decided: fix.
    The library's search finds a two-faced card by either face, by the
    same rule as the card search.
29. A card deleted on another device. On the device still showing it,
    plus and minus answered with a notice that read "Card", the card's
    internal id, "not found", Delete answered "Card not found", and the
    card stayed on screen until the library was loaded again. Loading
    the library again when the window comes back into view (entry 24)
    does not help a window that never left view. Decided: fix. A change
    or a delete that the server answers "not found" means the card is
    gone: the notice says so by the card's name ("Inferno Titan was
    already removed."), the card is taken off the screen at once, so
    that its tile goes and its detail closes, and the library is asked
    to load again.
30. One photo, several cards. A photo that shows more than one card
    opened a review of each in turn ("Card 1 of 3"), every card sent to
    the server on its own and at the same moment. Decided: removed. One
    photo is one card. A photo in which more than one card is found is
    not taken: the scanner says "More than one card found. Scan one card
    per photo.", and nothing is sent or stored. (Replaced in part on
    2026-12-11 by scanning many cards in a row, Phase 5, Components 1:
    such a photo is still not sent or stored, but it is that scan's state
    in the list, "More than one card found" with "Scan one card per
    photo.", not a notice.)
31. A photo dropped while another is being worked on. On a desktop the
    "Choose a photo" button is disabled while a photo is worked on, but
    a photo dropped onto the scanner was still taken: both were sent to
    the server, only the first one's review was shown, and the second
    card was lost without a word. Decided: fix. A dropped photo is taken
    only when the button could be pressed; one dropped while another is
    being worked on is ignored. (Replaced on 2026-12-11 by scanning many
    cards in a row, Phase 5, Components 1: every photo taken, chosen or
    dropped joins a queue in order, and one identify at a time is sent.)

### Category 3

32. How large a library the performance check covers. The first
    measurements stopped at 1,726 cards, the library as it is today,
    and every time that depends on the library grows in a straight line
    with it. Decided: every behaviour is run with a library of about
    3,500 cards, twice today's, and with no smaller one. A library of
    one card is not how the app is used, and a slowdown a person would
    feel shows with the real library.
33. `SCAN_CONCURRENCY`. Three agents measured it and agree: a scan's
    model pass holds the server's one thread while it runs, so the
    setting does not make two scans at once any faster; it changes
    which of them waits.
    At 1 the two answers came at about 0.6 and 1.2 s, at the default of
    2 at about 0.8 and 1.1 s. Decided: the setting is removed. Scans
    were then answered one after another; since decision 38 the server
    works on two at a time, in two worker threads, and that number is
    not a setting. (The two replaced on 2026-12-12 by one model in one
    worker thread, the scans taken in turn: Phase 5, Experiment 10.)
34. Every tile is in the page. The interface draws a tile for every
    card held, about 22,000 page elements at 1,726 cards, so the size of
    the library slows almost everything: with the processor slowed four
    times, opening the app took about 1.4 s and clearing the search or
    sorting about 1.6 s, and both double at twice the library. Decided:
    acted on once the check exists, so that the check measures the fix.
    Tried on 2026-12-07 with the documented way, `content-visibility:
    auto` on each tile. By the check a sort came out about three times
    as fast (641 to 174 ms in one measurement, 697 to 206 ms in another).
    But the first Tab on a page with nothing focused then took about
    22 s, against 62 ms. With no starting point Chromium asks every
    element whether it can take the focus, and for an element inside a
    skipped tile that forces a layout of the whole page: about 3,450
    layouts in one key press, growing with the square of the number of
    tiles (shown by a trace of the key press, by Chromium's source, and
    by a plain page of 3,500 buttons with the same rule, which stops
    freezing when the rule is removed). No form of the rule on each tile
    avoids it. Decided: the tiles stay as they are. At 3,500 cards a sort
    takes 536 ms and the app opens in 1.00 s on the development machine
    (the saved baseline).
35. The slowed processor. The design ran the interface a second time
    under Chromium's CPU throttling, four times slower, to approximate a
    phone. The pilot shows what that buys: at 3,500 cards the slowed
    runs see a slowdown of about 11.5 % where the full-speed runs see
    about 14.5 %, for about four times the time, well over half of a
    pass; it measures the same code, and four times slower is DevTools'
    preset for a mid-range phone, not the owner's phone. Decided: not
    run. The interface is measured at full speed only.
36. How the server is measured. The check first timed one request
    after another, a method of its own. Decided: the server's API is
    benchmarked the way server APIs normally are, with a load generator:
    a fixed number of connections sending requests for a fixed time
    after a warm-up round, reporting requests per second and latency
    percentiles. Node.js has no such tool of its own; Node core's own
    HTTP benchmarks and Fastify's use `autocannon` (or `wrk`, which
    must be installed on the machine). The owner approved `autocannon`
    as a development dependency for this. Run at its defaults, the tool
    sends requests without pause for 10 seconds on 10 connections, which
    made about 12,500 new cards in one round of "add a card" and took 17
    minutes to measure a library load of 30 ms. Decided: a benchmark
    gathers enough samples to give percentiles and no more. Each kind of
    request is sent about a thousand times to the working tree's server,
    once, and its latency percentiles are reported. It is one command:
    the first run is saved as the baseline and every later run is
    compared with it. The copies of the app run side by side (the
    change, the baseline taken out of git, the baseline again), the
    rounds and the server's pilot are gone. The tool is used as its
    manual documents: one call for each request with a fixed number of
    requests, on two connections (at most two devices at once), and the
    result it returns is the measurement. Its own warm-up is not used:
    with a fixed number of requests it sends the whole call a second
    time. A saved result and a new one are compared by
    `autocannon-compare`, the package of the tool's author, which the
    owner approved as a development dependency.
37. How the interface is measured. The check first used a probe of its
    own: the input event's time stamp to the first frame in which the
    result was in the page. Decided: the interface is measured the way
    web interfaces normally are, by the browser's own measurements. A
    page load is its Largest Contentful Paint; an interaction is the
    Event Timing entry of its event, from the input to the next frame
    painted, which is what Interaction to Next Paint is built on; a flow
    that ends later, because it waits for the server or the detector, is
    a User Timing measure between marks the app sets itself. They are
    read through Google's `web-vitals` library and the browser's
    performance APIs from the pages Playwright drives. The owner
    approved `web-vitals` as a development dependency for this.
    `web-vitals` gives one value for a measurement and nothing for
    repeating it or for comparing two runs. Decided: each item is run 50
    times, and a saved run and a new one are shown with the change of
    the mean and its 95% confidence interval, computed by the `ttest`
    package, which the owner approved as a development dependency.
38. A scan holds up every other request. The card's model runs inside
    the server's one thread, about 0.3 s a pass, and while it runs the
    server answers nothing: a library load that takes 30 ms alone took
    up to half a second behind another device's scan. Decided: fix.
    Nothing may hold the server's event loop like that. The model and
    the search of the index run in a worker thread, and the server goes
    on answering while a scan is worked on.
39. What a verdict of the check is worth. Unchanged code was measured
    twice, two times over. The first pair ran nine minutes apart without
    processor priority, with nothing else of the session at work: the
    comparison package judged 5 of the 16 server requests different (a
    one-pass scan at 743 ms, then at 566). The second pair ran 21
    minutes apart with priority given to the measuring run, while review
    agents were at work: the scans agreed within 2%, but
    the single-threaded requests still moved by 10 to 15% (the library
    at 57 ms, then at 66) and the package judged 3 of 16 different.
    The interface's 30 items, 50 runs each, measured twice the same
    way: 7 came out `slower` or `faster` with nothing changed, the scans
    by 7 to 27% and opening the app by 11% the other way. Decided: the
    check reports and never fails by a verdict. A difference under about
    15% for a request, or under 27% for a scan in the interface, is not
    told from nothing on this machine; a real fault, such as the library
    load of 467 ms behind a scan against 38 ms, is plain in the table.
40. Where the reference screenshots are kept. Playwright's documentation
    has them committed beside the tests. Here they would be 14 MB, more
    than the whole history of the repository, written again at each
    accepted change, and they fit one Chromium and its fonts. Decided:
    they stay on the machine, not in git. The first run saves them and
    later runs compare, as the performance check does; a Chromium with
    no references saves its own. This replaces entry 5's rendering of
    the last accepted commit in the same run.
41. Which sizes are rendered. At 1080p, 2K and 4K the page draws the
    same layout: two investigations found the sheets identical there
    and the rest differing only on rounded corners. Decided: the phone,
    the tablet and 1080p.
42. Renders that are not the same twice. Compared exactly, about 6 of
    100 renders of three screens differed from their reference, in 6 to
    39 pixels at a rounded edge or in a few columns of a scaled photo;
    the cause is Chromium's partial raster (Components, section 4).
    Turning it off for the check made every render the same; so few
    projects do that, and most allow a tolerance. Decided: the tool's
    default tolerance on every screen. It replaces entry 3's tolerance
    from repeated renders. What it costs, from breaks put in on purpose:
    a changed colour of a button, a size, a position or a column count
    fails the screens it touches, and a hidden text button most of the
    screenshots it is on; text made 24 levels lighter, a sheet made as
    grey as its rows and, in the dark theme, a tile without its picture
    pass. An allowance of 229 differing pixels with exact colour, the
    most that renders of one build differed by, caught those three and
    let the hidden button, about 135 pixels, pass.
