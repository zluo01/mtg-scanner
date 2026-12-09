import type { Page } from '@playwright/test';
import { addCard, importCards, library, printing, type Server, snapshot } from '../harness/server.ts';
import {
	ALL_VIEWPORTS,
	expect,
	MOUSE_VIEWPORTS,
	press,
	ready,
	runClockOut,
	test,
	VIEWPORTS,
	viewportOf,
} from '../harness/web.ts';

const NAME = 'Inferno Titan';

/** Inferno Titan scanned: a card and its photo, both of which a delete would remove. */
const titanScanned = async (server: Server) => addCard(server, (await printing('m11', '146')).scryfall_id);

/** Its detail opened from its tile and "Delete from library" pressed: the question shown, beside Cancel. */
async function asked(page: Page) {
	await press(page.locator('main').getByRole('button', { name: NAME, exact: true }));
	const detail = page.getByRole('dialog', { name: 'Card details' });
	await expect(detail.getByRole('heading', { level: 2, name: NAME })).toBeVisible();
	await press(detail.getByRole('button', { name: 'Delete from library' }));
	await expect(detail.getByRole('button', { name: 'Cancel' })).toBeVisible();
	return detail;
}

/** Nothing deleted: the library still lists the card, and the store is as it was. */
async function expectNothingDeleted(server: Server, stored: ReturnType<typeof snapshot>) {
	expect(
		(await library(server)).map((c) => c.name),
		'the library still holds it',
	).toEqual([NAME]);
	expect(snapshot(server), 'nothing deleted: the row and its photo').toEqual(stored);
}

/**
 * The view as the page holds it: the address, the search field's text (behind the Search button on the
 * phone) and the filter chips (read by CSS: with a sheet open, the page behind it is inert).
 */
async function view(page: Page) {
	return {
		address: new URL(page.url()).search,
		search: await page.locator('header input[type="search"]').inputValue(),
		chips: await page.locator('header button[aria-label^="Remove filter "]').allTextContents(),
	};
}

// A key exists where a keyboard does: the three viewports with a mouse and a keyboard.
for (const vp of MOUSE_VIEWPORTS) {
	test(`2b.cards.detail.delete.ask-escape at ${vp}: Escape with the delete question shown closes the sheet and deletes nothing`, async ({
		server,
		open,
	}) => {
		await titanScanned(server);
		const page = await open(server, vp);
		const detail = await asked(page);
		const stored = snapshot(server);
		await page.clock.install();

		await page.keyboard.press('Escape');

		await expect(detail).toBeHidden();
		await runClockOut(page);
		await expectNothingDeleted(server, stored);
	});
}

// The backdrop, a reload and the browser's Back and Forward exist at every viewport.
for (const vp of ALL_VIEWPORTS) {
	test(`2b.cards.detail.confirm.backdrop at ${vp}: a tap or click on the backdrop with the delete question shown closes the sheet and deletes nothing`, async ({
		server,
		open,
	}) => {
		await titanScanned(server);
		const page = await open(server, vp);
		const detail = await asked(page);
		const stored = snapshot(server);
		// Halfway between the top of the screen and the sheet's top edge: the backdrop.
		const box = (await detail.boundingBox())!;
		const [x, y] = [box.x + box.width / 2, box.y / 2];
		await page.clock.install();

		if (VIEWPORTS[viewportOf(page)].hasTouch) await page.touchscreen.tap(x, y);
		else await page.mouse.click(x, y);

		await expect(detail).toBeHidden();
		await runClockOut(page);
		await expectNothingDeleted(server, stored);
	});

	test(`2b.cards.detail.confirm.reload at ${vp}: a reload with the delete question shown deletes nothing`, async ({
		server,
		open,
	}) => {
		await titanScanned(server);
		const page = await open(server, vp);
		await asked(page);
		const stored = snapshot(server);
		await page.clock.install();

		await page.reload();
		await ready(page);

		await runClockOut(page);
		await expectNothingDeleted(server, stored);
	});

	test(`2b.cards.detail.delete.back at ${vp}: the browser's Back to an earlier page and Forward again, with the delete question shown, delete nothing`, async ({
		server,
		open,
	}) => {
		await titanScanned(server);
		const page = await open(server, vp);
		// An earlier page in the tab, then the app again.
		await page.goto(`${server.lanUrl}/api/health`);
		await page.goto(`${server.lanUrl}/`);
		await ready(page);
		await asked(page);
		const stored = snapshot(server);
		await page.clock.install();

		await page.goBack();
		expect(new URL(page.url()).pathname, 'the earlier page').toBe('/api/health');
		await page.goForward();
		await ready(page);

		await runClockOut(page);
		await expectNothingDeleted(server, stored);
	});

	test(`2b.cards.detail.back.history at ${vp}: with a card's detail open, Back to an earlier page and Forward again keep the library view in the address, an artist with a comma among it, and the page holds it again: the search field's text and the filter chips`, async ({
		server,
		open,
	}) => {
		const wings = await printing('me2', '199');
		await importCards(
			server,
			'Count,Name,Edition,Collector Number\n1,Wings of Aesthir,me2,199\n1,Kor Outfitter,zen,21\n',
		);
		const page = await open(server, vp);
		// An earlier page in the tab; then the view: a search, a sort and the artist "Edward P. Beard, Jr.",
		// whose comma the address escapes.
		await page.goto(`${server.lanUrl}/api/health`);
		const query = new URLSearchParams({ q: 'wings', sort: 'name', artist: 'Edward P. Beard%2C Jr.' });
		await page.goto(`${server.lanUrl}/?${query}`);
		await ready(page);
		await press(page.locator('main').getByRole('button', { name: wings.name, exact: true }));
		const detail = page.getByRole('dialog', { name: 'Card details' });
		await expect(detail.getByRole('heading', { level: 2, name: wings.name })).toBeVisible();
		const before = await view(page);
		expect(before.chips.join(), 'the artist whole').toContain(wings.artist);
		await page.clock.install();

		await page.goBack();
		expect(new URL(page.url()).pathname, 'the earlier page').toBe('/api/health');
		await page.goForward();
		await ready(page);

		await runClockOut(page);
		expect(await view(page), 'the same address, search and filters').toEqual(before);
	});

	test(`2b.cards.detail.search.reload at ${vp}: a reload with the detail's "Change printing" open brings the app back with no sheet open and the library fetched again; nothing stored changes`, async ({
		server,
		open,
	}) => {
		const kor = await printing('zen', '21');
		await importCards(server, 'Count,Name,Edition,Collector Number\n2,Kor Outfitter,zen,21\n');
		const page = await open(server, vp);
		await press(page.locator('main').getByRole('button', { name: `${kor.name}, 2 copies`, exact: true }));
		const detail = page.getByRole('dialog', { name: 'Card details' });
		await press(detail.getByRole('button', { name: 'Wrong card?' }));
		await expect(detail.getByRole('heading', { name: 'Change printing' })).toBeVisible();
		await expect(detail.getByRole('listitem').first(), 'its search answered').toBeVisible();
		const stored = snapshot(server);
		const fetched = page.waitForResponse((r) => new URL(r.url()).pathname === '/api/library');
		await page.clock.install();

		await page.reload();
		await ready(page);

		// The library fetched again: its answer came after the reload.
		await fetched;
		await runClockOut(page);
		await expect(page.locator('dialog[open]'), 'no sheet open').toHaveCount(0);
		expect(snapshot(server), 'nothing stored changes').toEqual(stored);
	});
}
