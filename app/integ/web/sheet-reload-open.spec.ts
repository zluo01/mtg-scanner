import { importCards } from '../harness/server.ts';
import { ALL_VIEWPORTS, expect, press, ready, test } from '../harness/web.ts';

const LIBRARY = 'Count,Name,Edition,Collector Number\n1,Kor Outfitter,zen,21\n1,Inferno Titan,m11,146\n';

// A reload exists at every viewport.
for (const vp of ALL_VIEWPORTS) {
	test(`2b.sheets.reload-while-open at ${vp}: a reload with Settings open fetches / and /api/library again and brings the app back with no sheet open`, async ({
		server,
		open,
	}) => {
		await importCards(server, LIBRARY);
		// A test of what a reload fetches again: card art left to the host rule, so that the cache works.
		const page = await open(server, vp, { art: 'blocked' });
		await press(page.locator('header').getByRole('button', { name: 'Settings' }));
		await expect(page.getByRole('dialog', { name: 'Settings' })).toBeVisible();
		const fetched: string[] = [];
		page.on('request', (r) => {
			const url = new URL(r.url());
			if (url.host === new URL(server.lanUrl).host) fetched.push(`${r.method()} ${url.pathname}`);
		});
		// The library's loads as the server itself logs them (one line per /api request): a request the
		// browser answers from its own cache is not one of them.
		const libraryLoads = () =>
			server
				.output()
				.split('\n')
				.filter((l) => l.startsWith('GET /api/library ')).length;
		const loaded = libraryLoads();

		await page.reload();
		await ready(page);

		expect(fetched, 'the page fetched again').toContain('GET /');
		await expect.poll(libraryLoads, 'the library fetched again, from the server').toBeGreaterThan(loaded);
		await expect(page.locator('dialog[open]'), 'no sheet open').toHaveCount(0);
		await expect(page.locator('main').getByRole('button', { name: 'Kor Outfitter' })).toBeVisible();
	});
}
