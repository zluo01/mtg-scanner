import { ALL_VIEWPORTS, expect, press, test, VIEWPORTS } from '../harness/web.ts';

for (const vp of ALL_VIEWPORTS) {
	test(`2b.sheets.Sort.open at ${vp}: a bottom sheet below 640 px, a centred modal from 640 px, the page behind locked`, async ({
		server,
		open,
	}) => {
		const page = await open(server, vp);

		await press(page.getByRole('button', { name: /^Sort:/ }));

		const sheet = page.getByRole('dialog', { name: 'Sort cards' });
		await expect(sheet).toBeVisible();
		const seen = await sheet.evaluate((d) => {
			const r = d.getBoundingClientRect();
			const s = getComputedStyle(d);
			const panel = d.querySelector('.sheet-panel')!;
			// The page lays out in the root's box: at the desktop sizes it keeps a scrollbar gutter.
			const laidOut = document.documentElement.getBoundingClientRect().width;
			return {
				viewport: [innerWidth, innerHeight],
				edges: [r.left, r.right, r.bottom],
				height: r.height,
				content: panel.getBoundingClientRect().height,
				space: { above: r.top, below: innerHeight - r.bottom, left: r.left, right: laidOut - r.right },
				radii: [
					s.borderTopLeftRadius,
					s.borderTopRightRadius,
					s.borderBottomRightRadius,
					s.borderBottomLeftRadius,
				],
				handle: getComputedStyle(panel.querySelector('[aria-hidden="true"]')!).display !== 'none',
				root: getComputedStyle(document.documentElement).overflow,
			};
		});
		const [width, height] = seen.viewport as [number, number];
		expect(seen.height, 'sized by its content').toBe(seen.content);
		if (VIEWPORTS[vp].viewport.width < 640) {
			expect(seen.edges, 'on the bottom edge, the full width').toEqual([0, width, height]);
			expect(seen.height, 'up to 92 % of the height').toBeLessThanOrEqual(0.92 * height);
			expect(seen.handle, 'a grab handle').toBe(true);
			expect(
				seen.radii.map((r) => r !== '0px'),
				'rounded top corners only',
			).toEqual([true, true, false, false]);
		} else {
			const { above, below, left, right } = seen.space;
			expect([above, left], 'centred: as much space above as below, left as right').toEqual([below, right]);
			expect(seen.height).toBeLessThan(height);
			expect(seen.handle, 'no grab handle').toBe(false);
			expect(
				seen.radii.map((r) => r !== '0px'),
				'every corner rounded',
			).toEqual([true, true, true, true]);
		}
		expect(seen.root, 'the page behind locked').toBe('hidden');
	});
}
