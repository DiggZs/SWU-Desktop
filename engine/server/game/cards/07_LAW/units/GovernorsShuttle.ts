import type { IAbilityHelper } from '../../../AbilityHelper';
import type { INonLeaderUnitAbilityRegistrar } from '../../../core/card/AbilityRegistrationInterfaces';
import { NonLeaderUnitCard } from '../../../core/card/NonLeaderUnitCard';
import { RelativePlayer, WildcardCardType, WildcardRelativePlayer, WildcardZoneName } from '../../../core/Constants';

export default class GovernorsShuttle extends NonLeaderUnitCard {
    protected override getImplementationId() {
        return {
            id: '2268751344',
            internalName: 'governors-shuttle',
        };
    }

    public override setupCardAbilities(registrar: INonLeaderUnitAbilityRegistrar, abilityHelper: IAbilityHelper) {
        registrar.addWhenPlayedAbility({
            title: 'Each player chooses a unit they control. Defeat those units.',
            immediateEffect: abilityHelper.immediateEffects.simultaneous([
                // every other player chooses one of their own units; while one does, they are context.opponent
                abilityHelper.immediateEffects.forEachOpponent({
                    includeTeammate: true,
                    innerSystem: abilityHelper.immediateEffects.selectCard({
                        player: RelativePlayer.Opponent,
                        cardTypeFilter: WildcardCardType.Unit,
                        zoneFilter: WildcardZoneName.AnyArena,
                        controller: WildcardRelativePlayer.Any,
                        cardCondition: (card, context) => card.controller === context.opponent,
                        immediateEffect: abilityHelper.immediateEffects.defeat()
                    })
                }),
                abilityHelper.immediateEffects.selectCard({
                    cardTypeFilter: WildcardCardType.Unit,
                    zoneFilter: WildcardZoneName.AnyArena,
                    controller: RelativePlayer.Self,
                    cardCondition: (card, context) => card.controller === context.player,
                    immediateEffect: abilityHelper.immediateEffects.defeat()
                })
            ])
        });
    }
}