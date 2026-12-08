import type { IAbilityHelper } from '../../../AbilityHelper';
import { EventCard } from '../../../core/card/EventCard';
import type { IEventAbilityRegistrar } from '../../../core/card/AbilityRegistrationInterfaces';
import { RelativePlayer, ZoneName } from '../../../core/Constants';

export default class AirSuperiority extends EventCard {
    protected override getImplementationId() {
        return {
            id: '6410144226',
            internalName: 'air-superiority',
        };
    }

    public override setupCardAbilities(registrar: IEventAbilityRegistrar, AbilityHelper: IAbilityHelper) {
        registrar.setEventAbility({
            title: 'Deal 4 damage to a enemy ground unit',
            chooseOpponent: true,
            immediateEffect: AbilityHelper.immediateEffects.conditional({
                condition: (context) => context.player.getArenaUnits({ arena: ZoneName.SpaceArena }).length > context.opponent.getArenaUnits({ arena: ZoneName.SpaceArena }).length,
                onTrue: AbilityHelper.immediateEffects.selectCard({
                    controller: RelativePlayer.Opponent,
                    zoneFilter: ZoneName.GroundArena,
                    cardCondition: (card, context) => card.controller === context.opponent,
                    immediateEffect: AbilityHelper.immediateEffects.damage({ amount: 4 })
                }),
            })
        });
    }
}

