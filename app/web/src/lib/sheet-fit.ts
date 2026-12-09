/**
 * Where a bottom sheet should sit when the on-screen keyboard is up.
 *
 * The keyboard shrinks the visual viewport only; the layout viewport a
 * fixed sheet is anchored to stays full height, and iOS pans the page to
 * reveal the focused input, which pushes the top of the sheet off-screen.
 * So the sheet is anchored to the bottom of the visible area and capped to
 * its height instead.
 */
export interface Visible {
	height: number;
	/** Offset of the visible area from the top of the layout viewport. */
	offsetTop: number;
}

/** Sheet height as a share of the visible area, same as the CSS default (92dvh). */
export const SHEET_SHARE = 0.92;

export function sheetFit(layoutHeight: number, visible: Visible): { bottom: number; maxHeight: number } {
	const bottom = Math.max(0, Math.round(layoutHeight - (visible.offsetTop + visible.height)));
	return { bottom, maxHeight: Math.round(visible.height * SHEET_SHARE) };
}

/** The visible area as the browser reports it: `scale` is 1 unless the page is pinch-zoomed. */
export interface Viewport extends Visible {
	scale: number;
}

/**
 * The same for a centred sheet (wider screens, the tablet among them): it is
 * placed in the band of the layout viewport that is visible, where its auto
 * margins centre it, and `height` is that band's height, which styles.css
 * caps the sheet to. Only the keyboard moves it: on a pinch-zoomed page it
 * stays where it is (`null`).
 */
export function modalFit(
	layoutHeight: number,
	visible: Viewport,
): { top: number; bottom: number; height: number } | null {
	if (visible.scale !== 1) return null;
	const top = Math.round(visible.offsetTop);
	const { bottom } = sheetFit(layoutHeight, visible);
	return { top, bottom, height: layoutHeight - top - bottom };
}

/**
 * Whether the keyboard has just come up (or grown): the visible area got
 * shorter than `before` on a page that is not zoomed. The sheet has then
 * shrunk too, and the field being typed in must be brought back into sight.
 * A pinch-zoom also shrinks the visible area, and is left alone.
 */
export function keyboardRose(before: number, visible: Viewport): boolean {
	return visible.scale === 1 && visible.height < before;
}
