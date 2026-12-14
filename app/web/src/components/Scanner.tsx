/**
 * The scanner: take photos one after another while the earlier ones are worked on, then review them all in
 * a list and add them. Each photo joins the queue (`lib/scan-queue.ts`): it is shrunk in the shrink
 * worker, off the page's thread, and sent to the server, which finds and straightens the card
 * (`lib/scan-client.ts`), then the cut-out is identified on the server, one photo at a time, and its
 * result shows in the strip and the list. "Review N" opens the list; a row opens the review of its
 * scan; "Add N" adds every match and every card the person chose. Nothing is stored until Add or
 * "Add N". Closing the sheet only hides it: the scans and the work on them stay until the page is
 * reloaded. One photo is one card (Phase 6, decision 30).
 *
 * "Take a photo" opens the phone's camera (`capture`), "Choose photos" the library or a desktop's files, and
 * on a desktop photos can be dropped on the zone. Over plain http (the usual LAN setup)
 * `crypto.randomUUID` does not exist, hence `lib/ids.ts`. Browsers cannot decode HEIC; with HEIC absent
 * from the accept list iOS transcodes to JPEG on selection.
 */
import { Camera, Check, ChevronRight, CircleQuestionMark, Images, X } from '@lucide/solid';
import { createEffect, createSignal, For, Match, Show, Switch, useContext } from 'solid-js';
import { ScanReview } from '~/components/ScanReview';
import { Badge } from '~/components/ui/Badge';
import { Button } from '~/components/ui/Button';
import { CardImage } from '~/components/ui/CardImage';
import { Dialog, SheetFooter, SheetHeader } from '~/components/ui/Dialog';
import { FoilToggle } from '~/components/ui/FoilToggle';
import { Spinner } from '~/components/ui/Spinner';
import { api, errorMessage } from '~/lib/api';
import { findOwned } from '~/lib/duplicates';
import { scryfallImageUrl } from '~/lib/images';
import { LibraryContext } from '~/lib/library';
import { markPainted } from '~/lib/marks';
import { cutPhoto, releaseCutOut } from '~/lib/scan-client';
import { addable, counts, createScanQueue, kindOf, printingOf, type Scan } from '~/lib/scan-queue';
import { notify } from '~/lib/toast';

/** Formats every browser can decode; deliberately not `image/*` (see header). */
const ACCEPT = 'image/jpeg,image/png,image/webp';
const isHeic = (file: File) => /^image\/hei[cf]$/i.test(file.type) || /\.hei[cf]$/i.test(file.name);
const isTouch = () => window.matchMedia('(pointer: coarse)').matches;

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/**
 * The scans of the session: the queue, and its list as a signal for the screen. Made once by the app, so
 * that they outlive the sheet and the scan button can count them.
 */
export function createScans() {
	const [list, setList] = createSignal<readonly Scan[]>([]);
	const queue = createScanQueue({
		cut: cutPhoto,
		identify: (jpeg) => api.identify(jpeg),
		release: releaseCutOut,
		changed: (scans) => setList(scans),
		settled: () => markPainted('scan:shown'),
	});
	return { queue, list };
}

export type Scans = ReturnType<typeof createScans>;

/** The state of a scan in words, where the list says it in words. */
function stateWords(scan: Scan): string | null {
	switch (kindOf(scan)) {
		case 'identifying':
			return 'Identifying';
		case 'guess':
			return 'Best guess';
		case 'none':
			return 'Not recognised';
		case 'no-card':
			return 'No card found';
		case 'several':
			return 'More than one card found';
		case 'failed':
			return 'Scan failed';
		default:
			return null;
	}
}

/** What to do about a photo the scanner could not take, or why it failed: the row's second line. */
function stateDetail(scan: Scan): string | null {
	if (scan.stage === 'no-card') return 'Fill the frame and keep the card flat.';
	if (scan.stage === 'several') return 'Scan one card per photo.';
	return scan.error;
}

