import type { IAbilityHelper } from '../../../AbilityHelper';
import type { IUpgradeAbilityRegistrar } from '../../../core/card/AbilityRegistrationInterfaces';
import { UpgradeCard } from '../../../core/card/UpgradeCard';
import { TargetMode } from '../../../core/Constants';

export default class StolenStarpathUnit extends UpgradeCard {
    protected override getImplementationId () {
        return {
            id: '4966696528',
            internalName: 'stolen-starpath-unit',
        };
    }

    public override setupCardAbilities (registrar: IUpgradeAbilityRegistrar, abilityHelper: IAbilityHelper) {
        registrar.addGainOnAttackAbilityTargetingAttached({
            title: 'Name a card, reveal opponent\'s hand, and create a Spy token for each card with that name',
            targetResolver: {
                mode: TargetMode.DropdownList,
                options: this.game.playableCardTitles,
                condition: (context) => context.source.isUnit() && context.source.activeAttack?.getDefendingPlayer().hand.length > 0   // skip ability if the defending player has no cards in hand
            },
            then: (thenContext) => ({
                title: 'An opponent reveals their hand. Create a Spy token for each card in their hand with that name',
                thenCondition: () => thenContext.event.attack.getDefendingPlayer().hand.length > 0,   // skip ability if the defending player has no cards in hand
                immediateEffect: abilityHelper.immediateEffects.sequential([
                    abilityHelper.immediateEffects.reveal(() => ({
                        target: thenContext.event.attack.getDefendingPlayer().hand,
                        useDisplayPrompt: true
                    })),
                    abilityHelper.immediateEffects.createSpy(() => ({
                        amount: thenContext.event.attack.getDefendingPlayer().hand.filter((x) => x.title === thenContext.select).length,
                    }))
                ])
            })
        });
    }
}
