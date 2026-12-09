import type { Route } from '@playwright/test';
import { importCards, indexOf, printing } from '../harness/server.ts';
import { ALL_VIEWPORTS, expect, press, test } from '../harness/web.ts';

/**
 * The client turns every failure into one message a person can read (Phase 5, section 3; `web/src/lib/api.ts`):
 * "Request failed (status)" when the error has no text of the server's, "Unexpected reply from the server" for
 * a success that is not JSON, "Network error. Is the server running?" when nothing answered. Each is what the
 * page is given, in place of the server's answer, for a search typed once the first search of "Wrong card?"
 * has listed its printings.
 */
const FAILURES: [route: string, message: string, answer: (route: Route) => Promise<void>][] = [
	[
		'500-html',
		'Request failed (500)',
		(route) => route.fulfill({ status: 500, contentType: 'text/html', body: '<html>proxy error</html>' }),
	],
	[
		'200-html',
		'Unexpected reply from the server',
		(route) =>
			route.fulfill({ status: 200, contentType: 'text/html', body: '<html>sign in to the wifi</html>' }),
	],
	['network', 'Network error. Is the server running?', (route) => route.abort('connectionrefused')],
];

// The detail's "Wrong card?" and typing into its search exist at every viewport.
for (const vp of ALL_VIEWPORTS) {
	for (const [failure, message, answer] of FAILURES) {
		test(`2b.cards.search.fail.${failure} at ${vp}: with the first search's printings listed, a search typed shows "${message}" in place of results; "kor outfitter" typed then searches the server again and lists Kor Outfitter`, async ({
			server,
			open,
		}) => {
			const kor = await printing('zen', '21');
			const { rows } = await indexOf();
			const printings = new Set(rows.filter((r) => r.name === kor.name).map((r) => r.scryfall_id)).size;
			await importCards(server, `Count,Name,Edition,Collector Number\n1,${kor.name},zen,21\n`);
			const page = await open(server, vp);
			await press(page.locator('main').getByRole('button', { name: kor.name, exact: true }));
			const sheet = page.getByRole('dialog', { name: 'Card details' });
			await press(sheet.getByRole('button', { name: 'Wrong card?' }));
			// The first search, for the card's name, lists its printings.
			await expect(sheet.getByRole('listitem').first()).toBeVisible();
			await page.route((url) => url.pathname === '/api/search', answer, { times: 1 });

			await sheet.getByRole('searchbox').fill('kor out');

			await expect(sheet.getByText(message, { exact: true })).toBeVisible();
			await expect(sheet.getByRole('listitem'), 'in place of results').toHaveCount(0);

			await sheet.getByRole('searchbox').fill('kor outfitter');

			const names = sheet.locator('li button p:first-child');
			await expect
				.poll(async () => (await names.allTextContents()).slice(0, printings), 'its printings first')
				.toEqual(Array(printings).fill(kor.name));
			await expect(sheet.getByText(message, { exact: true }), 'the failure is gone').toHaveCount(0);
		});
	}
}
