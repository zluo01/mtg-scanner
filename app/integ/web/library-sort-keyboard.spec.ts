import { importCards } from '../harness/server.ts';
import { expect, MOUSE_VIEWPORTS, test } from '../harness/web.ts';

const LIBRARY = `Count,Name,Edition,Collector Number
1,Kor Outfitter,zen,21
1,Black Lotus,vma,4
1,Inferno Titan,m11,146
`;

// A keyboard is used where there is one: the three viewports with a mouse and a keyboard.
for (const vp of MOUSE_VIEWPORTS) {
	test(`2b.library.sort.keyboard at ${vp}: Enter or Space on Sort opens the sheet, and one press of Enter or Space on an order selects it and closes the sheet`, async ({
		server,
		open,
	}) => {
		await importCards(server, LIBRARY);
		const page = await open(server, vp);
		const toolbar = page.getByRole('button', { name: /^Sort:/ });
		const sheet = page.getByRole('dialog', { name: 'Sort cards' });

		await toolbar.focus();
		await page.keyboard.press('Enter');
		await expect(sheet, 'Enter on Sort').toBeVisible();
		await sheet.getByRole('button', { name: 'Mana value', exact: true }).focus();
		await page.keyboard.press('Enter');
		await expect(sheet, 'one Enter on Mana value closes the sheet').toBeHidden();
		await expect(toolbar, 'and chose it').toHaveText('Mana value');

		await toolbar.focus();
		await page.keyboard.press('Space');
		await expect(sheet, 'Space on Sort').toBeVisible();
		await sheet.getByRole('button', { name: 'Rarity', exact: true }).focus();
		await page.keyboard.press('Space');
		await expect(sheet, 'one Space on Rarity closes the sheet').toBeHidden();
		await expect(toolbar, 'and chose it').toHaveText('Rarity');
	});
}
