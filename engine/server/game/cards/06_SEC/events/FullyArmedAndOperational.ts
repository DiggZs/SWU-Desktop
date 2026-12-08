import type { IAbilityHelper } from '../../../AbilityHelper';
import type { AbilityContext } from '../../../core/ability/AbilityContext';
import type { IEventAbilityRegistrar } from '../../../core/card/AbilityRegistrationInterfaces';
import { EventCard } from '../../../core/card/EventCard';
import { CardType, KeywordName, RelativePlayer, WildcardCardType, ZoneName } from '../../../core/Constants';
import type { StateWatcherRegistrar } from '../../../core/stateWatcher/StateWatcherRegistrar';
import { TextHelper } from '../../../core/utils/TextHelper';
import { ResolutionMode } from '../../../gameSystems/SimultaneousOrSequentialSystem';
import type { ActionsThisPhaseWatcher } from '../../../stateWatchers/ActionsThisPhaseWatcher';
import type { AttacksThisPhaseWatcher } from '../../../stateWatchers/AttacksThisPhaseWatcher';

export default class FullyArmedAndOperational extends EventCard {
    private attacksThisPhaseWatcher: AttacksThisPhaseWatcher;
    private actionsThisPhaseWatcher: ActionsThisPhaseWatcher;

    protected override getImplementationId() {
        return {
            id: '5736131351',
            internalName: 'fully-armed-and-operational',
        };
    }

    protected override setupStateWatchers(registrar: StateWatcherRegistrar, AbilityHelper: IAbilityHelper): void {
        this.attacksThisPhaseWatcher = AbilityHelper.stateWatchers.attacksThisPhase();
        this.actionsThisPhaseWatcher = AbilityHelper.stateWatchers.actionsThisPhase();
    }

    public override setupCardAbilities(
        registrar: IEventAbilityRegistrar,
        AbilityHelper: IAbilityHelper
    ) {
        registrar.setEventAbility({
            title: `If an opponent attacked your base during their previous action this phase, play a unit from your hand. Give it ${TextHelper.Ambush} for this phase.`,
            immediateEffect: AbilityHelper.immediateEffects.conditional((context) => ({
                condition: this.opponentDidAttackBaseLastAction(context),
                onTrue: AbilityHelper.immediateEffects.selectCard({
                    activePromptTitle: 'Play a unit from your hand. Give it ambush for this phase',
                    cardTypeFilter: CardType.BasicUnit,
                    controller: RelativePlayer.Self,
                    zoneFilter: ZoneName.Hand,
                    immediateEffect: AbilityHelper.immediateEffects.simultaneous({
                        gameSystems: [
                            AbilityHelper.immediateEffects.playCardFromHand({ playAsType: WildcardCardType.Unit }),
                            AbilityHelper.immediateEffects.forThisPhaseCardEffect({
                                effect: AbilityHelper.ongoingEffects.gainKeyword(KeywordName.Ambush)
                            }),
                        ],
                        resolutionMode: ResolutionMode.AllGameSystemsMustBeLegal,
                    })
                })
            }))
        });
    }

    private opponentDidAttackBaseLastAction(context: AbilityContext): boolean {
        return context.player.opponents.some((opponent) => {
            const opponentsLastActionNumber = this.actionsThisPhaseWatcher.previousActionNumberForPlayer(opponent);

            if (opponentsLastActionNumber == null) {
                return false;
            }

            return this.attacksThisPhaseWatcher.getCurrentValue()
                .some((entry) =>
                    entry.actionNumber === opponentsLastActionNumber &&
                    entry.attackingPlayer === opponent &&
                    entry.targets.some((target) => target === context.player.base)
                );
        });
    }
}