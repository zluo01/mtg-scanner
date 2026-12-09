import { importCards } from '../harness/server.ts';
import { ALL_VIEWPORTS, expect, press, runClockOut, test } from '../harness/web.ts';

const LIBRARY = `Count,Name,Edition,Collector Number,Last Modified
1,Kor Outfitter,zen,21,2026-01-01 10:00:00
1,Black Lotus,vma,4,2026-01-02 10:00:00
1,Abu Ja'far,arn,1,2026-01-03 10:00:00
`;

/*
 * What runClockOut leaves out (README, "Where the expectation is that something does not happen"),
 * against this action: the tap runs SortSheet's option, which sets the same order (the address effect
 * finds nothing to rewrite) and closes the sheet with `dialog.close()`. It sets no timer, frame or
 * transition, no SVG, shadow-root or endless animation, no smooth scroll, no request.
 */

// The sort sheet's options exist at every viewport.
for (const vp of ALL_VIEWPORTS) {
	test(`2b.library.sort.same-again at ${vp}: one tap on the order already chosen selects it and closes the sheet`, async ({
		server,
		open,
	}) => {
		await importCards(server, LIBRARY);
		const page = await open(server, vp);
		const toolbar = page.getByRole('button', { name: /^Sort:/ });
		await expect(toolbar, 'the order chosen now').toHaveText('Recently added');
		await press(toolbar);
		const sheet = page.getByRole('dialog', { name: 'Sort cards' });
		await expect(sheet).toBeVisible();
		await page.clock.install();

		await press(sheet.getByRole('button', { name: 'Recently added', exact: true }));

		await runClockOut(page);
		await expect(sheet, 'one tap closes the sheet').toBeHidden();
		await expect(toolbar, 'and the order is still the one chosen').toHaveText('Recently added');
		// The grid still runs newest first: the check at the end of the route compares it with the library's order.
	});
}
