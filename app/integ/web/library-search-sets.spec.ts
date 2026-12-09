import type { Page } from '@playwright/test';
import { importCards } from '../harness/server.ts';
import { ALL_VIEWPORTS, expect, press, test, VIEWPORTS, type Viewport } from '../harness/web.ts';

/**
 * Fifteen cards from the index, found here by set and number. Set codes that begin with a digit (40k,
 * 9ed) and four that begin with "m1" (m11, m13, m14, m15); collector numbers with a star (9ed 213★ beside
 * 9ed 213, both Rogue Kavu; 40k 153★), letters (9ed S3, olgc 2018A) and a hyphen (plst TSP-241); and
 * me2 199, whose number begins "1999".
 */
const LIBRARY = `Count,Name,Edition,Collector Number
1,Kor Outfitter,zen,21
1,Lotus Cobra,zen,168
1,Inferno Titan,m11,146
1,Hamletback Goliath,m13,136
1,Liliana of the Dark Realms,m14,102
1,Phytotitan,m15,191
1,Reconnaissance Mission,40k,193
1,Canoptek Wraith,40k,153★
1,Azusa's Many Journeys,neo,172
1,Rogue Kavu,9ed,213★
1,Rogue Kavu,9ed,213
1,Coral Eel,9ed,S3
1,Plateau,olgc,2018A
1,"Ith, High Arcanist",plst,TSP-241
1,Wings of Aesthir,me2,199
`;

/** The grid's tiles as they read, the card's name and its set and number ("Kor Outfitter ZEN 21"), sorted. */
const shown = (page: Page) =>
	page
		.locator('main .grid > button')
		.evaluateAll((tiles) =>
			tiles
				.map((t) => [...t.querySelectorAll('p')].map((p) => (p.textContent ?? '').trim()).join(' '))
				.sort(),
		);

/**
 * Each text is typed into an empty search field, with the whole library on the grid, and the grid is
 * then to show `tiles`. Below 640 px the field is behind the header's Search button.
 */
async function finds(page: Page, vp: Viewport, cases: [text: string, tiles: string[]][]) {
	const field = page.getByPlaceholder('Search names and sets');
	if (VIEWPORTS[vp].viewport.width < 640)
		await press(page.getByRole('button', { name: 'Search', exact: true }));
	for (const [text, tiles] of cases) {
		await field.fill('');
		await expect(page.locator('main .grid > button'), 'the whole library first').toHaveCount(15);
		await field.fill(text);
		await expect.poll(() => shown(page), JSON.stringify(text)).toEqual(tiles);
	}
}

const KOR = 'Kor Outfitter ZEN 21';
const ITH = 'Ith, High Arcanist PLST TSP-241';

/** A test per route, each typing its own texts (shared/set-number.ts, and the set code in filters.ts). */
const ROUTES: [route: string, says: string, cases: [string, string[]][]][] = [
	[
		'set-code',
		'a whole set code that begins with digits, "40k", finds the cards of that set',
		[['40k', ['Canoptek Wraith 40K 153★', 'Reconnaissance Mission 40K 193']]],
	],
	[
		'set-code-start',
		'"m1" finds the cards whose set code begins with it: m11, m13, m14 and m15',
		[
			[
				'm1',
				[
					'Hamletback Goliath M13 136',
					'Inferno Titan M11 146',
					'Liliana of the Dark Realms M14 102',
					'Phytotitan M15 191',
				],
			],
		],
	],
	[
		'set-number-separators',
		'set code and number with a space, "/", "#", ":", "-", two spaces, or in capitals, find that printing',
		['zen 21', 'zen/21', 'zen#21', 'zen:21', 'zen-21', 'ZEN 21', 'zen  21'].map((t) => [t, [KOR]]),
	],
	[
		'set-number-partial',
		'a set code and the start of a number find the printings whose number begins with it',
		[
			['zen 2', [KOR]],
			['neo 17', ["Azusa's Many Journeys NEO 172"]],
			['9ed 21', ['Rogue Kavu 9ED 213', 'Rogue Kavu 9ED 213★']],
		],
	],
	[
		'set-number-hyphenated',
		'the hyphen is part of a number, so "plst tsp-241" and "plst TSP-2" find plst TSP-241',
		[
			['plst tsp-241', [ITH]],
			['plst TSP-2', [ITH]],
		],
	],
	[
		'set-number-hyphen-before-letter',
		'a hyphen before a letter does not separate a set code from a number, and nothing else matches "plst-tsp-241"',
		[['plst-tsp-241', []]],
	],
	[
		'set-number-star',
		'a number with a star, "9ed 213★", finds that printing and not 9ed 213',
		[['9ed 213★', ['Rogue Kavu 9ED 213★']]],
	],
	[
		'set-number-letters',
		'a number with letters typed in lower case, "9ed s3" and "olgc 2018a", finds that printing',
		[
			['9ed s3', ['Coral Eel 9ED S3']],
			['olgc 2018a', ['Plateau OLGC 2018A']],
		],
	],
	[
		'set-number-not-held',
		'a set the library holds with a number it does not, "me2 1999", finds nothing',
		[['me2 1999', []]],
	],
];

// Typing into the search field exists at every viewport (the phone's field opens from the header).
for (const vp of ALL_VIEWPORTS) {
	for (const [route, says, cases] of ROUTES) {
		test(`2b.library.search.${route} at ${vp}: ${says}`, async ({ server, open }) => {
			await importCards(server, LIBRARY);
			const page = await open(server, vp);
			await finds(page, vp, cases);
		});
	}
}
