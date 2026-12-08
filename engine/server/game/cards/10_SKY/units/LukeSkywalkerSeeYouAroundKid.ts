import type { IAbilityHelper } from '../../../AbilityHelper';
import type { INonLeaderUnitAbilityRegistrar } from '../../../core/card/AbilityRegistrationInterfaces';
import { NonLeaderUnitCard } from '../../../core/card/NonLeaderUnitCard';
import type { Arena } from '../../../core/Constants';
import { PhaseName, TargetMode, ZoneName } from '../../../core/Constants';

/**
 * Bolster 2 (the keyword is read from the card data). When Played: Choose an arena. Exhaust each other unit in that
 * arena. When the regroup phase starts: Defeat this unit.
 */
export default class LukeSkywalkerSeeYouAroundKid extends NonLeaderUnitCard {
    protected override getImplementationId() {
        return {
            id: 'luke-skywalker#see-you-around-kid-id',
            internalName: 'luke-skywalker#see-you-around-kid',
        };
    }

    public override setupCardAbilities(registrar: INonLeaderUnitAbilityRegistrar, AbilityHelper: IAbilityHelper) {
        registrar.addWhenPlayedAbility({
            title: 'Choose an arena. Exhaust each other unit in that arena',
            targetResolver: {
                mode: TargetMode.Select,
                activePromptTitle: 'Choose an arena',
                choices: {
                    ['Ground']: this.exhaustOthersIn(ZoneName.GroundArena, AbilityHelper),
                    ['Space']: this.exhaustOthersIn(ZoneName.SpaceArena, AbilityHelper),
                }
            }
        });

        registrar.addTriggeredAbility({
            title: 'Defeat this unit',
            when: {
                onPhaseStarted: (event) => event.phase === PhaseName.Regroup
            },
            immediateEffect: AbilityHelper.immediateEffects.defeat((context) => ({ target: context.source }))
        });
    }

    private exhaustOthersIn(arena: Arena, AbilityHelper: IAbilityHelper) {
        return AbilityHelper.immediateEffects.exhaust((context) => ({
            target: context.game.getPlayers()
                .flatMap((player) => player.getArenaUnits({ arena }))
                .filter((unit) => unit !== context.source)
        }));
    }
}
