import type { AbilityContext } from '../core/ability/AbilityContext';
import { GameStateChangeRequired, MetaEventName } from '../core/Constants';
import type { GameEvent } from '../core/event/GameEvent';
import type { GameSystem, IGameSystemProperties } from '../core/gameSystem/GameSystem';
import { AggregateSystem } from '../core/gameSystem/AggregateSystem';
import type { Player } from '../core/Player';
import type { Card } from '../core/card/Card';

export interface IForEachOpponentSystemProperties<TContext extends AbilityContext = AbilityContext> extends IGameSystemProperties {

    /** Resolved once for each opponent. While it resolves for an opponent, `context.opponent` is that opponent. */
    innerSystem: GameSystem<TContext>;

    /**
     * For text that says "each player" where the controller's own part is written separately: also resolve for the
     * controller's Doubles teammate, who is another player but not an opponent. Default false.
     */
    includeTeammate?: boolean;
}

/**
 * Meta-system for "each opponent ..." text in which every opponent makes a choice of their own or is affected
 * through `context.opponent` (CR 11.4.2: a player's "opponents" are each other player in the game). The inner
 * system is resolved once per opponent, clockwise from the ability's controller, with a copy of the context whose
 * chosen opponent is that player; the events of every opponent resolve together.
 *
 * With a single opponent the inner system is resolved exactly as if it had been used directly.
 */
export class ForEachOpponentSystem<TContext extends AbilityContext = AbilityContext> extends AggregateSystem<TContext, IForEachOpponentSystemProperties<TContext>> {
    public override readonly eventName = MetaEventName.ForEachOpponent;

    public override getInnerSystems(properties: IForEachOpponentSystemProperties<TContext>) {
        return [properties.innerSystem];
    }

    public override getEffectMessage(context: TContext, additionalProperties: Partial<IForEachOpponentSystemProperties<TContext>> = {}): [string, any[]] {
        const properties = this.generatePropertiesFromContext(context, additionalProperties);
        const contexts = this.contextsFor(properties, context);

        if (contexts.length === 1) {
            return properties.innerSystem.getEffectMessage(contexts[0]);
        }
        return ['resolve an effect for each of {0}', [contexts.map((opponentContext) => opponentContext.opponent)]];
    }

    public override canAffectInternal(target: Player | Card, context: TContext, additionalProperties: Partial<IForEachOpponentSystemProperties<TContext>> = {}, mustChangeGameState = GameStateChangeRequired.None): boolean {
        const properties = this.generatePropertiesFromContext(context, additionalProperties);

        return this.contextsFor(properties, context)
            .some((opponentContext) => properties.innerSystem.canAffect(target, opponentContext, additionalProperties, mustChangeGameState));
    }

    public override hasLegalTarget(context: TContext, additionalProperties: Partial<IForEachOpponentSystemProperties<TContext>> = {}, mustChangeGameState = GameStateChangeRequired.None): boolean {
        const properties = this.generatePropertiesFromContext(context, additionalProperties);

        return this.contextsFor(properties, context)
            .some((opponentContext) => properties.innerSystem.hasLegalTarget(opponentContext, additionalProperties, mustChangeGameState));
    }

    public override queueGenerateEventGameSteps(events: GameEvent[], context: TContext, additionalProperties: Partial<IForEachOpponentSystemProperties<TContext>> = {}): void {
        const properties = this.generatePropertiesFromContext(context, additionalProperties);
        const contexts = this.contextsFor(properties, context);

        if (contexts.length === 1 && contexts[0] === context) {
            properties.innerSystem.queueGenerateEventGameSteps(events, context, additionalProperties);
            return;
        }

        // CR 11.4.3: when the players make their choices one after another, the controller chooses the order. It is only
        // asked when two or more of them have a choice to make; otherwise they go clockwise.
        const choosers = contexts.filter((opponentContext) =>
            properties.innerSystem.hasLegalTarget(opponentContext, additionalProperties, GameStateChangeRequired.MustFullyOrPartiallyResolve) &&
            properties.innerSystem.hasTargetsChosenByPlayer(opponentContext, opponentContext.opponent, additionalProperties)
        );
        const order: TContext[] = [];
        if (choosers.length > 1) {
            this.queueChooseOrder(context, [...contexts], order);
        } else {
            order.push(...contexts);
        }

        context.game.queueSimpleStep(() => {
            for (const opponentContext of order) {
                context.game.queueSimpleStep(() => {
                    // an earlier opponent's choice may have left nothing for this one to do
                    if (!opponentContext.opponent.eliminated && properties.innerSystem.hasLegalTarget(opponentContext, additionalProperties)) {
                        properties.innerSystem.queueGenerateEventGameSteps(events, opponentContext, additionalProperties);
                    }
                }, `resolve ${properties.innerSystem.name} for ${opponentContext.opponent.name}`);
            }
        }, `resolve ${properties.innerSystem.name} for each opponent`);
    }

    /** Asks the controller which player goes next until one is left, appending to `order` */
    private queueChooseOrder(context: TContext, remaining: TContext[], order: TContext[]): void {
        context.game.queueSimpleStep(() => {
            if (remaining.length <= 1) {
                order.push(...remaining);
                return;
            }

            context.game.promptWithHandlerMenu(context.player, {
                activePromptTitle: `${context.source.title}: choose which player ${order.length === 0 ? 'goes first' : 'goes next'}`,
                waitingPromptTitle: 'Waiting for opponent to choose the order of players',
                context,
                source: context.source,
                choices: remaining.map((opponentContext) => opponentContext.opponent.name),
                handlers: remaining.map((opponentContext) => () => {
                    order.push(opponentContext);
                    this.queueChooseOrder(context, remaining.filter((other) => other !== opponentContext), order);
                    return true;
                }),
            });
        }, 'choose the order of players');
    }

    public override hasTargetsChosenByPlayer(context: TContext, player: Player = context.player, additionalProperties: Partial<IForEachOpponentSystemProperties<TContext>> = {}): boolean {
        const properties = this.generatePropertiesFromContext(context, additionalProperties);

        return this.contextsFor(properties, context)
            .some((opponentContext) => properties.innerSystem.hasTargetsChosenByPlayer(opponentContext, player, additionalProperties));
    }

    /** One context per affected player, in which that player is `context.opponent`. A lone opponent uses the ability's own context. */
    private contextsFor(properties: IForEachOpponentSystemProperties<TContext>, context: TContext): TContext[] {
        const players = [...context.player.opponents];

        const teammate = context.player.teammate;
        if (properties.includeTeammate && teammate && !teammate.eliminated) {
            players.unshift(teammate);
        }

        if (players.length === 1 && players[0] === context.opponent) {
            return [context];
        }

        return players.map((player) => {
            const opponentContext = context.copy() as TContext;
            opponentContext.chosenOpponent = player;
            return opponentContext;
        });
    }
}
