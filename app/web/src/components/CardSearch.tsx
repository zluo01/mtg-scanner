/** Type-ahead against the Scryfall reference database. Renders the body of a sheet. */
import { Search } from '@lucide/solid';
import type { ScryfallCard } from '@shared/api';
import {
	createEffect,
	createMemo,
	createSignal,
	Errored,
	For,
	isPending,
	Loading,
	onCleanup,
	onSettled,
	Show,
	untrack,
} from 'solid-js';
import { CardImage } from '~/components/ui/CardImage';
import { Spinner } from '~/components/ui/Spinner';
import { api, errorMessage } from '~/lib/api';
import { scryfallImageUrl } from '~/lib/images';
import { markPainted } from '~/lib/marks';

const DEBOUNCE_MS = 300;
const MIN_CHARS = 2;

/** What is sent to the server for the field's text: the text trimmed, or nothing while it is too short. */
const asking = (text: string) => {
	const q = text.trim();
	return q.length < MIN_CHARS ? '' : q;
};

export function CardSearch(props: { initialQuery?: string; onSelect: (card: ScryfallCard) => void }) {
	// Read once: the field starts from it and is the person's from then on, so a change of the card's name
	// (a printing picked is shown at once) does not replace what was typed.
	const initial = untrack(() => props.initialQuery ?? '');
	const [query, setQuery] = createSignal(initial);
	/** The text searched for: set once typing pauses, or at once when the field gets too short. */
	const [asked, setAsked] = createSignal(asking(initial));
	/**
	 * Its printings. A newer search drops the answer of one still on its way and stops its request; the
	 * list on screen stays until the new answer comes, and a failure reaches the `Errored` below.
	 */
	const results = createMemo(async (): Promise<ScryfallCard[]> => {
		const q = asked();
		if (!q) return [];
		const controller = new AbortController();
		onCleanup(() => controller.abort());
		return (await api.search(q, controller.signal)).cards;
	});
	createEffect(() => [asked(), results()] as const, {
		effect: ([q]) => {
			if (q) markPainted('card-search:shown');
		},
		error: () => markPainted('card-search:shown'),
	});
	let input: HTMLInputElement | undefined;
	let timer: ReturnType<typeof setTimeout> | undefined;

	const onInput = (value: string) => {
		performance.mark('card-search:typed');
		setQuery(value);
		clearTimeout(timer);
		const q = asking(value);
		if (q) timer = setTimeout(() => setAsked(q), DEBOUNCE_MS);
		else setAsked('');
	};

	onSettled(() => {
		input?.focus();
		input?.select();
		return () => clearTimeout(timer);
	});

	const spinner = () => (
		<div class="flex justify-center py-6">
			<Spinner class="h-5 w-5" />
		</div>
	);

	return (
		<div class="flex min-h-0 flex-1 flex-col">
			<div class="relative shrink-0 px-4 pt-3 pb-2">
				<Search class="pointer-events-none absolute top-1/2 left-7 h-4 w-4 -translate-y-1/2 text-muted" />
				<input
					ref={input}
					type="search"
					placeholder="Card name, or set and number"
					value={query()}
					onInput={(e) => onInput(e.currentTarget.value)}
					class="h-11 w-full rounded-control bg-raised pl-9 pr-3 text-[15px] text-ink outline-none placeholder:text-muted focus:ring-2 focus:ring-accent"
				/>
			</div>

			<div class="min-h-0 flex-1 overflow-y-auto">
				<Errored
					fallback={(err) => <p class="px-4 py-6 text-center text-[14px] text-bad">{errorMessage(err())}</p>}
				>
					<Loading fallback={spinner()}>
						<Show when={isPending(results)}>{spinner()}</Show>
						<Show when={query().trim().length < MIN_CHARS}>
							<p class="px-4 py-6 text-center text-[14px] text-muted">
								Type part of the card name, or the set code and collector number printed on the card, like{' '}
								<span class="text-ink">neo 172</span>. That works in any language.
							</p>
						</Show>
						<Show
							when={!isPending(results) && asked() && asked() === query().trim() && results().length === 0}
						>
							<p class="px-4 py-6 text-center text-[14px] text-muted">
								No printings found for “{query().trim()}”.
							</p>
						</Show>
						<ul>
							<For each={results()}>
								{(card) => (
									<li>
										<button
											type="button"
											onClick={() => props.onSelect(card)}
											class="flex w-full items-center gap-3 px-4 py-2 text-left hover:bg-raised"
										>
											<CardImage src={scryfallImageUrl(card.scryfall_id, 'small')} class="w-11 shrink-0" />
											<div class="min-w-0 flex-1">
												<p class="truncate text-[15px] font-medium">{card.name}</p>
												<p class="truncate text-[13px] text-muted">
													{card.set_code.toUpperCase()} {card.collector_number}
													<Show when={card.artist}> — {card.artist}</Show>
												</p>
											</div>
										</button>
									</li>
								)}
							</For>
						</ul>
					</Loading>
				</Errored>
			</div>
		</div>
	);
}
