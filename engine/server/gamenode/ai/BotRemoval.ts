import type { Card } from '../../game/core/card/Card';

/**
 * The removal in a deck: the events that take a unit off the table before it can act (defeat it, return it to its
 * owner's hand, or deal it enough damage), and how likely an opponent is to be holding one that would do for a unit.
 *
 * An event is read by the title of its ability, which says what it does in the card's own words ("Defeat a non-leader
 * unit", "Deal 4 damage to a unit."). No card is named.
 */

/** One removal event: what it costs, and which units it can take off the table. */
export interface IRemovalCard {
    cost: number;

    /** The most HP a unit can have left and still be taken off by it (Infinity for one that defeats or returns any). */
    reach: number;

    /** Whether it can take a leader unit too (not one that says "non-leader"). */
    leadersToo: boolean;

    /** Whether it does it with damage, which a Shield stops. */
    byDamage: boolean;
}

/** What an opponent may be holding: the removal among the cards whose whereabouts are not known, and how many cards that is. */
export interface IRemovalProfile {
    cards: IRemovalCard[];
    poolSize: number;
}

// each takes the rest of its sentence too, where a limit is ("with 5 or less remaining HP")
const defeatsUnit = /\bdefeat (?:a|an|that|target)\b[^.]*\bunit\b[^.]*/i;
const returnsUnit = /\breturn (?:a|an|target)\b[^.]*\bunit\b[^.]*\bto (?:its|their) owner'?s hand\b/i;
const damagesUnit = /\bdeal (\d+) damage to (?:a|an|each|target)\b[^.]*\bunit\b[^.]*/i;
const remainingHpLimit = /\b(\d+) or less remaining hp\b/i;

/** What each card was read as, by card: a card's text does not change. */
const removalByCard = new Map<string, IRemovalCard | null>();

function numberFrom(read: () => unknown): number {
    try {
        const value = Number(read());
        return Number.isFinite(value) ? value : 0;
    } catch {
        return 0;
    }
}

function readRemoval(card: Card): IRemovalCard | null {
    if (!isEvent(card)) {
        return null;
    }
    const text = BotRemoval.eventTextOf(card);
    const sentence = defeatsUnit.exec(text)?.[0] ?? returnsUnit.exec(text)?.[0];
    const damage = sentence ? null : damagesUnit.exec(text);
    const words = sentence ?? damage?.[0];

    // one that helps a unit of one's own ("defeat a friendly unit" as a cost, "deal damage to a friendly unit") is not removal
    if (!words || (/\bfriendly\b/i).test(words)) {
        return null;
    }
    const limit = remainingHpLimit.exec(words);
    return {
        cost: numberFrom(() => (card as unknown as { cost: number }).cost),
        reach: damage ? Number(damage[1]) : (limit ? Number(limit[1]) : Infinity),
        leadersToo: !(/\bnon-leader\b/i).test(words),
        byDamage: damage != null,
    };
}

function isEvent(card: Card): boolean {
    try {
        return card.isEvent();
    } catch {
        return false;
    }
}

export const BotRemoval = {

    /** What an event says it does, as far as the title of its ability tells ('' for any other card, or one whose ability cannot be read). */
    eventTextOf(card: Card): string {
        try {
            const ability = (card as unknown as { getEventAbility?: () => { getTitle?: () => string } | null }).getEventAbility?.();
            return String(ability?.getTitle?.() ?? '');
        } catch {
            return '';
        }
    },

    /** The removal `card` is, if it is any. */
    removalOf(card: Card): IRemovalCard | null {
        const key = card.internalName;
        if (!removalByCard.has(key)) {
            removalByCard.set(key, readRemoval(card));
        }
        return removalByCard.get(key) ?? null;
    },

    /** The removal among `pool`, the cards an opponent may be holding. */
    profileOf(pool: Card[]): IRemovalProfile {
        const cards: IRemovalCard[] = [];
        for (const card of pool) {
            const removal = BotRemoval.removalOf(card);
            if (removal) {
                cards.push(removal);
            }
        }
        return { cards, poolSize: pool.length };
    },

    /**
     * How likely a hand of `handSize` cards dealt from the profile's pool is to hold removal that takes off a unit with
     * `hpLeft` HP, and can be paid for with `resources`.
     */
    chanceOfRemoval(profile: IRemovalProfile, hpLeft: number, isLeader: boolean, shielded: boolean, resources: number, handSize: number): number {
        if (handSize <= 0 || profile.poolSize <= 0) {
            return 0;
        }
        const fitting = profile.cards.filter((removal) => removal.cost <= resources &&
          (removal.leadersToo || !isLeader) &&
          removal.reach >= hpLeft &&
          !(removal.byDamage && shielded)).length;
        if (fitting === 0) {
            return 0;
        }
        const share = Math.min(1, fitting / profile.poolSize);
        return 1 - ((1 - share) ** Math.min(handSize, profile.poolSize));
    },
};
