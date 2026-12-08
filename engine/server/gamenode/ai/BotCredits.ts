import type { Card } from '../../game/core/card/Card';
import { EventName, ZoneName } from '../../game/core/Constants';
import type { Player } from '../../game/core/Player';

/** What a triggered ability waits for when it works only as its card comes into play. */
const entryEvents = new Set<string>([EventName.OnCardPlayed, EventName.OnLeaderDeployed]);

/** An ability that defeats or takes a Credit token of the player it is pointed at (an enemy's, or anybody's). */
const takesCreditTokens = /\b(defeat|take control of)\b[^.]*\bcredit tokens?\b/i;

/** An ability that spends its own player's Credit tokens for an effect (Lando Calrissian, Cad Bane, Hunter for Hire). */
const spendsFriendlyCreditTokens = /\bfriendly credit tokens?\b/i;

/** The worth of a Credit token to the evaluator: it carries over to later rounds, which a ready resource does not. */
export const creditTokenWorth = 0.8;

/** A Credit token an opponent's card in play can defeat or take is worth less than a ready resource: spend it first. */
export const threatenedCreditTokenWorth = 0.15;

/** A Credit token that one of the player's own cards needs to work is worth keeping on top of its own worth. */
export const reservedCreditTokenBonus = 1;

/** The title of the menu that asks whether to pay with Credit tokens, and of the one that asks how many. */
const payWithCreditsMenu = /^Use Credit tokens to pay for /;
const creditAmountPrompt = 'Select amount of Credit tokens';
const payWithoutCreditsButton = 'Pay costs without Credit tokens';

interface IAbilityLike {
    title?: unknown;
    getTitle?: () => unknown;
    when?: Record<string, unknown>;
}

function creditCount(player: Player): number {
    try {
        return (player as unknown as { creditTokenCount?: number }).creditTokenCount ?? 0;
    } catch {
        return 0;
    }
}

function opponentsOf(player: Player): Player[] {
    try {
        return (player.opponents as Player[]).filter((opponent) => !opponent.eliminated);
    } catch {
        return [];
    }
}

/** A player's leaders and the units they control. */
function cardsInPlayOf(player: Player): Card[] {
    try {
        const leaders = player.getAllDeckLeaders() as unknown as Card[];
        const units = (player.getArenaUnits() as unknown as Card[]).filter((unit) => !leaders.includes(unit));
        return [...leaders, ...units];
    } catch {
        return [];
    }
}

function abilitiesOf(card: Card): IAbilityLike[] {
    const abilities: IAbilityLike[] = [];
    const take = (read: () => unknown) => {
        try {
            const result = read();
            if (Array.isArray(result)) {
                abilities.push(...(result as IAbilityLike[]));
            } else if (result) {
                abilities.push(result as IAbilityLike);
            }
        } catch {
            // a card without abilities of that kind
        }
    };
    const anyCard = card as unknown as Record<string, (() => unknown) | undefined>;
    take(() => anyCard.getActionAbilities?.call(card));
    take(() => anyCard.getTriggeredAbilities?.call(card));
    take(() => anyCard.getConstantAbilities?.call(card));
    take(() => anyCard.getEventAbility?.call(card));
    return abilities;
}

/** Whether `card` is a unit in an arena (a leader on its base side is not). */
function isOnTable(card: Card): boolean {
    try {
        return card.zoneName === ZoneName.GroundArena || card.zoneName === ZoneName.SpaceArena;
    } catch {
        return false;
    }
}

/** The text of a leader's unit side. */
function deployBoxOf(card: Card): string {
    try {
        return String((card as unknown as { deployBox?: string }).deployBox ?? '');
    } catch {
        return '';
    }
}

function titleOf(ability: IAbilityLike): string {
    try {
        return String(ability.getTitle?.() ?? ability.title ?? '');
    } catch {
        return String(ability.title ?? '');
    }
}

