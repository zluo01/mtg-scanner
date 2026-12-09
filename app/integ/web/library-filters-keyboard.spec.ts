import type { Locator, Page } from '@playwright/test';
import { importCards } from '../harness/server.ts';
import { expect, MOUSE_VIEWPORTS, test } from '../harness/web.ts';

const LIBRARY = `Count,Name,Edition,Collector Number
1,Kor Outfitter,zen,21
1,"Gorion, Wise Mentor",clb,276
1,Inferno Titan,m11,146
`;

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
	test(`2b.library.filters.keyboard at ${vp}: the Filters button, a colour chip, a set's checkbox and the printing choice are each reached with Tab and work from the keyboard`, async ({
		server,
		open,
	}) => {
		await importCards(server, LIBRARY);
		const page = await open(server, vp, { path: '/?rarity=rare&color=W' });
		const param = (key: string) =>
			(new URL(page.url()).searchParams.get(key) ?? '').split(',').sort().join(',');

		await tabTo(page, page.getByRole('button', { name: /^Filters/ }));
		await page.keyboard.press('Enter');
		const sheet = page.getByRole('dialog', { name: 'Filters' });
		await expect(sheet, 'Enter on Filters').toBeVisible();

		await tabTo(page, sheet.getByRole('button', { name: 'Red', exact: true }));
		await page.keyboard.press('Space');
		await expect.poll(() => param('color'), 'Space on the Red chip').toBe('R,W');

		await tabTo(page, sheet.locator('label', { hasText: 'Zendikar' }).getByRole('checkbox'));
		await page.keyboard.press('Space');
		await expect.poll(() => param('set'), 'Space on the Zendikar checkbox').toBe('zen');

		await tabTo(
			page,
			sheet.getByRole('group', { name: 'Foil' }).getByRole('button', { name: 'Not foil', exact: true }),
		);
		await page.keyboard.press('Enter');
		await expect.poll(() => param('foil'), 'Enter on Not foil').toBe('nonfoil');
		expect(param('rarity'), 'the rest as it was').toBe('rare');
	});
}
