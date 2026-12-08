import type { IAbilityHelper } from '../../../AbilityHelper';
import type {
    ILeaderUnitAbilityRegistrar,
    ILeaderUnitLeaderSideAbilityRegistrar
} from '../../../core/card/AbilityRegistrationInterfaces';
import type { AbilityContext } from '../../../core/ability/AbilityContext';
import { LeaderUnitCard } from '../../../core/card/LeaderUnitCard';
import { TargetMode } from '../../../core/Constants';
import type { Player } from '../../../core/Player';
import type { IChoicesInterface } from '../../../TargetInterfaces';

export default class CountDookuOfferingAid extends LeaderUnitCard {
    protected override getImplementationId() {
        return {
            id: '7416439679',
            internalName: 'count-dooku#offering-aid',
        };
    }

    protected override setupLeaderSideAbilities(registrar: ILeaderUnitLeaderSideAbilityRegistrar, abilityHelper: IAbilityHelper) {
        registrar.addActionAbility({
            title: 'Both players heal 1 damage from their base and create a Battle Droid token',
            cost: [abilityHelper.costs.exhaustSelf()],
            // "Choose 2 players": one choice per pair of players. With 2 players the only pair is chosen without a prompt
            targetResolver: {
                activePromptTitle: 'Choose 2 players',
                mode: TargetMode.Select,
                choices: (context) => this.buildPlayerPairChoices(context, abilityHelper),
            }
        });
    }

    private buildPlayerPairChoices(context: AbilityContext, abilityHelper: IAbilityHelper): IChoicesInterface {
        const players = [context.player, ...context.player.opponents];
        const nameOf = (player: Player) => (player === context.player ? 'You' : player.name);

        const choices: IChoicesInterface = {};
        for (let first = 0; first < players.length; first++) {
            for (let second = first + 1; second < players.length; second++) {
                const pair = [players[first], players[second]];
                choices[`${nameOf(pair[0])} and ${nameOf(pair[1])}`] = abilityHelper.immediateEffects.simultaneous([
                    abilityHelper.immediateEffects.heal({
                        amount: 1,
                        target: pair.map((player) => player.base)
                    }),
                    abilityHelper.immediateEffects.createBattleDroid({
                        amount: 1,
                        target: pair
                    }),
                ]);
            }
        }
        return choices;
    }

    protected override setupLeaderUnitSideAbilities(registrar: ILeaderUnitAbilityRegistrar, abilityHelper: IAbilityHelper) {
        registrar.addOnAttackAbility({
            title: 'Create 2 Battle Droid tokens',
            immediateEffect: abilityHelper.immediateEffects.createBattleDroid({ amount: 2 })
        });
    }
}
