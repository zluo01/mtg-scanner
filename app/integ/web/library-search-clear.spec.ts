import type { Page } from '@playwright/test';
import { importCards } from '../harness/server.ts';
import {
	ALL_VIEWPORTS,
	expect,
	MOUSE_VIEWPORTS,
	press,
	runClockOut,
	test,
	VIEWPORTS,
	type Viewport,
} from '../harness/web.ts';

// At the phone three tests look for something that must not happen: the search field closing, or a count
// shown, after typing or a clear. Each takes the page's clock before the action and runs it out
// (runClockOut, README.md, "Where the expectation is that something does not happen") before it looks.
// What the action sets going: the field's input handler or the button's click sets the view at once,
// and the header, the grid and the address follow in the same turn (Header.tsx, App.tsx, url-state.ts):
// no timer, no request, no animation of the header. None of it is on the README's list of what a turn
// does not wait for.

/** Four cards from the index: two Titans of Magic 2011, two cards of Zendikar (Kor Outfitter is zen 21). */
const LIBRARY = `Count,Name,Edition,Collector Number
1,Inferno Titan,m11,146
1,Frost Titan,m11,55
1,Kor Outfitter,zen,21
1,Lotus Cobra,zen,168
`;

const tiles = (page: Page) => page.locator('main .grid > button');
const searched = (page: Page) => new URL(page.url()).searchParams.has('q');
/** The search field; below 640 px it is behind the header's Search button, which this opens. */
async function field(page: Page, vp: Viewport) {
	if (VIEWPORTS[vp].viewport.width < 640)
		await press(page.getByRole('button', { name: 'Search', exact: true }));
	return page.getByPlaceholder('Search names and sets');
}
/**
 * The toolbar's count. Below 640 px the open search field takes the toolbar's place, so there it is
 * read only where the toolbar shows it.
 */
const counts = (vp: Viewport) => VIEWPORTS[vp].viewport.width >= 640;
const count = (page: Page, text: string) => page.locator('header').getByText(text, { exact: true });
/** The toolbar's count in any of its forms (Phase 5: "40 cards", "2 of 40", "No cards yet"). */
const ANY_COUNT = /^(\d+ cards?|\d+ of \d+|No cards yet)$/;

/** The search emptied: no query in the address, every card on the grid. */
async function cleared(page: Page) {
	await expect.poll(() => searched(page), 'no query in the address').toBe(false);
	await expect(tiles(page), 'every card').toHaveCount(4);
}

/**
 * Below 640 px, once the page's clock has run out: the search field still open in the toolbar's place,
 * and no count shown.
 */
async function stillOpen(page: Page) {
	await runClockOut(page);
	await expect(page.getByPlaceholder('Search names and sets'), 'the search field still open').toBeVisible();
	await expect(
		page.locator('header').getByText(ANY_COUNT).filter({ visible: true }),
		'no count while the field is open',
	).toHaveCount(0);
}

// Typing into the search field and the clear buttons exist at every viewport.
for (const vp of ALL_VIEWPORTS) {
	test(`2b.library.search.no-result at ${vp}: "xyzzy" leaves no card; the empty state names the search and offers Clear search${counts(vp) ? '; the toolbar reads "0 of 4"' : '; the search field stays open and no count is shown'}`, async ({
		server,
		open,
	}) => {
		await importCards(server, LIBRARY);
		const page = await open(server, vp);
		const input = await field(page, vp);
		if (!counts(vp)) await page.clock.install();
		await input.fill('xyzzy');
		const main = page.locator('main');
		await expect(main.getByRole('heading', { name: /xyzzy/ }), 'the search left nothing').toBeVisible();
		await expect(main.getByRole('button', { name: 'Clear search' })).toBeVisible();
		await expect(tiles(page)).toHaveCount(0);
		if (counts(vp)) await expect(count(page, '0 of 4')).toBeVisible();
		else await stillOpen(page);
	});

	test(`2b.library.search.empty-state-clear at ${vp}: Clear search in the empty state empties the search: no query in the address, an empty field, every card${counts(vp) ? ', "4 cards"' : '; the search field stays open and no count is shown'}`, async ({
		server,
		open,
	}) => {
		await importCards(server, LIBRARY);
		const page = await open(server, vp);
		const input = await field(page, vp);
		await input.fill('xyzzy');
		await expect(tiles(page)).toHaveCount(0);
		if (!counts(vp)) await page.clock.install();
		await press(page.locator('main').getByRole('button', { name: 'Clear search' }));
		await cleared(page);
		await expect(input).toHaveValue('');
		if (counts(vp)) await expect(count(page, '4 cards')).toBeVisible();
		else await stillOpen(page);
	});

	test(`2b.library.search.clear-button at ${vp}: the × in the search field empties the search: no query in the address, every card${counts(vp) ? ', "4 cards"' : ''}, and the × gone${counts(vp) ? '' : '; the search field stays open and no count is shown'}`, async ({
		server,
		open,
	}) => {
		await importCards(server, LIBRARY);
		const page = await open(server, vp);
		await (await field(page, vp)).fill('titan');
		await expect(tiles(page)).toHaveCount(2);
		const x = page.locator('header').getByRole('button', { name: 'Clear search' });
		if (!counts(vp)) await page.clock.install();
		await press(x);
		await cleared(page);
		await expect(x).toBeHidden();
		if (counts(vp)) await expect(count(page, '4 cards')).toBeVisible();
		else await stillOpen(page);
	});

	test(`2b.library.search.clear-keys at ${vp}: the text selected and deleted with Backspace empties the search: no query in the address, every card`, async ({
		server,
		open,
	}) => {
		await importCards(server, LIBRARY);
		const page = await open(server, vp);
		const input = await field(page, vp);
		await input.fill('titan');
		await expect(tiles(page)).toHaveCount(2);
		// Select all: from the text's own menu on a touch screen, with the keys elsewhere.
		if (VIEWPORTS[vp].hasTouch) await input.selectText();
		else await page.keyboard.press('ControlOrMeta+A');
		await page.keyboard.press('Backspace');
		await cleared(page);
	});
}

// Copy and paste by the keys: the three viewports with a keyboard.
for (const vp of MOUSE_VIEWPORTS) {
	test(`2b.library.search.paste at ${vp}: "zen 21" pasted into the emptied field searches as typed text does: in the address, and Kor Outfitter alone on the grid`, async ({
		server,
		open,
	}) => {
		await importCards(server, LIBRARY);
		const page = await open(server, vp);
		const input = await field(page, vp);
		await input.fill('zen 21');
		await expect(tiles(page)).toHaveCount(1);
		await page.keyboard.press('ControlOrMeta+A');
		await page.keyboard.press('ControlOrMeta+C');
		await page.keyboard.press('Backspace');
		await cleared(page);
		await page.keyboard.press('ControlOrMeta+V');
		await expect(input).toHaveValue('zen 21');
		await expect.poll(() => new URL(page.url()).searchParams.get('q')).toBe('zen 21');
		await expect(page.locator('main .grid > button > p:first-of-type')).toHaveText(['Kor Outfitter']);
	});
}
