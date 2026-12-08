import { ICardImageRef } from './CardNamePreview';
import { IConsistencyReport, ISimulationDeckCard, ISimulationDeckChange, ISimulationRunSummary, IWinCount } from './simulatorTypes';

/** The most copies of one card the page lets a changed deck hold. Whether the deck is legal is for the game server to say. */
export const mostCopies = 12;

/**
 * A deck being changed: the cards it had, the cards added to it since, and how many copies of each it has now (by
 * set code; a card with no entry keeps the copies it had).
 */
export interface IDeckEdit {
    original: ISimulationDeckCard[];
    added: ISimulationDeckCard[];
    counts: Record<string, number>;
}

export const newDeckEdit = (original: ISimulationDeckCard[]): IDeckEdit => ({ original, added: [], counts: {} });

/** Every card of the deck being changed with the copies it has now, the deck's own cards first; a card at 0 stays listed. */
export function editedCards(edit: IDeckEdit): ISimulationDeckCard[] {
    return [...edit.original, ...edit.added].map((card) => ({ ...card, count: edit.counts[card.id] ?? card.count }));
}

export const deckSize = (cards: ISimulationDeckCard[]) => cards.reduce((sum, card) => sum + card.count, 0);

/** `edit` with `copies` of the card `id` (kept between 0 and {@link mostCopies}). */
export function withCopies(edit: IDeckEdit, id: string, copies: number): IDeckEdit {
    return { ...edit, counts: { ...edit.counts, [id]: Math.max(0, Math.min(mostCopies, Math.round(copies))) } };
}

/** `edit` with one more copy of `card`, which the deck may not hold yet. Another printing of a card it holds counts as that card. */
export function withCardAdded(edit: IDeckEdit, card: ISimulationDeckCard): IDeckEdit {
    const held = [...edit.original, ...edit.added].find((candidate) => candidate.id === card.id || candidate.title === card.title);
    if (held) {
        return withCopies(edit, held.id, (edit.counts[held.id] ?? held.count) + 1);
    }
    return withCopies({ ...edit, added: [...edit.added, { ...card, count: 0 }] }, card.id, 1);
}

/** What the edit changes, by card name: the cards with fewer copies first, as the game server lists them. */
export function deckChangesOf(edit: IDeckEdit): ISimulationDeckChange[] {
    const before = new Map<string, number>();
    const after = new Map<string, number>();
    for (const card of edit.original) {
        before.set(card.title, (before.get(card.title) ?? 0) + card.count);
    }
    for (const card of editedCards(edit)) {
        after.set(card.title, (after.get(card.title) ?? 0) + card.count);
    }
    return [...new Set([...before.keys(), ...after.keys()])]
        .map((title) => ({ title, before: before.get(title) ?? 0, after: after.get(title) ?? 0 }))
        .filter((change) => change.before !== change.after)
        .sort((a, b) => (a.after - a.before) - (b.after - b.before) || a.title.localeCompare(b.title));
}

/** "-2 Card name" or "+1 Card name": how a change reads in a list. */
export const changeText = (change: ISimulationDeckChange) =>
    `${change.after > change.before ? '+' : '−'}${Math.abs(change.after - change.before)} ${change.title}`;

/** Where a deck card's picture is filed, from its set code ("SOR_095"). Null for a code of another shape. */
export function cardImageRefOf(card: ISimulationDeckCard): ICardImageRef | null {
    const match = /^([A-Za-z0-9]+)_(\d+)$/.exec(card.id);
    return match ? { setId: { set: match[1], number: Number(match[2]) }, types: [card.type || 'unit'] } : null;
}

/**
 * The run a changed copy of a deck is to be set beside: the run it was made from, or, for a matchup of a changed
 * gauntlet, the original gauntlet's matchup against the same opponent. Null when that run is not kept any more.
 */
export function originalRunOf(run: ISimulationRunSummary, all: ISimulationRunSummary[]): ISimulationRunSummary | null {
    const variant = run.variantOf;
    if (!variant) {
        return null;
    }
    if (variant.runId) {
        return all.find((other) => other.id === variant.runId) ?? null;
    }
    if (variant.gauntletId && run.gauntlet) {
        return all.find((other) => other.gauntlet?.id === variant.gauntletId && other.gauntlet?.index === run.gauntlet?.index) ?? null;
    }
    return null;
}

/** One consistency figure of a deck in two runs, as shares (0 to 1) of `games` rounds or games each. */
export interface IConsistencyComparison {
    label: string;
    hint: string;

    /** Whether a smaller figure is the better one (dead rounds), or a bigger one (resources spent). */
    lowerIsBetter: boolean;
    before: IWinCount;
    after: IWinCount;
}

const asCount = (share: number | null, of: number): IWinCount => ({ games: of, wins: share == null ? 0 : Math.round(share * of), winRate: of > 0 ? share : null });

/**
 * The consistency figures of one deck before and after a change, for the comparison: how often it had nothing to
 * play and played nothing in rounds 1 to 4, how many games had such a round, and the resources it spent. The counts
 * carry the share as their `winRate`, so that the change gets the same ± margin a win rate does. Empty when either
 * run was made before rounds were recorded.
 */
export function consistencyComparisons(
    before: IConsistencyReport | null | undefined,
    after: IConsistencyReport | null | undefined,
    gamesBefore: number,
    gamesAfter: number,
): IConsistencyComparison[] {
    if (!before || !after) {
        return [];
    }
    const deadShare = (report: IConsistencyReport, games: number) => (games > 0 ? report.gamesWithEarlyDeadRound.games / games : null);
    return [
        {
            label: 'Nothing to play, rounds 1 to 4',
            hint: 'Rounds in which it held no card it had the resources for, at its first action',
            lowerIsBetter: true,
            before: asCount(before.early.nothingPlayableShare, before.early.rounds),
            after: asCount(after.early.nothingPlayableShare, after.early.rounds),
        },
        {
            label: 'Games with a dead round in rounds 1 to 4',
            hint: 'Games in which at least one of rounds 1 to 4 had nothing to play',
            lowerIsBetter: true,
            before: asCount(deadShare(before, gamesBefore), gamesBefore),
            after: asCount(deadShare(after, gamesAfter), gamesAfter),
        },
        {
            label: 'No card played, rounds 1 to 4',
            hint: 'Rounds in which it played no card, whether or not it could have',
            lowerIsBetter: true,
            before: asCount(before.early.noCardPlayedShare, before.early.rounds),
            after: asCount(after.early.noCardPlayedShare, after.early.rounds),
        },
        {
            label: 'Resources spent, rounds 1 to 4',
            hint: 'Resources spent out of the resources it had',
            lowerIsBetter: false,
            before: asCount(before.early.spentShare, before.early.rounds),
            after: asCount(after.early.spentShare, after.early.rounds),
        },
        {
            label: 'Resources spent, all rounds',
            hint: 'Resources spent out of the resources it had',
            lowerIsBetter: false,
            before: asCount(before.all.spentShare, before.all.rounds),
            after: asCount(after.all.spentShare, after.all.rounds),
        },
    ];
}
