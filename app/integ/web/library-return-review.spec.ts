import type { Page } from '@playwright/test';
import { importCards, photo, printing } from '../harness/server.ts';
import { ALL_VIEWPORTS, expect, press, test, type Viewport } from '../harness/web.ts';

/**
 * Coming back to the app's tab (Phase 6, decision 24). `back()` is a real return: the window's focus
 * moves to another tab and back, with Playwright's focus emulation switched off once the app has
 * loaded (before that, no `blur` or `focus` ever fires). The page counts the library's loads: started
 * (in the very event that starts one) and handled (a task after the app has read the answer, by any of
 * the body's readers, or after the request failed). That task is the page's own timer, taken here, so
 * that a test that installs the page's clock afterwards still counts.
 */
type Seen = { started: number; handled: number; blurs: number; focuses: number };
async function returnable(page: Page) {
	await page.evaluate(() => {
		const seen: Seen = { started: 0, handled: 0, blurs: 0, focuses: 0 };
		Object.assign(window, { seen });
		const later = setTimeout.bind(window);
		const fetch = window.fetch.bind(window);
		window.fetch = async (input, init) => {
			if (new URL(String(input), location.href).pathname !== '/api/library') return fetch(input, init);
			seen.started++;
			let counted = false;
			const handled = () => {
				if (counted) return;
				counted = true;
				later(() => seen.handled++);
			};
			try {
				const res = await fetch(input, init);
				const body = res as unknown as Record<string, () => Promise<unknown>>;
				for (const reader of ['arrayBuffer', 'blob', 'bytes', 'formData', 'json', 'text']) {
					const read = body[reader]?.bind(res);
					if (read) body[reader] = () => read().finally(handled);
				}
				return res;
			} catch (err) {
				handled();
				throw err;
			}
		};
		addEventListener('blur', () => seen.blurs++);
		addEventListener('focus', () => seen.focuses++);
	});
	const seen = () => page.evaluate(() => (window as unknown as { seen: Seen }).seen);
	const handled = () => expect.poll(async () => ((s) => s.handled === s.started)(await seen())).toBe(true);
	const cdp = await page.context().newCDPSession(page);
	await cdp.send('Emulation.setFocusEmulationEnabled', { enabled: false });
	const other = await page.context().newPage();
	await page.bringToFront();
	await expect.poll(async () => (await seen()).focuses, 'the app has the focus').toBe(1);
	await handled();
	/** A real return; the number of loads it started, once they are handled. */
	return async () => {
		const before = await seen();
		await other.bringToFront();
		await expect.poll(async () => (await seen()).blurs).toBe(before.blurs + 1);
		await page.bringToFront();
		await expect.poll(async () => (await seen()).focuses).toBe(before.focuses + 1);
		const started = (await seen()).started - before.started;
		await handled();
		return started;
	};
}

/** The theme alternates over the viewports, so that both are seen. */
const scheme = (vp: Viewport) => (['tablet', '2k'].includes(vp) ? 'light' : 'dark');

// Coming back to the tab exists at every viewport.
for (const vp of ALL_VIEWPORTS) {
	test(`2b.library.return.review-owned at ${vp}: a scan's review of a card already owned ×1 stays on the same match through a return after another device imported a copy, and now counts ×2, adding making ×3`, async ({
		server,
		open,
	}) => {
		const azusa = await printing('neo', '172');
		await importCards(
			server,
			'Count,Name,Edition,Collector Number\n1,Azusa,neo,172\n1,Kor Outfitter,zen,21\n',
		);
		const page = await open(server, vp, { colorScheme: scheme(vp) });
		const back = await returnable(page);
		await press(page.getByRole('button', { name: 'Scan a card' }));
		const scanner = page.getByRole('dialog', { name: 'Scan cards' });
		await scanner.locator('input[type=file]').setInputFiles(photo('single-neo-172.jpg'));
		const title = scanner.getByRole('heading', { level: 2 });
		await expect(title).toHaveText('Match found');
		await expect(scanner.getByRole('heading', { level: 3 })).toHaveText(azusa.name);
		const owned = scanner.getByText(/already have this card/);
		await expect(owned, 'owned ×1, adding makes ×2').toHaveText(/×1\D+×2\D*$/);

		await importCards(server, 'Count,Name,Edition,Collector Number\n1,Azusa,neo,172\n', 'add');
		expect(await back()).toBe(1);
		await expect(title, 'the same review').toHaveText('Match found');
		await expect(scanner.getByRole('heading', { level: 3 }), 'the same printing').toHaveText(azusa.name);
		await expect(scanner.getByText('NEO 172')).toBeVisible();
		await expect(owned, 'owned ×2, adding makes ×3').toHaveText(/×2\D+×3\D*$/);
	});
}
