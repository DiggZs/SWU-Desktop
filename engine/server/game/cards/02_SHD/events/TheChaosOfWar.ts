import type { IAbilityHelper } from '../../../AbilityHelper';
import { EventCard } from '../../../core/card/EventCard';
import type { IEventAbilityRegistrar } from '../../../core/card/AbilityRegistrationInterfaces';

export default class TheChaosOfWar extends EventCard {
    protected override getImplementationId() {
        return {
            id: '8090818642',
            internalName: 'the-chaos-of-war',
        };
    }

    public override setupCardAbilities(registrar: IEventAbilityRegistrar, AbilityHelper: IAbilityHelper) {
        registrar.setEventAbility({
            title: 'Deal damage to each player’s base equal to the number of cards in that player’s hand.',
            immediateEffect: AbilityHelper.immediateEffects.simultaneous((context) =>
                [context.player, ...context.player.opponents].map((player) =>
                    AbilityHelper.immediateEffects.damage({
                        amount: player.hand.length,
                        target: player.base,
                    })
                )
            ),
        });
    }
}
