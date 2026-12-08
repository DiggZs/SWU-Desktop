import type { AbilityContext } from '../core/ability/AbilityContext';
import type { Card } from '../core/card/Card';
import { DamageType, EffectName, MetaEventName, RelativePlayer, WildcardRelativePlayer } from '../core/Constants';
import type { Player } from '../core/Player';
import type { DistributePromptType } from '../core/gameSteps/PromptInterfaces';
import { StatefulPromptType } from '../core/gameSteps/PromptInterfaces';
import { DamageSystem } from './DamageSystem';
import type { IDistributeAmongTargetsSystemProperties } from './DistributeAmongTargetsSystem';
import { DistributeAmongTargetsSystem } from './DistributeAmongTargetsSystem';

export type IDistributeIndirectDamageToCardsSystemProperties<TContext extends AbilityContext = AbilityContext> =
  Omit<IDistributeAmongTargetsSystemProperties<TContext>, 'canChooseNoTargets' | 'controller' | 'maxTargets'> & {

      /** The player the indirect damage is dealt to: only their units and base can take it */
      targetPlayer?: Player;
  };

/**
 * System for distributing indirect damage among target cards.
 * Will prompt the user to select where to put the damage (unless auto-selecting a single target is possible).
 */
export class DistributeIndirectDamageToCardsSystem<TContext extends AbilityContext = AbilityContext> extends DistributeAmongTargetsSystem<TContext> {
    public override readonly eventName = MetaEventName.DistributeIndirectDamageToCards;
    public override readonly name = 'distributeIndirectDamageToCards';

    public override promptType: DistributePromptType = StatefulPromptType.DistributeIndirectDamage;

    private readonly targetPlayer: Player | null;

    public constructor(properties: IDistributeIndirectDamageToCardsSystemProperties<TContext>) {
        const { targetPlayer, ...distributeProperties } = properties;
        super({
            ...distributeProperties,
            // with several opponents (or a Doubles teammate) "an opponent's cards" is too wide: exactly this player's
            ...(targetPlayer ? { cardCondition: (card: Card) => card.controller === targetPlayer } : {}),
            canChooseNoTargets: false,
            maxTargets: null,
        });
        this.targetPlayer = targetPlayer ?? null;
    }

    protected override generateEffectSystem(target: Card = null, amount = 1): DamageSystem {
        // the pending ability damage increase (e.g. Ty Yorrick) is already included in the distributed total
        return new DamageSystem({ type: DamageType.Ability, target, amount, isIndirect: true, ignoreAbilityDamageIncrease: true });
    }

    protected override canDistributeLessDefault(): boolean {
        return false;
    }

    protected override getDistributedAmountFromEvent(event): number {
        return event.damageDealt;
    }

    public override generatePropertiesFromContext(context: TContext, additionalProperties: Partial<IDistributeIndirectDamageToCardsSystemProperties<TContext>> = {}): IDistributeAmongTargetsSystemProperties<AbilityContext<Card>> {
        const properties = super.generatePropertiesFromContext(context, {
            ...additionalProperties,
            player: RelativePlayer.Opponent,
            controller: this.targetPlayer ? WildcardRelativePlayer.Any : (this.properties.player ?? RelativePlayer.Opponent),
        });

        if (context.player.assignIndirectDamageDealtToOpponents()) {
            properties.player = RelativePlayer.Self;
        }
        if (context.source.isUnit() && context.source.hasOngoingEffect(EffectName.AssignIndirectDamageDealtByUnit)) {
            properties.player = RelativePlayer.Self;
        }

        return properties;
    }

    protected override getDistributionNouns(): { singular: string } {
        return { singular: 'indirect damage' };
    }

    protected override getDistributionVerb(): string {
        return 'deal';
    }
}
