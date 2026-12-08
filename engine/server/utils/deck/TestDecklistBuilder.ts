import type { CardPool, SwuGameFormat } from '../../game/core/Constants';
import { CardType } from '../../game/core/Constants';
import { Contract } from '../../game/core/utils/Contract';
import type { IDeckbuildingCandidates, IDeckValidationFailures, ISwuDbFormatCardEntry, ISwuDbFormatDecklist } from './DeckInterfaces';
import type { DeckValidator } from './DeckValidator';
import type { IFormatRules } from './SwuSetData';
import { formatRules } from './SwuSetData';

export interface ITestDecklistOptions {
    format: SwuGameFormat;
    cardPool: CardPool;

    /** Default `Test deck (<format>/<cardPool>)`. */
    name?: string;

    /** Default `Karabast local test`. */
    author?: string;

    /** Picks the leaders, base and cards at random instead of taking the first legal ones. Default false. */
    shuffle?: boolean;

    /**
     * Builds a deck someone would want to play: a random leader and base, cards of their aspects only (so nothing
     * costs extra), mostly units, on a cost curve that has plays from the first round. Default false.
     */
    playable?: boolean;
}

function shuffled<T>(items: readonly T[]): T[] {
    const result = [...items];
    for (let i = result.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        [result[i], result[j]] = [result[j], result[i]];
    }
    return result;
}

/** The share of a playable deck's different cards at each cost: [highest cost in the bracket, share]. */
const playableCostCurve: [number, number][] = [[1, 0.12], [2, 0.24], [3, 0.22], [4, 0.17], [5, 0.12], [Infinity, 0.13]];

/** The most of a playable deck that is events and upgrades rather than units. */
const playableNonUnitShare = 0.3;

/** Whether a card costs no aspect penalty for a deck with these aspect icons (a card can need the same icon twice). */
function isOnAspect(cardAspects: string[], deckAspects: string[]): boolean {
    const available = [...deckAspects];
    for (const aspect of cardAspects) {
        const index = available.indexOf(aspect);
        if (index === -1) {
            return false;
        }
        available.splice(index, 1);
    }
    return true;
}

/**
 * The different cards of a playable deck, `distinctCount` of them: implemented cards of the deck's aspects, mostly
 * units, spread over {@link playableCostCurve}. Null when the aspects do not have enough cards for that.
 */
function pickPlayableCards(deckValidator: DeckValidator, deckCards: readonly string[], deckAspects: string[], distinctCount: number): string[] | null {
    const pool = shuffled(deckCards)
        .map((setCode) => ({ setCode, card: deckValidator.describeCard(setCode) }))
        .filter(({ card }) => card?.implemented && isOnAspect(card.aspects, deckAspects));
    if (pool.length < distinctCount) {
        return null;
    }

    const chosen = new Set<string>();
    let nonUnitsLeft = Math.floor(distinctCount * playableNonUnitShare);
    const take = (setCode: string, isUnit: boolean) => {
        chosen.add(setCode);
        if (!isUnit) {
            nonUnitsLeft--;
        }
    };

    let lowerBound = -Infinity;
    for (const [maxCost, share] of playableCostCurve) {
        let quota = Math.round(distinctCount * share);
        for (const { setCode, card } of pool) {
            if (quota === 0 || chosen.size >= distinctCount) {
                break;
            }
            const isUnit = card.type === CardType.BasicUnit;
            if (card.cost > lowerBound && card.cost <= maxCost && (isUnit || nonUnitsLeft > 0)) {
                take(setCode, isUnit);
                quota--;
            }
        }
        lowerBound = maxCost;
    }

    // a bracket the aspects are short of is made up from the others, units first
    for (const unitsOnly of [true, false]) {
        for (const { setCode, card } of pool) {
            if (chosen.size >= distinctCount) {
                break;
            }
            const isUnit = card.type === CardType.BasicUnit;
            if (!chosen.has(setCode) && (isUnit || !unitsOnly)) {
                take(setCode, isUnit);
            }
        }
    }
    return chosen.size >= distinctCount ? [...chosen] : null;
}

/** {@link buildTestDecklist} with `playable`: tries random leaders and bases until one gives a legal deck of its own aspects. */
function buildPlayableDecklist(deckValidator: DeckValidator, options: ITestDecklistOptions): ISwuDbFormatDecklist | null {
    const { format, cardPool } = options;
    const rules = formatRules.get(format);
    const candidates = deckValidator.getDeckbuildingCandidates(format, cardPool);
    const implemented = (setCodes: readonly string[]) => setCodes.filter((setCode) => deckValidator.describeCard(setCode)?.implemented);
    const copiesPerCard = rules.maxCardCopies ?? copiesWithoutLimit;

    for (let attempt = 0; attempt < 40; attempt++) {
        const leaders = shuffled(implemented(candidates.leaders)).slice(0, rules.leaderCount);
        const base = shuffled(implemented(candidates.bases))[0];
        if (leaders.length < rules.leaderCount || !base) {
            return null;
        }

        const deckAspects = [...leaders, base].flatMap((setCode) => deckValidator.describeCard(setCode).aspects);
        const deckSize = deckValidator.getMinimumSideboardedDeckSize(base, format);
        const cards = pickPlayableCards(deckValidator, candidates.deckCards, deckAspects, Math.ceil(deckSize / copiesPerCard));
        if (!cards) {
            continue;
        }

        const deck: ISwuDbFormatCardEntry[] = [];
        let cardCount = 0;
        for (const setCode of cards) {
            const count = Math.min(copiesPerCard, deckSize - cardCount);
            if (count > 0) {
                deck.push({ id: setCode, count });
                cardCount += count;
            }
        }

        const decklist: ISwuDbFormatDecklist = {
            metadata: {
                name: options.name ?? `Sample deck (${format}/${cardPool})`,
                author: options.author ?? 'Karabast local test',
            },
            leader: { id: leaders[0], count: 1 },
            ...(leaders[1] ? { secondleader: { id: leaders[1], count: 1 } } : {}),
            base: { id: base, count: 1 },
            deck,
        };
        if (Object.keys(deckValidator.validateSwuDbDeck(decklist, { format, cardPool })).length === 0) {
            return decklist;
        }
    }
    return null;
}