/** The card cut out of the photo, or an empty slot before it is (or when there is none). */
function Cutout(props: { scan: Scan; class: string }) {
	return (
		<Show when={props.scan.card} fallback={<div class={['card-slot shrink-0', props.class]} />}>
			{(card) => <CardImage src={card().previewUrl} alt="Your photo" class={`shrink-0 ${props.class}`} />}
		</Show>
	);
}

type Mode = { view: 'take' } | { view: 'list' } | { view: 'review'; key: number };

export function Scanner(props: { open: boolean; onClose: () => void; scans: Scans }) {
	const library = useContext(LibraryContext);
	const [foil, setFoil] = createSignal(false);
	const [mode, setMode] = createSignal<Mode>({ view: 'take' });
	/** Message shown under the drop zone until dismissed: a HEIC photo. */
	const [notice, setNotice] = createSignal<string | null>(null);
	const [dragging, setDragging] = createSignal(false);
	/** "Add N" on its way: the card being added, of how many. */
	const [adding, setAdding] = createSignal<{ at: number; of: number } | null>(null);
	/** "Discard all" asked about. */
	const [asking, setAsking] = createSignal(false);

	let takeInput: HTMLInputElement | undefined;
	let chooseInput: HTMLInputElement | undefined;
	const scans = () => props.scans.list();
	const ready = () => scans().filter(addable).length;
	/** The scan whose review is open, while it is in the list. */
	const reviewed = () => {
		const m = mode();
		return m.view === 'review' ? scans().find((s) => s.key === m.key && s.stage === 'identified') : undefined;
	};
	const listed = () => mode().view !== 'take' && scans().length > 0;

	/** Photos taken, chosen or dropped join the queue in that order; a notice about an earlier photo goes. */
	const take = (files: File[]) => {
		setMode({ view: 'take' });
		setNotice(null);
		for (const file of files) {
			performance.mark('scan:chosen');
			if (isHeic(file)) {
				setNotice(
					'This browser cannot read HEIC photos. On iPhone, set Settings > Camera > Formats to Most Compatible, or share the photo as JPEG.',
				);
				continue;
			}
			props.scans.queue.take(file, foil());
		}
	};

	const onPicked = (input: HTMLInputElement) => {
		const files = [...(input.files ?? [])];
		input.value = '';
		take(files);
	};

	/** Scans taken out of the list; an empty list is the first view again. */
	const remove = (...keys: number[]) => {
		props.scans.queue.remove(...keys);
		if (props.scans.queue.list().length === 0) setMode({ view: 'take' });
	};

	/** Discard in a review: back to the list, without that scan. */
	const discardReviewed = (key: number) => {
		props.scans.queue.remove(key);
		setMode({ view: props.scans.queue.list().length > 0 ? 'list' : 'take' });
	};

	/** The request an Add makes for a scan: its card with its photo, the printing and foil chosen. */
	const send = (scan: Scan) =>
		api.addScan(scan.card!.cardId, scan.card!.jpeg, {
			scryfall_id: printingOf(scan)!.scryfall_id,
			foil: scan.foil,
		});

	/**
	 * Add in a scan's review. The queue marks the scan as being added until the answer comes, whatever the
	 * sheet shows meanwhile (closed, opened again), so it cannot be added twice; added, it leaves the list,
	 * and its review, if still shown, gives way to the list. Only the key is carried across the wait.
	 */
	const addOne = async (key: number) => {
		const queue = props.scans.queue;
		performance.mark('scan-add:pressed');
		try {
			const added = await queue.add(key, send);
			if (!added) return;
			const { card } = added;
			library.upsert(card);
			notify(
				`Added ${card.name}${card.foil ? ' (foil)' : ''}${card.count > 1 ? `, now ×${card.count}` : ''}`,
			);
			const m = mode();
			if (m.view === 'review' && m.key === key) setMode({ view: queue.list().length > 0 ? 'list' : 'take' });
			else if (queue.list().length === 0) setMode({ view: 'take' });
		} catch (err) {
			notify(errorMessage(err), 'error');
		}
	};

	/**
	 * Every match and every card chosen, one after another through the request a single Add makes, each row
	 * taken away as it is added; the first that fails stops it with its error, the rest staying. Scans still
	 * being identified are left.
	 */
	const addAll = async () => {
		const queue = props.scans.queue;
		const picks = queue.list().filter(addable);
		performance.mark('scan-add-all:pressed');
		let done = 0;
		for (const { key } of picks) {
			setAdding({ at: done + 1, of: picks.length });
			try {
				const added = await queue.add(key, send);
				if (!added) continue;
				library.upsert(added.card);
				done++;
			} catch (err) {
				notify(errorMessage(err), 'error');
				break;
			}
		}
		setAdding(null);
		if (queue.list().length === 0) setMode({ view: 'take' });
		if (done === picks.length) {
			notify(`Added ${plural(done, 'card', 'cards')}`);
			markPainted('scan-add-all:shown');
		}
	};

	const discardAll = () => {
		setAsking(false);
		remove(...scans().map((s) => s.key));
	};

	const close = () => {
		setNotice(null);
		setDragging(false);
		setAsking(false);
		props.onClose();
	};

	const countLine = () => {
		const { photos, working } = counts(scans());
		return `${plural(photos, 'photo', 'photos')}${working > 0 ? `, ${working} being identified` : ''}`;
	};

	return (
		<Dialog open={props.open} onClose={close} label="Scan cards">
			<Switch>
				<Match when={reviewed()}>
					{(scan) => (
						<ScanReview
							scan={scan()}
							onChoose={(printing) => props.scans.queue.choose(scan().key, printing)}
							onFoil={(on) => props.scans.queue.setFoil(scan().key, on)}
							onAdd={() => addOne(scan().key)}
							onDiscarded={() => discardReviewed(scan().key)}
							onBack={() => setMode({ view: 'list' })}
						/>
					)}
				</Match>

				<Match when={listed()}>
					<SheetHeader title="Review scans" onClose={close} />
					<ul class="min-h-0 flex-1 divide-y divide-line overflow-y-auto">
						<For each={scans()} keyed={(s) => s.key}>
							{(scan) => (
								<Row
									scan={scan()}
									busy={adding() !== null}
									onOpen={() => setMode({ view: 'review', key: scan().key })}
									onRetry={() => props.scans.queue.retry(scan().key)}
									onDiscard={() => remove(scan().key)}
								/>
							)}
						</For>
					</ul>
					<SheetFooter>
						<Show
							when={!asking()}
							fallback={
								<>
									<span class="flex-1 text-[14px]">
										Discard {scans().length === 1 ? 'the scan' : `all ${scans().length} scans`}?
									</span>
									<Button size="sm" onClick={() => setAsking(false)}>
										Cancel
									</Button>
									<Button size="sm" variant="primary" class="bg-bad text-white" onClick={discardAll}>
										Discard all
									</Button>
								</>
							}
						>
							<Button variant="danger" onClick={() => setAsking(true)} disabled={adding() !== null}>
								Discard all
							</Button>
							<div class="flex-1" />
							<Button onClick={() => setMode({ view: 'take' })}>Scan more</Button>
							<Button variant="primary" onClick={addAll} disabled={adding() !== null || ready() === 0}>
								<Show when={adding()} fallback={<>Add {ready()}</>}>
									{(a) => (
										<>
											Adding {a().at} of {a().of}
										</>
									)}
								</Show>
							</Button>
						</Show>
					</SheetFooter>
				</Match>

				<Match when={true}>
					<SheetHeader
						title="Scan"
						onClose={close}
						trailing={<FoilToggle on={foil()} onToggle={() => setFoil((f) => !f)} class="mr-2" />}
					/>
					<div
						class={[
							'min-h-0 flex-1 overflow-y-auto px-5 pt-4',
							// With scans the footer below holds the safe area.
							{
								'pb-4': scans().length > 0,
								'pb-[max(1.25rem,env(safe-area-inset-bottom))]': scans().length === 0,
							},
						]}
					>
						{/* biome-ignore lint/a11y/noStaticElementInteractions: drag-and-drop target only; the buttons inside are the pointer/keyboard controls */}
						<div
							class={[
								'flex min-h-[19rem] flex-col items-center justify-center gap-5 rounded-card border-2 border-dashed p-6 text-center transition-colors',
								dragging() ? 'border-accent bg-accent/5' : 'border-line',
							]}
							// Photos dropped here are taken whatever is being worked on, as the buttons take them.
							onDragOver={(e) => {
								e.preventDefault();
								setDragging(true);
							}}
							onDragLeave={() => setDragging(false)}
							onDrop={(e) => {
								e.preventDefault();
								setDragging(false);
								take([...(e.dataTransfer?.files ?? [])]);
							}}
						>
							<div class="card-slot flex w-24 items-center justify-center text-muted">
								<Camera class="h-7 w-7" />
							</div>
							<div>
								<p class="text-[17px] font-semibold">One card per photo</p>
								<p class="mt-1 text-[14px] text-muted">
									<Show when={isTouch()} fallback="Drop photos here, or choose them from your files.">
										Take a photo of each card, or choose photos from your library.
									</Show>
								</p>
							</div>
							<div class="flex flex-wrap justify-center gap-2">
								<Button variant="primary" size="lg" onClick={() => takeInput?.click()}>
									<Camera class="h-5 w-5" />
									Take a photo
								</Button>
								<Button size="lg" onClick={() => chooseInput?.click()}>
									<Images class="h-5 w-5" />
									Choose photos
								</Button>
							</div>
						</div>

						<Show when={notice()}>
							{(text) => (
								<div class="mt-3 flex items-center gap-3 rounded-control bg-raised py-2 pr-2 pl-4">
									<p class="flex-1 text-[14px]">{text()}</p>
									<Button size="sm" onClick={() => setNotice(null)}>
										OK
									</Button>
								</div>
							)}
						</Show>

						<Show when={scans().length > 0}>
							<Strip scans={scans()} />
						</Show>
					</div>
					<Show when={scans().length > 0}>
						<SheetFooter>
							<p class="flex-1 text-[14px] text-muted">{countLine()}</p>
							<Button variant="primary" onClick={() => setMode({ view: 'list' })}>
								Review {scans().length}
							</Button>
						</SheetFooter>
					</Show>
					<input
						ref={takeInput}
						type="file"
						accept={ACCEPT}
						capture="environment"
						class="hidden"
						onChange={(e) => onPicked(e.currentTarget)}
					/>
					<input
						ref={chooseInput}
						type="file"
						accept={ACCEPT}
						multiple
						class="hidden"
						onChange={(e) => onPicked(e.currentTarget)}
					/>
				</Match>
			</Switch>
		</Dialog>
	);
}

