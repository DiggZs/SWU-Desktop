import { EffectName, PhaseName } from '../../Constants';
import type { Game } from '../../Game';
import { Phase, PhaseInitializeMode } from './Phase';
import { SimpleStep } from '../SimpleStep';
import { ActionWindow } from '../ActionWindow';
import type { SnapshotManager } from '../../snapshot/SnapshotManager';
import type { IStep } from '../IStep';
import type { AdditionalPhaseEffect } from '../../ongoingEffect/effectImpl/AdditionalPhaseEffect';

export class ActionPhase extends Phase {
    private readonly getNextActionNumber: () => number;

    // each ActionWindow will use this handler to indicate if the window was passed or not
    private readonly passStatusHandler = (passed: boolean) => {
        this.game.consecutivePassCount = passed ? this.game.consecutivePassCount + 1 : 0;
        return this.game.prevActionPhasePlayerPassed = passed;
    };

    public constructor(
        game: Game,
        getNextActionNumber: () => number,
        snapshotManager: SnapshotManager,
        initializeMode: PhaseInitializeMode = PhaseInitializeMode.Normal,
        additionalPhaseEffect: AdditionalPhaseEffect = null
    ) {
        super(game, PhaseName.Action, snapshotManager, additionalPhaseEffect);

        this.getNextActionNumber = getNextActionNumber;

        const setupStep: IStep[] = [];
        if (initializeMode === PhaseInitializeMode.Normal || initializeMode === PhaseInitializeMode.RollbackToStartOfPhase) {
            setupStep.push(new SimpleStep(this.game, () => this.setupActionPhase(initializeMode), 'setupActionPhase'));
        }

        const actionWindowStep: IStep[] = [];
        if (initializeMode !== PhaseInitializeMode.RollbackToEndOfPhase) {
            actionWindowStep.push(new SimpleStep(game, () => this.queueNextAction(game.actionNumber), 'queueNextAction'));
        }

        this.initialise(
            [
                ...setupStep,
                ...actionWindowStep,
                new SimpleStep(this.game, () => this.tearDownActionPhase(), 'tearDownActionPhase')
            ],
            initializeMode
        );
    }

    private setupActionPhase(initializeMode: PhaseInitializeMode) {
        if (initializeMode === PhaseInitializeMode.Normal) {
            for (const player of this.game.getPlayers()) {
                if (this.game.hasBeenPrompted(player)) {
                    this.game.snapshotManager.addQuickStartOfActionSnapshot(player.id);
                }
            }
        }

        for (const player of this.game.getPlayers()) {
            player.resetForActionPhase();
        }

        this.game.prevActionPhasePlayerPassed = false;
        this.game.consecutivePassCount = 0;
    }

    private queueNextAction(actionNumber: number) {
        // An action boundary is the point at which every trigger from the previous action has
        // resolved, so no reference can legitimately ask for last known information any more.
        // Holding records past here would silently serve stale data (D-20).
        this.game.lkiRegistry.flushRecords();

        // the game log from here to the next action is this player's action
        this.game.actionLog.begin(this.game.actionPhaseActivePlayer);

        this.game.queueStep(new ActionWindow(
            this.game,
            this.game.prevActionPhasePlayerPassed,
            this.passStatusHandler,
            actionNumber,
            this.snapshotManager
        ));

        this.game.queueSimpleStep(() => this.rotateActiveQueueNextAction(), 'rotateActiveQueueNextAction');
    }

    private rotateActiveQueueNextAction() {
        this.game.actionLog.finish();

        // breaks the action loop if both players have passed
        this.game.queueSimpleStep(() => {
            // Doubles: the active player left the action to their teammate, so the turn stays with the team
            if (this.game.resolveTeammateHandoff()) {
                return;
            }

            const activePlayer = this.game.getActivePlayer();
            if (activePlayer && activePlayer.hasOngoingEffect(EffectName.AdditionalAction)) {
                activePlayer.removeOngoingEffects(EffectName.AdditionalAction);

                // in a multiplayer game the additional action is lost if the player has left the phase for good
                // (claimed a counter, CR 12.5.3) or been eliminated in the meantime
                if (this.game.isMultiplayer && (activePlayer.passedActionPhase || activePlayer.eliminated)) {
                    this.game.rotateActivePlayer();
                }
            } else {
                this.game.rotateActivePlayer();
            }
        }, 'rotateActivePlayer');

        this.game.queueSimpleStep(() => {
            if (this.game.actionPhaseActivePlayer !== null) {
                this.game.queueSimpleStep(() => this.queueNextAction(this.getNextActionNumber()), 'queueNextAction');
            }
        }, 'check active player queue next action');
    }

    private tearDownActionPhase() {
        this.game.actionLog.finish();
        for (const player of this.game.getPlayers()) {
            player.cleanupFromActionPhase();
        }
        this.game.isInitiativeClaimed = false;
        if (this.game.isCounterFormat) {
            this.game.isPlanCounterClaimed = false;
            this.game.isBlastCounterClaimed = false;
            this.game.planCounterClaimedByPlayer = null;
            this.game.blastCounterClaimedByPlayer = null;
        }
        this.game.prevActionPhasePlayerPassed = null;
        this.game.consecutivePassCount = 0;
    }
}