/** A triggered ability that works only when its card is played or deployed, which a card already in play is past. */
function onlyOnEntry(ability: IAbilityLike): boolean {
    const events = Object.keys(ability.when ?? {});
    return events.length > 0 && events.every((event) => entryEvents.has(event));
}

/**
 * Whether an opponent of `player` has a card in play with an ability that can defeat or take a Credit token of
 * `player`'s again: an On Attack ability or an action ability, not one that only works when the card is played.
 * Only what is on the table is looked at: the AI player does not know the cards in an opponent's hand.
 */
function areThreatened(player: Player): boolean {
    if (creditCount(player) === 0) {
        return false;
    }
    for (const opponent of opponentsOf(player)) {
        for (const card of cardsInPlayOf(opponent)) {
            for (const ability of abilitiesOf(card)) {
                const title = titleOf(ability);
                if (takesCreditTokens.test(title) && !spendsFriendlyCreditTokens.test(title) && !onlyOnEntry(ability)) {
                    return true;
                }
            }
        }
    }
    return false;
}

/**
 * How many Credit tokens `player`'s own cards want kept for their effects: their leaders, units in play and (when
 * `seesHand`) hand.
 */
function reserveOf(player: Player, seesHand = true): number {
    const inPlay = cardsInPlayOf(player);
    const cards = [...inPlay, ...(seesHand ? player.handZone.cards as Card[] : [])];
    for (const card of cards) {
        // a card in play is past what it does when it is played or deployed; a leader not yet deployed is not
        const isInPlay = inPlay.includes(card) && isOnTable(card);
        const titles = abilitiesOf(card)
            .filter((ability) => !isInPlay || !onlyOnEntry(ability))
            .map(titleOf);
        if (!isInPlay) {
            titles.push(deployBoxOf(card));
        }
        if (titles.some((title) => spendsFriendlyCreditTokens.test(title))) {
            return 1;
        }
    }
    return 0;
}

/**
 * How an AI player pays with Credit tokens. Ready resources come first: they ready again next round and a Credit token
 * does not come back. The exceptions:
 * - an opponent has a card in play that can defeat or take Credit tokens again (Lieutenant Gorn, Arvel Skeen attack
 *   with it): then the Credit tokens are spent first, before they are lost;
 * - one of the player's own cards spends Credit tokens for its effect (Lando Calrissian's leader unit side, Cad Bane,
 *   Hunter for Hire): then one is kept for it.
 *
 * Whether to play a card that can only be paid for with Credit tokens at all is left to the search, which scores
 * the Credit tokens a line spends with `worthOfCredits`.
 */
export const BotCredits = {
    payWithoutCreditsButton,
    areThreatened,
    reserveOf,

    /** Whether `menuTitle` is the menu that asks whether to pay with Credit tokens. */
    isPayWithCreditsMenu(menuTitle: unknown): boolean {
        return payWithCreditsMenu.test(String(menuTitle ?? ''));
    },

    isCreditAmountPrompt(promptTitle: unknown): boolean {
        return String(promptTitle ?? '') === creditAmountPrompt;
    },

    /** How many Credit tokens to pay with, given the fewest the cost can be paid with and the most that can be used. */
    amountToPay(player: Player, min: number, max: number): number {
        if (!areThreatened(player)) {
            return min;
        }
        return Math.max(min, Math.min(max, creditCount(player) - reserveOf(player)));
    },

    /** Whether to pay with Credit tokens when the cost could be paid without them. */
    wantsToPayWithCredits(player: Player): boolean {
        return areThreatened(player) && creditCount(player) > reserveOf(player);
    },

    /** What `player`'s Credit tokens are worth to the evaluator; `seesHand` when it may look at their hand. */
    worthOfCredits(player: Player, seesHand = true): number {
        const credits = creditCount(player);
        if (credits === 0) {
            return 0;
        }
        const reserved = Math.min(credits, reserveOf(player, seesHand));
        const perCredit = areThreatened(player) ? threatenedCreditTokenWorth : creditTokenWorth;
        return reserved * (creditTokenWorth + reservedCreditTokenBonus) + (credits - reserved) * perCredit;
    },
};
