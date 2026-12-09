import { importCards } from '../harness/server.ts';
import { ALL_VIEWPORTS, expect, press, test } from '../harness/web.ts';

/** The smallest library with cards: one, on the edge between the empty state and the grid. */
const LIBRARY = `Count,Name,Edition,Collector Number
1,Kor Outfitter,zen,21
`;

// The header's Settings and the floating scan button exist at every viewport.
for (const vp of ALL_VIEWPORTS) {
	test(`2b.library.header.settings at ${vp}: Settings in the header opens the Settings sheet`, async ({
		server,
		open,
	}) => {
		await importCards(server, LIBRARY);
		const page = await open(server, vp);
		await press(page.locator('header').getByRole('button', { name: 'Settings' }));
		await expect(page.getByRole('dialog', { name: 'Settings' })).toBeVisible();
	});

	test(`2b.library.header.scan-button at ${vp}: the floating "Scan a card" button over a library of one card opens the scanner`, async ({
		server,
		open,
	}) => {
		await importCards(server, LIBRARY);
		const page = await open(server, vp);
		await press(page.getByRole('button', { name: 'Scan a card' }));
		await expect(page.getByRole('dialog', { name: 'Scan cards' })).toBeVisible();
	});
}
