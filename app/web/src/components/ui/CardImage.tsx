/** A card-shaped image frame; the one visual motif the whole app shares. */
import { ImageOff } from '@lucide/solid';
import type { JSX } from '@solidjs/web';
import { Show } from 'solid-js';

export function CardImage(props: {
	/** `null` when there is nothing to show yet. */
	src: string | null;
	alt?: string;
	class?: string;
	onError?: JSX.EventHandler<HTMLImageElement, Event>;
}) {
	return (
		// One string, not an array: every tile draws this frame, and an array's names are added one by one.
		<div class={props.class ? `card-frame ${props.class}` : 'card-frame'}>
			<Show
				when={props.src}
				fallback={
					<div
						class="absolute inset-0 flex items-center justify-center text-muted"
						role="img"
						aria-label={props.alt}
					>
						<ImageOff class="h-7 w-7" />
					</div>
				}
			>
				{(src) => (
					<img src={src()} alt={props.alt ?? ''} loading="lazy" decoding="async" onError={props.onError} />
				)}
			</Show>
		</div>
	);
}
