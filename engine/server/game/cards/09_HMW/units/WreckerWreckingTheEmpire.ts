import type { IAbilityHelper } from '../../../AbilityHelper';
import type { INonLeaderUnitAbilityRegistrar } from '../../../core/card/AbilityRegistrationInterfaces';
import { NonLeaderUnitCard } from '../../../core/card/NonLeaderUnitCard';
import { RelativePlayer, WildcardCardType, WildcardRelativePlayer } from '../../../core/Constants';

export default class WreckerWreckingTheEmpire extends NonLeaderUnitCard {
    protected override getImplementationId() {
        return {
            id: '3294976485',
            internalName: 'wrecker#wrecking-the-empire',
        };
    }

    public override setupCardAbilities(registrar: INonLeaderUnitAbilityRegistrar, abilityHelper: IAbilityHelper) {
        registrar.addWhenPlayedAbility({
            title: 'Each player chooses a unit they control. Deal 3 damage to each chosen unit',
            immediateEffect: abilityHelper.immediateEffects.simultaneous([
                // every other player chooses one of their own units; while one does, they are context.opponent
                abilityHelper.immediateEffects.forEachOpponent({
                    includeTeammate: true,
                    innerSystem: abilityHelper.immediateEffects.selectCard({
                        player: RelativePlayer.Opponent,
                        cardTypeFilter: WildcardCardType.Unit,
                        controller: WildcardRelativePlayer.Any,
                        cardCondition: (card, context) => card.controller === context.opponent,
                        immediateEffect: abilityHelper.immediateEffects.damage({ amount: 3 })
                    })
                }),
                abilityHelper.immediateEffects.selectCard({
                    cardTypeFilter: WildcardCardType.Unit,
                    controller: RelativePlayer.Self,
                    cardCondition: (card, context) => card.controller === context.player,
                    immediateEffect: abilityHelper.immediateEffects.damage({ amount: 3 })
                })
            ])
        });
    }
}