/**
 * The strip: every scan in the order taken, in a row that scrolls sideways, edge to edge of the sheet. The
 * top padding is room for the marks, which stand out of their tiles and which a scrolling box would cut.
 */
function Strip(props: { scans: readonly Scan[] }) {
	let el!: HTMLUListElement;
	// A photo just taken is at the end: bring it into view, when the strip appears and with each new photo.
	createEffect(
		() => props.scans.length,
		() => el.scrollTo({ left: el.scrollWidth }),
	);
	return (
		<ul ref={el} aria-label="Scans" class="-mx-5 mt-2.5 flex gap-3 overflow-x-auto px-5 pt-1.5">
			<For each={props.scans} keyed={(s) => s.key}>
				{(scan) => <StripItem scan={scan()} />}
			</For>
		</ul>
	);
}

/** A scan in the strip: its cut-out with a mark of its state, and the state in words for assistive technology. */
function StripItem(props: { scan: Scan }) {
	const kind = () => kindOf(props.scan);
	const label = () => {
		const name = printingOf(props.scan)?.name;
		const words = stateWords(props.scan);
		return words && name ? `${words}: ${name}` : (words ?? name);
	};
	return (
		<li class="relative w-16 shrink-0">
			<Cutout scan={props.scan} class="w-16" />
			<span class="sr-only">{label()}</span>
			<Switch>
				<Match when={kind() === 'identifying'}>
					<div class="absolute inset-0 flex items-center justify-center rounded-card bg-surface/70">
						<Spinner class="h-5 w-5" />
					</div>
				</Match>
				<Match when={kind() === 'match' || kind() === 'chosen'}>
					<span class="absolute -top-1.5 -right-1.5 flex h-5 w-5 items-center justify-center rounded-full bg-good text-white">
						<Check class="h-3.5 w-3.5" />
					</span>
				</Match>
				<Match when={kind() === 'guess' || kind() === 'none'}>
					<span class="absolute -top-1.5 -right-1.5 flex h-5 w-5 items-center justify-center rounded-full bg-raised text-ink">
						<CircleQuestionMark class="h-4 w-4" />
					</span>
				</Match>
				<Match when={true}>
					<span class="absolute -top-1.5 -right-1.5 flex h-5 w-5 items-center justify-center rounded-full bg-bad text-white">
						<X class="h-3.5 w-3.5" />
					</span>
				</Match>
			</Switch>
		</li>
	);
}

