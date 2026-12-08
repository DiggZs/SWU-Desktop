import type { IAbilityHelper } from '../../../AbilityHelper';
import type { INonLeaderUnitAbilityRegistrar } from '../../../core/card/AbilityRegistrationInterfaces';
import { NonLeaderUnitCard } from '../../../core/card/NonLeaderUnitCard';

export default class RecklessGunslinger extends NonLeaderUnitCard {
    protected override getImplementationId () {
        return {
            id: '9690731982',
            internalName: 'reckless-gunslinger'
        };
    }

    public override setupCardAbilities(registrar: INonLeaderUnitAbilityRegistrar, AbilityHelper: IAbilityHelper) {
        registrar.addWhenPlayedAbility({
            title: 'Deal 1 damage to each base',
            immediateEffect: AbilityHelper.immediateEffects.simultaneous((context) =>
                [context.player, ...context.player.opponents].map((player) =>
                    AbilityHelper.immediateEffects.damage({
                        amount: 1,
                        target: player.base,
                    })
                )
            ),
        });
    }
}
