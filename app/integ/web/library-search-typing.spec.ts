import { importCards } from '../harness/server.ts';
import { ALL_VIEWPORTS, expect, press, test, VIEWPORTS, withAddressLimit } from '../harness/web.ts';

// The address under fast typing: the browser's limit on address rewrites applies, as in a person's browser.
test.use(withAddressLimit);

/**
 * Five cards from the index: Kor Outfitter (zen 21), Scalding Tarn (zen 223) and Lotus Cobra (zen 168)
 * of Zendikar; Azusa's Many Journeys, whose name has a "z"; Inferno Titan (m11 146).
 */
const LIBRARY = `Count,Name,Edition,Collector Number
1,Kor Outfitter,zen,21
1,Scalding Tarn,zen,223
1,Lotus Cobra,zen,168
1,Azusa's Many Journeys,neo,172
1,Inferno Titan,m11,146
`;
const ZENDIKAR = ['Kor Outfitter', 'Lotus Cobra', 'Scalding Tarn'];

/** "zen 21" typed key by key: the text so far, and what the grid shows for it. */
const STEPS: [typed: string, names: string[]][] = [
	['', [...ZENDIKAR, "Azusa's Many Journeys", 'Inferno Titan']],
	// The set code zen begins with "z", and Azusa's name has one.
	['z', [...ZENDIKAR, "Azusa's Many Journeys"]],
	['ze', ZENDIKAR],
	['zen', ZENDIKAR],
	// The text is trimmed. Whether the address keeps the space is not stated (the map's `trim` route), so
	// the address is compared trimmed.
	['zen ', ZENDIKAR],
	// Set and number: the numbers of zen that begin with 2, then 21.
	['zen 2', ['Kor Outfitter', 'Scalding Tarn']],
	['zen 21', ['Kor Outfitter']],
];
const expected = ([typed, names]: [string, string[]]) => ({ typed: typed.trim(), names: [...names].sort() });

type Seen = { typed: string; names: string[] };
type Watched = Window & { seen: Seen[]; read: () => Seen };

// Typing into the search field exists at every viewport (the phone's field opens from the header).
for (const vp of ALL_VIEWPORTS) {
	test(`2b.library.search.typed-keys at ${vp}: "zen 21" typed one key at a time, 40 ms apart: before the next key the grid has narrowed to what the text so far finds, and the address holds that text`, async ({
		server,
		open,
	}) => {
		await importCards(server, LIBRARY);
		const page = await open(server, vp);
		if (VIEWPORTS[vp].viewport.width < 640)
			await press(page.getByRole('button', { name: 'Search', exact: true }));
		await press(page.getByPlaceholder('Search names and sets'));
		// The address's query (trimmed) and the grid's names, read when each key goes down: what the keys
		// before it left.
		await page.evaluate(() => {
			const read = () => ({
				typed: (new URL(location.href).searchParams.get('q') ?? '').trim(),
				names: [...document.querySelectorAll('main .grid > button > p:first-of-type')]
					.map((p) => p.textContent ?? '')
					.sort(),
			});
			const seen: Seen[] = [];
			Object.assign(window, { seen, read });
			window.addEventListener('keydown', () => seen.push(read()), true);
		});
		await page.keyboard.type('zen 21', { delay: 40 });
		await expect
			.poll(() => page.evaluate(() => (window as unknown as Watched).read()), 'after the last key')
			.toEqual(expected(STEPS.at(-1)!));
		const seen = await page.evaluate(() => (window as unknown as Watched).seen);
		expect(seen, 'before each key').toEqual(STEPS.slice(0, -1).map(expected));
	});
}
