import { importCards, indexOf } from '../harness/server.ts';
import { ALL_VIEWPORTS, expect, press, ready, runClockOut, test } from '../harness/web.ts';

// What the reload sets going: the app starts again (it draws the header, asks for the library and draws
// the grid when the answer comes) and the browser tries to put the old scroll position back, which it
// gives up once the page's load event has fired. The test holds the reloaded page's load event until the
// grid is drawn, so that a position put back would be put back, takes the page's clock before the
// reload and runs it out (runClockOut, README.md, "Where the expectation is that something does not
// happen") after the load event, and only then looks. None of it is on the README's list of what a turn
// does not wait for: the library's answer has come before the look (the grid is drawn), and the
// browser's restoring ends with the load event, which the test awaits.

// A reload exists at every viewport.
for (const vp of ALL_VIEWPORTS) {
	test(`2b.library.url.reload-loses-ui at ${vp}: a reload with the page scrolled down and the filter sheet open with "zen" in Find a set keeps the address and the count, opens no sheet, leaves the find box empty, and the page opens at its top`, async ({
		server,
		open,
	}) => {
		// The commons of Magic 2011 with an "o" in their name, enough to scroll at every viewport, and six
		// cards of other sets, so that the set list has its find box.
		const m11 = (await indexOf()).rows.filter(
			(r) => r.set_code === 'm11' && r.lang === 'en' && r.rarity === 'common' && /o/i.test(r.name),
		);
		const others = ['zen 21', '2ed 162', 'me2 199', 'uds 29', 'mmq 318', '5ed 446'].map(
			(c) => `1,card,${c.replace(' ', ',')}`,
		);
		await importCards(
			server,
			`Count,Name,Edition,Collector Number\n${[...m11.map((r) => `1,card,m11,${r.collector_number}`), ...others].join('\n')}\n`,
		);
		const page = await open(server, vp, { path: '/?q=o&sort=name&rarity=common' });
		const count = page.locator('header .h-12 > span');
		const before = { address: page.url(), count: await count.textContent() };

		const scrolled = await page.evaluate(() => {
			window.scrollTo(0, document.documentElement.scrollHeight);
			return window.scrollY;
		});
		expect(scrolled, 'scrolled down').toBeGreaterThan(0);
		await press(page.getByRole('button', { name: /^Filters/ }));
		const sheet = page.getByRole('dialog', { name: 'Filters' });
		await sheet.getByPlaceholder('Find a set').fill('zen');

		// The reloaded page's load event held until its grid is drawn: a hidden image of the page, answered
		// only then. Left to itself the load event may fire before the library has answered, when the page
		// is too short to be scrolled, and a position put back would go unseen.
		let drawn!: () => void;
		const grid = new Promise<void>((resolve) => {
			drawn = resolve;
		});
		await page.route('**/integ-hold-load.gif', async (route) => {
			await grid;
			await route.fulfill({ status: 204 });
		});
		await page.addInitScript(() =>
			addEventListener('DOMContentLoaded', () => {
				const img = document.createElement('img');
				img.hidden = true;
				img.src = '/integ-hold-load.gif';
				document.body.append(img);
			}),
		);
		await page.clock.install();
		await page.reload({ waitUntil: 'commit' });
		await ready(page);
		await expect(page.locator('main .grid > button').first(), 'the grid drawn').toBeVisible();
		drawn();
		await page.waitForLoadState('load');
		await runClockOut(page);

		expect(page.url(), 'the same address').toBe(before.address);
		await expect(count, 'the same count').toHaveText(before.count!);
		await expect(page.locator('dialog[open]'), 'no sheet open').toHaveCount(0);
		expect(await page.evaluate(() => window.scrollY), 'the page at its top').toBe(0);
		await press(page.getByRole('button', { name: /^Filters/ }));
		await expect(sheet.getByPlaceholder('Find a set'), 'the find box empty').toHaveValue('');
	});
}
