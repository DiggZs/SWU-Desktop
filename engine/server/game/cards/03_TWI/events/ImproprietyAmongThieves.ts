import { EventCard } from '../../../core/card/EventCard';
import type { IEventAbilityRegistrar } from '../../../core/card/AbilityRegistrationInterfaces';
import type { IAbilityHelper } from '../../../AbilityHelper';
import { PhaseName, Stage, WildcardCardType, WildcardRelativePlayer, WildcardZoneName } from '../../../core/Constants';
import type { AbilityContext } from '../../../core/ability/AbilityContext';
import type { Card } from '../../../core/card/Card';
import type { Player } from '../../../core/Player';
import type { ICardTargetsResolver } from '../../../TargetInterfaces';

export default class ImproprietyAmongThieves extends EventCard {
    protected override getImplementationId() {
        return {
            id: '1302133998',
            internalName: 'impropriety-among-thieves'
        };
    }

    public override setupCardAbilities(registrar: IEventAbilityRegistrar, AbilityHelper: IAbilityHelper) {
        registrar.setEventAbility({
            title: 'Choose a ready non-leader unit controlled by each player.',
            targetResolvers: {
                friendlyUnit: {
                    ...this.unitControlledBy((context) => context.player),
                    activePromptTitle: 'Choose a friendly ready non-leader unit',
                },
                enemyUnit: {
                    ...this.unitControlledBy((context) => this.otherPlayers(context)[0]),
                    dependsOn: 'friendlyUnit',
                    activePromptTitle: (context) => (context.game.isMultiplayer
                        ? `Choose a ready non-leader unit controlled by ${this.otherPlayers(context)[0]?.name}`
                        : 'Choose an enemy ready non-leader unit'),
                    // Each chosen unit goes to the player on its controller's left (the next player clockwise), who has
                    // that controller "to their right". Nothing happens unless a unit was chosen for every player.
                    immediateEffect: AbilityHelper.immediateEffects.conditional({
                        // the units of a third and fourth player are only chosen after this one, so while targets are
                        // still being chosen there is nothing to hold against the choice
                        condition: (context) => context.stage !== Stage.Effect || this.chosenUnits(context).length === this.otherPlayers(context).length + 1,
                        onTrue: AbilityHelper.immediateEffects.simultaneous((context) => this.chosenUnits(context).flatMap((unit) => [
                            AbilityHelper.immediateEffects.takeControlOfUnit({
                                target: unit,
                                newController: context.game.getNextPlayerInSeatOrder(unit.controller),
                            }),
                            AbilityHelper.immediateEffects.delayedCardEffect({
                                title: 'Owner takes control',
                                target: unit,
                                when: {
                                    onPhaseStarted: (context) => context.phase === PhaseName.Regroup
                                },
                                immediateEffect: AbilityHelper.immediateEffects.takeControlOfUnit({
                                    newController: unit.owner,
                                    excludeLeaderUnit: false
                                })
                            })
                        ])),
                    }),
                },
                // with three or four players (or in Doubles), one more unit for each further player
                thirdUnit: {
                    ...this.unitControlledBy((context) => this.otherPlayers(context)[1]),
                    dependsOn: 'enemyUnit',
                    optional: true,
                    activePromptTitle: (context) => `Choose a ready non-leader unit controlled by ${this.otherPlayers(context)[1]?.name}`,
                },
                fourthUnit: {
                    ...this.unitControlledBy((context) => this.otherPlayers(context)[2]),
                    dependsOn: 'thirdUnit',
                    optional: true,
                    activePromptTitle: (context) => `Choose a ready non-leader unit controlled by ${this.otherPlayers(context)[2]?.name}`,
                },
            },
        });
    }

    /** A ready non-leader unit controlled by exactly the player `playerOf` names (in Doubles a teammate's units are friendly, but theirs) */
    private unitControlledBy(playerOf: (context: AbilityContext) => Player | undefined): ICardTargetsResolver<AbilityContext> {
        return {
            controller: WildcardRelativePlayer.Any,
            cardTypeFilter: WildcardCardType.NonLeaderUnit,
            zoneFilter: WildcardZoneName.AnyArena,
            cardCondition: (card, context) => card.controller === playerOf(context) && card.canBeExhausted() && !card.exhausted,
        };
    }

    /** The other players still in the game, clockwise from the player who played this event */
    private otherPlayers(context: AbilityContext): Player[] {
        return context.game.getPlayersInSeatOrderFrom(context.player).slice(1)
            .filter((player) => !player.eliminated);
    }

    private chosenUnits(context: AbilityContext): Card[] {
        return [context.targets.friendlyUnit, context.targets.enemyUnit, context.targets.thirdUnit, context.targets.fourthUnit]
            .flat()
            .filter((unit) => !!unit);
    }
}
