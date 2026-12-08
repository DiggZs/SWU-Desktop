import type { IAbilityHelper } from '../../../AbilityHelper';
import type { IUpgradeAbilityRegistrar } from '../../../core/card/AbilityRegistrationInterfaces';
import { UpgradeCard } from '../../../core/card/UpgradeCard';
import { DefeatCardSystem } from '../../../gameSystems/DefeatCardSystem';

export default class Ruthlessness extends UpgradeCard {
    protected override getImplementationId() {
        return {
            id: '4897501399',
            internalName: 'ruthlessness',
        };
    }

    public override setupCardAbilities(registrar: IUpgradeAbilityRegistrar, AbilityHelper: IAbilityHelper) {
        registrar.addGainTriggeredAbilityTargetingAttached({
            title: 'Deal 2 damage to the defending player’s base',
            when: {
                onCardDefeated: (event, context) =>
                    event.isDefeatedByAttacker && DefeatCardSystem.defeatSourceCard(event) === context.source
            },
            immediateEffect: AbilityHelper.immediateEffects.damage((context) => ({
                amount: 2,
                // The defeat came from the attached unit's attack (its combat damage or one of its On Attack abilities), so
                // the defending player is that attack's. Outside an attack the defeated unit's controller stands in.
                target: (
                    context.event.defeatSource?.attack?.getDefendingPlayer() ??
                    (context.source as any).activeAttack?.getDefendingPlayer() ??
                    context.event.lastKnownInformation?.controller ??
                    context.opponent
                ).base
            }))
        });
    }
}
