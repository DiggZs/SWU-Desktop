import type { IAbilityHelper } from '../../../AbilityHelper';
import type { IEventAbilityRegistrar } from '../../../core/card/AbilityRegistrationInterfaces';
import { EventCard } from '../../../core/card/EventCard';
import type { Player } from '../../../core/Player';

export default class RevealIntentions extends EventCard {
    protected override getImplementationId() {
        return {
            id: '0706465142',
            internalName: 'reveal-intentions',
        };
    }

    public override setupCardAbilities(registrar: IEventAbilityRegistrar, abilityHelper: IAbilityHelper): void {
        registrar.setEventAbility({
            title: 'Each player reveals their hand and their opponent discards a card from it. Then, each player draws a card',
            immediateEffect: abilityHelper.immediateEffects.sequential((context) => {
                // "In player order": clockwise, starting with the player who played this event
                const players = [context.player, ...context.player.opponents];

                // With two players, each hand is seen by the one player it is revealed to, who discards from it. With more,
                // every hand is revealed to the whole table first.
                const revealHands = context.game.getSurvivingPlayers().length > 2
                    ? players
                        .filter((player) => player.hand.length > 0)
                        .map((player) => abilityHelper.immediateEffects.reveal({ target: player.hand, useDisplayPrompt: false }))
                    : [];

                return [
                    ...revealHands,
                    ...players.map((player) =>
                        abilityHelper.immediateEffects.lookAtAndSelectCard(() => ({
                            activePromptTitle: 'Discard a card from opponent\'s hand',
                            target: this.playerToTheRightOf(player).hand,
                            player: player,
                            canChooseFewer: false,
                            immediateEffect: abilityHelper.immediateEffects.discardSpecificCard(),
                        }))
                    ),
                    abilityHelper.immediateEffects.draw({ target: players }),
                ];
            })
        });
    }

    /** The player before `player` in the clockwise seat order: the last of their opponents, which are listed clockwise from them */
    private playerToTheRightOf(player: Player): Player {
        const opponents = player.opponents;
        return opponents[opponents.length - 1];
    }
}
