import type { IAbilityHelper } from '../../../AbilityHelper';
import type { INonLeaderUnitAbilityRegistrar } from '../../../core/card/AbilityRegistrationInterfaces';
import { NonLeaderUnitCard } from '../../../core/card/NonLeaderUnitCard';
import { EventName, TargetMode, WildcardCardType } from '../../../core/Constants';
import type { Player } from '../../../core/Player';
import type { IChoicesInterface } from '../../../TargetInterfaces';

export default class SabineWrenLiberatorOfKrownest extends NonLeaderUnitCard {
    protected override getImplementationId() {
        return {
            id: '9636502171',
            internalName: 'sabine-wren#liberator-of-krownest',
        };
    }

    public override setupCardAbilities(registrar: INonLeaderUnitAbilityRegistrar, AbilityHelper: IAbilityHelper) {
        registrar.addWhenPlayedAbility({
            title: 'Discard 2 cards from a deck. You may deal damage to a unit equal to the difference in those cards\' costs',
            targetResolver: {
                mode: TargetMode.Select,
                choices: (context) => {
                    const choices: IChoicesInterface = {
                        'Your deck': this.discardTwoFromDeck(AbilityHelper, context.player)
                    };
                    // "a deck": one choice per deck in the game. The 2-player label is kept; with several opponents the deck is named after its owner
                    for (const opponent of context.player.opponents) {
                        const label = context.player.opponents.length === 1 ? 'Opponent\'s deck' : `${opponent.name}'s deck`;
                        choices[label] = this.discardTwoFromDeck(AbilityHelper, opponent);
                    }
                    return choices;
                }
            },
            ifYouDo: (ifYouDoContext) => {
                const discardedCards = ifYouDoContext.events
                    .filter((event) => event.name === EventName.OnCardDiscarded)
                    .map((event) => event.card);

                const costDiff = discardedCards.length < 2
                    ? null
                    : Math.abs(discardedCards[0].cost - discardedCards[1].cost);

                return {
                    title: `Deal ${costDiff ?? 0} damage to a unit`,
                    optional: true,
                    targetResolver: {
                        cardTypeFilter: WildcardCardType.Unit,
                        immediateEffect: AbilityHelper.immediateEffects.damage(() => (
                            costDiff === null
                                ? { target: null, amount: 0 }
                                : { amount: costDiff }
                        ))
                    }
                };
            },
        });
    }

    private discardTwoFromDeck(AbilityHelper: IAbilityHelper, player: Player) {
        return AbilityHelper.immediateEffects.sequential([
            AbilityHelper.immediateEffects.discardFromDeck({
                target: player,
                amount: 2
            })
        ]);
    }
}