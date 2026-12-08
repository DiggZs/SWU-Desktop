import type { IAbilityHelper } from '../../../AbilityHelper';
import type { INonLeaderUnitAbilityRegistrar } from '../../../core/card/AbilityRegistrationInterfaces';
import { NonLeaderUnitCard } from '../../../core/card/NonLeaderUnitCard';
import { EventName, RelativePlayer, WildcardCardType } from '../../../core/Constants';

export default class LomPykeMakingAWithdrawal extends NonLeaderUnitCard {
    protected override getImplementationId() {
        return {
            id: '4392072397',
            internalName: 'lom-pyke#making-a-withdrawal',
        };
    }

    public override setupCardAbilities(registrar: INonLeaderUnitAbilityRegistrar, abilityHelper: IAbilityHelper) {
        registrar.addWhenPlayedAbility({
            title: 'Each opponent may heal 5 damage from their base. For each player that does, give 2 Experience tokens to a unit',
            // "In player order": clockwise from this unit's controller
            immediateEffect: abilityHelper.immediateEffects.forEachOpponent({
                innerSystem: abilityHelper.immediateEffects.optional({
                    title: 'Heal 5 damage from your base. If you do, your opponent gives 2 Experience tokens to a unit',
                    choosingPlayer: RelativePlayer.Opponent,
                    innerSystem: abilityHelper.immediateEffects.heal((context) => ({
                        amount: 5,
                        target: context.opponent.base,
                    }))
                })
            }),
            then: (thenContext) => {
                const playersThatHealed = thenContext.resolvedEvents.filter((event) => event.name === EventName.OnDamageHealed).length;

                return {
                    title: 'Give 2 Experience tokens to a unit',
                    thenCondition: () => playersThatHealed > 0,
                    immediateEffect: abilityHelper.immediateEffects.sequential(
                        Array.from({ length: playersThatHealed }, () => abilityHelper.immediateEffects.selectCard({
                            activePromptTitle: 'Give 2 Experience tokens to a unit',
                            cardTypeFilter: WildcardCardType.Unit,
                            immediateEffect: abilityHelper.immediateEffects.giveExperience({ amount: 2 })
                        }))
                    )
                };
            }
        });
    }
}