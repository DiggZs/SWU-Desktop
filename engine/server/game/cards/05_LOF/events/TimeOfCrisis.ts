import type { IAbilityHelper } from '../../../AbilityHelper';
import { EventCard } from '../../../core/card/EventCard';
import type { IEventAbilityRegistrar } from '../../../core/card/AbilityRegistrationInterfaces';
import { RelativePlayer, WildcardCardType, WildcardZoneName } from '../../../core/Constants';

export default class TimeOfCrisis extends EventCard {
    protected override getImplementationId() {
        return {
            id: '0466077140',
            internalName: 'time-of-crisis',
        };
    }

    public override setupCardAbilities(registrar: IEventAbilityRegistrar, AbilityHelper: IAbilityHelper) {
        registrar.setEventAbility({
            title: 'Each player chooses a unit they control. Deal 3 damage to each unit not chosen this way',
            immediateEffect: AbilityHelper.immediateEffects.simultaneous([
                this.chooseUnitAndDamageTheOthers(RelativePlayer.Self, AbilityHelper),
                // every other player chooses in turn; while one does, they are context.opponent
                AbilityHelper.immediateEffects.forEachOpponent({
                    includeTeammate: true,
                    innerSystem: this.chooseUnitAndDamageTheOthers(RelativePlayer.Opponent, AbilityHelper)
                })
            ])
        });
    }

    /** The player chooses a unit they control: each of their other units is one of the units "not chosen this way" */
    private chooseUnitAndDamageTheOthers(player: RelativePlayer, AbilityHelper: IAbilityHelper) {
        return AbilityHelper.immediateEffects.selectCard({
            player,
            cardTypeFilter: WildcardCardType.Unit,
            zoneFilter: WildcardZoneName.AnyArena,
            cardCondition: (card, context) => card.controller === (player === RelativePlayer.Self ? context.player : context.opponent),
            immediateEffect: AbilityHelper.immediateEffects.simultaneous([
                // a player chooses even when their only unit is the one they keep, which leaves nothing to damage
                AbilityHelper.immediateEffects.noAction({ hasLegalTarget: true }),
                AbilityHelper.immediateEffects.damage((context) => ({
                    amount: 3,
                    target: context.target?.controller.getArenaUnits({ condition: (card) => card !== context.target }) ?? []
                }))
            ])
        });
    }
}