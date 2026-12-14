import type { Locator, Page } from '@playwright/test';
import { importCards } from '../harness/server.ts';
import { ALL_VIEWPORTS, choosePhotos, expect, press, reviewLast, test, VIEWPORTS } from '../harness/web.ts';

/** Inferno Titan in the library: a tile to open, and the floating scan button shown. */
const LIBRARY = 'Count,Name,Edition,Collector Number\n1,Inferno Titan,m11,146\n';

/** The scanner, opened by the floating scan button, at its first view. */
async function scanner(page: Page): Promise<Locator> {
	await press(page.getByRole('button', { name: 'Scan a card' }));
	const sheet = page.getByRole('dialog', { name: 'Scan cards' });
	await expect(sheet.getByRole('button', { name: 'Choose photos' })).toBeVisible();
	return sheet;
}

/** Inferno Titan's detail, opened by its tile. */
async function detail(page: Page): Promise<Locator> {
	await press(page.locator('main').getByRole('button', { name: 'Inferno Titan', exact: true }));
	const sheet = page.getByRole('dialog', { name: 'Card details' });
	await expect(sheet.getByRole('heading', { level: 2, name: 'Inferno Titan' })).toBeVisible();
	return sheet;
}

/**
 * Each sheet of the routes, opened as the route's action says, and waited for until its content has
 * come (the content sizes the sheet).
 */
const SHEETS: Record<string, { action: string; open: (page: Page) => Promise<Locator> }> = {
	Scanner: { action: 'the floating scan button', open: scanner },
	Filters: {
		action: 'the Filters toolbar button',
		open: async (page) => {
			await press(page.getByRole('button', { name: /^Filters/ }));
			const sheet = page.getByRole('dialog', { name: 'Filters' });
			await expect(sheet.getByRole('heading', { name: 'Filters', exact: true })).toBeVisible();
			return sheet;
		},
	},
	Settings: {
		action: 'the gear',
		open: async (page) => {
			await press(page.locator('header').getByRole('button', { name: 'Settings' }));
			const sheet = page.getByRole('dialog', { name: 'Settings' });
			await expect(sheet.getByRole('heading', { name: 'Settings', exact: true })).toBeVisible();
			return sheet;
		},
	},
	CardDetail: { action: 'a grid tile', open: detail },
	ChangePrinting: {
		action: 'a tile, then "Wrong card?", its printings listed',
		open: async (page) => {
			const sheet = await detail(page);
			await press(sheet.getByRole('button', { name: 'Wrong card?' }));
			await expect(sheet.getByRole('listitem').first()).toBeVisible();
			await expect(sheet.getByRole('status')).toHaveCount(0);
			return sheet;
		},
	},
	ScanReview: {
		action: 'a scan of single-m11-146.jpg reaching "Match found"',
		open: async (page) => {
			const sheet = await scanner(page);
			await choosePhotos(sheet, 'single-m11-146.jpg');
			await reviewLast(sheet);
			await expect(sheet.getByRole('heading', { name: 'Match found' })).toBeVisible();
			return sheet;
		},
	},
};

// Every sheet's opening exists at every viewport.
for (const vp of ALL_VIEWPORTS) {
	for (const [name, { action, open: openSheet }] of Object.entries(SHEETS)) {
		test(`2b.sheets.${name}.open at ${vp}: opened by ${action}, a bottom sheet below 640 px (content-sized up to 92 % of the height, a handle, rounded top), a centred fit-content modal from 640 px; the root locked while open`, async ({
			server,
			open,
		}) => {
			await importCards(server, LIBRARY);
			const page = await open(server, vp);

			const sheet = await openSheet(page);

			const seen = await sheet.evaluate((d) => {
				const r = d.getBoundingClientRect();
				const s = getComputedStyle(d);
				const panel = d.querySelector('.sheet-panel')!;
				// The page lays out in the root's box: at the desktop sizes it keeps a scrollbar gutter.
				const laidOut = document.documentElement.getBoundingClientRect().width;
				return {
					bottom: r.bottom,
					height: r.height,
					content: panel.getBoundingClientRect().height,
					space: { above: r.top, below: innerHeight - r.bottom, left: r.left, right: laidOut - r.right },
					radii: [
						s.borderTopLeftRadius,
						s.borderTopRightRadius,
						s.borderBottomRightRadius,
						s.borderBottomLeftRadius,
					],
					handle: getComputedStyle(panel.querySelector(':scope > [aria-hidden="true"]')!).display !== 'none',
					root: getComputedStyle(document.documentElement).overflow,
				};
			});
			const { width, height } = VIEWPORTS[vp].viewport;
			if (width < 640) {
				expect(seen.bottom, 'on the bottom edge').toBe(height);
				// Its content's height, or 92 % of the screen's if the content is taller. The content's own cap is
				// that 92 % in whole pixels, so a tall content stands up to half a pixel past the sheet's.
				expect(seen.height, 'sized by its content, up to 92 % of the height').toBeCloseTo(
					Math.min(seen.content, 0.92 * height),
					1,
				);
				expect(seen.height, 'never past 92 % of the height').toBeLessThanOrEqual(0.92 * height);
				expect(seen.handle, 'a grab handle').toBe(true);
				expect(
					seen.radii.map((r) => r !== '0px'),
					'rounded top corners only',
				).toEqual([true, true, false, false]);
			} else {
				const { above, below, left, right } = seen.space;
				// The layout places boxes in sixty-fourths of a pixel: for a sheet whose height is an odd number of
				// them, the space above and the space below differ by one.
				expect(above, 'centred: as much space above as below').toBeCloseTo(below, 1);
				expect(left, 'centred: as much space left as right').toBeCloseTo(right, 1);
				expect(seen.height, 'sized by its content').toBe(seen.content);
				expect(seen.height, 'not the whole height').toBeLessThan(height);
			}
			expect(seen.root, 'the page behind locked').toBe('hidden');
		});
	}
}
