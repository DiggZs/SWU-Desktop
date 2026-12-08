import type { IAbilityHelper } from '../../../AbilityHelper';
import type { IEventAbilityRegistrar } from '../../../core/card/AbilityRegistrationInterfaces';
import { EventCard } from '../../../core/card/EventCard';
import { RelativePlayer, WildcardCardType, WildcardZoneName } from '../../../core/Constants';

export default class RhydoniumDetonation extends EventCard {
    protected override getImplementationId() {
        return {
            id: '9032736769',
            internalName: 'rhydonium-detonation',
        };
    }

    public override setupCardAbilities(registrar: IEventAbilityRegistrar, AbilityHelper: IAbilityHelper): void {
        registrar.setEventAbility({
            title: 'Each player may return a non-leader unit to its owner\'s hand',
            immediateEffect: AbilityHelper.immediateEffects.simultaneous([
                AbilityHelper.immediateEffects.selectCard({
                    optional: true,
                    cardTypeFilter: WildcardCardType.NonLeaderUnit,
                    zoneFilter: WildcardZoneName.AnyArena,
                    immediateEffect: AbilityHelper.immediateEffects.returnToHand()
                }),
                // every other player may return a unit in turn; while one chooses, they are context.opponent
                AbilityHelper.immediateEffects.forEachOpponent({
                    includeTeammate: true,
                    innerSystem: AbilityHelper.immediateEffects.selectCard({
                        optional: true,
                        player: RelativePlayer.Opponent,
                        cardTypeFilter: WildcardCardType.NonLeaderUnit,
                        zoneFilter: WildcardZoneName.AnyArena,
                        immediateEffect: AbilityHelper.immediateEffects.returnToHand()
                    })
                })
            ]),
            then: {
                title: 'Defeat all non-leader units',
                immediateEffect: AbilityHelper.immediateEffects.defeat((context) => ({
                    target: context.game.getArenaUnits({
                        condition: (card) => card.isNonLeaderUnit()
                    })
                }))
            }
        });
    }
}