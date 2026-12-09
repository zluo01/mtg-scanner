import { importCards, photo, snapshot } from '../harness/server.ts';
import { ALL_VIEWPORTS, expect, press, runClockOut, test } from '../harness/web.ts';

/** What the client says when nothing answers (Phase 5, section 3). */
const NETWORK_ERROR = 'Network error. Is the server running?';

// The test looks for something that must not happen after the failed Add (the review going, something
// stored). It takes the page's clock before Add and runs it out (runClockOut, README.md, "Where the
// expectation is that something does not happen") before it looks; the notice's own timer, which takes it
// away, runs out with it. What Add sets going: its request, refused at once by a stopped server, and the
// notice the review then shows (ScanReview.tsx, lib/toast.ts); no other timer, no animation but the
// spinner, which only turns (its end is Infinity); no shadow root or frame. None of it is on the README's
// list of what a turn does not wait for. What is stored is read from the files, which need no server.

// Add exists at every viewport. The test stops its server itself, so the end of the route checks neither the
// server nor the page. Starting it again on the port the page is open at is not something the harness does
// (notes.md, "What the harness lacks"), so the route is tested in part: the Add after a restart is not part
// of this test.
for (const vp of ALL_VIEWPORTS) {
	test(`2b.cards.review.add.fail.stopped at ${vp}: with the server stopped, Add on the review of Kor Outfitter (owned x3) shows "${NETWORK_ERROR}" in a notice in the sheet; the review stays and nothing is stored`, async ({
		server,
		open,
	}) => {
		await importCards(server, 'Count,Name,Edition,Collector Number\n3,Kor Outfitter,zen,21\n');
		const page = await open(server, vp);
		await press(page.getByRole('button', { name: 'Scan a card' }));
		const scanner = page.getByRole('dialog', { name: 'Scan cards' });
		// What is stored from before the photo is chosen: a card stored once the photo is worked on is seen.
		const stored = snapshot(server);
		await scanner.locator('input[type=file]').setInputFiles(photo('single-zen-21.jpg'));
		await expect(scanner.getByRole('heading', { level: 2 })).toHaveText('Match found');
		await server.stop();
		await page.clock.install();

		await press(scanner.getByRole('button', { name: 'Add', exact: true }));

		await expect(
			scanner.getByRole('button', { name: NETWORK_ERROR, exact: true }),
			'the notice, in the open sheet',
		).toBeVisible();
		await runClockOut(page);
		await expect(scanner.getByRole('heading', { level: 2 }), 'the review stays').toHaveText('Match found');
		await expect(
			scanner.getByRole('button', { name: 'Add', exact: true }),
			'ready to add again',
		).toBeEnabled();
		expect(snapshot(server), 'nothing stored').toEqual(stored);
	});
}
