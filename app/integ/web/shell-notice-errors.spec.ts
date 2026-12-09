import type { Page } from '@playwright/test';
import { importCards } from '../harness/server.ts';
import { ALL_VIEWPORTS, expect, press, test } from '../harness/web.ts';

/** The server's own error, as it answers a request it fails (Phase 5, REST API: errors are `{ error, status }`). */
const FAILED = {
	status: 500,
	contentType: 'application/json',
	body: JSON.stringify({ error: 'Internal server error', status: 500 }),
};

/** Each notice the open sheet shows, as it appears. */
async function watchSheetNotices(page: Page) {
	await page.evaluate(() => {
		const w = window as unknown as { shown: string[] };
		w.shown = [];
		new MutationObserver((records) => {
			for (const r of records) {
				const layer = r.target as Element;
				if (layer.classList.contains('toast-layer') && layer.closest('dialog[open]'))
					for (const n of r.addedNodes) w.shown.push(n.textContent ?? '');
			}
		}).observe(document.body, { childList: true, subtree: true });
	});
	return () => page.evaluate(() => (window as unknown as { shown: string[] }).shown);
}

// The card detail and its buttons exist at every viewport.
for (const vp of ALL_VIEWPORTS) {
	test(`2b.toasts.error-update.several at ${vp}: three presses of One more copy that the server fails each show the server's message in the open detail, and each time the count goes back`, async ({
		server,
		open,
	}) => {
		await importCards(server, 'Count,Name,Edition,Collector Number\n1,Kor Outfitter,zen,21\n');
		const page = await open(server, vp);
		await press(page.locator('main').getByRole('button', { name: 'Kor Outfitter', exact: true }));
		const detail = page.getByRole('dialog', { name: 'Card details' });
		const plus = detail.getByRole('button', { name: 'One more copy' });
		const copies = plus.locator('xpath=preceding-sibling::span[1]');
		await expect(copies).toHaveText('1');
		await page.route('**/api/cards/*', (route) => route.fulfill(FAILED));
		const notices = await watchSheetNotices(page);

		for (let i = 0; i < 3; i++) {
			const failed = page.waitForResponse((r) => r.request().method() === 'PUT');
			await press(plus);
			await failed;
			await expect(copies, 'the count back').toHaveText('1');
		}

		expect(await notices(), "each failure's notice").toEqual(Array(3).fill('Internal server error'));
	});
}
