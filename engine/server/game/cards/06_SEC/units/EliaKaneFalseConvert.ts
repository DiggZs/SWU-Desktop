import type { IAbilityHelper } from '../../../AbilityHelper';
import type { INonLeaderUnitAbilityRegistrar } from '../../../core/card/AbilityRegistrationInterfaces';
import { NonLeaderUnitCard } from '../../../core/card/NonLeaderUnitCard';
import { RelativePlayer, TargetMode } from '../../../core/Constants';
import { Helpers } from '../../../core/utils/Helpers';
import type { AbilityContext } from '../../../core/ability/AbilityContext';
import type { Card } from '../../../core/card/Card';
import { enemyResourceSplits, randomEnemyResources } from '../../common/EnemyResourceSplit';

export default class EliaKaneFalseConvert extends NonLeaderUnitCard {
    protected override getImplementationId() {
        return {
            id: '9039562488',
            internalName: 'elia-kane#false-convert'
        };
    }

    public override setupCardAbilities(registrar: INonLeaderUnitAbilityRegistrar, AbilityHelper: IAbilityHelper): void {
        if (!this.game.isMultiplayer) {
            registrar.addWhenPlayedAbility({
                title: 'Look at 3 enemy resources',
                immediateEffect: AbilityHelper.immediateEffects.randomSelection((context) => ({
                    target: context.opponent.resources,
                    count: Math.min(3, context.opponent.resources.length),
                    innerSystem: AbilityHelper.immediateEffects.lookAtAndSelectCard((lookAtContext) => ({
                        activePromptTitle: 'Select an enemy resource to defeat. If you do, its controller puts the top card of their deck into play as a resource and readies it.',
                        displayTextByCardUuid: this.exhaustStateText(lookAtContext),
                        immediateEffect: AbilityHelper.immediateEffects.simultaneous([
                            AbilityHelper.immediateEffects.defeat(),
                            AbilityHelper.immediateEffects.resourceCard({
                                targetPlayer: RelativePlayer.Opponent,
                                target: context.opponent.getTopCardOfDeck(),
                                readyResource: true,
                            }),
                        ])
                    }))
                }))
            });
            return;
        }

        // with several opponents, the 3 enemy resources can come from any of them (CR 11.4.2): the controller chooses how
        // many from each, then those of each opponent are picked at random as with a single opponent
        registrar.addWhenPlayedAbility({
            title: 'Look at 3 enemy resources',
            targetResolver: {
                mode: TargetMode.Select,
                activePromptTitle: 'Choose how many resources of each opponent to look at',
                choices: (context) => Object.fromEntries([...enemyResourceSplits(context, 3).keys()].map((label) => [
                    label,
                    AbilityHelper.immediateEffects.noAction({ hasLegalTarget: true })
                ]))
            },
            then: (splitContext) => ({
                title: 'Look at 3 enemy resources',
                immediateEffect: AbilityHelper.immediateEffects.randomSelection((context) => {
                    const cards = randomEnemyResources(context, enemyResourceSplits(splitContext, 3).get(splitContext.select) ?? []);
                    return {
                        target: cards,
                        count: cards.length,
                        innerSystem: AbilityHelper.immediateEffects.lookAtAndSelectCard((lookAtContext) => ({
                            activePromptTitle: 'Select an enemy resource to defeat. If you do, its controller puts the top card of their deck into play as a resource and readies it.',
                            displayTextByCardUuid: this.exhaustStateText(lookAtContext, true),
                            immediateEffect: AbilityHelper.immediateEffects.simultaneous([
                                AbilityHelper.immediateEffects.defeat(),
                                // "its controller": whoever controls the resource chosen to defeat
                                AbilityHelper.immediateEffects.resourceCard((resourceContext) => {
                                    const controller = resourceContext.selectedPromptCards?.[0]?.controller;
                                    return {
                                        targetPlayer: controller ?? RelativePlayer.Opponent,
                                        target: controller?.getTopCardOfDeck(),
                                        readyResource: true,
                                    };
                                }),
                            ])
                        }))
                    };
                })
            })
        });
    }

    /** The text under each resource looked at: whether it is exhausted, and with several opponents whose it is */
    private exhaustStateText(lookAtContext: AbilityContext, withController = false) {
        return new Map(
            Helpers.asArray<Card>(lookAtContext.targets.randomTarget)
                .map((card) => [card.uuid, `${withController ? `${card.controller.name}, ` : ''}${card.canBeExhausted() && card.exhausted ? 'Exhausted' : 'Ready'}`])
        );
    }
}
