/**
 * Review one scan of the list before it goes into the library. Nothing has
 * been stored yet: the server only identified the photo. The user confirms
 * the printing, corrects it (candidates or search), sets foil, and Add
 * writes the card with its photo in one call; Discard leaves nothing behind.
 * What the user picks (the printing, foil) is kept with the scan, so the
 * list shows it and Back to the list keeps it, and so is an Add on its way:
 * while it is, the review's controls are held ("Adding"), however often the
 * review is left and opened again. A card already owned in that printing +
 * foil simply gains a copy (the server folds it), and the review says so
 * beforehand.
 */
import type { Confidence, ScanCandidate, ScryfallCard } from '@shared/api';
import { createMemo, createSignal, For, Match, Show, Switch, useContext } from 'solid-js';
import { CardSearch } from '~/components/CardSearch';
import { Badge } from '~/components/ui/Badge';
import { Button } from '~/components/ui/Button';
import { CardImage } from '~/components/ui/CardImage';
import { SheetFooter, SheetHeader } from '~/components/ui/Dialog';
import { FoilToggle } from '~/components/ui/FoilToggle';
import { findOwned } from '~/lib/duplicates';
import { scryfallImageUrl } from '~/lib/images';
import { LibraryContext } from '~/lib/library';
import { printingOf, type Scan } from '~/lib/scan-queue';

export interface ScanReviewProps {
	/** An identified scan: its result, its cut-out, and what the user picked for it. */
	scan: Scan;
	/** A printing picked; kept with the scan. */
	onChoose: (printing: ScryfallCard) => void;
	onFoil: (foil: boolean) => void;
	/** Add pressed: the scanner sends it, and marks the scan as being added until the answer comes. */
	onAdd: () => void;
	/** The scan was dropped; nothing was stored. */
	onDiscarded: () => void;
	/** Back to the list, the scan kept as it is. */
	onBack: () => void;
}

type View = 'main' | 'candidates' | 'search';
const BACK = 'Back to the list';

