import type { IAbilityHelper } from '../../../AbilityHelper';
import type { AbilityContext } from '../../../core/ability/AbilityContext';
import type { IBasicAbilityRegistrar, ILeaderUnitAbilityRegistrar, ILeaderUnitLeaderSideAbilityRegistrar } from '../../../core/card/AbilityRegistrationInterfaces';
import type { ILeaderUnitCard } from '../../../core/card/LeaderUnitCard';
import { LeaderUnitCard } from '../../../core/card/LeaderUnitCard';
import { PhaseName, TargetMode } from '../../../core/Constants';
import type { Player } from '../../../core/Player';
import type { IChoicesInterface } from '../../../TargetInterfaces';

export default class GrandAdmiralThrawnPatientAndInsightful extends LeaderUnitCard {
    protected override getImplementationId() {
        return {
            id: '1951911851',
            internalName: 'grand-admiral-thrawn#patient-and-insightful',
        };
    }

    protected override setupLeaderSideAbilities(registrar: ILeaderUnitLeaderSideAbilityRegistrar, AbilityHelper: IAbilityHelper) {
        this.addLookTrigger(registrar, AbilityHelper);

        registrar.addActionAbility({
            title: 'Reveal the top card of any player\'s deck',
            cost: [AbilityHelper.costs.abilityActivationResourceCost(1), AbilityHelper.costs.exhaustSelf()],
            targetResolver: {
                mode: TargetMode.Select,
                showUnresolvable: true,
                choices: (context) => this.buildRevealChoices(context, AbilityHelper)
            },
            ifYouDo: (ifYouDoContext) => ({
                title: 'Exhaust a unit that costs the same as or less than the revealed card',
                targetResolver: {
                    cardCondition: (card) => card.isUnit() && card.cost <= ifYouDoContext.events[0].card[0].cost,
                    immediateEffect: AbilityHelper.immediateEffects.exhaust()
                }
            })
        });
    }

    protected override setupLeaderUnitSideAbilities(registrar: ILeaderUnitAbilityRegistrar, AbilityHelper: IAbilityHelper) {
        this.addLookTrigger(registrar, AbilityHelper);

        registrar.addOnAttackAbility({
            title: 'Reveal the top card of any player\'s deck',
            optional: true,
            targetResolver: {
                mode: TargetMode.Select,
                showUnresolvable: true,
                choices: (context) => this.buildRevealChoices(context, AbilityHelper)
            },
            ifYouDo: (ifYouDoContext) => ({
                title: 'Exhaust a unit that costs the same as or less than the revealed card',
                targetResolver: {
                    cardCondition: (card) => card.isUnit() && card.cost <= ifYouDoContext.events[0].card[0].cost,
                    immediateEffect: AbilityHelper.immediateEffects.exhaust()
                }
            })
        });
    }

    private addLookTrigger(registrar: IBasicAbilityRegistrar<ILeaderUnitCard>, AbilityHelper: IAbilityHelper) {
        registrar.addTriggeredAbility({
            title: 'Look at the top card of each player\'s deck',
            when: {
                onPhaseStarted: (event) => event.phase === PhaseName.Action
            },
            immediateEffect: AbilityHelper.immediateEffects.lookAt((context) => {
                const target = [];
                const displayTextByCardUuid = new Map<string, string>();

                this.checkAddTopCard(context.player.getTopCardOfDeck(), 'Yourself', target, displayTextByCardUuid);
                for (const opponent of context.player.opponents) {
                    const title = context.player.opponents.length === 1 ? 'Opponent' : opponent.name;
                    this.checkAddTopCard(opponent.getTopCardOfDeck(), title, target, displayTextByCardUuid);
                }

                return { target, displayTextByCardUuid, useDisplayPrompt: true };
            })
        });
    }

    /** One "reveal the top card" option per player still in the game ("any player's deck") */
    private buildRevealChoices(context: AbilityContext, AbilityHelper: IAbilityHelper): IChoicesInterface {
        const choices: IChoicesInterface = {};
        for (const player of [context.player, ...context.player.opponents]) {
            choices[`Reveal the top card of ${this.deckOwnerText(player, context)} deck`] = AbilityHelper.immediateEffects.reveal(() => ({
                target: player.getTopCardOfDeck(),
            }));
        }
        return choices;
    }

    /** 'your' / 'the opponent's' with two players (unchanged prompt text), the player's name otherwise */
    private deckOwnerText(player: Player, context: AbilityContext): string {
        if (player === context.player) {
            return 'your';
        }
        return context.player.opponents.length === 1 ? 'the opponent\'s' : `${player.name}'s`;
    }

    private checkAddTopCard(card, title, targetsList, displayTextByCardUuid) {
        if (card != null) {
            targetsList.push(card);
            displayTextByCardUuid.set(card.uuid, title);
        }
    }
}
