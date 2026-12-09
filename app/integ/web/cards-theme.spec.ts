import { importCards, photo, printing } from '../harness/server.ts';
import { ALL_VIEWPORTS, expect, press, test } from '../harness/web.ts';

/** The light palette's sheet surface (styles.css, `--surface` of the base set). */
const LIGHT_SURFACE = 'rgb(255, 255, 255)';

// The card detail and the scanner exist at every viewport.
for (const vp of ALL_VIEWPORTS) {
	test(`2b.cards.theme.light at ${vp}: with the device set to light, a card's detail and a scan's review are drawn on the light palette's sheet surface, #ffffff`, async ({
		server,
		open,
	}) => {
		const kor = await printing('zen', '21');
		await importCards(server, 'Count,Name,Edition,Collector Number\n1,Kor Outfitter,zen,21\n');
		const page = await open(server, vp, { colorScheme: 'light' });

		await press(page.locator('main').getByRole('button', { name: kor.name, exact: true }));
		const detail = page.getByRole('dialog', { name: 'Card details' });
		await expect(detail.getByRole('heading', { level: 2, name: kor.name })).toBeVisible();
		await expect(detail, "the detail's surface").toHaveCSS('background-color', LIGHT_SURFACE);
		await press(detail.getByRole('button', { name: 'Close' }));
		await expect(detail).toBeHidden();

		await press(page.getByRole('button', { name: 'Scan a card' }));
		const scanner = page.getByRole('dialog', { name: 'Scan cards' });
		await scanner.locator('input[type=file]').setInputFiles(photo('single-zen-21.jpg'));
		await expect(scanner.getByRole('heading', { level: 2, name: 'Match found' })).toBeVisible();
		await expect(scanner, "the review's surface").toHaveCSS('background-color', LIGHT_SURFACE);
	});
}
