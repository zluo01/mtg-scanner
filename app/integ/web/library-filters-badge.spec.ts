import { importCards } from '../harness/server.ts';
import { ALL_VIEWPORTS, expect, press, test } from '../harness/web.ts';

/** From the index: Kor Outfitter (white, common), Puppet's Verdict (red, rare). */
const LIBRARY = "Count,Name,Edition,Collector Number\n1,Kor Outfitter,zen,21\n1,Puppet's Verdict,mmq,208\n";

// The chips are pressed in the filter sheet, which every viewport has, and the badge is on the toolbar's Filters button.
for (const vp of ALL_VIEWPORTS) {
	test(`2b.library.filters.badge at ${vp}: the Filters button's badge counts the facets in use, not the values chosen`, async ({
		server,
		open,
	}) => {
		await importCards(server, LIBRARY);
		const page = await open(server, vp);
		const filters = page.getByRole('button', { name: /^Filters/ });
		await press(filters);
		const sheet = page.getByRole('dialog', { name: 'Filters' });
		const chip = (name: string) => sheet.getByRole('button', { name, exact: true });
		// The badge: the count drawn on the Filters button, behind the open sheet.
		const badge = filters.locator('span');

		await press(chip('White'));
		await expect(badge, 'one colour').toHaveText('1');
		await press(chip('Red'));
		await expect(badge, 'a second colour: still one facet').toHaveText('1');
		await press(chip('Rare'));
		await expect(badge, 'and a rarity: two facets').toHaveText('2');
	});
}
