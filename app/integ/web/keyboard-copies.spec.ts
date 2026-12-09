import { importCards, rows } from '../harness/server.ts';
import { expect, MOUSE_VIEWPORTS, test } from '../harness/web.ts';

// A keyboard is used where there is one: the three viewports with a mouse and a keyboard.
for (const vp of MOUSE_VIEWPORTS) {
	test(`2b.keyboard.card-detail-copies at ${vp}: Enter on One more copy and Space on One fewer copy each send a change of one copy, never a total; the count goes 3, 4, 3 on screen and on the server`, async ({
		server,
		open,
	}) => {
		await importCards(server, 'Count,Name,Edition,Collector Number\n3,Kor Outfitter,zen,21\n');
		const page = await open(server, vp);
		const sent: unknown[] = [];
		page.on('request', (r) => {
			if (r.method() === 'PUT') sent.push(r.postDataJSON());
		});
		await page.locator('main .grid > button').first().focus();
		await page.keyboard.press('Enter');
		const detail = page.getByRole('dialog', { name: 'Card details' });
		// The count shown between the two buttons.
		const count = detail.locator('button[aria-label="One fewer copy"] + span');
		await expect(count).toHaveText('3');

		const more = detail.getByRole('button', { name: 'One more copy' });
		await more.focus();
		const added = page.waitForResponse((r) => r.request().method() === 'PUT');
		await page.keyboard.press('Enter');
		await added;
		await expect(count).toHaveText('4');
		expect(rows(server).map((r) => r.count)).toEqual([4]);

		const fewer = detail.getByRole('button', { name: 'One fewer copy' });
		await expect(fewer).toBeEnabled();
		await fewer.focus();
		const taken = page.waitForResponse((r) => r.request().method() === 'PUT');
		await page.keyboard.press('Space');
		await taken;
		await expect(count).toHaveText('3');
		expect(rows(server).map((r) => r.count)).toEqual([3]);
		expect(sent).toEqual([{ count_change: 1 }, { count_change: -1 }]);
	});
}