export function ScanReview(props: ScanReviewProps) {
	const library = useContext(LibraryContext);
	const result = () => props.scan.result!;
	/** The printing the user has settled on; `null` until one is chosen for a scan that matched nothing. */
	const draft = () => printingOf(props.scan);
	const foil = () => props.scan.foil;
	const corrected = () => props.scan.chosen !== null;
	const [view, setView] = createSignal<View>('main');
	/** The scan's Add is on its way. */
	const busy = () => props.scan.adding;
	/** CONFIDENT once the user has picked the printing themselves. */
	const confidence = (): Confidence => (corrected() ? 'CONFIDENT' : result().confidence);

	const pct = () => Math.round(result().similarity * 100);
	const alternatives = () => result().candidates.filter((c) => c.scryfall_id !== draft()?.scryfall_id);
	/** The card this scan will join, if the printing + foil is already owned. */
	const owned = createMemo(() => {
		const d = draft();
		return d ? findOwned(library.cards(), d.scryfall_id, foil()) : null;
	});

	/** Pick a different printing; back to the main view so foil can still be set. */
	const correct = (pick: ScryfallCard) => {
		props.onChoose(pick);
		setView('main');
	};

	const CandidateTile = (p: { candidate: ScanCandidate }) => (
		<button
			type="button"
			onClick={() => correct(p.candidate)}
			disabled={busy()}
			class="group text-left disabled:opacity-45"
		>
			<CardImage
				src={scryfallImageUrl(p.candidate.scryfall_id)}
				class="group-hover:ring-2 group-hover:ring-accent"
			/>
			<p class="mt-1.5 truncate text-[13px] font-medium">{p.candidate.name}</p>
			<p class="text-[12px] text-muted">
				{p.candidate.set_code.toUpperCase()} {p.candidate.collector_number}
			</p>
			<p class="text-[12px] text-muted">{Math.round(p.candidate.similarity * 100)}% similar</p>
		</button>
	);

	const mainTitle = () => {
		if (corrected()) return 'Card chosen';
		return confidence() === 'CONFIDENT' ? 'Match found' : 'Best guess';
	};

	return (
		<Switch>
			<Match when={view() === 'search'}>
				<SheetHeader title="Find the card" onClose={props.onBack} back={BACK} disabled={busy()} />
				<CardSearch initialQuery={draft()?.name ?? ''} onSelect={correct} />
				<SheetFooter>
					<Button onClick={() => setView('main')} disabled={busy()}>
						Back
					</Button>
				</SheetFooter>
			</Match>

			<Match when={view() === 'candidates'}>
				<SheetHeader title="Pick the printing" onClose={props.onBack} back={BACK} disabled={busy()} />
				<div class="min-h-0 flex-1 overflow-y-auto px-5 py-4">
					<p class="mb-4 text-[14px] text-muted">The closest printings in the index. Tap the right one.</p>
					<div class="grid grid-cols-3 gap-3">
						<For each={alternatives()}>{(c) => <CandidateTile candidate={c} />}</For>
					</div>
				</div>
				<SheetFooter>
					<Button onClick={() => setView('main')} disabled={busy()}>
						Back
					</Button>
					<div class="flex-1" />
					<Button onClick={() => setView('search')} disabled={busy()}>
						Search instead
					</Button>
				</SheetFooter>
			</Match>

			<Match when={confidence() === 'NO_MATCH'}>
				<SheetHeader title="Not recognised" onClose={props.onBack} back={BACK} disabled={busy()} />
				<div class="flex min-h-0 flex-1 flex-col items-center overflow-y-auto px-5 py-4 text-center">
					<CardImage src={props.scan.card!.previewUrl} class="w-36" />
					<p class="mt-5 max-w-xs text-[15px] text-muted">
						No printing in the index looks like this photo. Search for the card to add it, or discard the
						photo.
					</p>
					<Show when={alternatives().length > 0}>
						<Button
							variant="ghost"
							size="sm"
							class="mt-3"
							onClick={() => setView('candidates')}
							disabled={busy()}
						>
							Show the closest guesses
						</Button>
					</Show>
				</div>
				<SheetFooter>
					<Button variant="danger" onClick={props.onDiscarded} disabled={busy()}>
						Discard
					</Button>
					<div class="flex-1" />
					<Button variant="primary" onClick={() => setView('search')} disabled={busy()}>
						Search
					</Button>
				</SheetFooter>
			</Match>

			<Match when={true}>
				<SheetHeader title={mainTitle()} onClose={props.onBack} back={BACK} disabled={busy()} />
				<div class="min-h-0 flex-1 overflow-y-auto px-5 py-4">
					<div class="grid grid-cols-2 gap-4">
						<figure>
							<CardImage src={props.scan.card!.previewUrl} />
							<figcaption class="mt-1.5 text-center text-[12px] text-muted">Your photo</figcaption>
						</figure>
						<Show when={draft()}>
							{(d) => (
								<figure>
									<CardImage src={scryfallImageUrl(d().scryfall_id)} />
									<figcaption class="mt-1.5 text-center text-[12px] text-muted">
										<Show when={!corrected()} fallback="Your pick">
											<Badge variant={confidence() === 'CONFIDENT' ? 'good' : 'muted'}>{pct()}% match</Badge>
										</Show>
									</figcaption>
								</figure>
							)}
						</Show>
					</div>

					<h3 class="mt-5 text-[20px] font-semibold leading-tight">{draft()?.name}</h3>
					<p class="mt-0.5 text-[14px] text-muted">
						{draft()?.set_code.toUpperCase()} {draft()?.collector_number}
					</p>
					<Show when={draft()?.artist}>
						<p class="text-[14px] text-muted">{draft()?.artist}</p>
					</Show>
					<Show when={owned()}>
						{(o) => (
							<p class="mt-2 text-[14px] text-accent">
								You already have this card{foil() ? ' in foil' : ''} ×{o().count}. Adding makes it ×
								{o().count + 1}.
							</p>
						)}
					</Show>

					<div class="mt-4 flex items-center justify-between rounded-control bg-raised py-1.5 pr-1.5 pl-3">
						<span class="text-[14px]">Foil printing</span>
						<FoilToggle on={foil()} onToggle={() => props.onFoil(!foil())} disabled={busy()} />
					</div>

					<Show when={confidence() === 'AMBIGUOUS'}>
						<p class="mt-4 text-[14px] text-muted">
							This match isn't certain. Compare the two images, or pick a different printing.
						</p>
					</Show>
				</div>
				<SheetFooter>
					<Button variant="danger" onClick={props.onDiscarded} disabled={busy()}>
						Discard
					</Button>
					<div class="flex-1" />
					<Button
						onClick={() => setView(alternatives().length > 0 ? 'candidates' : 'search')}
						disabled={busy()}
					>
						Wrong card
					</Button>
					<Button variant="primary" onClick={() => props.onAdd()} disabled={busy()}>
						{busy() ? 'Adding' : 'Add'}
					</Button>
				</SheetFooter>
			</Match>
		</Switch>
	);
}
