import { importCards } from '../harness/server.ts';
import { expect, MOUSE_VIEWPORTS, runClockOut, test } from '../harness/web.ts';

/** Two rares of different sets, one of them named by a set name with a colon, and a common. */
const LIBRARY = `Count,Name,Edition,Collector Number
1,Kor Outfitter,zen,21
1,"Gorion, Wise Mentor",clb,276
1,Colossus of Sardia,10e,317★
`;

// A keyboard is used where there is one: the three viewports with a mouse and a keyboard.
for (const vp of MOUSE_VIEWPORTS) {
	test(`2b.keyboard.sort-and-filters at ${vp}: Enter on Name sorts and closes the sheet; Space on Rare and on a set apply at once; Enter on "Show N cards" only closes; the view is in the address`, async ({
		server,
		open,
	}) => {
		await importCards(server, LIBRARY);
		const page = await open(server, vp);
		const address = () => Object.fromEntries(new URL(page.url()).searchParams);

		await page.getByRole('button', { name: /^Sort:/ }).focus();
		await page.keyboard.press('Enter');
		const sort = page.getByRole('dialog', { name: 'Sort cards' });
		await sort.getByRole('button', { name: 'Name', exact: true }).focus();
		await page.keyboard.press('Enter');
		await expect(sort, 'one press selects and closes').toBeHidden();
		await expect.poll(address).toEqual({ sort: 'name' });

		await page.getByRole('button', { name: /^Filters/ }).focus();
		await page.keyboard.press('Enter');
		const filters = page.getByRole('dialog', { name: 'Filters' });
		await filters.getByRole('button', { name: 'Rare', exact: true }).focus();
		await page.keyboard.press('Space');
		await expect.poll(address, 'Rare applied with the sheet open').toEqual({ sort: 'name', rarity: 'rare' });
		await filters
			.locator('label', { hasText: "Commander Legends: Battle for Baldur's Gate" })
			.getByRole('checkbox')
			.focus();
		await page.keyboard.press('Space');
		await expect
			.poll(address, 'the set applied with the sheet open')
			.toEqual({ sort: 'name', rarity: 'rare', set: 'clb' });
		await expect(page.locator('main .grid > button'), 'the grid behind it').toHaveCount(1);

		await filters.getByRole('button', { name: 'Show 1 card' }).focus();
		await page.clock.install();
		await page.keyboard.press('Enter');
		await expect(filters, 'the footer closes the sheet').toBeHidden();
		// "Changes nothing" is a look at something that must not happen: what the press set going is run
		// out first (README, "Where the expectation is that something does not happen"). The press runs the
		// footer button's `onClick` (`FilterSheet.tsx`: `props.onClose` only), which closes the dialog
		// (`Dialog.tsx`'s effect, no animation under reduced motion) and leaves the address to
		// `url-state.ts`'s effect, which writes it at once. Nothing else is set going but the CSS transitions
		// of the buttons and chips, which a turn waits for; none of what the turns do not wait for (no SVG or
		// shadow-root animation, no endless one, no smooth scroll, no worker or `postTask`).
		await runClockOut(page);
		expect(address(), 'and changes nothing').toEqual({ sort: 'name', rarity: 'rare', set: 'clb' });
	});
}
