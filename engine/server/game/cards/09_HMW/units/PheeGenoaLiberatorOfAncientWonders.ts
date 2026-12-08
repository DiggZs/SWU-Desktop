import type { IAbilityHelper } from '../../../AbilityHelper';
import type { INonLeaderUnitAbilityRegistrar } from '../../../core/card/AbilityRegistrationInterfaces';
import { NonLeaderUnitCard } from '../../../core/card/NonLeaderUnitCard';
import { NamedAction, RelativePlayer, TargetMode } from '../../../core/Constants';
import { TextHelper } from '../../../core/utils/TextHelper';

export default class PheeGenoaLiberatorOfAncientWonders extends NonLeaderUnitCard {
    protected override getImplementationId() {
        return {
            id: '5496564048',
            internalName: 'phee-genoa#liberator-of-ancient-wonders',
        };
    }

    public override setupCardAbilities(registrar: INonLeaderUnitAbilityRegistrar, abilityHelper: IAbilityHelper) {
        registrar.addTriggeredAbility({
            title: `Exhaust the deployed leader unless its controller pays ${TextHelper.resource(2)}`,
            contextTitle: (context) => `Exhaust ${context.event.card.title} unless its controller pays ${TextHelper.resource(2)}`,
            when: {
                onLeaderDeployed: (event, context) => context.player.isOpponentOf(event.card.controller)
            },
            // the deployed leader's controller is the opponent of this ability
            chooseOpponent: (context) => context.event.card.controller,
            targetResolver: {
                mode: TargetMode.SelectUnless,
                choosingPlayer: RelativePlayer.Opponent,
                activePromptTitle: (context) => `[Exhaust] ${context.event.card.title} or [Pay] ${TextHelper.resource(2)}`,

                // A leader deployed as a pilot is an upgrade and cannot be exhausted, but the choice is still offered
                // to its controller. Choosing to exhaust it simply has no effect.
                showUnresolvable: true,
                unlessEffect: {
                    effect: (context) => abilityHelper.immediateEffects.payResources({
                        target: context.event.card.controller,
                        amount: 2
                    }),
                    promptButtonText: NamedAction.Pay
                },
                defaultEffect: {
                    effect: (context) => abilityHelper.immediateEffects.exhaust({
                        target: context.event.card
                    }),
                    promptButtonText: NamedAction.Exhaust
                },
                highlightCards: (context) => context.event.card,
            }
        });
    }
}
