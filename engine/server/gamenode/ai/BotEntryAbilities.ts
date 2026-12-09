import type { Card } from '../../game/core/card/Card';
import { CardType, KeywordName } from '../../game/core/Constants';

/**
 * What a card does only as it comes into play (its When Played abilities), and how much of the card that is.
 *
 * A unit pays for its text with its body: one with no text has about `2 x cost + 1.5` in power and HP together
 * (measured over the units in the card data, December 2026: 4.0 at cost 1, 5.2 at 2, 7.2 at 3, 9.5 at 4, 12.7 at 6).
 * What a unit's power and HP fall short of that is what its text is worth to those who made the card, and the share
 * of that text that works only when the card is played is lost when the card is played and that part does nothing.
 * A unit that is mostly body loses little that way and is worth playing for the body; a unit that is mostly text is
 * worth keeping until the text does something. No card is named: the numbers on the card say which kind it is.
 */

/** Power and HP together of a unit with no text, by cost. */
const plainStatsPerCost = 2;
const plainStatsAtCostZero = 1.5;

/** How much of the missing power and HP is counted: a card's text is often made for a situation, and is worth less in general. */
const textWorthPerMissingStat = 0.7;

/** The most that what a card does as it is played is counted for; a smaller worth than the least is left out. */
const mostEntryWorth = 4;
const leastEntryWorth = 0.25;

interface IAbilityLike {
    isWhenPlayed?: boolean;
    isWhenDefeated?: boolean;
    when?: Record<string, unknown>;
    isKeywordAbility?: () => boolean;
}

function numberFrom(read: () => unknown): number {
    try {
        const value = Number(read());
        return Number.isFinite(value) ? value : 0;
    } catch {
        return 0;
    }
}

function listFrom(read: () => unknown): IAbilityLike[] {
    try {
        const result = read();
        return Array.isArray(result) ? result as IAbilityLike[] : [];
    } catch {
        return [];
    }
}

/** An ability from a keyword (Ambush, Shielded): part of the body, as the evaluator counts keywords. */
function isFromKeyword(ability: IAbilityLike): boolean {
    try {
        return ability.isKeywordAbility?.() === true;
    } catch {
        return false;
    }
}

/**
 * How much of an ability works only as its card is played: all of it for "When Played", half for an ability that also
 * works at another time ("When Played/When Defeated"), none otherwise.
 */
function entryShareOf(ability: IAbilityLike): number {
    try {
        if (ability.isWhenPlayed !== true) {
            return 0;
        }
        return Object.keys(ability.when ?? {}).length > 1 ? 0.5 : 1;
    } catch {
        return 0;
    }
}

function isNonLeaderUnit(card: Card): boolean {
    try {
        return (card as unknown as { printedType?: CardType }).printedType === CardType.BasicUnit;
    } catch {
        return false;
    }
}

/** What the worth of each card's When Played abilities was worked out as, by card: a card's text does not change. */
const worthByCard = new Map<string, number>();

function keyOf(card: Card): string {
    try {
        return String((card as unknown as { internalName?: string }).internalName ?? '');
    } catch {
        return '';
    }
}

function workOutEntryWorth(card: Card): number {
    const anyCard = card as unknown as Record<string, (() => unknown) | undefined>;
    const triggered = listFrom(() => anyCard.getTriggeredAbilities?.call(card)).filter((ability) => !isFromKeyword(ability));
    const entryShare = triggered.reduce((sum, ability) => sum + entryShareOf(ability), 0);
    if (entryShare === 0) {
        return 0;
    }

    // everything else the text does, which is still there once the card is in play
    const others = listFrom(() => anyCard.getActionAbilities?.call(card)).filter((ability) => !isFromKeyword(ability)).length +
      listFrom(() => anyCard.getConstantAbilities?.call(card)).filter((ability) => !isFromKeyword(ability)).length +
      listFrom(() => (card as unknown as { keywords?: unknown[] }).keywords).length;
    const parts = triggered.length + others;

    const cost = numberFrom(() => (card as unknown as { printedCost?: number; cost: number }).printedCost ?? (card as unknown as { cost: number }).cost);
    const stats = numberFrom(() => (card as unknown as { printedPower: number }).printedPower) + numberFrom(() => (card as unknown as { printedHp: number }).printedHp);
    const missingStats = (plainStatsPerCost * cost) + plainStatsAtCostZero - stats;
    if (missingStats <= 0) {
        // nothing was paid for the text: it may even be a drawback
        return 0;
    }

    const worth = Math.min(mostEntryWorth, missingStats * textWorthPerMissingStat * (entryShare / parts));
    return worth < leastEntryWorth ? 0 : worth;
}

export const BotEntryAbilities = {

    /** Whether `ability` is one of its card's own When Played abilities (not a keyword's). */
    isEntryAbility(ability: unknown): boolean {
        const candidate = ability as IAbilityLike | null | undefined;
        return candidate != null && entryShareOf(candidate) > 0 && !isFromKeyword(candidate);
    },

    /**
     * Whether playing `card` changes nothing on the table this action: a non-leader unit (which comes in exhausted)
     * with no When Played ability, no Sentinel to protect the others, no Ambush, and no other text of its own that
     * could act on the units already there (only When Defeated). Read from the card in hand.
     */
    arrivesQuietly(card: Card): boolean {
        if (!isNonLeaderUnit(card)) {
            return false;
        }
        try {
            if (card.hasSomeKeyword([KeywordName.Sentinel, KeywordName.Ambush])) {
                return false;
            }
        } catch {
            return false;
        }
        const anyCard = card as unknown as Record<string, (() => unknown) | undefined>;
        const ownText = (ability: IAbilityLike) => !isFromKeyword(ability);
        const triggered = listFrom(() => anyCard.getTriggeredAbilities?.call(card)).filter(ownText);
        const constant = listFrom(() => anyCard.getConstantAbilities?.call(card)).filter(ownText);
        return constant.length === 0 && triggered.every((ability) => ability.isWhenDefeated === true && entryShareOf(ability) === 0);
    },

    /**
     * What a unit's When Played abilities are worth, in the evaluator's points: what is thrown away when the unit is
     * played and none of them does anything. 0 for a card with no such ability, and for anything but a non-leader
     * unit. Asked of a card in play (when it has just been played), where its abilities can be read.
     */
    entryWorth(card: Card): number {
        if (!isNonLeaderUnit(card)) {
            return 0;
        }
        const key = keyOf(card);
        let worth = key ? worthByCard.get(key) : undefined;
        if (worth == null) {
            worth = workOutEntryWorth(card);
            if (key) {
                worthByCard.set(key, worth);
            }
        }
        return worth;
    },
};
