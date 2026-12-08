import type { IAbilityHelper } from '../../../AbilityHelper';
import type { INonLeaderUnitAbilityRegistrar } from '../../../core/card/AbilityRegistrationInterfaces';
import { NonLeaderUnitCard } from '../../../core/card/NonLeaderUnitCard';
import type { AbilityContext } from '../../../core/ability/AbilityContext';
import type { Player } from '../../../core/Player';

export default class ChioFainFourArmedSlicer extends NonLeaderUnitCard {
    protected override getImplementationId() {
        return {
            id: '3569658495',
            internalName: 'chio-fain#fourarmed-slicer'
        };
    }

    public override setupCardAbilities(registrar: INonLeaderUnitAbilityRegistrar, AbilityHelper: IAbilityHelper) {
        registrar.addOnAttackAbility({
            title: 'Both players draw a card',
            optional: true,
            immediateEffect: AbilityHelper.immediateEffects.conditional({
                // with two players, "choose 2 players" can only be both of them
                condition: (context) => context.game.isMultiplayer,
                // exactly 2 players: one choice per pair of players
                onTrue: AbilityHelper.immediateEffects.chooseModalEffects((context) => ({
                    amountOfChoices: 1,
                    choices: Object.fromEntries(this.pairsOfPlayers(context).map(([first, second]) => [
                        `${first === context.player ? 'You' : first.name} and ${second.name}`,
                        AbilityHelper.immediateEffects.draw({ target: [first, second], amount: 1 })
                    ]))
                })),
                onFalse: AbilityHelper.immediateEffects.draw((context) => ({
                    target: [context.player, ...context.player.opponents],
                    amount: 1
                }))
            })
        });
    }

    /** Every pair of players still in the game, the controller's own pairs first */
    private pairsOfPlayers(context: AbilityContext): [Player, Player][] {
        const players = context.game.getPlayersInSeatOrderFrom(context.player).filter((player) => !player.eliminated);
        return players.flatMap((first, index) => players.slice(index + 1).map((second): [Player, Player] => [first, second]));
    }
}