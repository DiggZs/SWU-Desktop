import type { IAbilityHelper } from '../../../AbilityHelper';
import type { INonLeaderUnitAbilityRegistrar } from '../../../core/card/AbilityRegistrationInterfaces';
import { NonLeaderUnitCard } from '../../../core/card/NonLeaderUnitCard';
import { TargetMode } from '../../../core/Constants';
import type { Player } from '../../../core/Player';
import type { IChoicesInterface } from '../../../TargetInterfaces';

export default class ReanimatedNightTrooper extends NonLeaderUnitCard {
    protected override getImplementationId() {
        return {
            id: '9790448244',
            internalName: 'reanimated-night-trooper',
        };
    }

    public override setupCardAbilities(registrar: INonLeaderUnitAbilityRegistrar, AbilityHelper: IAbilityHelper) {
        registrar.addWhenDefeatedAbility({
            title: 'Look at the top card of a deck',
            targetResolver: {
                activePromptTitle: 'Look at the top card of a deck',
                mode: TargetMode.Select,
                showUnresolvable: true,
                choices: (context) => {
                    const choices: IChoicesInterface = {
                        ['Your deck']: this.lookAtTopCardOfDeckAndChooseDiscard(AbilityHelper, context.player)
                    };
                    // "a deck": one choice per deck in the game. The 2-player label is kept; with several opponents the deck is named after its owner
                    for (const opponent of context.player.opponents) {
                        const label = context.player.opponents.length === 1 ? 'Opponent\'s deck' : `${opponent.name}'s deck`;
                        choices[label] = this.lookAtTopCardOfDeckAndChooseDiscard(AbilityHelper, opponent);
                    }
                    return choices;
                }
            }
        });
    }

    private lookAtTopCardOfDeckAndChooseDiscard(AbilityHelper: IAbilityHelper, player: Player) {
        return AbilityHelper.immediateEffects.lookAtAndChooseOption(() => {
            const topCardOfDeck = player.getTopCardOfDeck();

            return {
                target: topCardOfDeck,
                perCardButtons: [
                    {
                        text: 'Discard it',
                        arg: 'discard',
                        immediateEffect: AbilityHelper.immediateEffects.discardSpecificCard({ target: topCardOfDeck })
                    },
                    {
                        text: 'Leave it on top',
                        arg: 'leave',
                        immediateEffect: AbilityHelper.immediateEffects.noAction({ hasLegalTarget: true })
                    }
                ]
            };
        });
    }
}
