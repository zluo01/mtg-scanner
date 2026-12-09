import fs from 'node:fs';
import type { Locator, Page } from '@playwright/test';
import { bounded, importCards, snapshot } from '../harness/server.ts';
import { ALL_VIEWPORTS, expect, press, test } from '../harness/web.ts';

/** Four cards: a double-faced one, a collector number with a star, and a foil. */
const LIBRARY = `Count,Name,Edition,Collector Number,Foil
3,Azusa's Many Journeys // Likeness of the Seeker,neo,172,
1,Inferno Titan,m11,146,
2,Colossus of Sardia,10e,317★,
1,Kor Outfitter,zen,21,foil
`;

/** Settings opened by the gear, one of its export links pressed, and the file the browser saved. */
async function exported(page: Page, link: 'Moxfield CSV' | 'Full CSV') {
	await press(page.locator('header').getByRole('button', { name: 'Settings' }));
	const sheet = page.getByRole('dialog', { name: 'Settings' });
	const saved = page.waitForEvent('download');
	await press(sheet.getByRole('link', { name: link }));
	const file = await saved;
	const buffer = fs.readFileSync(await bounded('the download', file.path()));
	return { name: file.suggestedFilename(), mimeType: 'text/csv', buffer };
}

/** The import section of the open Settings sheet. */
const importSection = (page: Page): Locator =>
	page
		.getByRole('dialog', { name: 'Settings' })
		.locator('section')
		.filter({ has: page.getByRole('heading', { name: 'Import from Moxfield' }) });

/** The file chosen in the import as the picker gives it; resolves with the server's answer. */
async function choose(section: Locator, file: { name: string; mimeType: string; buffer: Buffer }) {
	const answered = section.page().waitForResponse((r) => new URL(r.url()).pathname === '/api/import');
	await section.locator('input[type=file]').setInputFiles(file);
	return answered;
}

// Exporting and choosing a file exist at every viewport.
for (const vp of ALL_VIEWPORTS) {
	test(`2b.settings.export-then-import.moxfield at ${vp}: the app's own Moxfield export, imported with the file's count, changes nothing`, async ({
		server,
		open,
	}) => {
		await importCards(server, LIBRARY);
		const page = await open(server, vp);
		const file = await exported(page, 'Moxfield CSV');
		const before = snapshot(server);

		const section = importSection(page);
		await press(section.getByRole('button', { name: "Use the file's count" }));
		const reply = await choose(section, file);
		expect(new URL(reply.url()).searchParams.get('mode')).toBe('set');
		// Its result shown: the import has been answered and taken in.
		await expect(section.locator('div:has(> ul)')).toBeVisible();
		expect(snapshot(server), 'the same cards, counts and dates').toEqual(before);
	});

	test(`2b.settings.export-then-import.full at ${vp}: the app's own full export is not a Moxfield collection: it is refused with the server's message, and nothing is stored`, async ({
		server,
		open,
	}) => {
		await importCards(server, LIBRARY);
		const page = await open(server, vp);
		const file = await exported(page, 'Full CSV');
		const before = snapshot(server);

		const section = importSection(page);
		const reply = await choose(section, file);
		const { error } = await reply.json();
		expect(typeof error, 'the server refused the file with a message').toBe('string');
		await expect(section.getByText(error, { exact: true }), 'refused, with the reason').toBeVisible();
		await expect(section.locator('div:has(> ul)'), 'no result').toHaveCount(0);
		expect(snapshot(server), 'nothing stored').toEqual(before);
	});
}
