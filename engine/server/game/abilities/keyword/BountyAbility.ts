import type { AbilityContext } from '../../core/ability/AbilityContext';
import type { TriggeredAbilityContext } from '../../core/ability/TriggeredAbilityContext';
import type { Player } from '../../core/Player';
import { TriggeredAbilityBase } from '../../core/ability/TriggeredAbility';
import type { Card } from '../../core/card/Card';
import type { IUnitCard } from '../../core/card/propertyMixins/UnitProperties';
import { EventName, KeywordName, RelativePlayer, SubStepCheck, WildcardZoneName } from '../../core/Constants';
import { GameEvent } from '../../core/event/GameEvent';
import type { Game } from '../../core/Game';
import { Contract } from '../../core/utils/Contract';
import { TextHelper } from '../../core/utils/TextHelper';
import type { ITriggeredAbilityBaseProps } from '../../Interfaces';

import { registerState } from '../../core/GameObjectUtils';

export type IResolvedBountyProperties = Omit<ITriggeredAbilityBaseProps, 'canBeTriggeredBy'> & {
    bountySource?: IUnitCard;
};

/**
 * Extension of {@link TriggeredAbilityBase} to handle bounties. The major difference is that it emits an
 * `onBountyCollected` event with the properties for the bounty ability (used for Bossk leader ability).
 * This event is emitted regardless of whether the bounty's actual effects will change game state.
 */
@registerState()
export class BountyAbility extends TriggeredAbilityBase {
    public readonly keyword: KeywordName = KeywordName.Bounty;

    private readonly bountyProperties: IResolvedBountyProperties;

    public constructor(
        game: Game,
        card: Card,
        properties: Omit<ITriggeredAbilityBaseProps, 'canBeTriggeredBy'>,
    ) {
        Contract.assertTrue(card.isUnit() || card.isDeployableLeader());

        const { title, optional } = properties;

        const fullProps = {
            ...properties,
            title: `Collect ${TextHelper.Bounty}: ${title}`,
            // 7.5.13.E : Resolving a Bounty ability is optional. If a player chooses not to resolve a Bounty ability, they are not considered to have collected that Bounty.
            // however, we do allow overriding the optional behavior in some special cases (e.g. for readying resources or Bossk ability)
            optional: optional ?? true,
            when: {
                onCardDefeated: (event, context) => event.card === context.source,
                onCardCaptured: (event, context) => event.card === context.source
            },
            canBeTriggeredBy: RelativePlayer.Opponent,
            zoneFilter: WildcardZoneName.AnyArena
        };

        super(game, card, fullProps);

        this.canResolveWithoutLegalTargets = true;

        this.bountyProperties = { ...properties, bountySource: card };
    }

    /**
     * CR Bounty 13.f-g: an opponent of the unit's controller collects it. With more than two players that is the opponent
     * who defeated or captured the unit; when none did (its controller did, or nobody was responsible), the controller
     * chooses the opponent. Until they have, the trigger waits with the controller ({@link needsCollectorChoice}).
     * Doubles (the user's ruling; the rules do not cover it): a teammate who defeated or captured the unit collects it.
     */
    protected override controllerMeetsRequirements(context: TriggeredAbilityContext): boolean {
        if (!this.game.isMultiplayer) {
            return super.controllerMeetsRequirements(context);
        }

        const controller = this.getTriggerController(context);
        if (context.bountyCollector) {
            return context.player === context.bountyCollector && controller.isOpponentOf(context.player);
        }

        const teammateCollector = this.getTeammateCollector(context, controller);
        if (teammateCollector) {
            return context.player === teammateCollector;
        }

        const collector = this.getResponsibleOpponent(context, controller) ??
          (controller.opponents.length === 1 ? controller.opponents[0] : null);
        return context.player === (collector ?? controller);
    }

    /** Whether `context` is the trigger held by the unit's controller until they choose which opponent collects the Bounty */
    public needsCollectorChoice(context: TriggeredAbilityContext): boolean {
        const controller = this.getTriggerController(context);
        return this.game.isMultiplayer && !context.bountyCollector && context.player === controller &&
          !this.getTeammateCollector(context, controller);
    }

    /** Doubles: the controller's teammate, if they are the one who defeated or captured the unit */
    private getTeammateCollector(context: TriggeredAbilityContext, controller: Player): Player | null {
        const responsiblePlayer = this.getResponsiblePlayer(context);
        return this.game.isDoubles && responsiblePlayer && controller.isTeammateOf(responsiblePlayer) ? responsiblePlayer : null;
    }

    /** The context in which `collector` collects the Bounty that `context` held for the controller's choice */
    public createCollectorContext(context: TriggeredAbilityContext, collector: Player): TriggeredAbilityContext {
        const collectorContext = this.createContext(collector, context.event);
        collectorContext.bountyCollector = collector;
        return collectorContext;
    }

    // Bounty abilities always have some game effect because we always do "collecting the bounty" / emitting the onBountyCollected event
    public override hasAnyLegalEffects(context, includeSubSteps = SubStepCheck.None) {
        return true;
    }

    public override queueEventsForSystems(context: AbilityContext) {
        super.queueEventsForSystems(context);

        const bountyEvent = new GameEvent(
            EventName.OnBountyCollected,
            context,
            {
                card: this.card,
                bountyProperties: this.bountyProperties
            }
        );

        context.events.push(bountyEvent);
    }

    public override displayMessage(context: AbilityContext): void {
        return super.displayMessage(context, `collects the "${this.bountyProperties.title}" bounty on`);
    }
}
