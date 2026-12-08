import type { IAbilityHelper } from '../../../AbilityHelper';
import type { INonLeaderUnitAbilityRegistrar } from '../../../core/card/AbilityRegistrationInterfaces';
import { NonLeaderUnitCard } from '../../../core/card/NonLeaderUnitCard';
import { TargetMode } from '../../../core/Constants';

export default class ChimaeraFlagshipOfTheSeventhFleet extends NonLeaderUnitCard {
    protected override getImplementationId() {
        return {
            id: '7728042035',
            internalName: 'chimaera#flagship-of-the-seventh-fleet',
        };
    }

    public override setupCardAbilities(registrar: INonLeaderUnitAbilityRegistrar, AbilityHelper: IAbilityHelper) {
        registrar.addOnAttackAbility({
            title: 'Name a card',
            chooseOpponent: true,
            targetResolver: {
                mode: TargetMode.DropdownList,
                options: this.game.playableCardTitles,
                // evaluated before the opponent is chosen, so check every opponent: skip ability if none has cards in hand
                condition: (context) => context.player.opponents.some((opponent) => opponent.hand.length > 0)
            },
            then: (thenContext) => ({
                title: 'An opponent reveals their hand and discards a card with that name from it',
                thenCondition: (context) => context.opponent.hand.length > 0,   // skip ability if the chosen opponent has no cards in hand
                immediateEffect: AbilityHelper.immediateEffects.sequential([
                    AbilityHelper.immediateEffects.reveal((context) => ({
                        target: context.opponent.hand,
                        useDisplayPrompt: true
                    })),
                    AbilityHelper.immediateEffects.discardCardsFromOwnHand((context) => ({
                        target: context.opponent,
                        cardCondition: (card, _context) => card.title === thenContext.select,
                        amount: 1
                    }))
                ])
            })
        });
    }
}
