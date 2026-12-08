import type { IAbilityHelper } from '../../../AbilityHelper';
import type { INonLeaderUnitAbilityRegistrar } from '../../../core/card/AbilityRegistrationInterfaces';
import { NonLeaderUnitCard } from '../../../core/card/NonLeaderUnitCard';
import { PhaseName } from '../../../core/Constants';

export default class CrosshairIveChanged extends NonLeaderUnitCard {
    protected override getImplementationId() {
        return {
            id: '5410512027',
            internalName: 'crosshair#ive-changed'
        };
    }

    public override setupCardAbilities(registrar: INonLeaderUnitAbilityRegistrar, abilityHelper: IAbilityHelper) {
        registrar.addTriggeredAbility({
            title: 'Each player draws a card',
            when: {
                onDamageDealt: (event, context) =>
                    !event.willDefeat &&
                    event.card === context.source
            },
            immediateEffect: abilityHelper.immediateEffects.draw((context) => ({
                target: context.game.getPlayers()
            }))
        });

        registrar.addTriggeredAbility({
            title: 'Deal 2 damage to opponent\'s base',
            collectiveTrigger: true,
            when: {
                onCardsDrawn: (event, context) =>
                    context.player.isOpponentOf(event.player) && context.game.currentPhase === PhaseName.Action,
            },
            immediateEffect: abilityHelper.immediateEffects.damage((context) => ({
                amount: 2,
                // "their base": opponents who draw at the same time each trigger this for their own draw (covered by
                // test/scenarios/TwinSuns/EachOpponentCards.spec.ts)
                target: context.event.player.base
            }))
        });
    }
}
