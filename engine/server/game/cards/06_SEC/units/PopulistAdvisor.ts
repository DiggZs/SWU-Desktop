import type { IAbilityHelper } from '../../../AbilityHelper';
import type { INonLeaderUnitAbilityRegistrar } from '../../../core/card/AbilityRegistrationInterfaces';
import { NonLeaderUnitCard } from '../../../core/card/NonLeaderUnitCard';
import { DamageType, KeywordName } from '../../../core/Constants';
import { TextHelper } from '../../../core/utils/TextHelper';

export default class PopulistAdvisor extends NonLeaderUnitCard {
    protected override getImplementationId () {
        return {
            id: '5037262613',
            internalName: 'populist-advisor',
        };
    }

    public override setupCardAbilities (registrar: INonLeaderUnitAbilityRegistrar, AbilityHelper: IAbilityHelper) {
        registrar.addTriggeredAbility({
            title: `This unit gains ${TextHelper.Sentinel} for this phase`,
            when: {
                onDamageDealt: (event, context) =>
                    !context.player.isFriendlyTo(event.damageSource?.attack?.attacker?.controller) &&
                    ((event.type === DamageType.Combat && event.damageSource.attack.getAllTargets().some((target) => target === context.player.base)) ||
                      event.type === DamageType.Overwhelm)
            },
            immediateEffect: AbilityHelper.immediateEffects.forThisPhaseCardEffect({
                effect: AbilityHelper.ongoingEffects.gainKeyword(KeywordName.Sentinel)
            })
        });
    }
}