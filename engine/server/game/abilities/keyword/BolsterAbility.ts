import type { Card } from '../../core/card/Card';
import type { IUnitCard } from '../../core/card/propertyMixins/UnitProperties';
import { TokenUpgradeName, WildcardZoneName } from '../../core/Constants';
import type { GameEvent } from '../../core/event/GameEvent';
import { TextHelper } from '../../core/utils/TextHelper';
import { DefeatCardSystem } from '../../gameSystems/DefeatCardSystem';
import { GiveTokenUpgradeSystem } from '../../gameSystems/GiveTokenUpgradeSystem';
import type { ITriggeredAbilityProps } from '../../Interfaces';

/**
 * Bolster X: "When a friendly unit enters play, you may defeat a friendly unit with Bolster X to give X Experience
 * tokens to the unit that just entered."
 *
 * It is made of two triggered abilities of the unit with Bolster, each registered only for the event it answers:
 * - {@link buildBolsterAbilityProperties}, registered on each friendly unit with Bolster when another unit enters play
 *   (a unit played or put into play, a token unit created, a leader deployed as a unit; not a leader deployed as a
 *   Pilot, which enters as an upgrade): the player may defeat that unit;
 * - {@link buildBolsterExperienceAbilityProperties}, registered when that defeat happens: it gives the Experience. It is
 *   a trigger of the defeat, like the unit's When Defeated abilities and other cards' "when a friendly unit is
 *   defeated", so it waits in the same trigger window and the player chooses whether it resolves before or after them.
 *
 * A unit with Bolster that is defeated to bring the new unit into play (an Exploit cost, say) is no longer in play
 * when the new unit enters, so it is not registered and gives nothing.
 */
/**
 * The Bolster abilities that have been created: the defeat they cause is told apart from any other by its ability. Each
 * is let go of once nothing refers to it.
 */
const bolsterAbilities = new WeakSet<object>();

/** Notes that `ability` was built from {@link buildBolsterAbilityProperties}. */
export function markBolsterAbility(ability: object): void {
    bolsterAbilities.add(ability);
}

export function isBolsterAbility(ability: unknown): boolean {
    return typeof ability === 'object' && ability !== null && bolsterAbilities.has(ability);
}

/** `amount` is the unit's Bolster as the other unit enters play, for the title the player is offered. */
export function buildBolsterAbilityProperties<TSource extends Card = Card>(enteringEvent: GameEvent, amount: number): ITriggeredAbilityProps<TSource> {
    const entering = (enteringEvent as unknown as { card: Card }).card;
    return {
        title: `${TextHelper.Bolster(amount)}: defeat this unit to give ${amount} Experience ${amount === 1 ? 'token' : 'tokens'} to ${entering.title}`,
        optional: true,
        when: {
            onUnitEntersPlay: (event) => event === enteringEvent
        },
        zoneFilter: WildcardZoneName.AnyArena,
        immediateEffect: new DefeatCardSystem((context) => ({ target: context.source }))
    };
}

/** The Experience of a Bolster, given once its unit has been defeated by it. */
export function buildBolsterExperienceAbilityProperties<TSource extends Card = Card>(defeatEvent: GameEvent, target: IUnitCard, amount: number): ITriggeredAbilityProps<TSource> {
    return {
        title: `${TextHelper.Bolster(amount)}: give ${amount} Experience ${amount === 1 ? 'token' : 'tokens'} to ${target.title}`,
        when: {
            onCardDefeated: (event) => event === defeatEvent
        },
        zoneFilter: WildcardZoneName.AnyArena,
        immediateEffect: new GiveTokenUpgradeSystem({ tokenType: TokenUpgradeName.Experience, amount, target })
    };
}
