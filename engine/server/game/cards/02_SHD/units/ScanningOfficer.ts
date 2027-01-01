import type { IAbilityHelper } from '../../../AbilityHelper';
import type { INonLeaderUnitAbilityRegistrar } from '../../../core/card/AbilityRegistrationInterfaces';
import { NonLeaderUnitCard } from '../../../core/card/NonLeaderUnitCard';
import { KeywordName, RelativePlayer, TargetMode } from '../../../core/Constants';
import { TextHelper } from '../../../core/utils/TextHelper';
import type { AbilityContext } from '../../../core/ability/AbilityContext';
import type { Card } from '../../../core/card/Card';
import type { Player } from '../../../core/Player';
import type { IIfYouDoAbilityPropsWithSystems } from '../../../Interfaces';
import { enemyResourceSplits, randomEnemyResources } from '../../common/EnemyResourceSplit';

export default class ScanningOfficer extends NonLeaderUnitCard {
    protected override getImplementationId() {
        return {
            id: '0505904136',
            internalName: 'scanning-officer',
        };
    }

    public override setupCardAbilities(registrar: INonLeaderUnitAbilityRegistrar, AbilityHelper: IAbilityHelper) {
        const title = `Reveal 3 enemy resources. Defeat each resource with ${TextHelper.Smuggle} that was revealed and replace it with the top card of its controllers deck.`;

        if (!this.game.isMultiplayer) {
            registrar.addWhenPlayedAbility({
                title,
                immediateEffect: AbilityHelper.immediateEffects.randomSelection((context) => ({
                    // TODO: Improve RandomSelectionSystem so that it can shuffle the resources like getRandomResources does
                    // Even if the random selection effectivaly happens in getRandomResources, we use RandomSelectionSystem
                    // to ensure that the chat log is correct
                    target: context.opponent.getRandomResources(context, 3),
                    count: Math.min(3, context.opponent.resources.length),
                    innerSystem: this.revealSystem(AbilityHelper)
                })),
                // nothing is revealed if the opponent has no resources
                ifYouDo: (ifYouDoContext) => this.defeatSmugglersStep(ifYouDoContext, AbilityHelper)
            });
            return;
        }

        // with several opponents, the 3 enemy resources can come from any of them (CR 11.4.2): the controller chooses how
        // many from each, then those of each opponent are picked at random as with a single opponent
        registrar.addWhenPlayedAbility({
            title,
            targetResolver: {
                mode: TargetMode.Select,
                activePromptTitle: 'Choose how many resources of each opponent to reveal',
                choices: (context) => Object.fromEntries([...enemyResourceSplits(context, 3).keys()].map((label) => [
                    label,
                    AbilityHelper.immediateEffects.noAction({ hasLegalTarget: true })
                ]))
            },
            then: (splitContext) => ({
                title: 'Reveal 3 enemy resources',
                immediateEffect: AbilityHelper.immediateEffects.randomSelection((context) => {
                    const cards = randomEnemyResources(context, enemyResourceSplits(splitContext, 3).get(splitContext.select) ?? []);
                    return { target: cards, count: cards.length, innerSystem: this.revealSystem(AbilityHelper) };
                }),
                ifYouDo: (ifYouDoContext) => this.defeatSmugglersStep(ifYouDoContext, AbilityHelper)
            })
        });
    }

    private revealSystem<TContext extends AbilityContext>(AbilityHelper: IAbilityHelper) {
        return AbilityHelper.immediateEffects.reveal<TContext>({
            useDisplayPrompt: true,
            promptedPlayer: RelativePlayer.Self
        });
    }

    /** Defeats the revealed resources with Smuggle; each controller replaces theirs with the top cards of their deck */
    private defeatSmugglersStep<TContext extends AbilityContext>(ifYouDoContext: TContext, AbilityHelper: IAbilityHelper): IIfYouDoAbilityPropsWithSystems<TContext> {
        const smugglers = (): Card[] => ifYouDoContext.events[0].cards.filter((card: Card) => card.hasSomeKeyword(KeywordName.Smuggle));
        return {
            title: `Defeat each resource with ${TextHelper.Smuggle}`,
            ifYouDoCondition: () => smugglers().length > 0,
            immediateEffect: AbilityHelper.immediateEffects.simultaneous<TContext>(() => {
                const byController = new Map<Player, Card[]>();
                for (const card of smugglers()) {
                    byController.set(card.controller, [...(byController.get(card.controller) ?? []), card]);
                }
                return [
                    AbilityHelper.immediateEffects.defeat<TContext>({ target: smugglers() }),
                    ...[...byController].map(([controller, cards]) => AbilityHelper.immediateEffects.resourceCard<TContext>({
                        targetPlayer: controller,
                        target: controller.getTopCardsOfDeck(cards.length)
                    }))
                ];
            })
        };
    }
}
