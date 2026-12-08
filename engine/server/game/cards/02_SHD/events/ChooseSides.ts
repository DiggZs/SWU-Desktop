import { EventCard } from '../../../core/card/EventCard';
import type { IEventAbilityRegistrar } from '../../../core/card/AbilityRegistrationInterfaces';
import type { IAbilityHelper } from '../../../AbilityHelper';
import { RelativePlayer, WildcardCardType, WildcardZoneName } from '../../../core/Constants';

export default class ChooseSides extends EventCard {
    protected override getImplementationId() {
        return {
            id: '2346145249',
            internalName: 'choose-sides'
        };
    }

    public override setupCardAbilities(registrar: IEventAbilityRegistrar, AbilityHelper: IAbilityHelper) {
        registrar.setEventAbility({
            title: 'Choose a friendly non-leader unit and an enemy non-leader unit. Exchange control of those units.',
            targetResolvers: {
                friendlyUnit: {
                    activePromptTitle: 'Choose a friendly non-leader unit',
                    controller: RelativePlayer.Self,
                    cardTypeFilter: WildcardCardType.NonLeaderUnit,
                    zoneFilter: WildcardZoneName.AnyArena,
                },
                enemyUnit: {
                    dependsOn: 'friendlyUnit',
                    activePromptTitle: 'Choose an enemy non-leader unit',
                    controller: RelativePlayer.Opponent,
                    cardTypeFilter: WildcardCardType.NonLeaderUnit,
                    zoneFilter: WildcardZoneName.AnyArena,
                    immediateEffect: AbilityHelper.immediateEffects.simultaneous([
                        // "exchange control": each unit goes to the other unit's controller. The friendly unit is the
                        // player's own, so the enemy unit comes to them whichever of the two changes hands first.
                        AbilityHelper.immediateEffects.takeControlOfUnit((context) => ({
                            target: context.targets.friendlyUnit,
                            newController: context.targets.enemyUnit.controller === context.player
                                ? context.targets.friendlyUnit.controller
                                : context.targets.enemyUnit.controller,
                        })),
                        AbilityHelper.immediateEffects.takeControlOfUnit((context) => ({
                            target: context.targets.enemyUnit,
                            newController: context.player,
                        })),
                    ])
                }
            }
        });
    }
}
