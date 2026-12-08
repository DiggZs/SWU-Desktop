import type { IAbilityHelper } from '../../../AbilityHelper';
import type { INonLeaderUnitAbilityRegistrar } from '../../../core/card/AbilityRegistrationInterfaces';
import { NonLeaderUnitCard } from '../../../core/card/NonLeaderUnitCard';
import { CostAdjustType } from '../../../core/cost/CostAdjuster';

export default class StolenATHauler extends NonLeaderUnitCard {
    protected override getImplementationId() {
        return {
            id: '6272475624',
            internalName: 'stolen-athauler',
        };
    }

    public override setupCardAbilities(registrar: INonLeaderUnitAbilityRegistrar, AbilityHelper: IAbilityHelper) {
        registrar.addWhenDefeatedAbility({
            title: 'For this phase, your opponent may play this unit from its owner\'s discard pile for free',
            chooseOpponent: true,
            immediateEffect: AbilityHelper.immediateEffects.forThisPhaseCardEffect((context) => ({
                effect: AbilityHelper.ongoingEffects.canPlayFromDiscard({
                    player: context.opponent,
                    adjustCost: { costAdjustType: CostAdjustType.Free }
                })
            }))
        });
    }
}