import type { JSX } from '@solidjs/web';

export type BadgeVariant = 'count' | 'foil' | 'good' | 'muted';

const BASE = 'inline-flex items-center rounded-md px-1.5 py-0.5 text-[12px] font-semibold leading-4';

const VARIANT: Record<BadgeVariant, string> = {
	count: 'bg-black/70 text-white',
	foil: 'bg-accent text-on-accent',
	good: 'bg-good text-white',
	muted: 'bg-raised text-muted',
};

export function Badge(props: { variant?: BadgeVariant; class?: string; children: JSX.Element }) {
	return (
		// One string, not an array: tiles draw it, and an array's names are added one by one.
		<span class={`${BASE} ${VARIANT[props.variant ?? 'muted']}${props.class ? ` ${props.class}` : ''}`}>
			{props.children}
		</span>
	);
}
