import type { CardDataGetter } from '../../utils/cardData/CardDataGetter';
import type { ICardDataJson } from '../../utils/cardData/CardDataInterfaces';
import type { ISwuDbFormatCardEntry, ISwuDbFormatDecklist } from '../../utils/deck/DeckInterfaces';
import { SimulationRequestError } from './SimulationManager';
import type { ISimulationDeckChange } from './SimulationTypes';

/** One card of a deck (or one a deck could take in), as the page that changes a deck shows it. */
export interface ISimulationDeckCard {

    /** Its set code, as a deck list names it ("SOR_095"). */
    id: string;

    /** "Title, Subtitle", as the report names cards. */
    title: string;
    count: number;
    cost: number | null;
    type: string;
    aspects: string[];
}

/** The most cards a search answers with, and the most different cards a changed deck may list. */
const mostSearchResults = 30;
const mostDeckEntries = 200;
const mostCopiesAsked = 50;

const typesNotInDecks = new Set(['leader', 'base', 'token']);

function titleOf(card: ICardDataJson): string {
    return card.subtitle ? `${card.title}, ${card.subtitle}` : card.title;
}

function setCodeOf(card: ICardDataJson): string {
    return `${card.setId.set}_${String(card.setId.number).padStart(3, '0')}`;
}

function describe(card: ICardDataJson, id: string, count: number): ISimulationDeckCard {
    return { id, title: titleOf(card), count, cost: card.cost ?? null, type: card.types?.[0] ?? '', aspects: card.aspects ?? [] };
}

function byCostThenTitle(a: ISimulationDeckCard, b: ISimulationDeckCard): number {
    return (a.cost ?? 0) - (b.cost ?? 0) || a.title.localeCompare(b.title);
}

/** The cards of a deck list's main deck with their names, cheapest first. A card the data does not know keeps its code as its name. */
export async function describeDeckCardsAsync(entries: ISwuDbFormatCardEntry[] | undefined, cardDataGetter: CardDataGetter): Promise<ISimulationDeckCard[]> {
    const cards: ISimulationDeckCard[] = [];
    for (const entry of entries ?? []) {
        try {
            cards.push(describe(await cardDataGetter.getCardBySetCodeAsync(entry.id), entry.id, entry.count));
        } catch {
            cards.push({ id: entry.id, title: entry.id, count: entry.count, cost: null, type: '', aspects: [] });
        }
    }
    return cards.sort(byCostThenTitle);
}

/** Every card a deck can hold, once per card: read from the card data on first use. */
const deckCardsByGetter = new WeakMap<CardDataGetter, Promise<ISimulationDeckCard[]>>();

async function loadDeckCardsAsync(cardDataGetter: CardDataGetter): Promise<ISimulationDeckCard[]> {
    const cards: ISimulationDeckCard[] = [];
    for (const entry of cardDataGetter.cardMap.values()) {
        const card = await cardDataGetter.getCardAsync(entry.id);
        if (card?.setId && !card.types?.some((type) => typesNotInDecks.has(type))) {
            cards.push(describe(card, setCodeOf(card), 0));
        }
    }
    return cards.sort(byCostThenTitle);
}

/**
 * The cards whose name holds every word of `query`, best match first (a name that starts with the query, then
 * cheapest first). Leaders, bases and tokens are left out: a deck's leader and base are not changed here. With
 * `allowed` (set codes), only those cards are answered: the ones a deck of the format may hold.
 */
export async function searchDeckCardsAsync(query: string, cardDataGetter: CardDataGetter, allowed?: ReadonlySet<string>): Promise<ISimulationDeckCard[]> {
    const words = query.toLowerCase().split(/\s+/)
        .filter((word) => word.length > 0);
    if (words.length === 0 || query.trim().length < 2) {
        return [];
    }

    let all = deckCardsByGetter.get(cardDataGetter);
    if (!all) {
        all = loadDeckCardsAsync(cardDataGetter);
        deckCardsByGetter.set(cardDataGetter, all);
        all.catch(() => deckCardsByGetter.delete(cardDataGetter));
    }
    const wanted = query.trim().toLowerCase();
    const startsWith = (card: ISimulationDeckCard) => (card.title.toLowerCase().startsWith(wanted) ? 0 : 1);
    return (await all)
        .filter((card) => (!allowed || allowed.has(card.id)) && words.every((word) => card.title.toLowerCase().includes(word)))
        .sort((a, b) => startsWith(a) - startsWith(b) || byCostThenTitle(a, b))
        .slice(0, mostSearchResults);
}

/**
 * A copy of `decklist` whose main deck is `cards` instead (set codes and counts; a count of 0 leaves the card out),
 * with what changed, by card name. The leader, base and sideboard stay as they are. Whether the result is a legal
 * deck is for the deck validator to say; this only refuses what is not a list of known cards.
 */
export async function changedDecklistAsync(
    decklist: ISwuDbFormatDecklist,
    cards: unknown,
    cardDataGetter: CardDataGetter,
): Promise<{ decklist: ISwuDbFormatDecklist; changes: ISimulationDeckChange[] }> {
    if (!Array.isArray(cards) || cards.length === 0 || cards.length > mostDeckEntries) {
        throw new SimulationRequestError(400, 'The changed deck must list its cards');
    }

    const counts = new Map<string, number>();
    for (const card of cards as { id?: unknown; count?: unknown }[]) {
        const count = Number(card?.count);
        if (typeof card?.id !== 'string' || !Number.isInteger(count) || count < 0 || count > mostCopiesAsked) {
            throw new SimulationRequestError(400, 'Each card of the changed deck needs its set code and a number of copies');
        }
        if (!cardDataGetter.setCodeMap.has(card.id)) {
            throw new SimulationRequestError(400, `There is no card '${card.id}'`);
        }
        counts.set(card.id, (counts.get(card.id) ?? 0) + count);
    }
    const deck = [...counts.entries()].filter(([, count]) => count > 0).map(([id, count]) => ({ id, count }));
    if (deck.length === 0) {
        throw new SimulationRequestError(400, 'The changed deck has no cards');
    }

    // by name, so that another printing of the same card is not a change
    const totals = async (entries: ISwuDbFormatCardEntry[]) => {
        const byTitle = new Map<string, number>();
        for (const card of await describeDeckCardsAsync(entries, cardDataGetter)) {
            byTitle.set(card.title, (byTitle.get(card.title) ?? 0) + card.count);
        }
        return byTitle;
    };
    const [before, after] = [await totals(decklist.deck ?? []), await totals(deck)];
    const changes: ISimulationDeckChange[] = [...new Set([...before.keys(), ...after.keys()])]
        .map((title) => ({ title, before: before.get(title) ?? 0, after: after.get(title) ?? 0 }))
        .filter((change) => change.before !== change.after)
        .sort((a, b) => (a.after - a.before) - (b.after - b.before) || a.title.localeCompare(b.title));
    if (changes.length === 0) {
        throw new SimulationRequestError(400, 'The deck has not been changed');
    }

    return { decklist: { ...decklist, deck }, changes };
}
