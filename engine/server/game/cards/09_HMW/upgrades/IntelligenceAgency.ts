import type { IAbilityHelper } from '../../../AbilityHelper';
import type { IUpgradeAbilityRegistrar } from '../../../core/card/AbilityRegistrationInterfaces';
import { UpgradeCard } from '../../../core/card/UpgradeCard';

export default class IntelligenceAgency extends UpgradeCard {
    protected override getImplementationId () {
        return {
            id: '5810314397',
            internalName: 'intelligence-agency',
        };
    }

    public override setupCardAbilities (registrar: IUpgradeAbilityRegistrar, abilityHelper: IAbilityHelper) {
        registrar.addGainConstantAbilityTargetingAttached({
            title: 'You may look at the top card of your deck at any time',
            gainCondition: (context) => context.source.parentCard?.isBase(),
            ongoingEffect: abilityHelper.ongoingEffects.canLookAtTopOfDeck()
        });

        registrar.addWhenPlayedAbility({
            title: 'Look at an opponent\'s hand',
            chooseOpponent: true,
            immediateEffect: abilityHelper.immediateEffects.lookAtAndSelectCard((context) => ({
                target: context.opponent.hand,
                immediateEffect: abilityHelper.immediateEffects.sequential([
                    abilityHelper.immediateEffects.discardSpecificCard(),
                    abilityHelper.immediateEffects.draw((context) => ({ target: context.opponent }))
                ])
            }))
        });
    }
}
