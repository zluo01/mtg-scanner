import type { Page } from '@playwright/test';
import { addCard, printing, type Server, snapshot } from '../harness/server.ts';
import { ALL_VIEWPORTS, expect, type Fixtures, press, test, type Viewport } from '../harness/web.ts';

/** Inferno Titan, scanned, its detail open on the card's main view. */
async function titanOpen(server: Server, open: Fixtures['open'], vp: Viewport) {
	const titan = await printing('m11', '146');
	await addCard(server, titan.scryfall_id);
	const page = await open(server, vp);
	await press(page.locator('main').getByRole('button', { name: titan.name, exact: true }));
	const detail = page.getByRole('dialog', { name: 'Card details' });
	await expect(detail.getByRole('heading', { level: 2, name: titan.name })).toBeVisible();
	return { page, detail, name: titan.name };
}

/**
 * "Wrong card?" pressed and its search come back with results; then every request to /api/ is noted, so
 * that what follows can be seen to send nothing.
 */
async function changePrinting(page: Page) {
	const detail = page.getByRole('dialog', { name: 'Card details' });
	await press(detail.getByRole('button', { name: 'Wrong card?' }));
	await expect(detail.getByRole('listitem').first()).toBeVisible();
	const sent: string[] = [];
	page.on('request', (r) => {
		if (new URL(r.url()).pathname.startsWith('/api/')) sent.push(`${r.method()} ${r.url()}`);
	});
	return sent;
}

// The detail's buttons exist at every viewport.
for (const vp of ALL_VIEWPORTS) {
	test(`2b.cards.detail.wrong.open at ${vp}: Wrong card? opens the card search in the sheet, "Change printing"`, async ({
		server,
		open,
	}) => {
		const { detail } = await titanOpen(server, open, vp);

		await press(detail.getByRole('button', { name: 'Wrong card?' }));

		await expect(detail.getByRole('heading', { name: 'Change printing' })).toBeVisible();
		await expect(detail.getByRole('searchbox')).toBeVisible();
	});

	test(`2b.cards.detail.wrong.back at ${vp}: Back in "Change printing" returns to the card's main view; nothing is sent and nothing stored changes`, async ({
		server,
		open,
	}) => {
		const { page, detail, name } = await titanOpen(server, open, vp);
		const sent = await changePrinting(page);
		const stored = snapshot(server);

		await press(detail.getByRole('button', { name: 'Back' }));

		await expect(detail.getByRole('heading', { level: 2, name })).toBeVisible();
		await expect(detail.getByRole('button', { name: 'One more copy' }), "the card's main view").toBeVisible();
		await expect(detail.getByRole('heading', { name: 'Change printing' })).toBeHidden();
		expect(sent).toEqual([]);
		expect(snapshot(server)).toEqual(stored);
	});

	test(`2b.cards.detail.wrong.close at ${vp}: Close in "Change printing" closes the sheet; nothing is stored`, async ({
		server,
		open,
	}) => {
		const { page, detail } = await titanOpen(server, open, vp);
		await changePrinting(page);
		const stored = snapshot(server);

		await press(detail.getByRole('button', { name: 'Close' }));

		await expect(detail).toBeHidden();
		expect(snapshot(server)).toEqual(stored);
	});
}
