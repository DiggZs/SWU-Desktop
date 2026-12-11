import type { Player } from '../../game/core/Player';
import type { Card } from '../../game/core/card/Card';
import { EffectName } from '../../game/core/Constants';
import { EnumHelpers } from '../../game/core/utils/EnumHelpers';

/** A unit whose On Attack ability makes the next card its player plays cost less: how much less, and which cards. */
export interface IAttackDiscount {
    amount: number;

    /** The kind of card it is for, in the words of the ability: 'unit', 'card', 'event', 'upgrade'. */
    kind: string;
}

interface IAbilityLike {
    title?: string;
    getTitle?: () => string;
    isOnAttackAbility?: boolean;
    properties?: { targetResolver?: { cardCondition?: (card: Card, context?: unknown) => boolean; cardTypeFilter?: unknown } };
}

/** "... costs 1 resource less", as the titles of abilities put it (a resource icon outside the tests). */
const amountLess = '(?:\\{resource:)?(\\d+)\\}?(?: resources?)? less\\b';

/** "The next unit you play this phase costs 1 resource less" (GNK Power Droid). */
const nextPlayCostsLess = new RegExp(`\\bnext (unit|card|event|upgrade)\\b[^.]*?\\bcosts? ${amountLess}`, 'i');

/** "Play a Capital Ship unit from your hand. It costs 1 resource less" (Admiral Piett's leader side). */
const playsFromHandForLess = new RegExp(`\\bplay an? [^.]*\\bfrom your hand\\b[^.]*\\.\\s*It costs ${amountLess}`, 'i');

/** "Each Capital Ship unit you play costs 2 resources less" (Admiral Piett's unit side). */
const eachPlayCostsLess = new RegExp(`\\b(?:each|every)\\b[^.]*\\byou play costs? ${amountLess}`, 'i');

/** No discount is counted for more than this: past it a card is as good as free, and the rest changes nothing. */
const mostDiscountCounted = 3;

/** What each resource a unit's attack saves its player is worth, over the attacks it is likely still to make. */
const worthPerResourceSaved = 1.5;

/** What each unit's On Attack ability was found to save, so that every position judged does not read it again. */
const attackDiscounts = new WeakMap<Card, IAttackDiscount | null>();

function titleOf(ability: IAbilityLike): string {
    try {
        return String(ability.getTitle?.() ?? ability.title ?? '');
    } catch {
        return String(ability.title ?? '');
    }
}

/** Every constant ability a card has, in play or not: a leader carries those of its unit side before it deploys. */
function constantAbilitiesOf(card: Card): IAbilityLike[] {
    const held = (card as unknown as { constantAbilities?: unknown }).constantAbilities;
    return Array.isArray(held) ? held as IAbilityLike[] : [];
}

function abilitiesOf(card: Card, getter: 'getActionAbilities' | 'getTriggeredAbilities'): IAbilityLike[] {
    try {
        const got = (card as unknown as Record<string, (() => unknown) | undefined>)[getter]?.call(card);
        return Array.isArray(got) ? got as IAbilityLike[] : [];
    } catch {
        return [];
    }
}

/** The discount `unit`'s attacks give its player on what they play next that phase, if its On Attack ability does that. */
function onAttackDiscount(unit: Card): IAttackDiscount | null {
    if (!attackDiscounts.has(unit)) {
        attackDiscounts.set(unit, readOnAttackDiscount(unit));
    }
    return attackDiscounts.get(unit) ?? null;
}

function readOnAttackDiscount(unit: Card): IAttackDiscount | null {
    for (const ability of abilitiesOf(unit, 'getTriggeredAbilities')) {
        if (ability.isOnAttackAbility !== true) {
            continue;
        }
        const found = nextPlayCostsLess.exec(titleOf(ability));
        if (found) {
            return { amount: Number(found[2]), kind: found[1].toLowerCase() };
        }
    }
    return null;
}

function isOfKind(card: Card, kind: string): boolean {
    try {
        return kind === 'card' || (kind === 'unit' && card.isUnit()) || (kind === 'event' && card.isEvent()) || (kind === 'upgrade' && card.isUpgrade());
    } catch {
        return false;
    }
}

/**
 * What a unit in play is worth to its player beyond its power and HP because its attacks save them resources: a
 * unit that does is the start of everything they play ahead of their resources, and worth removing before it attacks.
 */
function engineWorth(unit: Card): number {
    const discount = onAttackDiscount(unit);
    return discount ? worthPerResourceSaved * Math.min(mostDiscountCounted, discount.amount) : 0;
}

/**
 * How many resources less `player`'s leader plays `card` for from their hand while it has not deployed: what its
 * action takes off, or what its unit side takes off the same cards ("each ... you play costs 2 less") if the card
 * could not be paid for before the leader deploys anyway.
 */
function leaderActionDiscount(player: Player, card: Card): number {
    let most = 0;
    try {
        const printed = Number((card as unknown as { cost: number }).cost);
        for (const leader of player.getAllDeckLeaders() as unknown as (Card & { deployed?: boolean; cost?: number })[]) {
            const withAction = leader.deployed === true ? 0 : actionDiscount(leader, card);
            if (withAction > 0) {
                most = Math.max(most, withAction, onceDeployedDiscount(leader, printed));
            }
        }
    } catch {
        return most;
    }
    return most;
}

