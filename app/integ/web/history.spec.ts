import { importCards, printing } from '../harness/server.ts';
import { expect, press, ready, test } from '../harness/web.ts';

// The search behind its Search button exists only below 640 px: on the phone.
test(`2b.history.reload-phone-query at phone: a search in the address, a name with a comma and an apostrophe, survives a reload behind the Search button, which opens on it; Cancel then clears it`, async ({
	server,
	open,
}) => {
	const kroxa = await printing('pthb', '221p');
	await importCards(server, 'Count,Name,Edition,Collector Number\n1,x,pthb,221p\n1,x,m11,146\n1,x,zen,21\n');
	const page = await open(server, 'phone', { path: `/?q=${encodeURIComponent(kroxa.name)}` });
	const tiles = page.locator('main .grid > button');
	await expect(tiles, 'the card searched for').toHaveCount(1);

	await page.reload();
	await ready(page);
	expect(new URL(page.url()).searchParams.get('q'), 'the search in the address').toBe(kroxa.name);
	await expect(tiles, 'still only the card searched for').toHaveCount(1);
	await expect(tiles).toContainText(kroxa.name);
	await press(page.getByRole('button', { name: 'Search', exact: true }));
	await expect(page.locator('header').getByRole('searchbox'), 'the field holds it').toHaveValue(kroxa.name);

	// The phone's Cancel clears the search (Phase 6, open decision 21).
	await press(page.getByRole('button', { name: 'Cancel', exact: true }));
	await expect.poll(() => new URL(page.url()).searchParams.has('q')).toBe(false);
	await expect(tiles).toHaveCount(3);
});
