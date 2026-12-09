import type { Locator, Page } from '@playwright/test';
import { importCards } from '../harness/server.ts';
import { ALL_VIEWPORTS, expect, press, test } from '../harness/web.ts';

/** One pill of each facet the sheet draws as pills: colour, mana value, rarity, card type, "Only show". */
const PILLS = ['White', '2', 'Rare', 'Creature', 'More than one copy'];

/**
 * How a pill looks to the eye: the sheet's own background, and the pill's background, border and text as
 * they show on it. No colour is named. Each is read as a colour, not as the string the browser writes it
 * in (one colour can be written `rgb(…)` or `oklab(…)`): painted on a 1 x 1 canvas, each layer over the
 * one below it as on the screen (the sheet, the pill's background, then its border or its text), and the
 * pixel read. The pointer is first moved off the pills, so that a hover (where there is a mouse) does not
 * tint the one under it, and the colours are read once the pill has no transition or animation running:
 * not halfway to its new look.
 */
async function looks(page: Page, pill: Locator) {
	await page.mouse.move(0, 0);
	await expect
		.poll(
			() => pill.evaluate((el) => el.getAnimations().filter((a) => a.playState === 'running').length),
			'the pill done changing',
		)
		.toBe(0);
	return pill.evaluate((el) => {
		const s = getComputedStyle(el);
		const sheet = getComputedStyle(el.closest('dialog')!).backgroundColor;
		const seen = (...layers: string[]) => {
			const canvas = document.createElement('canvas');
			canvas.width = 1;
			canvas.height = 1;
			const g = canvas.getContext('2d')!;
			for (const colour of layers) {
				// A colour the canvas cannot read would leave the one before it: refuse it rather than read it.
				g.fillStyle = '#010203';
				g.fillStyle = colour;
				if (g.fillStyle === '#010203' && colour.replace(/\s/g, '') !== 'rgb(1,2,3)')
					throw new Error(`a colour the canvas cannot paint: ${colour}`);
				g.fillRect(0, 0, 1, 1);
			}
			return [...g.getImageData(0, 0, 1, 1).data].join(',');
		};
		return {
			sheet: seen(sheet),
			background: seen(sheet, s.backgroundColor),
			border: seen(sheet, s.backgroundColor, s.borderTopColor),
			text: seen(sheet, s.backgroundColor, s.color),
		};
	});
}

type Look = Awaited<ReturnType<typeof looks>>;

/** A pill stands out when its background is not the sheet's, or its border not that of a pill nobody chose. */
const standsOut = (look: Look, plain: Look) => look.background !== look.sheet || look.border !== plain.border;

// The pills are pressed in the filter sheet, which every viewport has.
for (const vp of ALL_VIEWPORTS) {
	test(`2b.library.filters.pill-pressed at ${vp}: a chosen pill shows as pressed, to the eye and to assistive technology, and stays so while another value of its facet is chosen too`, async ({
		server,
		open,
	}) => {
		await importCards(server, 'Count,Name,Edition,Collector Number\n1,Kor Outfitter,zen,21\n');
		const page = await open(server, vp);
		await press(page.getByRole('button', { name: /^Filters/ }));
		const sheet = page.getByRole('dialog', { name: 'Filters' });
		const pillNamed = (name: string) => sheet.getByRole('button', { name, exact: true });

		for (const name of PILLS) {
			const pill = pillNamed(name);
			await expect(pill, `${name}, not chosen`).toHaveAttribute('aria-pressed', 'false');
			const plain = await looks(page, pill);
			expect(plain.background, `${name}, not chosen, to the eye: the sheet's own background`).toBe(
				plain.sheet,
			);
			await press(pill);
			await expect(pill, `${name}, chosen`).toHaveAttribute('aria-pressed', 'true');
			await expect
				.poll(async () => standsOut(await looks(page, pill), plain), `${name}, chosen, to the eye`)
				.toBe(true);
			await press(pill);
			await expect(pill, `${name}, chosen again`).toHaveAttribute('aria-pressed', 'false');
			await expect.poll(() => looks(page, pill), `${name}, chosen again, to the eye`).toEqual(plain);
		}

		// Two values of one facet: the first stays pressed when the second is chosen.
		const plain = new Map<string, Look>();
		for (const name of ['White', 'Red']) plain.set(name, await looks(page, pillNamed(name)));
		await press(pillNamed('White'));
		await press(pillNamed('Red'));
		for (const name of ['White', 'Red']) {
			const pill = pillNamed(name);
			await expect(pill, `${name}, with both chosen`).toHaveAttribute('aria-pressed', 'true');
			await expect
				.poll(
					async () => standsOut(await looks(page, pill), plain.get(name)!),
					`${name}, with both chosen, to the eye`,
				)
				.toBe(true);
		}
	});
}