/** How many resources less the action of `leader` plays `card` for from its player's hand, if it has such an action and `card` is one it plays. */
function actionDiscount(leader: Card, card: Card): number {
    let most = 0;
    for (const ability of abilitiesOf(leader, 'getActionAbilities')) {
        const found = playsFromHandForLess.exec(titleOf(ability));
        const resolver = ability.properties?.targetResolver;
        if (!found || !resolver) {
            continue;
        }
        const filter = resolver.cardTypeFilter == null ? null : [resolver.cardTypeFilter].flat();
        const typeFits = filter == null || EnumHelpers.cardTypeMatches(card.type, filter as never);
        if (typeFits && (resolver.cardCondition == null || resolver.cardCondition(card) === true)) {
            most = Math.max(most, Number(found[1]));
        }
    }
    return most;
}

/**
 * The most that the action of one of `player`'s leaders would take off a card in their hand ("play a ... from your
 * hand. It costs 1 less"): 0 with no such card in hand, null if no leader of theirs has such an action left.
 */
function leaderActionSaving(player: Player): number | null {
    let saving: number | null = null;
    try {
        for (const leader of player.getAllDeckLeaders() as unknown as (Card & { deployed?: boolean })[]) {
            if (leader.deployed === true || !abilitiesOf(leader, 'getActionAbilities').some((ability) => playsFromHandForLess.test(titleOf(ability)))) {
                continue;
            }
            saving = Math.max(saving ?? 0, ...(player.handZone.cards as Card[]).map((card) => actionDiscount(leader, card)));
        }
    } catch {
        return saving;
    }
    return saving;
}

/** What `leader`'s unit side takes off a card of printed cost `printed` that its action plays for less, if that card has to wait for the leader to deploy anyway. */
function onceDeployedDiscount(leader: Card & { cost?: number }, printed: number): number {
    let most = 0;
    for (const ability of constantAbilitiesOf(leader)) {
        const found = eachPlayCostsLess.exec(titleOf(ability));
        const amount = found ? Number(found[1]) : 0;
        if (amount > most && Number.isFinite(printed) && typeof leader.cost === 'number' && printed - amount >= leader.cost) {
            most = amount;
        }
    }
    return most;
}

/**
 * How many resources less than its printed cost `card` in `player`'s hand is likely to cost them: what the rules in
 * force take off now (a deployed leader, a unit in play: the game says), what their leader's action takes off, and
 * what the attacks of their units in play take off the next card of its kind.
 */
function plannedDiscount(player: Player, card: Card): number {
    let discount = leaderActionDiscount(player, card);
    try {
        const printed = Number((card as unknown as { cost: number }).cost);
        const actions = (card as unknown as { getPlayCardActions: () => { getAdjustedCost: (context: unknown) => number; createContext: (player: Player) => unknown }[] }).getPlayCardActions();
        if (actions.length > 0 && Number.isFinite(printed)) {
            const now = Math.min(...actions.map((action) => action.getAdjustedCost(action.createContext(player))));
            discount = Math.max(discount, printed - now);
        }
    } catch {
        // a card the game cannot price is planned for at its printed cost
    }
    try {
        for (const unit of player.getArenaUnits() as unknown as Card[]) {
            const onAttack = onAttackDiscount(unit);
            if (onAttack && isOfKind(card, onAttack.kind)) {
                discount += onAttack.amount;
            }
        }
    } catch {
        return Math.max(0, discount);
    }
    return Math.max(0, discount);
}

/**
 * The resources that discounts set up for this phase still save `player` (the attack of a GNK Power Droid, The
 * Invisible Hand: "the next card you play this phase costs 9 less"): as good as resources ready to spend.
 */
function pendingDiscount(player: Player): number {
    let total = 0;
    try {
        const effects = player.game.ongoingEffectEngine.effects as unknown as {
            type: EffectName;
            ongoingEffect?: { isLastingEffect?: boolean };
            targets: unknown[];
            impl: { valueWrapper?: { targetStates?: ReadonlyMap<string, unknown> } };
        }[];
        for (const effect of effects) {
            if (effect.type !== EffectName.CostAdjuster || effect.ongoingEffect?.isLastingEffect !== true || !effect.targets.includes(player)) {
                continue;
            }
            const adjuster = effect.impl.valueWrapper?.targetStates?.get(player.uuid) as
              { costAdjustType?: string; amount?: unknown; isExpired?: () => boolean } | undefined;
            if (adjuster?.costAdjustType === 'decrease' && typeof adjuster.amount === 'number' && adjuster.isExpired?.() !== true) {
                total += adjuster.amount;
            }
        }
    } catch {
        return total;
    }
    return total;
}

/** {@link pendingDiscount}, as far as it is counted (see {@link mostDiscountCounted}). */
function pendingDiscountCounted(player: Player): number {
    return Math.min(mostDiscountCounted, pendingDiscount(player));
}

/**
 * What a deck does to the cost of its own cards, read from the cards themselves: a leader whose action plays some
 * cards for less, a unit whose attack makes the next card cost less, a discount that is waiting to be used this phase.
 * No card is named: the titles of the abilities and the rules of the game say which cards do it and for which.
 */
export const BotDiscounts = {
    onAttackDiscount,
    engineWorth,
    leaderActionDiscount,
    leaderActionSaving,
    plannedDiscount,
    pendingDiscount,
    pendingDiscountCounted,
};
