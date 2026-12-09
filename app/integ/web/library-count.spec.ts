import { importCards } from '../harness/server.ts';
import { ALL_VIEWPORTS, expect, ready, test } from '../harness/web.ts';

// Reading the toolbar exists at every viewport.
for (const vp of ALL_VIEWPORTS) {
	test(`2b.library.count.rows-not-copies at ${vp}: the toolbar counts cards, never copies: "No cards yet", "1 card", "N cards", and "V of N" under a filter or a search`, async ({
		server,
		open,
	}) => {
		const page = await open(server, vp);
		// The toolbar's count, beside the Sort and Filters buttons.
		const count = page.locator('header .h-12 > span');
		await expect(count, 'an empty library, once loaded').toHaveText('No cards yet');

		await importCards(server, 'Count,Name,Edition,Collector Number\n3,Kor Outfitter,zen,21\n');
		await page.reload();
		await ready(page);
		await expect(count, 'one card of three copies').toHaveText('1 card');

		await importCards(
			server,
			'Count,Name,Edition,Collector Number\n2,Inferno Titan,m11,146\n1,Coral Eel,9ed,S3\n',
			'add',
		);
		await page.reload();
		await ready(page);
		await expect(count, 'three cards of six copies').toHaveText('3 cards');

		// Kor Outfitter (x3) and Inferno Titan (x2) have more than one copy; one name has "kor" in it.
		await page.goto(`${server.lanUrl}/?copies=multi`);
		await ready(page);
		await expect(count, 'a filter shows two of the three').toHaveText('2 of 3');
		await page.goto(`${server.lanUrl}/?q=kor`);
		await ready(page);
		await expect(count, 'a search shows one of the three').toHaveText('1 of 3');
	});
}
