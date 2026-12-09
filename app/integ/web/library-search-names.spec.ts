import type { Page } from '@playwright/test';
import { importCards } from '../harness/server.ts';
import { ALL_VIEWPORTS, expect, press, test, VIEWPORTS, type Viewport } from '../harness/web.ts';

/**
 * Ten cards from the index. "titan" is a whole word of Inferno Titan and Frost Titan (both Magic 2011,
 * m11), the start of a word of Titania's Song and inside Phytotitan. Mulldrifter and Hulldrifter are a
 * typo apart. Dusk // Dawn is a split card, one name. Inferno Titan is Kev Walker's, Wings of Aesthir
 * Edward P. Beard, Jr.'s. Reconnaissance Mission is of Warhammer 40,000 Commander (40k).
 */
const LIBRARY = `Count,Name,Edition,Collector Number
1,Inferno Titan,m11,146
1,Frost Titan,m11,55
1,Titania's Song,5ed,332
1,Phytotitan,m15,191
1,Mulldrifter,mm2,51
1,Hulldrifter,dft,300
1,Dusk // Dawn,akh,210
1,Wings of Aesthir,me2,199
1,Reconnaissance Mission,40k,193
1,Kor Outfitter,zen,21
`;
const TITANS = ['Frost Titan', 'Inferno Titan', 'Phytotitan', "Titania's Song"];

/** The names on the grid's tiles, sorted. */
const shown = async (page: Page) =>
	(await page.locator('main .grid > button > p:first-of-type').allTextContents()).sort();

/**
 * Each text is typed into an empty search field, with the whole library on the grid, and the grid is
 * then to show `names`. Below 640 px the field is behind the header's Search button.
 */
async function finds(page: Page, vp: Viewport, cases: [text: string, names: string[]][]) {
	const field = page.getByPlaceholder('Search names and sets');
	if (VIEWPORTS[vp].viewport.width < 640)
		await press(page.getByRole('button', { name: 'Search', exact: true }));
	for (const [text, names] of cases) {
		await field.fill('');
		await expect(page.locator('main .grid > button'), 'the whole library first').toHaveCount(10);
		await field.fill(text);
		await expect.poll(() => shown(page), JSON.stringify(text)).toEqual(names);
	}
}

// Typing into the search field exists at every viewport (the phone's field opens from the header).
for (const vp of ALL_VIEWPORTS) {
	test(`2b.library.search.name-part at ${vp}: a name search keeps the cards with a word holding each typed word (the whole word, its start or inside it), in any order; a typo is forgiven only when nothing matches without one, and only the fewest typos show`, async ({
		server,
		open,
	}) => {
		await importCards(server, LIBRARY);
		const page = await open(server, vp);
		await finds(page, vp, [
			// The whole word (the two Titans), its start (Titania's), inside a word (Phytotitan).
			['titan', TITANS],
			['titan inferno', ['Inferno Titan']],
			// Typed right: Hulldrifter, a typo away, is not let in.
			['mulldrifter', ['Mulldrifter']],
			// A letter left out: one typo from Mulldrifter, two from Hulldrifter.
			['mulldriftr', ['Mulldrifter']],
		]);
	});

	test(`2b.library.search.case at ${vp}: upper case finds what lower case finds: "TITAN" the four names with "titan", "M11" the cards of Magic 2011 by its set code`, async ({
		server,
		open,
	}) => {
		await importCards(server, LIBRARY);
		const page = await open(server, vp);
		// "Magic 2011" holds no "m11": only the set code finds those two.
		await finds(page, vp, [
			['TITAN', TITANS],
			['M11', ['Frost Titan', 'Inferno Titan']],
		]);
	});

	test(`2b.library.search.trim at ${vp}: spaces before and after the text change nothing: "  titan  " finds the four names with "titan", "  40k  " the card of the set 40k`, async ({
		server,
		open,
	}) => {
		await importCards(server, LIBRARY);
		const page = await open(server, vp);
		// "Warhammer 40,000 Commander" holds no "40k": only the set code finds that card.
		await finds(page, vp, [
			['  titan  ', TITANS],
			['  40k  ', ['Reconnaissance Mission']],
		]);
	});

	test(`2b.library.search.double-faced at ${vp}: a name written with " // " finds that card`, async ({
		server,
		open,
	}) => {
		await importCards(server, LIBRARY);
		const page = await open(server, vp);
		await finds(page, vp, [['dusk // dawn', ['Dusk // Dawn']]]);
	});

	test(`2b.library.search.not-artists at ${vp}: the search looks at names, set codes and set names, not artists: "kev walker" and "jr." find nothing`, async ({
		server,
		open,
	}) => {
		await importCards(server, LIBRARY);
		const page = await open(server, vp);
		await finds(page, vp, [
			['kev walker', []],
			['jr.', []],
		]);
	});
}
