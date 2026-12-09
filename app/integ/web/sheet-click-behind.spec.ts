import { importCards } from '../harness/server.ts';
import { ALL_VIEWPORTS, expect, press, runClockOut, test, VIEWPORTS } from '../harness/web.ts';

// The test looks for something that must not happen after the press (Filters opening). It takes the
// page's clock before the press and runs it out (runClockOut, README.md, "Where the expectation is that
// something does not happen") before it looks. What a press on the backdrop sets going: the dialog's own
// click closes Settings (Dialog.tsx); no timer, no animation (only the opening one, which reduced motion
// removes). None of it is on the README's list of what a turn does not wait for.

const LIBRARY = 'Count,Name,Edition,Collector Number\n1,Kor Outfitter,zen,21\n';

// A tap or a click exists at every viewport.
for (const vp of ALL_VIEWPORTS) {
	test(`2b.sheets.click-behind at ${vp}: with Settings open, a press where the Filters toolbar button lies behind the backdrop is a backdrop press: Settings closes and Filters does not open`, async ({
		server,
		open,
	}) => {
		await importCards(server, LIBRARY);
		const page = await open(server, vp);
		const filters = page.getByRole('button', { name: /^Filters/ });
		await press(page.locator('header').getByRole('button', { name: 'Settings' }));
		const settings = page.getByRole('dialog', { name: 'Settings' });
		await expect(settings).toBeVisible();
		const button = (await filters.boundingBox())!;
		const sheet = (await settings.boundingBox())!;
		const [x, y] = [button.x + button.width / 2, button.y + button.height / 2];
		const inside = x >= sheet.x && x <= sheet.x + sheet.width && y >= sheet.y && y <= sheet.y + sheet.height;
		expect(inside, 'the Filters button lies outside the sheet, behind the backdrop').toBe(false);
		// The page's timers and frames in the test's hands from before the press: Filters must not open.
		await page.clock.install();

		if (VIEWPORTS[vp].hasTouch) await page.touchscreen.tap(x, y);
		else await page.mouse.click(x, y);

		await expect(settings).toBeHidden();
		await runClockOut(page);
		expect(await page.locator('dialog[open]').count(), 'no sheet open: the page behind was not used').toBe(0);
	});
}
