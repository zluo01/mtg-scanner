import { addCard, printing, type Server, snapshot } from '../harness/server.ts';
import {
	ALL_VIEWPORTS,
	expect,
	type Fixtures,
	MOUSE_VIEWPORTS,
	press,
	runClockOut,
	test,
	VIEWPORTS,
	type Viewport,
	viewportOf,
} from '../harness/web.ts';

// Every test here looks for something that must not happen after a close (a request sent, something
// stored, the sheet open again). Each takes the page's clock before the close and runs it out
// (runClockOut, README.md, "Where the expectation is that something does not happen") before it looks.
// What a close sets going: the dialog's close (Dialog.tsx) and the app's onClose, which clears the
// selected card (App.tsx); no timer, no request, and no closing animation (only the opening one, which
// reduced motion removes). None of it is on the README's list of what a turn does not wait for.

/**
 * Inferno Titan, scanned, its detail open; then every request to /api/ is noted, and what is stored is
 * taken, so that a close can be seen to send and change nothing.
 */
async function titanOpen(server: Server, open: Fixtures['open'], vp: Viewport) {
	const titan = await printing('m11', '146');
	await addCard(server, titan.scryfall_id);
	const page = await open(server, vp);
	await press(page.locator('main').getByRole('button', { name: titan.name, exact: true }));
	const detail = page.getByRole('dialog', { name: 'Card details' });
	await expect(detail.getByRole('heading', { level: 2, name: titan.name })).toBeVisible();
	const sent: string[] = [];
	page.on('request', (r) => {
		if (new URL(r.url()).pathname.startsWith('/api/')) sent.push(`${r.method()} ${r.url()}`);
	});
	return { page, detail, sent, stored: snapshot(server) };
}

// The sheet's Close button and its backdrop exist at every viewport.
for (const vp of ALL_VIEWPORTS) {
	test(`2b.cards.detail.close.button at ${vp}: the sheet's Close button closes the detail; nothing is sent and nothing stored changes`, async ({
		server,
		open,
	}) => {
		const { page, detail, sent, stored } = await titanOpen(server, open, vp);
		await page.clock.install();

		await press(detail.getByRole('button', { name: 'Close' }));

		await runClockOut(page);
		await expect(detail).toBeHidden();
		expect(sent).toEqual([]);
		expect(snapshot(server)).toEqual(stored);
	});

	test(`2b.cards.detail.close.backdrop at ${vp}: a tap or click on the dimmed backdrop above the sheet closes the detail; nothing is sent and nothing stored changes`, async ({
		server,
		open,
	}) => {
		const { page, detail, sent, stored } = await titanOpen(server, open, vp);
		// Halfway between the top of the screen and the sheet's top edge: the backdrop.
		const box = (await detail.boundingBox())!;
		const [x, y] = [box.x + box.width / 2, box.y / 2];
		await page.clock.install();

		if (VIEWPORTS[viewportOf(page)].hasTouch) await page.touchscreen.tap(x, y);
		else await page.mouse.click(x, y);

		await runClockOut(page);
		await expect(detail).toBeHidden();
		expect(sent).toEqual([]);
		expect(snapshot(server)).toEqual(stored);
	});
}

// A key exists where a keyboard does: the three viewports with a mouse and a keyboard.
for (const vp of MOUSE_VIEWPORTS) {
	test(`2b.cards.detail.close.escape at ${vp}: Escape closes the detail, so that its tile opens it again; nothing is sent and nothing stored changes`, async ({
		server,
		open,
	}) => {
		const { page, detail, sent, stored } = await titanOpen(server, open, vp);
		await page.clock.install();

		await page.keyboard.press('Escape');

		await runClockOut(page);
		await expect(detail).toBeHidden();
		expect(sent).toEqual([]);
		expect(snapshot(server)).toEqual(stored);
		// Closed by the app, not only by the browser: the card opens again.
		await press(page.locator('main').getByRole('button', { name: 'Inferno Titan', exact: true }));
		await expect(
			detail.getByRole('heading', { level: 2, name: 'Inferno Titan' }),
			'open again',
		).toBeVisible();
	});
}
