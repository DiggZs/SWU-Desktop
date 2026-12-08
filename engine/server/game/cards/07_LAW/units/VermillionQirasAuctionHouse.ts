import type { IAbilityHelper } from '../../../AbilityHelper';
import type { INonLeaderUnitAbilityRegistrar } from '../../../core/card/AbilityRegistrationInterfaces';
import { NonLeaderUnitCard } from '../../../core/card/NonLeaderUnitCard';
import { EnumHelpers } from '../../../core/utils/EnumHelpers';
import { TargetMode, WildcardCardType } from '../../../core/Constants';
import type { AbilityContext } from '../../../core/ability/AbilityContext';
import { CostAdjustType } from '../../../core/cost/CostAdjuster';
import type { IPlayableCard } from '../../../core/card/baseClasses/PlayableOrDeployableCard';
import type { Player } from '../../../core/Player';
import type { TriggeredAbilityContext } from '../../../core/ability/TriggeredAbilityContext';
import type { IIfYouDoAbilityPropsWithSystems } from '../../../Interfaces';

export default class VermillionQirasAuctionHouse extends NonLeaderUnitCard {
    protected override getImplementationId() {
        return {
            id: '8437499257',
            internalName: 'vermillion#qiras-auction-house',
        };
    }

    public override setupCardAbilities(registrar: INonLeaderUnitAbilityRegistrar, AbilityHelper: IAbilityHelper): void {
        registrar.addWhenAttackEndsAbility({
            title: 'Reveal the top card of a deck',
            attackerMustSurvive: true,
            targetResolver: {
                activePromptTitle: 'Reveal the top card of a deck',
                mode: TargetMode.Select,
                showUnresolvable: true,
                choices: (context) => ({
                    ['Your deck']: AbilityHelper.immediateEffects.reveal({
                        useDisplayPrompt: true,
                        target: context.player.getTopCardOfDeck(),
                    }),
                    ...Object.fromEntries(context.player.opponents.map((opponent) => [
                        context.game.isMultiplayer ? `${opponent.name}'s deck` : 'Opponent\'s deck',
                        AbilityHelper.immediateEffects.reveal({
                            useDisplayPrompt: true,
                            target: opponent.getTopCardOfDeck(),
                        })
                    ]))
                })
            },
            ifYouDo: (outerContext) => ({
                title: 'Choose a player',
                ifYouDoCondition: (context) => this.cardCanBePlayedBySomePlayer(this.getRevealedCard(outerContext), context, AbilityHelper),
                targetResolver: {
                    activePromptTitle: (_) => `Choose a player. That player may play ${this.getRevealedCard(outerContext).title} for free. If they do, the other player creates ${this.getRevealedCard(outerContext).cost} Credit tokens.`,
                    mode: TargetMode.Player
                },
                then: (innerContext) => ({
                    title: `Play ${this.getRevealedCard(outerContext).title} for free. If you do, your opponent creates ${this.getRevealedCard(outerContext).cost} Credit tokens.`,
                    optional: true,
                    canBeTriggeredBy: EnumHelpers.asRelativePlayer(innerContext.target, outerContext.player),
                    immediateEffect: AbilityHelper.immediateEffects.playCardFromOutOfPlay({
                        target: this.getRevealedCard(outerContext),
                        playAsType: WildcardCardType.Any,
                        adjustCost: { costAdjustType: CostAdjustType.Free },
                    }),
                    ifYouDo: this.buildDifferentPlayerCreatesCreditsStep(
                        outerContext.game.getSurvivingPlayers().filter((player) => player !== innerContext.target),
                        this.getRevealedCard(outerContext).cost, outerContext, AbilityHelper
                    )
                })
            })
        });
    }

    /** "a different player creates Credit tokens": the players other than the one who played the card are `otherPlayers` */
    private buildDifferentPlayerCreatesCreditsStep(otherPlayers: Player[], amount: number, outerContext: AbilityContext, AbilityHelper: IAbilityHelper): IIfYouDoAbilityPropsWithSystems<TriggeredAbilityContext<this>> {
        if (otherPlayers.length === 1) {
            return {
                title: `Create ${amount} Credit tokens`,
                canBeTriggeredBy: EnumHelpers.asRelativePlayer(otherPlayers[0], outerContext.player),
                immediateEffect: AbilityHelper.immediateEffects.createCreditToken({
                    target: otherPlayers[0],
                    amount,
                })
            };
        }

        // "a different player" is picked by this ability's controller (CR 11.4.2), whoever played the card
        return {
            title: `Choose a different player to create ${amount} Credit tokens`,
            targetResolver: {
                mode: TargetMode.Select,
                choosingPlayer: () => outerContext.player,
                activePromptTitle: `Choose a player to create ${amount} Credit tokens`,
                choices: Object.fromEntries(otherPlayers.map((player) => [
                    player.name,
                    AbilityHelper.immediateEffects.createCreditToken({ target: player, amount })
                ]))
            }
        };
    }

    private getRevealedCard(context: AbilityContext): IPlayableCard {
        return context.events[0].card[0];
    }

    private cardCanBePlayedBySomePlayer(card: IPlayableCard, context: AbilityContext, AbilityHelper: IAbilityHelper): boolean {
        const playFromOutOfPlaySystem = AbilityHelper.immediateEffects.playCardFromOutOfPlay({
            target: card,
            playAsType: WildcardCardType.Any,
            adjustCost: { costAdjustType: CostAdjustType.Free },
        });

        return this.game.getPlayers().some((player) => {
            const playContext = context.createCopy({ player });
            return playFromOutOfPlaySystem.hasLegalTarget(playContext);
        });
    }
}