import type { IAbilityHelper } from '../../../AbilityHelper';
import type { INonLeaderUnitAbilityRegistrar } from '../../../core/card/AbilityRegistrationInterfaces';
import { NonLeaderUnitCard } from '../../../core/card/NonLeaderUnitCard';

export default class K2SOCassiansCounterpart extends NonLeaderUnitCard {
    protected override getImplementationId() {
        return {
            id: '3232845719',
            internalName: 'k2so#cassians-counterpart',
        };
    }

    public override setupCardAbilities(registrar: INonLeaderUnitAbilityRegistrar, AbilityHelper: IAbilityHelper) {
        registrar.addWhenDefeatedAbility({
            title: 'Deal 3 damage to your opponent\'s base or your opponent discards a card from their hand',
            // "For each opponent, choose one": one choice per opponent, in seat order
            immediateEffect: AbilityHelper.immediateEffects.sequential((context) =>
                context.player.opponents.map((opponent) => {
                    // keep the 2-player prompt text; name the player when there are several opponents
                    const single = context.player.opponents.length === 1;
                    return AbilityHelper.immediateEffects.chooseModalEffects({
                        amountOfChoices: 1,
                        choices: () => ({
                            [single ? 'Deal 3 damage to opponent\'s base' : `Deal 3 damage to ${opponent.name}'s base`]: AbilityHelper.immediateEffects.damage({
                                amount: 3,
                                target: opponent.base,
                            }),
                            [single ? 'The opponent discards a card' : `${opponent.name} discards a card`]: AbilityHelper.immediateEffects.discardCardsFromOwnHand({
                                amount: 1,
                                target: opponent,
                            }),
                        })
                    });
                })
            )
        });
    }
}
