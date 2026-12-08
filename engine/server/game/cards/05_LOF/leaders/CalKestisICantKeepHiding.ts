import type { IAbilityHelper } from '../../../AbilityHelper';
import type { ILeaderUnitAbilityRegistrar, ILeaderUnitLeaderSideAbilityRegistrar } from '../../../core/card/AbilityRegistrationInterfaces';
import { LeaderUnitCard } from '../../../core/card/LeaderUnitCard';
import { RelativePlayer, WildcardCardType } from '../../../core/Constants';

export default class CalKestisICantKeepHiding extends LeaderUnitCard {
    protected override getImplementationId() {
        return {
            id: '6677799440',
            internalName: 'cal-kestis#i-cant-keep-hiding',
        };
    }

    protected override setupLeaderSideAbilities(registrar: ILeaderUnitLeaderSideAbilityRegistrar, AbilityHelper: IAbilityHelper) {
        registrar.addActionAbility({
            title: 'An opponent chooses a ready unit they control. Exhaust that unit',
            chooseOpponent: true,
            cost: [AbilityHelper.costs.exhaustSelf(), AbilityHelper.costs.useTheForce()],
            targetResolver: {
                choosingPlayer: RelativePlayer.Opponent,
                controller: RelativePlayer.Opponent,
                cardTypeFilter: WildcardCardType.Unit,
                cardCondition: (card, context) => card.controller === context.opponent && card.canBeExhausted() && !card.exhausted,
                immediateEffect: AbilityHelper.immediateEffects.exhaust()
            },
        });
    }

    protected override setupLeaderUnitSideAbilities(registrar: ILeaderUnitAbilityRegistrar, AbilityHelper: IAbilityHelper) {
        registrar.addOnAttackAbility({
            title: 'An opponent chooses a ready unit they control. Exhaust that unit',
            chooseOpponent: true,
            targetResolver: {
                choosingPlayer: RelativePlayer.Opponent,
                controller: RelativePlayer.Opponent,
                cardTypeFilter: WildcardCardType.Unit,
                cardCondition: (card, context) => card.controller === context.opponent && card.canBeExhausted() && !card.exhausted,
                immediateEffect: AbilityHelper.immediateEffects.exhaust()
            },
        });
    }
}
