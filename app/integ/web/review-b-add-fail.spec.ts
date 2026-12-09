import type { Locator, Page, Route } from '@playwright/test';
import { importCards, photo, rows, snapshot } from '../harness/server.ts';
import { ALL_VIEWPORTS, expect, press, runClockOut, test } from '../harness/web.ts';

// The tests of FAILURES look for something that must not happen after a failed Add (the review going,
// something stored). Each takes the page's clock before Add and runs it out (runClockOut, README.md, "Where the
// expectation is that something does not happen") before it looks; the notice's own timer, which takes it
// away, runs out with it. What Add sets going: its request, which fails, and the notice the review then
// shows (ScanReview.tsx, lib/toast.ts); no other timer, no animation but the spinner, which only turns
// (its end is Infinity); no shadow root or frame; the app stores only through Add's request, which
// `writes` records. None of it is on the README's list of what a turn does not wait for.

/** POST /api/cards, the review's Add. */
const isAdd = (url: URL) => url.pathname === '/api/cards';

/**
 * Add's request answered by the test so that it fails without reaching the server, and the message the client
 * makes of each failure (Phase 5, section 3): the server's own `error` text, "Request failed (status)" when
 * there is none, "Unexpected reply from the server" for a success that is not JSON, and the network error when
 * nothing answers.
 */
const FAILURES = [
	{
		input: '500',
		how: "answered 500 with the server's error",
		message: 'Internal server error',
		answer: (r: Route) => r.fulfill({ status: 500, json: { error: 'Internal server error', status: 500 } }),
	},
	{
		input: '500-html',
		how: 'answered 500 with an HTML page',
		message: 'Request failed (500)',
		answer: (r: Route) =>
			r.fulfill({ status: 500, contentType: 'text/html', body: '<html>proxy error</html>' }),
	},
	{
		input: '200-html',
		how: 'answered 200 with an HTML page (a network sign-in page)',
		message: 'Unexpected reply from the server',
		answer: (r: Route) =>
			r.fulfill({ status: 200, contentType: 'text/html', body: '<html>sign in to the wifi</html>' }),
	},
	{
		input: 'network',
		how: 'refused a connection',
		message: 'Network error. Is the server running?',
		answer: (r: Route) => r.abort('connectionrefused'),
	},
];

/** The scan of Kor Outfitter (zen 21) at "Match found". */
async function matchFound(page: Page): Promise<Locator> {
	await press(page.getByRole('button', { name: 'Scan a card' }));
	const scanner = page.getByRole('dialog', { name: 'Scan cards' });
	await scanner.locator('input[type=file]').setInputFiles(photo('single-zen-21.jpg'));
	await expect(scanner.getByRole('heading', { level: 2 })).toHaveText('Match found');
	return scanner;
}

/** Every request the page sends from now on that could store something: any but a GET and the identify. */
function writes(page: Page): string[] {
	const sent: string[] = [];
	page.on('request', (r) => {
		const { pathname } = new URL(r.url());
		if (pathname.startsWith('/api/') && r.method() !== 'GET' && pathname !== '/api/identify')
			sent.push(`${r.method()} ${pathname}`);
	});
	return sent;
}

/** Kor Outfitter owned x3, imported, so without a photo. */
const OWNED = 'Count,Name,Edition,Collector Number\n3,Kor Outfitter,zen,21\n';

// Add exists at every viewport.
for (const vp of ALL_VIEWPORTS) {
	for (const failure of FAILURES) {
		test(`2b.cards.review.add.fail.${failure.input} at ${vp}: Add, ${failure.how}: "${failure.message}" in a notice in the sheet, the review stays and nothing is stored; Add again, reaching the server, answers 201 and folds into the x3 (merged, x4)`, async ({
			server,
			open,
		}) => {
			await importCards(server, OWNED);
			const owner = rows(server)[0]!;
			const page = await open(server, vp);
			const scanner = await matchFound(page);
			const add = scanner.getByRole('button', { name: 'Add', exact: true });
			const stored = snapshot(server);
			await page.route(isAdd, failure.answer, { times: 1 });
			const sent = writes(page);
			await page.clock.install();

			await press(add);

			await expect(
				scanner.getByRole('button', { name: failure.message, exact: true }),
				'the notice, in the open sheet',
			).toBeVisible();
			await runClockOut(page);
			await expect(scanner.getByRole('heading', { level: 2 }), 'the review stays').toHaveText('Match found');
			await expect(add, 'ready to add again').toBeEnabled();
			expect(sent, 'Add sent once, and nothing else').toEqual(['POST /api/cards']);
			expect(snapshot(server), 'nothing stored').toEqual(stored);

			const answered = page.waitForResponse((r) => isAdd(new URL(r.url())));
			await press(add);
			const reply = await answered;
			expect(reply.status()).toBe(201);
			const { merged, card } = await reply.json();
			expect([merged, card.card_id, card.count], 'merged into the x3').toEqual([true, owner.card_id, 4]);
			expect(rows(server).map((r) => [r.card_id, r.count])).toEqual([[owner.card_id, 4]]);
		});
	}

	test(`2b.cards.review.add.fail.network-after-write at ${vp}: Add whose request reaches the server and whose reply is lost (the connection reset): "Network error. Is the server running?" in a notice in the sheet, the copy stored (x4); Add again, the same scan, answers 201 again and adds a second copy (x5), as the owner left it`, async ({
		server,
		open,
	}) => {
		await importCards(server, OWNED);
		const owner = rows(server)[0]!;
		const page = await open(server, vp);
		const scanner = await matchFound(page);
		const add = scanner.getByRole('button', { name: 'Add', exact: true });
		await page.route(
			isAdd,
			async (route) => {
				await route.fetch();
				await route.abort('connectionreset');
			},
			{ times: 1 },
		);
		const first = page.waitForRequest((r) => isAdd(new URL(r.url())));

		await press(add);

		await expect(
			scanner.getByRole('button', { name: 'Network error. Is the server running?', exact: true }),
			'the notice, in the open sheet',
		).toBeVisible();
		expect(
			rows(server).map((r) => [r.card_id, r.count]),
			'the copy reached the server',
		).toEqual([[owner.card_id, 4]]);

		// The same review, Add pressed again (on the phone, once the notice over it has gone).
		const answered = page.waitForResponse((r) => isAdd(new URL(r.url())));
		await press(add);
		const reply = await answered;
		const cardId = (url: string) => new URL(url).searchParams.get('card_id');
		expect(cardId(reply.url()), 'the same scan, the same card id').toBe(cardId((await first).url()));
		expect(reply.status()).toBe(201);
		const { merged, card } = await reply.json();
		expect([merged, card.card_id, card.count], 'a second copy').toEqual([true, owner.card_id, 5]);
		expect(rows(server).map((r) => [r.card_id, r.count])).toEqual([[owner.card_id, 5]]);
	});
}
