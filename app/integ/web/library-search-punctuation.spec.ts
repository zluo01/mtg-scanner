import type { Page } from '@playwright/test';
import { importCards } from '../harness/server.ts';
import { ALL_VIEWPORTS, expect, press, test, VIEWPORTS, type Viewport } from '../harness/web.ts';

/**
 * Ten cards from the index, of sets with awkward names: Commander Legends: Battle for Baldur's Gate
 * (Gorion), Warhammer 40,000 Commander (two cards), Global Series Jiang Yanggu & Mu Yanling (two cards).
 * Mulldrifter's name begins with "mu"; Qilin's Blessing has an apostrophe; Opt of Ixalan is the one card
 * with no "e" in its name or its set's.
 */
const LIBRARY = `Count,Name,Edition,Collector Number
1,"Gorion, Wise Mentor",clb,276
1,Reconnaissance Mission,40k,193
1,Canoptek Wraith,40k,153★
1,Qilin's Blessing,gs1,14
1,Brilliant Plan,gs1,17
1,Mulldrifter,mm2,51
1,Inferno Titan,m11,146
1,Kor Outfitter,zen,21
1,Lotus Cobra,zen,168
1,Opt,xln,65
`;

/** The names on the grid's tiles, sorted. */
const shown = async (page: Page) =>
	(await page.locator('main .grid > button > p:first-of-type').allTextContents()).sort();

/** Type `text` into the empty search field, the whole library on the grid. Below 640 px the field opens from the header. */
async function search(page: Page, vp: Viewport, text: string) {
	const field = page.getByPlaceholder('Search names and sets');
	if (VIEWPORTS[vp].viewport.width < 640 && !(await field.isVisible()))
		await press(page.getByRole('button', { name: 'Search', exact: true }));
	await field.fill('');
	await expect(page.locator('main .grid > button'), 'the whole library first').toHaveCount(10);
	await field.fill(text);
}

// Typing into the search field exists at every viewport (the phone's field opens from the header).
for (const vp of ALL_VIEWPORTS) {
	test(`2b.library.search.set-name-apostrophe at ${vp}: "baldur's" finds the card of Commander Legends: Battle for Baldur's Gate; the apostrophe does not count, typed straight or curly`, async ({
		server,
		open,
	}) => {
		await importCards(server, LIBRARY);
		const page = await open(server, vp);
		for (const text of ["baldur's", 'baldur’s']) {
			await search(page, vp, text);
			await expect.poll(() => shown(page), text).toEqual(['Gorion, Wise Mentor']);
		}
	});

	test(`2b.library.search.apostrophe-only at ${vp}: a lone apostrophe has no word to look for and finds nothing, though a name and a set name hold one`, async ({
		server,
		open,
	}) => {
		await importCards(server, LIBRARY);
		const page = await open(server, vp);
		await search(page, vp, "'");
		await expect.poll(() => shown(page)).toEqual([]);
	});

	test(`2b.library.search.set-name-comma at ${vp}: "40,000" finds the cards of Warhammer 40,000 Commander`, async ({
		server,
		open,
	}) => {
		await importCards(server, LIBRARY);
		const page = await open(server, vp);
		await search(page, vp, '40,000');
		await expect.poll(() => shown(page)).toEqual(['Canoptek Wraith', 'Reconnaissance Mission']);
	});

	test(`2b.library.search.set-name-ampersand at ${vp}: the & does not count, so "& mu" finds the cards with a word holding "mu", in the set name Global Series Jiang Yanggu & Mu Yanling or in the card's name`, async ({
		server,
		open,
	}) => {
		await importCards(server, LIBRARY);
		const page = await open(server, vp);
		await search(page, vp, '& mu');
		await expect.poll(() => shown(page)).toEqual(['Brilliant Plan', 'Mulldrifter', "Qilin's Blessing"]);
	});

	test(`2b.library.search.special-characters at ${vp}: the address keeps "100%", "a+b", "é", "日本" and "★" exactly as typed; "100%", "日本" and "★" find nothing, "é" finds what "e" finds and "a+b" what "a b" finds`, async ({
		server,
		open,
	}) => {
		await importCards(server, LIBRARY);
		const page = await open(server, vp);
		const address = () => new URL(page.url()).searchParams.get('q');
		for (const text of ['100%', '日本', '★']) {
			await search(page, vp, text);
			await expect.poll(address, `${text} in the address`).toBe(text);
			await expect.poll(() => shown(page), text).toEqual([]);
		}
		// An accent does not count, and a + separates words, as a space does.
		for (const [text, plain] of [
			['é', 'e'],
			['a+b', 'a b'],
		] as const) {
			await search(page, vp, plain);
			await expect.poll(address).toBe(plain);
			const same = await shown(page);
			expect(same.length, `"${plain}" leaves some cards out`).toBeLessThan(10);
			await search(page, vp, text);
			await expect.poll(address, `${text} in the address`).toBe(text);
			await expect.poll(() => shown(page), text).toEqual(same);
		}
	});
}
