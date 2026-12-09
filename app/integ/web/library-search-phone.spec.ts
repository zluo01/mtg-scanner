import { importCards } from '../harness/server.ts';
import { expect, press, test } from '../harness/web.ts';

/** Three cards from the index; one is named with "titan". */
const LIBRARY = `Count,Name,Edition,Collector Number
1,Inferno Titan,m11,146
1,Kor Outfitter,zen,21
1,Lotus Cobra,zen,168
`;

// The header's Search button exists only below 640 px: the phone.
test('2b.library.search.phone-open at phone: the search is behind the Search button: no search field until it is tapped, then one', async ({
	server,
	open,
}) => {
	await importCards(server, LIBRARY);
	const page = await open(server, 'phone');
	const field = page.getByPlaceholder('Search names and sets');
	await expect(field, 'no field before the tap').toBeHidden();
	await press(page.getByRole('button', { name: 'Search', exact: true }));
	await expect(field).toBeVisible();
});

test('2b.library.search.phone-cancel at phone: Cancel closes the search field and clears the search: no query in the address, "3 cards", and Search, Sort and Filters back', async ({
	server,
	open,
}) => {
	await importCards(server, LIBRARY);
	const page = await open(server, 'phone');
	await press(page.getByRole('button', { name: 'Search', exact: true }));
	const field = page.getByPlaceholder('Search names and sets');
	await field.fill('titan');
	await expect(page.locator('main .grid > button')).toHaveCount(1);
	await press(page.getByRole('button', { name: 'Cancel', exact: true }));
	await expect(field).toBeHidden();
	await expect.poll(() => new URL(page.url()).search, 'the address /').toBe('');
	await expect(page.locator('header').getByText('3 cards', { exact: true })).toBeVisible();
	for (const control of [/^Search$/, /^Sort:/, /^Filters/]) {
		await expect(page.getByRole('button', { name: control })).toBeVisible();
	}
});
