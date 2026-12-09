import type { Page } from '@playwright/test';
import { importCards } from '../harness/server.ts';
import { ALL_VIEWPORTS, expect, press, ready, test, VIEWPORTS, type Viewport } from '../harness/web.ts';

/**
 * From the index: Delver of Secrets (isd 51) is a two-faced card, two rows, its back face Insectile
 * Aberration; Fell the Profane (mh3 244) too, its back face Fell Mire. Fire // Ice (mh2 290) is a split
 * card, one row with both halves in its name. Fog and Kor Outfitter have one face.
 */
const LIBRARY = `Count,Name,Edition,Collector Number
1,Delver of Secrets,isd,51
1,Fire // Ice,mh2,290
1,Fell the Profane,mh3,244
1,Fog,m13,172
1,Kor Outfitter,zen,21
`;
const DELVER = 'Delver of Secrets ISD 51';

/** The grid's tiles as they read, the card's name and its set and number, in grid order. */
const tiles = (page: Page) =>
	page
		.locator('main .grid > button')
		.evaluateAll((all) =>
			all.map((t) => [...t.querySelectorAll('p')].map((p) => (p.textContent ?? '').trim()).join(' ')),
		);

/** Type `text` into the emptied search field, the whole library on the grid first. */
async function search(page: Page, vp: Viewport, text: string) {
	const field = page.getByPlaceholder('Search names and sets');
	if (VIEWPORTS[vp].viewport.width < 640 && !(await field.isVisible()))
		await press(page.getByRole('button', { name: 'Search', exact: true }));
	await field.fill('');
	await expect(page.locator('main .grid > button'), 'the whole library first').toHaveCount(5);
	await field.fill(text);
}

// Typing into the search field exists at every viewport (the phone's field opens from the header).
for (const vp of ALL_VIEWPORTS) {
	test(`2b.library.search.back-face at ${vp}: a two-faced card is found by either face, a small typo of one, or both, as the card search finds it, and not three typos away; a split card by either half; the tile, the detail and the sort by name keep the card's own name`, async ({
		server,
		open,
	}) => {
		await importCards(server, LIBRARY);
		const page = await open(server, vp);
		for (const [text, found] of [
			['insectile aberration', [DELVER]],
			// One typo: a letter left out.
			['insectile aberation', [DELVER]],
			['delver of secrets', [DELVER]],
			['delver of secrets // insectile aberration', [DELVER]],
			['fire', ['Fire // Ice MH2 290']],
			['ice', ['Fire // Ice MH2 290']],
			// Fell Mire, a back face, holds "mire" with no typo; Fire // Ice is a typo away.
			['mire', ['Fell the Profane MH3 244']],
			// Three typos, past the two a word of seven letters may hold.
			['insectile abraton', []],
		] as const) {
			await search(page, vp, text);
			await expect.poll(() => tiles(page), text).toEqual(found);
		}

		await search(page, vp, 'insectile aberration');
		await expect.poll(() => tiles(page)).toEqual([DELVER]);
		await press(page.locator('main .grid > button'));
		const detail = page.getByRole('dialog', { name: 'Card details' });
		await expect(detail.getByRole('heading', { level: 2 }), 'the detail').toHaveText('Delver of Secrets');

		await page.goto(`${server.lanUrl}/?q=insectile+aberration`);
		await ready(page);
		await expect.poll(() => tiles(page), 'the search in the address').toEqual([DELVER]);

		await page.goto(`${server.lanUrl}/?sort=name`);
		await ready(page);
		await expect
			.poll(() => page.locator('main .grid > button > p:first-of-type').allTextContents(), 'by name')
			.toEqual(['Delver of Secrets', 'Fell the Profane', 'Fire // Ice', 'Fog', 'Kor Outfitter']);
	});
}
