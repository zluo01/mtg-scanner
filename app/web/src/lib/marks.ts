/**
 * The performance check's end marks (app/integ/perf/README.md, "The marks"): a User Timing mark set once
 * the frame that shows what the page has just changed has been painted. A `requestAnimationFrame`
 * callback runs before the next frame's style, layout and paint, and a task queued from it runs after
 * them (web.dev, "Optimize Interaction to Next Paint": "Yield to allow rendering work to occur sooner").
 * It draws nothing.
 */
export function markPainted(name: string): void {
	requestAnimationFrame(() => setTimeout(() => performance.mark(name), 0));
}
