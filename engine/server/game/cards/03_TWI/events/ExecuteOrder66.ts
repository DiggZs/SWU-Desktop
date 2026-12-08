import { EventCard } from '../../../core/card/EventCard';
import type { IEventAbilityRegistrar } from '../../../core/card/AbilityRegistrationInterfaces';
import { Trait } from '../../../core/Constants';
import type { IAbilityHelper } from '../../../AbilityHelper';
import { TextHelper } from '../../../core/utils/TextHelper';
import type { AbilityContext } from '../../../core/ability/AbilityContext';
import type { Card } from '../../../core/card/Card';
import type { Player } from '../../../core/Player';

export default class ExecuteOrder66 extends EventCard {
    protected override getImplementationId() {
        return {
            id: '4569767827',
            internalName: 'execute-order-66',
        };
    }

    public override setupCardAbilities(registrar: IEventAbilityRegistrar, AbilityHelper: IAbilityHelper) {
        registrar.setEventAbility({
            title: `Deal 6 damage to each ${TextHelper.Trait.Jedi} unit.`,
            immediateEffect: AbilityHelper.immediateEffects.damage((context) => ({
                amount: 6,
                target: this.getJedisInPlay(context)
            })),
            then: (thenContext) => ({
                title: 'For each unit defeated this way, its controller creates a Clone Trooper token.',
                thenCondition: () => thenContext.resolvedEvents.length > 0,
                immediateEffect: AbilityHelper.immediateEffects.simultaneous(
                    [thenContext.player, ...thenContext.player.opponents].map((player) => this.createCloneTroopers(thenContext, player, AbilityHelper))
                )
            })
        });
    }

    private getJedisInPlay(context: AbilityContext): Card[] {
        return context.game.allArenas.getUnitCards({ trait: Trait.Jedi });
    }

    private createCloneTroopers(thenContext: AbilityContext<Card>, player: Player, AbilityHelper: IAbilityHelper) {
        const numberClones = thenContext.resolvedEvents.reduce((total, e) => total + (e.willDefeat && e.card.controller === player ? 1 : 0), 0);

        return AbilityHelper.immediateEffects.createCloneTrooper({
            amount: numberClones,
            target: player
        });
    }
}
