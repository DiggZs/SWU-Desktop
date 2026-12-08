import type { IAbilityHelper } from '../../../AbilityHelper';
import { EventCard } from '../../../core/card/EventCard';
import type { IEventAbilityRegistrar } from '../../../core/card/AbilityRegistrationInterfaces';
import { RelativePlayer, WildcardCardType, WildcardRelativePlayer, WildcardZoneName } from '../../../core/Constants';

export default class MercilessContest extends EventCard {
    protected override getImplementationId() {
        return {
            id: '4412828936',
            internalName: 'merciless-contest',
        };
    }

    public override setupCardAbilities(registrar: IEventAbilityRegistrar, AbilityHelper: IAbilityHelper) {
        registrar.setEventAbility({
            title: 'Each player chooses a non-leader unit they control. Defeat those units.',
            immediateEffect: AbilityHelper.immediateEffects.simultaneous([
                // every other player chooses one of their own units; while one does, they are context.opponent
                AbilityHelper.immediateEffects.forEachOpponent({
                    includeTeammate: true,
                    innerSystem: AbilityHelper.immediateEffects.selectCard({
                        player: RelativePlayer.Opponent,
                        cardTypeFilter: WildcardCardType.NonLeaderUnit,
                        zoneFilter: WildcardZoneName.AnyArena,
                        controller: WildcardRelativePlayer.Any,
                        cardCondition: (card, context) => card.controller === context.opponent,
                        immediateEffect: AbilityHelper.immediateEffects.defeat()
                    })
                }),
                AbilityHelper.immediateEffects.selectCard({
                    cardTypeFilter: WildcardCardType.NonLeaderUnit,
                    zoneFilter: WildcardZoneName.AnyArena,
                    controller: RelativePlayer.Self,
                    cardCondition: (card, context) => card.controller === context.player,
                    immediateEffect: AbilityHelper.immediateEffects.defeat()
                })
            ])
        });
    }
}
