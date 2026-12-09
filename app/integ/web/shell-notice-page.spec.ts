import type { Locator, Page } from '@playwright/test';
import { importCards, indexOf, type Server } from '../harness/server.ts';
import { ALL_VIEWPORTS, expect, press, ready, test, VIEWPORTS, viewportOf } from '../harness/web.ts';

/** Sixty cards of Zendikar, so that tiles lie under the bottom of the screen at every viewport. */
async function sixty(server: Server, extra = '') {
	const cards = (await indexOf()).rows.filter((r) => r.set_code === 'zen' && r.lang === 'en').slice(0, 60);
	const rows = cards.map((r) => `1,"${r.name.replaceAll('"', '""')}",zen,${r.collector_number}`);
	await importCards(server, `Count,Name,Edition,Collector Number\n${rows.join('\n')}\n${extra}`);
	return cards.map((r) => r.name);
}

/** Delete a card from its detail: the sheet closes and leaves the notice of it, with no sheet open. */
async function deleteFromDetail(page: Page, name: string): Promise<Locator> {
	await press(page.locator('main').getByRole('button', { name, exact: true }));
	const detail = page.getByRole('dialog', { name: 'Card details' });
	await press(detail.getByRole('button', { name: 'Delete from library' }));
	await press(detail.getByRole('button', { name: 'Delete', exact: true }));
	await expect(detail).toBeHidden();
	const notice = page.getByRole('button', { name: `Removed ${name}` });
	await expect(notice).toBeVisible();
	return notice;
}

/** A tap at the phone and the tablet, a click elsewhere, at a point of the screen, as a finger lands. */
async function pressPoint(page: Page, [x, y]: [number, number]) {
	if (VIEWPORTS[viewportOf(page)].hasTouch) await page.touchscreen.tap(x, y);
	else await page.mouse.click(x, y);
}

/**
 * The text of each notice that the next click (or tap) removes, read in the page: those that leave
 * within the click itself, not one that leaves at the end of its own 4 s.
 */
async function removedByNextClick(page: Page) {
	await page.evaluate(() => {
		const w = window as unknown as { removed: string[]; clickAt: number };
		w.removed = [];
		w.clickAt = Number.NaN;
		const clicked = () => {
			w.clickAt = performance.now();
		};
		addEventListener('click', clicked, { capture: true, once: true });
		new MutationObserver((records) => {
			for (const r of records) {
				if (!(r.target as Element).classList.contains('toast-layer')) continue;
				for (const n of r.removedNodes)
					if (performance.now() - w.clickAt < 50) w.removed.push(n.textContent ?? '');
			}
		}).observe(document.body, { childList: true, subtree: true });
	});
	return () => page.evaluate(() => (window as unknown as { removed: string[] }).removed);
}

// Notices with no sheet open, a tap or a click, and a reload exist at every viewport.
for (const vp of ALL_VIEWPORTS) {
	test(`2b.toasts.tap-dismiss at ${vp}: with no sheet open, a tap or click on a notice over a card's tile dismisses the notice at once and does nothing else`, async ({
		server,
		open,
	}) => {
		const names = await sixty(server);
		const page = await open(server, vp);
		const notice = await deleteFromDetail(page, names[0]!);
		// The page back at its top, where tiles fill the screen down to its bottom edge; then a point of
		// the notice with a tile beneath it, so that a tap going through would open that card.
		await page.evaluate(() => window.scrollTo(0, 0));
		const at = await notice.evaluate((el) => {
			const r = el.getBoundingClientRect();
			for (let y = r.top + 6; y < r.bottom - 6; y += 4) {
				for (let x = r.left + 8; x < r.right - 8; x += 4) {
					const stack = document.elementsFromPoint(x, y);
					if (stack[0] === el && stack.some((e) => e.matches('main .grid > button')))
						return [x, y] as [number, number];
				}
			}
			return null;
		});
		expect(at, 'a tile under the notice').not.toBeNull();
		const removed = await removedByNextClick(page);

		await pressPoint(page, at!);

		expect(await removed(), 'dismissed by the tap itself').toEqual([`Removed ${names[0]}`]);
		await expect(page.locator('dialog[open]'), 'no card opened').toHaveCount(0);
	});

	test(`2b.toasts.reload at ${vp}: a notice showing when the page is reloaded is not shown after the reload`, async ({
		server,
		open,
	}) => {
		const names = await sixty(server);
		const page = await open(server, vp);
		const notice = await deleteFromDetail(page, names[0]!);

		await page.reload();
		await ready(page);

		// Looked at once, the page just loaded: a notice brought back would still be within its 4 s.
		expect(await notice.count(), 'no notice after the reload').toBe(0);
	});
}

// The floating scan button and a notice wide enough to reach it meet only on the phone.
test(`2b.toasts.over-scan-button at phone: a wide notice is drawn over the floating scan button where they overlap, and a tap there dismisses the notice; the scanner does not open`, async ({
	server,
	open,
}) => {
	// A long name, with a comma and an apostrophe: "Removed Kroxa, Titan of Death's Hunger".
	await sixty(server, '1,"Kroxa, Titan of Death\'s Hunger",thb,221\n');
	const page = await open(server, 'phone');
	const name = "Kroxa, Titan of Death's Hunger";
	const notice = await deleteFromDetail(page, name);
	const scan = page.getByRole('button', { name: 'Scan a card' });
	const [n, s] = [(await notice.boundingBox())!, (await scan.boundingBox())!];
	const overlap = { left: Math.max(n.x, s.x), right: Math.min(n.x + n.width, s.x + s.width) };
	const top = Math.max(n.y, s.y);
	const bottom = Math.min(n.y + n.height, s.y + s.height);
	expect(overlap.right > overlap.left && bottom > top, 'the notice reaches over the scan button').toBe(true);
	const at: [number, number] = [(overlap.left + overlap.right) / 2, (top + bottom) / 2];
	expect(
		await notice.evaluate((el, [x, y]) => document.elementFromPoint(x!, y!) === el, at),
		'the notice on top',
	).toBe(true);
	const removed = await removedByNextClick(page);

	await pressPoint(page, at);

	expect(await removed(), 'dismissed by the tap').toEqual([`Removed ${name}`]);
	await expect(page.getByRole('dialog', { name: 'Scan cards' }), 'the scanner not opened').toBeHidden();
});