/**
 * A scan in the list: its cut-out, then the printing it stands for (art, name, set and number, foil) or its
 * state in words. A scan with a result opens its review; one without has only what it can do.
 */
function Row(props: {
	scan: Scan;
	busy: boolean;
	onOpen: () => void;
	onRetry: () => void;
	onDiscard: () => void;
}) {
	const library = useContext(LibraryContext);
	const kind = () => kindOf(props.scan);
	const printing = () => printingOf(props.scan);
	const owned = () => {
		const p = printing();
		return p ? findOwned(library.cards(), p.scryfall_id, props.scan.foil) : null;
	};
	return (
		<li class="flex items-center gap-3 px-4 py-2.5">
			<Cutout scan={props.scan} class="w-12" />
			<Show
				when={props.scan.stage === 'identified'}
				fallback={
					<>
						<div class="min-w-0 flex-1">
							<p class={['flex items-center gap-2 text-[15px]', { 'text-bad': kind() !== 'identifying' }]}>
								<Show when={kind() === 'identifying'}>
									<Spinner class="h-4 w-4" />
								</Show>
								{stateWords(props.scan)}
							</p>
							<Show when={stateDetail(props.scan)}>
								{(detail) => <p class="mt-0.5 text-[13px] text-muted">{detail()}</p>}
							</Show>
						</div>
						<Show when={kind() === 'failed'}>
							<Button size="sm" onClick={props.onRetry} disabled={props.busy}>
								Try again
							</Button>
						</Show>
						<Button size="sm" variant="danger" onClick={props.onDiscard} disabled={props.busy}>
							Discard
						</Button>
					</>
				}
			>
				<button
					type="button"
					onClick={props.onOpen}
					disabled={props.busy || props.scan.adding}
					class="flex min-w-0 flex-1 items-center gap-3 text-left disabled:opacity-45"
				>
					<Show when={printing()} fallback={<div class="card-slot w-12 shrink-0" />}>
						{(p) => <CardImage src={scryfallImageUrl(p().scryfall_id, 'small')} class="w-12 shrink-0" />}
					</Show>
					<div class="min-w-0 flex-1">
						<Show
							when={printing()}
							fallback={<p class="text-[15px] font-medium">{stateWords(props.scan)}</p>}
						>
							{(p) => (
								<>
									<p class="truncate text-[15px] font-medium">{p().name}</p>
									<p class="flex items-center gap-2 text-[13px] text-muted">
										{p().set_code.toUpperCase()} {p().collector_number}
										<Show when={props.scan.foil}>
											<Badge variant="foil">Foil</Badge>
										</Show>
									</p>
									<Show when={stateWords(props.scan)}>
										{(words) => <p class="text-[13px] text-muted">{words()}</p>}
									</Show>
									<Show when={owned()}>
										{(o) => (
											<p class="text-[13px] text-accent">
												You already have this card{props.scan.foil ? ' in foil' : ''} ×{o().count}
											</p>
										)}
									</Show>
									<Show when={props.scan.adding}>
										<p class="flex items-center gap-2 text-[13px] text-muted">
											<Spinner class="h-3.5 w-3.5" />
											Adding
										</p>
									</Show>
								</>
							)}
						</Show>
					</div>
					<ChevronRight class="h-4 w-4 shrink-0 text-muted" />
				</button>
			</Show>
		</li>
	);
}
