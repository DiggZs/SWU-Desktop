import type { IAbilityHelper } from '../../../AbilityHelper';
import { EventCard } from '../../../core/card/EventCard';
import type { IEventAbilityRegistrar } from '../../../core/card/AbilityRegistrationInterfaces';
import { EventName } from '../../../core/Constants';
import { EnumHelpers } from '../../../core/utils/EnumHelpers';
import type { AbilityContext } from '../../../core/ability/AbilityContext';
import type { Player } from '../../../core/Player';

export default class SingleReactorIgnition extends EventCard {
    protected override getImplementationId() {
        return {
            id: '5657954810',
            internalName: 'single-reactor-ignition',
        };
    }

    public override setupCardAbilities(registrar: IEventAbilityRegistrar, AbilityHelper: IAbilityHelper) {
        registrar.setEventAbility({
            title: 'Defeat all units. Deal 1 damage to the opponent\'s base for each defeated unit.',
            immediateEffect: AbilityHelper.immediateEffects.defeat((context) => ({
                target: context.game.getArenaUnits()
            })),
            then: (thenContext) => {
                const baseDamageByOpponent = this.getBaseDamageByOpponent(thenContext);
                return {
                    title: this.getBaseDamageTitle(thenContext, baseDamageByOpponent),
                    immediateEffect: AbilityHelper.immediateEffects.simultaneous(
                        [...baseDamageByOpponent].map(([opponent, amount]) =>
                            AbilityHelper.immediateEffects.damage({
                                target: opponent.base,
                                amount
                            })
                        )
                    )
                };
            }
        });
    }

    /** The number of units each opponent lost to the defeat, for every opponent who lost at least one */
    private getBaseDamageByOpponent(context: AbilityContext): Map<Player, number> {
        const baseDamageByOpponent = new Map<Player, number>();
        for (const event of context.events) {
            if (!event.isCancelled && event.name === EventName.OnCardDefeated && EnumHelpers.isUnit(event.lastKnownInformation.type) && context.player.isOpponentOf(event.lastKnownInformation.controller)) {
                const controller: Player = event.lastKnownInformation.controller;
                baseDamageByOpponent.set(controller, (baseDamageByOpponent.get(controller) ?? 0) + 1);
            }
        }
        return baseDamageByOpponent;
    }

    private getBaseDamageTitle(context: AbilityContext, baseDamageByOpponent: Map<Player, number>): string {
        if (!context.game.isMultiplayer) {
            const [amount = 0] = baseDamageByOpponent.values();
            return `Deal ${amount} damage to opponent's base`;
        }
        if (baseDamageByOpponent.size === 0) {
            return 'Deal no damage to any base';
        }
        return [...baseDamageByOpponent].map(([opponent, amount]) => `Deal ${amount} damage to ${opponent.name}'s base`).join(' and ');
    }
}
