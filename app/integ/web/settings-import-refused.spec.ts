import type { Locator, Page } from '@playwright/test';
import { snapshot } from '../harness/server.ts';
import { ALL_VIEWPORTS, expect, press, test } from '../harness/web.ts';

const VALID = 'Count,Name,Edition,Collector Number\n1,Kor Outfitter,zen,21\n2,Inferno Titan,m11,146\n';

/** Settings, opened by the gear, and its import section. */
async function importSection(page: Page): Promise<Locator> {
	await press(page.locator('header').getByRole('button', { name: 'Settings' }));
	const section = page
		.getByRole('dialog', { name: 'Settings' })
		.locator('section')
		.filter({ has: page.getByRole('heading', { name: 'Import from Moxfield' }) });
	await expect(section).toBeVisible();
	return section;
}

/** A file chosen as the picker gives it; resolves with the server's answer to the import. */
async function choose(section: Locator, name: string, text: string) {
	const answered = section.page().waitForResponse((r) => new URL(r.url()).pathname === '/api/import');
	await section
		.locator('input[type=file]')
		.setInputFiles({ name, mimeType: 'text/csv', buffer: Buffer.from(text) });
	return answered;
}

/** 9 MB of rows the index knows, over the 8 MB a CSV may be (README, API). */
const nineMegabytes = () => {
	const row = '1,Kor Outfitter,zen,21\n';
	return `Count,Name,Edition,Collector Number\n${row.repeat(Math.ceil(9_000_000 / row.length))}`;
};

const REFUSED = [
	{
		route: 'refused-columns',
		what: 'a CSV that is not a Moxfield collection (no Name, Edition, Collector Number)',
		file: () => 'Name,Price\nLightning Bolt,1\n',
		earlier: true,
	},
	{
		route: 'refused-count',
		what: 'a row with a count of 0',
		file: () => 'Count,Name,Edition,Collector Number\n0,Kor Outfitter,zen,21\n',
		earlier: true,
	},
	{ route: 'empty-file', what: 'an empty file (0 bytes)', file: () => '', earlier: true },
	{
		route: 'too-large',
		what: 'a 9 MB file, over the 8 MB a CSV may be',
		file: nineMegabytes,
		earlier: false,
	},
];

// Choosing a file exists at every viewport.
for (const vp of ALL_VIEWPORTS) {
	for (const c of REFUSED) {
		test(`2b.settings.import.${c.route} at ${vp}: ${c.what} is refused; the sheet shows the server's own message and nothing is stored`, async ({
			server,
			open,
		}) => {
			const page = await open(server, vp);
			const section = await importSection(page);
			if (c.earlier) {
				// The route's state: the result of an earlier import is shown.
				await choose(section, 'valid.csv', VALID);
				await expect(section.locator('div:has(> ul)')).toBeVisible();
			}
			const before = snapshot(server);

			const reply = await choose(section, `${c.route}.csv`, c.file());
			const { error } = await reply.json();
			expect(typeof error, 'the server refused the file with a message').toBe('string');
			await expect(
				section.getByText(error, { exact: true }),
				'the server refused it and said why',
			).toBeVisible();
			expect(snapshot(server), 'nothing stored').toEqual(before);
		});
	}
}
