import { EnumHelpers } from '../core/utils/EnumHelpers.js';
import { Helpers } from '../core/utils/Helpers.js';
import type { AbilityContext } from '../core/ability/AbilityContext.js';
import { EffectName, EventName } from '../core/Constants.js';
import type { GameEvent } from '../core/event/GameEvent.js';
import type { IPlayerTargetSystemProperties } from '../core/gameSystem/PlayerTargetSystem.js';
import { PlayerTargetSystem } from '../core/gameSystem/PlayerTargetSystem.js';
import type { Player } from '../core/Player.js';
import { DistributeIndirectDamageToCardsSystem } from './DistributeIndirectDamageToCardsSystem.js';
import type { IndirectDamageModifier } from '../core/ongoingEffect/effectImpl/IndirectDamageModifier.js';

export interface IIndirectDamageToPlayerProperties extends IPlayerTargetSystemProperties {
    amount: number;
}

export class IndirectDamageToPlayerSystem<TContext extends AbilityContext = AbilityContext> extends PlayerTargetSystem<TContext, IIndirectDamageToPlayerProperties> {
    public override readonly name = 'indirectDamageToPlayer';
    public override readonly eventName = EventName.OnIndirectDamageDealtToPlayer;

    protected override defaultProperties: IIndirectDamageToPlayerProperties = {
        amount: null,
    };

    // eslint-disable-next-line @typescript-eslint/no-empty-function
    public eventHandler(): void {}

    public override queueGenerateEventGameSteps(events: GameEvent[], context: TContext, additionalProperties?: Partial<IIndirectDamageToPlayerProperties>): void {
        super.queueGenerateEventGameSteps(events, context, additionalProperties);

        const properties = this.generatePropertiesFromContext(context, additionalProperties);

        for (const targetPlayer of Helpers.asArray(properties.target) as Player[]) {
            const indirectDamageAmount = this.calculateIndirectDamageAmount(properties.amount, context, targetPlayer);

            new DistributeIndirectDamageToCardsSystem({
                amountToDistribute: indirectDamageAmount,
                player: EnumHelpers.asRelativePlayer(targetPlayer, context.player),
                targetPlayer,
            }).queueGenerateEventGameSteps(events, this.contextForTarget(targetPlayer, context));
        }
    }

    /**
     * A context in which `targetPlayer` is "the opponent", so that with several opponents the damaged player is the
     * one who assigns the damage. The ability's own context when that is already so.
     */
    private contextForTarget(targetPlayer: Player, context: TContext): TContext {
        if (targetPlayer === context.player || context.player.opponents.length <= 1 || context.namedOpponent === targetPlayer) {
            return context;
        }

        const targetContext = context.copy() as TContext;
        targetContext.chosenOpponent = targetPlayer;
        return targetContext;
    }

    private calculateIndirectDamageAmount(baseAmount: number, context: TContext, targetPlayer: Player): number {
        return context.player
            .getOngoingEffectValues<IndirectDamageModifier>(EffectName.ModifyIndirectDamage)
            .reduce((totalIndirectDamage, value) =>
                totalIndirectDamage + (value.opponentsOnly && context.player === targetPlayer ? 0 : value.amount),
            baseAmount + context.pendingAbilityDamageIncrease);
    }

    public override getEffectMessage(context: TContext): [string, any[]] {
        const properties = this.generatePropertiesFromContext(context);
        const indirectDamageAmount = this.calculateIndirectDamageAmount(properties.amount, context, properties.target[0]);

        return ['deal {0} indirect damage to {1}', [indirectDamageAmount, this.getTargetMessage(properties.target, context)]];
    }

    public override canAffectInternal(player: Player, context: TContext, additionalProperties: Partial<IIndirectDamageToPlayerProperties> = {}): boolean {
        const properties = this.generatePropertiesFromContext(context, additionalProperties);

        if (properties.amount <= 0) {
            return false;
        }

        return super.canAffectInternal(player, context);
    }

    public override defaultTargets(context: TContext): Player[] {
        return [context.opponent];
    }

    protected override addPropertiesToEvent(event, player: Player, context: TContext, additionalProperties: Partial<IIndirectDamageToPlayerProperties>): void {
        super.addPropertiesToEvent(event, player, context, additionalProperties);

        const { amount } = this.generatePropertiesFromContext(context, additionalProperties);

        event.amount = amount;
    }
}
