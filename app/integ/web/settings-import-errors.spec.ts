import type { Locator, Page, Route } from '@playwright/test';
import { snapshot } from '../harness/server.ts';
import { ALL_VIEWPORTS, expect, press, runClockOut, test } from '../harness/web.ts';

const VALID = 'Count,Name,Edition,Collector Number\n1,Kor Outfitter,zen,21\n2,Inferno Titan,m11,146\n';

/** Settings, opened by the gear, and its import section. */
async function importSection(page: Page): Promise<Locator> {
	await press(page.locator('header').getByRole('button', { name: 'Settings' }));
	const section = page
		.getByRole('dialog', { name: 'Settings' })
		.locator('section')
		.filter({ has: page.getByRole('heading', { name: 'Import from Moxfield' }) });
	await expect(section).toBeVisible();
	return section;
}

/** The import request, answered by something other than the server. */
const isImport = (url: URL) => url.pathname === '/api/import';

const FAILURES = [
	{
		route: 'network-error',
		what: 'the import fails at the network',
		message: 'Network error. Is the server running?',
		answer: (r: Route) => r.abort('connectionrefused'),
	},
	{
		route: 'non-json-reply',
		what: 'something in between answers 200 with a page that is not JSON',
		message: 'Unexpected reply from the server',
		answer: (r: Route) =>
			r.fulfill({ status: 200, contentType: 'text/html', body: '<!doctype html><title>Sign in</title>' }),
	},
];

// Choosing a file, and dismissing the picker, exist at every viewport.
for (const vp of ALL_VIEWPORTS) {
	for (const f of FAILURES) {
		test(`2b.settings.import.${f.route} at ${vp}: when ${f.what}, the sheet says "${f.message}" and nothing is stored`, async ({
			server,
			open,
		}) => {
			const page = await open(server, vp);
			await page.route(isImport, f.answer);
			const section = await importSection(page);
			const before = snapshot(server);

			await section
				.locator('input[type=file]')
				.setInputFiles({ name: 'valid.csv', mimeType: 'text/csv', buffer: Buffer.from(VALID) });
			await expect(section.getByText(f.message, { exact: true })).toBeVisible();
			expect(snapshot(server), 'nothing stored').toEqual(before);
		});
	}

	test(`2b.settings.import.picker-cancelled at ${vp}: "Choose CSV file", then the picker dismissed: Settings stays open and nothing is sent`, async ({
		server,
		open,
	}) => {
		const page = await open(server, vp);
		const sent: string[] = [];
		page.on('request', (r) => {
			if (isImport(new URL(r.url()))) sent.push(r.url());
		});
		const section = await importSection(page);
		const input = section.locator('input[type=file]');
		await input.evaluate((el) =>
			el.addEventListener('cancel', () => Object.assign(window, { pickerDismissed: true })),
		);

		await page.clock.install();
		await press(section.getByRole('button', { name: 'Choose CSV file' }));
		// Headless Chromium has no picker to show: it dismisses it at once, and the input gets the
		// bubbling `cancel` a picker dismissed by a person sends (Phase 5, plain-http operation).
		await expect
			.poll(() => page.evaluate(() => (window as { pickerDismissed?: boolean }).pickerDismissed === true))
			.toBe(true);
		// What the press and the dismissal set going is run out before the look (README, "Where the
		// expectation is that something does not happen"). They go through "Choose CSV file"'s handler
		// (`input.click()`, `SettingsSheet.tsx`), the input's `cancel` bubbling to `Dialog.tsx`'s `onCancel`
		// (which returns for a target other than the dialog) and, if the window takes the focus back, the
		// library's reload (`lib/library.ts`, a request whose answer may come after the look and closes no
		// sheet). Nothing else is set going but the button's CSS transition, which a turn waits for; none of
		// what the turns do not wait for (no SVG or shadow-root animation, no endless one in the sheet, no
		// smooth scroll, no worker or `postTask`).
		await runClockOut(page);
		await expect(page.getByRole('dialog', { name: 'Settings' })).toBeVisible();
		expect(sent, 'no import sent').toEqual([]);
	});
}
