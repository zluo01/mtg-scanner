import type { Locator, Page, Route } from '@playwright/test';
import {
	addCard,
	importCards,
	type Printing,
	printing,
	rows,
	type Server,
	snapshot,
} from '../harness/server.ts';
import {
	ALL_VIEWPORTS,
	expect,
	type Fixtures,
	press,
	runClockOut,
	test,
	type Viewport,
} from '../harness/web.ts';

/** What the client says when nothing answers (Phase 5, section 3). */
const NETWORK_ERROR = 'Network error. Is the server running?';

/**
 * The card's next request answered by the test, so that it fails without reaching the server, and the
 * message the client makes of each failure (Phase 5, section 3): the server's own `error` text,
 * "Request failed (status)" when there is none, "Unexpected reply from the server" for a success that is
 * not JSON, and the network error when nothing answers.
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
		message: NETWORK_ERROR,
		answer: (r: Route) => r.abort('connectionrefused'),
	},
];

/** The three changes the detail sends as a PUT, as a person makes them. */
const CHANGES = [
	{
		kind: 'count',
		what: 'One more copy',
		make: (detail: Locator) => press(detail.getByRole('button', { name: 'One more copy' })),
	},
	{
		kind: 'foil',
		what: 'The foil switch',
		make: (detail: Locator) => press(detail.getByRole('button', { name: 'Not foil' })),
	},
	{
		kind: 'printing',
		what: 'Wrong card? and GN3 14 picked (Game Night: Free-for-All, a set name with a colon)',
		make: async (detail: Locator) => {
			await press(detail.getByRole('button', { name: 'Wrong card?' }));
			await press(detail.getByRole('listitem').getByRole('button', { name: /\bgn3 14\b/i }));
		},
	},
];

/** Kor Outfitter (zen 21) imported at `copies`, beside a scanned Inferno Titan; its detail open. */
async function korOpen(server: Server, open: Fixtures['open'], vp: Viewport, copies: number) {
	const kor = await printing('zen', '21');
	await importCards(server, `Count,Name,Edition,Collector Number\n${copies},Kor Outfitter,zen,21\n`);
	await addCard(server, (await printing('m11', '146')).scryfall_id);
	const id = rows(server).find((r) => r.scryfall_id === kor.scryfall_id)!.card_id;
	const page = await open(server, vp);
	await press(
		page.locator('main').getByRole('button', { name: `${kor.name}, ${copies} copies`, exact: true }),
	);
	const detail = page.getByRole('dialog', { name: 'Card details' });
	await expect(detail.getByRole('heading', { level: 2, name: kor.name })).toBeVisible();
	return { kor, id, page, detail };
}

/** The number between One fewer copy and One more copy. */
const copiesShown = (detail: Locator) =>
	detail.getByRole('button', { name: 'One more copy' }).locator('xpath=preceding-sibling::span[1]');

/** A card's tile, read by CSS: with a sheet open, the page behind it is inert. */
const tileOf = (page: Page, name: string) => page.locator('main .grid > button', { hasText: name });

/**
 * One more copy, which the server takes (x2 to x3): then the card as it was is the card just before the
 * change that fails, not the card the detail opened on (fix-web-4-corrections, B8 o).
 */
async function oneMoreTaken(page: Page, detail: Locator) {
	const answered = page.waitForResponse((r) => r.request().method() === 'PUT');
	await press(detail.getByRole('button', { name: 'One more copy' }));
	expect((await answered).status()).toBe(200);
	await expect(copiesShown(detail)).toHaveText('3');
}

/** An image's address showing a printing's art on Scryfall: the file is named by its Scryfall id. */
const artOf = (printed: Printing) => new RegExp(`/${printed.scryfall_id}\\.jpg$`);

/**
 * Kor Outfitter as the server holds it, x3, not foil, zen 21: in the open detail and on its tile. The
 * printing itself is the card's Scryfall id, which both show as the art they load (the card has no photo).
 */
async function expectAsHeld(page: Page, detail: Locator, kor: Printing) {
	await expect(copiesShown(detail), 'the detail: three copies').toHaveText('3');
	await expect(detail.getByRole('button', { name: 'Not foil' }), 'not foil').toHaveAttribute(
		'aria-pressed',
		'false',
	);
	await expect(detail, 'its printing').toContainText(
		new RegExp(`${kor.set_name}\\s+${kor.set_code}\\s+${kor.collector_number}`, 'i'),
	);
	await expect(detail.getByRole('img', { name: kor.name }), "its printing's art").toHaveAttribute(
		'src',
		artOf(kor),
	);
	const tile = tileOf(page, kor.name);
	await expect(tile, 'the tile: three copies').toHaveAttribute('aria-label', `${kor.name}, 3 copies`);
	await expect(tile.locator('p').last(), 'its set and number').toHaveText(
		`${kor.set_code.toUpperCase()} ${kor.collector_number}`,
	);
	await expect(tile.locator('img'), "the tile: its printing's art").toHaveAttribute('src', artOf(kor));
	await expect(tile.getByText('Foil', { exact: true }), 'no Foil badge').toHaveCount(0);
}

/** The card stays: the open detail still on it, its tile still x3. */
async function expectKept(page: Page, detail: Locator, kor: Printing) {
	await expect(detail.getByRole('heading', { level: 2, name: kor.name }), 'the detail').toBeVisible();
	await expect(tileOf(page, kor.name), 'its tile').toHaveAttribute('aria-label', `${kor.name}, 3 copies`);
}

