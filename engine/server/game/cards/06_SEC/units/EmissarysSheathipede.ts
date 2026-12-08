import type { IAbilityHelper } from '../../../AbilityHelper';
import type { INonLeaderUnitAbilityRegistrar } from '../../../core/card/AbilityRegistrationInterfaces';
import { NonLeaderUnitCard } from '../../../core/card/NonLeaderUnitCard';
import { RelativePlayer } from '../../../core/Constants';

export default class EmissarysSheathipede extends NonLeaderUnitCard {
    protected override getImplementationId() {
        return {
            id: '2511177657',
            internalName: 'emissarys-sheathipede',
        };
    }

    public override setupCardAbilities(registrar: INonLeaderUnitAbilityRegistrar, abilityHelper: IAbilityHelper) {
        registrar.addWhenDefeatedAbility({
            title: 'Each opponent may ready a resource',
            immediateEffect: abilityHelper.immediateEffects.forEachOpponent({
                innerSystem: abilityHelper.immediateEffects.optional({
                    title: 'Ready a resource',
                    choosingPlayer: RelativePlayer.Opponent,
                    innerSystem: abilityHelper.immediateEffects.readyResources((context) => ({
                        target: context.opponent,
                        amount: 1
                    }))
                })
            })
        });
    }
}