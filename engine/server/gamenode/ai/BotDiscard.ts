import type { Game } from '../../game/core/Game';
import type { Player } from '../../game/core/Player';
import type { Card } from '../../game/core/card/Card';
import { PhaseName, RelativePlayer, ZoneName } from '../../game/core/Constants';
import { DiscardSpecificCardSystem } from '../../game/gameSystems/DiscardSpecificCardSystem';

/** The words of an ability that lets a card be played from the discard pile ("... play this unit from your discard pile"). */
const playFromDiscardTitle = /\bplay\b.*\bfrom (?:your|the|its owner['’]s) discard pile\b/i;

interface IDiscardZoneAbility {
    getTitle?: () => string;
    zoneFilter: ZoneName | ZoneName[];
}

const worksInDiscard = (ability: IDiscardZoneAbility): boolean => {
    const zones = Array.isArray(ability.zoneFilter) ? ability.zoneFilter : [ability.zoneFilter];
    return zones.includes(ZoneName.Discard);
};

/** Whether `card` has an ability that lets it be played from the discard pile (Kylo's TIE Silencer). */
const playsFromDiscard = (card: Card): boolean => {
    try {
        const abilities = [...card.getPrintedTriggeredAbilities(), ...card.getPrintedActionAbilities()] as unknown as IDiscardZoneAbility[];
        return abilities.some((ability) => worksInDiscard(ability) && playFromDiscardTitle.test(String(ability.getTitle?.() ?? '')));
    } catch {
        return false;
    }
};

/**
 * Whether `card`, in `player`'s hand, could be played from the discard pile after being discarded from there now: it
 * has an ability that lets it, and `player` can still pay for it this phase.
 */
const isPlayableOnceDiscarded = (game: Game, player: Player, card: Card): boolean => {
    try {
        if (game.currentPhase !== PhaseName.Action || card.zoneName !== ZoneName.Hand || !playsFromDiscard(card)) {
            return false;
        }
        const cost = Number((card as unknown as { cost?: number }).cost ?? 0);
        return cost <= player.readyResourceCount;
    } catch {
        return false;
    }
};

interface ICostlyAction {
    createContext: (player: Player) => unknown;
    getCosts: (context: unknown) => {
        isMetaActionCost?: () => boolean;
        gameSystem?: { generatePropertiesFromContext: (context: unknown) => { zoneFilter?: unknown; controller?: unknown; immediateEffect?: unknown } };
    }[];
}

/** Whether using `action` costs `player` a card of their choice from their own hand (Kylo Ren, Supreme Leader's action). */
const costsACardFromHand = (action: unknown, player: Player): boolean => {
    try {
        const costly = action as ICostlyAction;
        const context = costly.createContext(player);
        return costly.getCosts(context).some((cost) => {
            if (cost.isMetaActionCost?.() !== true || !cost.gameSystem) {
                return false;
            }
            const properties = cost.gameSystem.generatePropertiesFromContext(context);
            return properties.zoneFilter === ZoneName.Hand && properties.controller === RelativePlayer.Self &&
              properties.immediateEffect instanceof DiscardSpecificCardSystem;
        });
    } catch {
        return false;
    }
};

/** The cards in `player`'s discard pile that they can play (or use an ability of) right now. */
const playableNow = (game: Game, player: Player): Card[] => {
    if (game.currentPhase !== PhaseName.Action) {
        return [];
    }
    const playable: Card[] = [];
    for (const card of player.discardZone.cards as Card[]) {
        try {
            const actions = card.getActions() as unknown as { createContext: (player: Player) => unknown; meetsRequirements: (context: unknown) => string }[];
            if (actions.some((action) => action.meetsRequirements(action.createContext(player)) === '')) {
                playable.push(card);
            }
        } catch {
            // not a card that can be used from the discard pile as far as we can tell
        }
    }
    return playable;
};

/**
 * Cards that are not lost by being discarded, for the AI player:
 * - some can be played from the discard pile for the rest of the phase once they are discarded from hand (Kylo's TIE
 *   Silencer, both versions). Discarded to a cost (Kylo Ren's), such a card is the one to give up: the cost is paid and
 *   the card can still be played, for as long as its controller can pay for it this phase;
 * - while such a card can be played from the discard pile, it is still as good as a card in hand.
 * Known by the cards' abilities (an ability that works in the discard pile and plays the card from there), so a new card
 * of the same kind is recognised without a list.
 */
export const BotDiscard = {
    isPlayableOnceDiscarded,
    playsFromDiscard,
    costsACardFromHand,
    playableNow,
};