// The detail's copy buttons, foil switch, Wrong card? and Delete exist at every viewport.
for (const vp of ALL_VIEWPORTS) {
	for (const failure of FAILURES) {
		for (const change of CHANGES) {
			test(`2b.cards.detail.${change.kind}.fail.${failure.input} at ${vp}: ${change.what}, ${failure.how}, after a change the server took: "${failure.message}" in a notice in the sheet, and the card as it was just before (x3, not foil, ZEN 21) in the detail and on its tile; nothing stored changes`, async ({
				server,
				open,
			}) => {
				const { kor, id, page, detail } = await korOpen(server, open, vp, 2);
				await oneMoreTaken(page, detail);
				const stored = snapshot(server);
				await page.route(`**/api/cards/${id}`, failure.answer);
				await page.clock.install();

				await change.make(detail);

				await expect(
					detail.getByRole('button', { name: failure.message, exact: true }),
					'the notice, in the open sheet',
				).toBeVisible();
				await runClockOut(page);
				await expectAsHeld(page, detail, kor);
				expect(snapshot(server), 'nothing stored changes').toEqual(stored);
			});
		}

		test(`2b.cards.detail.delete.fail.${failure.input} at ${vp}: Delete at the question, ${failure.how}: "${failure.message}" in a notice in the sheet; the card stays, in the open detail and on its tile, and the question's buttons come back: Cancel takes the question away, and Delete asked again is sent again; nothing stored changes`, async ({
			server,
			open,
		}) => {
			const { kor, id, page, detail } = await korOpen(server, open, vp, 3);
			await press(detail.getByRole('button', { name: 'Delete from library' }));
			const stored = snapshot(server);
			await page.route(`**/api/cards/${id}`, failure.answer);
			await page.clock.install();

			await press(detail.getByRole('button', { name: 'Delete', exact: true }));

			await expect(
				detail.getByRole('button', { name: failure.message, exact: true }),
				'the notice, in the open sheet',
			).toBeVisible();
			await runClockOut(page);
			await expectKept(page, detail, kor);
			// Phase 5, Card detail: the question's buttons are disabled only while the delete is on its way.
			const cancel = detail.getByRole('button', { name: 'Cancel' });
			await press(cancel);
			await expect(cancel, 'Cancel takes the question away').toBeHidden();
			await press(detail.getByRole('button', { name: 'Delete from library' }));
			const again = page.waitForRequest((r) => r.method() === 'DELETE');
			await press(detail.getByRole('button', { name: 'Delete', exact: true }));
			expect(new URL((await again).url()).pathname, 'Delete, asked again, sent again').toBe(
				`/api/cards/${id}`,
			);
			expect(snapshot(server), 'nothing stored changes').toEqual(stored);
		});
	}

	// The server stopped by the test itself: the end of the route checks neither it nor the page.
	test(`2b.cards.detail.count.fail.stopped at ${vp}: with the server stopped, One more copy, after a change the server took, shows "${NETWORK_ERROR}" in a notice in the sheet; the count goes back to 3 in the detail and on its tile; nothing stored changes`, async ({
		server,
		open,
	}) => {
		const { kor, page, detail } = await korOpen(server, open, vp, 2);
		await oneMoreTaken(page, detail);
		const stored = snapshot(server);
		await server.stop();
		await page.clock.install();

		await press(detail.getByRole('button', { name: 'One more copy' }));

		await expect(
			detail.getByRole('button', { name: NETWORK_ERROR, exact: true }),
			'the notice, in the open sheet',
		).toBeVisible();
		await runClockOut(page);
		await expect(copiesShown(detail), 'the detail: three copies').toHaveText('3');
		await expect(tileOf(page, kor.name), 'the tile: three copies').toHaveAttribute(
			'aria-label',
			`${kor.name}, 3 copies`,
		);
		expect(snapshot(server), 'nothing stored changes').toEqual(stored);
	});

	test(`2b.cards.detail.delete.fail.stopped at ${vp}: with the server stopped, Delete at the question shows "${NETWORK_ERROR}" in a notice in the sheet; the card stays, in the open detail and on its tile; nothing stored changes`, async ({
		server,
		open,
	}) => {
		const { kor, page, detail } = await korOpen(server, open, vp, 3);
		await press(detail.getByRole('button', { name: 'Delete from library' }));
		const stored = snapshot(server);
		await server.stop();
		await page.clock.install();

		await press(detail.getByRole('button', { name: 'Delete', exact: true }));

		await expect(
			detail.getByRole('button', { name: NETWORK_ERROR, exact: true }),
			'the notice, in the open sheet',
		).toBeVisible();
		await runClockOut(page);
		await expectKept(page, detail, kor);
		expect(snapshot(server), 'nothing stored changes').toEqual(stored);
	});

	test(`2b.cards.detail.search.fail.stopped at ${vp}: with the server stopped, Wrong card? opens the card search, which runs at once and shows "${NETWORK_ERROR}"`, async ({
		server,
		open,
	}) => {
		const { detail } = await korOpen(server, open, vp, 3);
		await server.stop();

		await press(detail.getByRole('button', { name: 'Wrong card?' }));

		await expect(detail.getByRole('heading', { name: 'Change printing' })).toBeVisible();
		await expect(detail.locator('p', { hasText: NETWORK_ERROR }), 'in the search').toHaveText(NETWORK_ERROR);
	});
}
