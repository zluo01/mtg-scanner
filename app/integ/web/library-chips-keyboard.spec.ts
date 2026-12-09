import type { Locator, Page } from '@playwright/test';
import { importCards } from '../harness/server.ts';
import { expect, MOUSE_VIEWPORTS, test } from '../harness/web.ts';

/**
 * Press Tab until `target` has the focus, as a keyboard user reaches a control, without assuming the
 * order of the controls. Every element the focus lands on, from the first Tab, is noted; when one
 * comes round a second time before the target has had the focus, the target is out of the keyboard's
 * reach and this fails. A Tab cycle is finite, so it always ends.
 */
async function tabTo(page: Page, target: Locator): Promise<void> {
	const seen = await page.evaluateHandle(() => new Set<Element | null>());
	for (;;) {
		await page.keyboard.press('Tab');
		if (await target.evaluate((el) => el === document.activeElement)) break;
		const again = await page.evaluate((landed) => {
			const at = document.activeElement;
			if (landed.has(at)) return true;
			landed.add(at);
			return false;
		}, seen);
		expect(again, `Tab came round without reaching ${target}`).toBe(false);
	}
	await seen.dispose();
	await expect(target).toBeFocused();
}

// A keyboard is used where there is one: the three viewports with a mouse and a keyboard.
for (const vp of MOUSE_VIEWPORTS) {
	test(`2b.library.chips.keyboard at ${vp}: a chip and Clear all are each reached with Tab and work from the keyboard`, async ({
		server,
		open,
	}) => {
		await importCards(server, 'Count,Name,Edition,Collector Number\n1,Kor Outfitter,zen,21\n');
		const page = await open(server, vp, { path: '/?rarity=rare&color=W' });
		const address = () => Object.fromEntries(new URL(page.url()).searchParams);

		await tabTo(page, page.getByRole('button', { name: 'Remove filter White', exact: true }));
		await page.keyboard.press('Enter');
		await expect.poll(address, 'Enter on the White chip').toEqual({ rarity: 'rare' });

		await tabTo(page, page.getByRole('button', { name: 'Clear all' }));
		await page.keyboard.press('Space');
		await expect.poll(address, 'Space on Clear all').toEqual({});
	});
}
