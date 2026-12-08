import type { IAbilityHelper } from '../../../AbilityHelper';
import type { TriggeredAbilityContext } from '../../../core/ability/TriggeredAbilityContext';
import type { INonLeaderUnitAbilityRegistrar } from '../../../core/card/AbilityRegistrationInterfaces';
import { NonLeaderUnitCard } from '../../../core/card/NonLeaderUnitCard';
import { RelativePlayer, WildcardCardType } from '../../../core/Constants';
import type { ICardTargetsResolver } from '../../../TargetInterfaces';

export default class ZitonMojSowingChaos extends NonLeaderUnitCard {
    protected override getImplementationId() {
        return {
            id: '4124659733',
            internalName: 'ziton-moj#sowing-chaos',
        };
    }

    public override setupCardAbilities(registrar: INonLeaderUnitAbilityRegistrar, abilityHelper: IAbilityHelper) {
        // one enemy target per opponent, clockwise. A resolver whose opponent is not in the game has no legal target and is skipped
        const enemyUnitOf = (opponentIndex: number): ICardTargetsResolver<TriggeredAbilityContext<NonLeaderUnitCard>> => ({
            cardTypeFilter: WildcardCardType.Unit,
            controller: RelativePlayer.Opponent,
            cardCondition: (card, context) => card.controller === context.player.opponents[opponentIndex],
            immediateEffect: abilityHelper.immediateEffects.damage({ amount: 1 }),
        });

        registrar.addOnAttackAbility({
            title: 'For each player, deal 1 damage to a unit that player controls',
            targetResolvers: {
                friendlyUnit: {
                    cardTypeFilter: WildcardCardType.Unit,
                    controller: RelativePlayer.Self,
                    immediateEffect: abilityHelper.immediateEffects.damage({ amount: 1 }),
                },
                enemyUnit: enemyUnitOf(0),
                secondEnemyUnit: enemyUnitOf(1),
                thirdEnemyUnit: enemyUnitOf(2),
            }
        });
    }
}
