import type { IAbilityHelper } from '../../../AbilityHelper';
import type { INonLeaderUnitAbilityRegistrar } from '../../../core/card/AbilityRegistrationInterfaces';
import { NonLeaderUnitCard } from '../../../core/card/NonLeaderUnitCard';
import { TargetMode, WildcardCardType } from '../../../core/Constants';
import type { Player } from '../../../core/Player';
import type { IChoicesInterface } from '../../../TargetInterfaces';

export default class HiredSlicer extends NonLeaderUnitCard {
    protected override getImplementationId() {
        return {
            id: '1504187296',
            internalName: 'hired-slicer'
        };
    }

    public override setupCardAbilities(registrar: INonLeaderUnitAbilityRegistrar, AbilityHelper: IAbilityHelper) {
        registrar.addOnAttackAbility({
            title: 'Reveal the top 2 cards of a deck. If you do, exhaust a unit that shares a trait with one of those cards',
            // Player chooses which deck to reveal from
            targetResolver: {
                mode: TargetMode.Select,
                choices: (context) => {
                    const choices: IChoicesInterface = {
                        ['Your deck']: this.revealTopCardsAndMoveToBottom(AbilityHelper, context.player)
                    };
                    // "a deck": one choice per deck in the game. The 2-player label is kept; with several opponents the deck is named after its owner
                    for (const opponent of context.player.opponents) {
                        const label = context.player.opponents.length === 1 ? 'Opponent\'s deck' : `${opponent.name}'s deck`;
                        choices[label] = this.revealTopCardsAndMoveToBottom(AbilityHelper, opponent);
                    }
                    return choices;
                }
            },
            ifYouDo: (ifYouDoContext) => {
                const revealedCards = ifYouDoContext.events[0].cards;

                // Collect all unique traits from the revealed cards
                const revealedTraits = new Set<string>(
                    revealedCards.flatMap((card) => Array.from(card.traits))
                );

                return {
                    title: 'Exhaust a unit that shares a trait with one of those cards',
                    optional: true,
                    targetResolver: {
                        cardTypeFilter: WildcardCardType.Unit,
                        // Target must share at least one trait with the revealed cards
                        cardCondition: (card) => Array.from(card.traits).some((trait) => revealedTraits.has(trait)),
                        immediateEffect: AbilityHelper.immediateEffects.exhaust()
                    }
                };
            }
        });
    }

    private revealTopCardsAndMoveToBottom(AbilityHelper: IAbilityHelper, player: Player) {
        return AbilityHelper.immediateEffects.sequential([
            AbilityHelper.immediateEffects.reveal({
                target: player.getTopCardsOfDeck(2)
            }),
            AbilityHelper.immediateEffects.moveToBottomOfDeck({
                target: player.getTopCardsOfDeck(2)
            })
        ]);
    }
}