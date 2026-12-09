import type { Locator } from '@playwright/test';
import { photo, type Server, snapshot } from '../harness/server.ts';
import {
	ALL_VIEWPORTS,
	expect,
	type Fixtures,
	press,
	ready,
	runClockOut,
	test,
	type Viewport,
} from '../harness/web.ts';

// Every test here looks for something that must not happen (a card sent or stored, a sheet open after a
// reload). The page's clock is taken after the scanner opens and before the photo is chosen; it holds
// through the reload, Back and Forward (it is the browser context's); and it is run out (runClockOut,
// README.md, "Where the expectation is that something does not happen") once the app has loaded again,
// before the look. What a reload or Back and Forward set going: the review's page is left, and the app
// starts again and loads the library, whose answer has come before the look (ready: no spinner); no timer
// of the app's own, no animation but the spinner, which only turns (its end is Infinity); no shadow root or
// frame; the app stores only through Add's request, which `adds` records. None of it is on the README's
// list of what a turn does not wait for.

/**
 * The app opened with an earlier page in the tab before it (`/api/health`), the scanner opened and
 * Inferno Titan's photo chosen (the page's clock taken in between), its review shown; from the start, every
 * card the page sends to be added.
 */
async function review(server: Server, open: Fixtures['open'], vp: Viewport) {
	const page = await open(server, vp);
	const adds: string[] = [];
	page.on('request', (r) => {
		if (new URL(r.url()).pathname === '/api/cards') adds.push(r.url());
	});
	await page.goto(`${server.lanUrl}/api/health`);
	await page.goto(`${server.lanUrl}/`);
	await ready(page);
	await press(page.getByRole('button', { name: 'Scan a card' }));
	const scanner = page.getByRole('dialog', { name: 'Scan cards' });
	await page.clock.install();
	await scanner.locator('input[type=file]').setInputFiles(photo('single-m11-146.jpg'));
	await expect(scanner.getByRole('heading', { level: 2 })).toHaveText('Match found');
	return { page, scanner, adds };
}

/** Each view of the review the routes leave by the browser's Back, reached from "Match found". */
const VIEWS: Record<string, { title: string; reach: (scanner: Locator) => Promise<void> }> = {
	confident: { title: 'Match found', reach: async () => {} },
	candidates: {
		title: 'Pick the printing',
		reach: (scanner) => press(scanner.getByRole('button', { name: 'Wrong card', exact: true })),
	},
	search: {
		title: 'Find the card',
		reach: async (scanner) => {
			await press(scanner.getByRole('button', { name: 'Wrong card', exact: true }));
			await press(scanner.getByRole('button', { name: 'Search instead' }));
		},
	},
};

// A reload and the browser's Back and Forward exist at every viewport.
for (const vp of ALL_VIEWPORTS) {
	test(`2b.cards.review.reload at ${vp}: a reload with "Match found" open stores nothing and drops the review with the sheet`, async ({
		server,
		open,
	}) => {
		const { page, adds } = await review(server, open, vp);

		await page.reload();
		await ready(page);

		await runClockOut(page);
		await expect(page.locator('dialog[open]'), 'no sheet open').toHaveCount(0);
		expect(adds, 'no card sent').toEqual([]);
		expect(snapshot(server), 'nothing stored').toEqual({ rows: [], photos: {} });
	});

	for (const [name, { title, reach }] of Object.entries(VIEWS)) {
		test(`2b.cards.review.back.${name} at ${vp}: the browser's Back from the review's "${title}" to the earlier page, then Forward, stores nothing`, async ({
			server,
			open,
		}) => {
			const { page, scanner, adds } = await review(server, open, vp);
			await reach(scanner);
			await expect(scanner.getByRole('heading', { level: 2 })).toHaveText(title);

			await page.goBack();
			expect(new URL(page.url()).pathname, 'the earlier page').toBe('/api/health');
			await page.goForward();
			await ready(page);

			await runClockOut(page);
			expect(adds, 'no card sent').toEqual([]);
			expect(snapshot(server), 'nothing stored').toEqual({ rows: [], photos: {} });
		});
	}
}