/** Copies of each card in a format with no copy limit (Limited), which keeps the deck varied. */
const copiesWithoutLimit = 3;

/** Whether the candidates hold the leaders and the base a decklist in this format needs. */
function hasLeadersAndBase(candidates: IDeckbuildingCandidates, rules: IFormatRules): boolean {
    return candidates.leaders.length >= rules.leaderCount && candidates.bases.length > 0;
}

/**
 * Whether {@link buildTestDecklist} has the leaders and the base it needs for this format and card pool. A pool with no
 * set at all (Limited's next-set pool outside a preview) has none, and neither does a set in preview before its first
 * base is revealed.
 */
export function hasTestDecklistLeadersAndBase(deckValidator: DeckValidator, format: SwuGameFormat, cardPool: CardPool): boolean {
    const rules = formatRules.get(format);
    Contract.assertNotNullLike(rules, `No format rules found for format '${format}'`);

    try {
        return hasLeadersAndBase(deckValidator.getDeckbuildingCandidates(format, cardPool), rules);
    } catch {
        return false;
    }
}

/**
 * Builds a legal decklist for a format and card pool from the cards the server knows, for local testing: the
 * development-only `/api/test-deck` route and the server specs' deck fixtures. The cards come from
 * {@link DeckValidator.getDeckbuildingCandidates}, so the deck stays legal as sets rotate and uses cards whose
 * abilities are implemented first. The decklist is checked with the validator before it is returned.
 * @throws if no legal decklist can be built for that format and card pool
 */
export function buildTestDecklist(deckValidator: DeckValidator, options: ITestDecklistOptions): ISwuDbFormatDecklist {
    const { format, cardPool } = options;
    const rules = formatRules.get(format);
    Contract.assertNotNullLike(rules, `No format rules found for format '${format}'`);

    // a playable deck when one can be had; the plain legal one below is the fallback
    if (options.playable) {
        const playable = buildPlayableDecklist(deckValidator, options);
        if (playable) {
            return playable;
        }
    }

    const candidates = deckValidator.getDeckbuildingCandidates(format, cardPool);
    if (!hasLeadersAndBase(candidates, rules)) {
        throw new Error(`No legal leader or base for ${format}/${cardPool}`);
    }

    const leaders = options.shuffle ? shuffled(candidates.leaders) : candidates.leaders;
    const bases = options.shuffle ? shuffled(candidates.bases) : candidates.bases;
    const deckCards = options.shuffle ? shuffled(candidates.deckCards) : candidates.deckCards;

    const base = bases[0];
    const deckSize = deckValidator.getMinimumSideboardedDeckSize(base, format);
    const copiesPerCard = rules.maxCardCopies ?? copiesWithoutLimit;

    const deck: ISwuDbFormatCardEntry[] = [];
    let cardCount = 0;
    for (const setCode of deckCards) {
        if (cardCount >= deckSize) {
            break;
        }

        const count = Math.min(copiesPerCard, deckSize - cardCount);
        deck.push({ id: setCode, count });
        cardCount += count;
    }
    if (cardCount < deckSize) {
        throw new Error(`Only ${cardCount} legal cards for ${format}/${cardPool}, a deck needs ${deckSize}`);
    }

    // a second leader must be a different card and not mix Heroism with Villainy, so the first one that validates is used
    const secondLeaderChoices = rules.leaderCount === 2 ? leaders.slice(1) : [undefined];
    let failures: IDeckValidationFailures = {};
    for (const secondLeader of secondLeaderChoices) {
        const decklist: ISwuDbFormatDecklist = {
            metadata: {
                name: options.name ?? `Test deck (${format}/${cardPool})`,
                author: options.author ?? 'Karabast local test',
            },
            leader: { id: leaders[0], count: 1 },
            ...(secondLeader ? { secondleader: { id: secondLeader, count: 1 } } : {}),
            base: { id: base, count: 1 },
            deck: deck.map((entry) => ({ ...entry })),
        };

        failures = deckValidator.validateSwuDbDeck(decklist, { format, cardPool });
        if (Object.keys(failures).length === 0) {
            return decklist;
        }
    }

    throw new Error(`Could not build a legal test deck for ${format}/${cardPool}: ${JSON.stringify(failures)}`);
}
