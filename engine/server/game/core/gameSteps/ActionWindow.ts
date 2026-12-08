import { UiPrompt } from './prompts/UiPrompt.js';
import { ClaimCounterType, EffectName, EventName, SnapshotType, SubStepCheck } from '../Constants.js';
import { Contract } from '../utils/Contract.js';
import type { Game } from '../Game.js';
import type { Player } from '../Player.js';
import type { Card } from '../card/Card.js';
import type { IPlayerPromptStateProperties } from '../PlayerPromptState.js';
import type { AbilityResolver } from './AbilityResolver.js';
import type { AbilityContext } from '../ability/AbilityContext.js';
import { PromptType, type IButton } from './PromptInterfaces.js';
import type { SnapshotManager } from '../snapshot/SnapshotManager.js';
import { SnapshotTimepoint } from '../snapshot/SnapshotInterfaces.js';
import type { IPlayPermission } from '../ongoingEffect/effectImpl/PlayPermission.js';
import { PlayPermissionHelpers } from '../ongoingEffect/effectImpl/PlayPermission.js';
import { getTriggerSourceCardSummary } from './abilityWindow/TriggerWindowBase.js';

export class ActionWindow extends UiPrompt {
    public static readonly title = 'Action Window';
    public static readonly windowName = 'action';

    private readonly actionNumber: number;
    private readonly activePlayer: Player;
    private readonly prevPlayerPassed: boolean;
    private readonly setPassStatus: (passed: boolean) => boolean;
    private readonly snapshotManager: SnapshotManager;

    /**
     * The selectable cards worked out during the current {@link continue}, which needs them twice (for the prompt and
     * for the highlights) with nothing changing in between. Finding every legal action is the costly part of a window.
     */
    private selectableCardsThisContinue: ReturnType<ActionWindow['findSelectableCards']> | null = null;
    private isContinuing = false;

    public constructor(
        game: Game,
        prevPlayerPassed: boolean,
        setPassStatus: (passed: boolean) => boolean,
        actionNumber: number,
        snapshotManager: SnapshotManager
    ) {
        super(game);
        this.prevPlayerPassed = prevPlayerPassed;
        this.setPassStatus = setPassStatus;
        this.snapshotManager = snapshotManager;
        this.actionNumber = actionNumber;

        this.activePlayer = this.game.actionPhaseActivePlayer;

        // always restart the player's action timer when their action starts, unless the action is being restarted by
        // a cost payment recovery undo (in which case the paused timer resumes when the player is prompted)
        if (!this.game.resumeActionTimerAfterRollback) {
            this.activePlayer.actionTimer.stop();
        }

        Contract.assertNotNullLike(this.activePlayer);
    }

    public override activeCondition(player: Player) {
        return player === this.activePlayer;
    }

    public override onCardClicked(player: Player, card: Card) {
        if (player !== this.activePlayer) {
            return false;
        }

        const legalActions = this.getCardLegalActions(card, this.activePlayer);
        if (legalActions.length === 0) {
            return false;
        }

        if (legalActions.length === 1) {
            const action = legalActions[0];
            const requiresConfirmation = action.isActionAbility() && action.requiresConfirmation;
            const context = action.createContext(player);
            const targetPrompts = action.targetResolvers.some((targetResolver) => targetResolver.getChoosingPlayer(context) === player);
            if (!requiresConfirmation || action.getCosts(context).some((cost) => cost.promptsPlayer) || targetPrompts) {
                this.resolveAbility(context);
                return true;
            }
        }

        this.game.promptWithActionSelection(player, {
            title: legalActions.every((action) => action.isPlayCardAbility())
                ? `Choose how to play ${card.title}`
                : `Choose an action for ${card.title}`,
            sourceCardName: card.title,
            choices: legalActions.map((action) => {
                const context = action.createContext(player);
                const gainAbilitySource = action.isCardAbility() && !action.printedAbility ? action.gainAbilitySource : null;
                const sourceCard = gainAbilitySource ?? card;
                return {
                    title: action.getTitle(context),
                    sourceCard: getTriggerSourceCardSummary(sourceCard),
                    hasLegalEffects: action.hasAnyLegalEffects(context, SubStepCheck.All),
                    gained: sourceCard !== card,
                    handler: () => this.resolveAbility(action.createContext(player))
                };
            })
        });

        return true;
    }

    private resolveAbility(context: AbilityContext) {
        const resolver = this.game.resolveAbility(context);
        this.game.queueSimpleStep(() => {
            if (resolver.resolutionCommitted) {
                this.postResolutionUpdate(resolver);
            }
        }, `Check and pass priority for ${resolver.context.ability}`);
    }

    private postResolutionUpdate(resolver: AbilityResolver) {
        this.setPassStatus(false);

        this.complete();
    }

    public override continue() {
        this.checkUpdateSnapshot();

        // TODO: do we need promptedActionWindows?
        if (!this.activePlayer.promptedActionWindows[ActionWindow.windowName]) {
            this.pass();
        }

        this.isContinuing = true;
        this.selectableCardsThisContinue = null;
        let completed: boolean;
        try {
            completed = super.continue();

            if (!completed) {
                this.highlightSelectableCards();
                this.game.currentActionWindow = this;
            } else {
                this.game.currentActionWindow = null;
            }
        } finally {
            this.isContinuing = false;
            this.selectableCardsThisContinue = null;
        }
        return completed;
    }

    // TODO: see if there's better logic for determining when and how to advance the turn, take new snapshots, etc.
    private checkUpdateSnapshot() {
        if (
            this.snapshotManager.currentSnapshottedTimepointType !== SnapshotTimepoint.Action ||
            this.snapshotManager.currentSnapshottedAction !== this.actionNumber
        ) {
            this.snapshotManager.moveToNextTimepoint(SnapshotTimepoint.Action);
            this.snapshotManager.takeSnapshot({
                type: SnapshotType.Action,
                playerId: this.activePlayer.id
            });
        }
    }

    public override activePromptInternal(player: Player): IPlayerPromptStateProperties {
        const { mustTakeCardAction, overrideActionPromptTitle } = this.getSelectableCards();
        return {
            menuTitle: overrideActionPromptTitle ?? 'Choose an action',
            buttons: this.getActionButtons(mustTakeCardAction),
            promptTitle: ActionWindow.title,
            promptUuid: this.uuid,
            promptType: PromptType.ActionWindow
        };
    }

    private getActionButtons(mustTakeCardAction: boolean): IButton[] {
        const isCounterFormat = this.game.isCounterFormat;
        const mustClaimToken = this.game.hasUnclaimedClaimableCounter();

        // Doubles ("No Passing"): a team must act or take the initiative. Once the other team has taken it, passing is
        // how the team still acting ends its round.
        const passIsForbidden = this.game.isDoubles && !this.game.isInitiativeClaimed;

        const buttons: IButton[] = [
            { text: 'Pass', arg: 'pass', disabled: mustTakeCardAction || mustClaimToken || passIsForbidden },
        ];
        if (this.game.isDoubles && this.game.canHandActionToTeammate(this.activePlayer)) {
            // Doubles ("Shared Turns"): either player may take the team's action
            buttons.push({ text: 'Teammate Acts', arg: 'teammateActs', disabled: mustTakeCardAction });
        }
        if (!this.game.isInitiativeClaimed) {
            buttons.push({ text: 'Claim Initiative', arg: 'claimInitiative', disabled: mustTakeCardAction });
        }
        if (isCounterFormat && !this.game.isPlanCounterClaimed) {
            // eslint-disable-next-line forceteki/no-raw-token-text -- "Plan" refers to the TwinSuns Plan counter, not the Plan trait
            buttons.push({ text: 'Claim Plan', arg: 'claimPlan', disabled: mustTakeCardAction });
        }
        if (isCounterFormat && !this.game.isBlastCounterClaimed) {
            buttons.push({ text: 'Claim Blast', arg: 'claimBlast', disabled: mustTakeCardAction });
        }
        if (this.game.manualMode) {
            buttons.unshift({ text: 'Manual Action', arg: 'manual', disabled: mustTakeCardAction });
        }
        return buttons;
    }

    /** A menu command is only accepted if the matching button is currently offered to the player and enabled */
    private isMenuCommandAvailable(choice: string): boolean {
        const { mustTakeCardAction } = this.getSelectableCards();
        return this.getActionButtons(mustTakeCardAction).some((button) => button.arg === choice && !button.disabled);
    }

    public override waitingPrompt(player?: Player) {
        if (player?.isTeammateOf(this.activePlayer)) {
            return { menuTitle: 'Waiting for your teammate to take your team\'s action' };
        }
        return { menuTitle: 'Waiting for opponent to take an action or pass' };
    }

    public override menuCommand(player: Player, choice: string, uuid: string) {
        Contract.assertTrue(this.isMenuCommandAvailable(choice), () => `Menu command '${choice}' is not available to player ${player.name} in the current action window`);

        switch (choice) {
            // case 'manual':
            //     this.game.promptForSelect(this.activePlayer, {
            //         source: 'Manual Action',
            //         activePrompt: 'Which ability are you using?',
            //         zone: WildcardZoneName.Any,
            //         controller: RelativePlayer.Self,
            //         cardCondition: (card) => card.isFaceup() || card.canBeSmuggled(),
            //         onSelect: (player, card) => {
            //             this.game.addMessage('{0} uses {1}\'s ability', player, card);
            //             this.setPassStatus(false);
            //             return true;
            //         }
            //     });
            //     return true;

            case 'pass':
                this.pass();
                return true;

            case 'teammateActs':
                this.handToTeammate();
                return true;

            case 'claimInitiative':
                this.claimCounter(ClaimCounterType.Initiative);
                return true;

            case 'claimPlan':
                this.claimCounter(ClaimCounterType.Plan);
                return true;

            case 'claimBlast':
                this.claimCounter(ClaimCounterType.Blast);
                return true;

            default:
                Contract.fail(`Unknown menu command: ${choice}`);
        }
    }

    public pass(showMessage = true) {
        if (showMessage) {
            this.game.addMessage('{0} passes', this.activePlayer);
        }

        this.endPhaseIfEveryoneHasPassed(false);

        this.complete();

        // if (!this.activePlayer.opponent) {
        //     this.attemptComplete();
        //     return;
        // }

        // // TODO: is this right? need to investigate for e.g. Leia hero ability
        // if (this.activePlayerConsecutiveActions > 1) {
        //     this.markBonusActionsTaken();
        // }
    }

    /** Doubles: leaves the team's action to the active player's teammate. This is not an action and not a pass. */
    private handToTeammate() {
        this.game.addMessage('{0} leaves the action to {1}', this.activePlayer, this.activePlayer.teammate);
        this.game.handActionToTeammate(this.activePlayer);
        this.completeWithoutAction();
    }

    private static readonly claimCounterMessageByType: Record<ClaimCounterType, string> = {
        [ClaimCounterType.Initiative]: '{0} claims initiative and passes',
        // eslint-disable-next-line forceteki/no-raw-token-text -- "Plan" refers to the TwinSuns Plan counter, not the Plan trait
        [ClaimCounterType.Plan]: '{0} claims the Plan counter and passes',
        [ClaimCounterType.Blast]: '{0} claims the Blast counter and passes',
    };

    public claimCounter(counterType: ClaimCounterType) {
        this.game.addMessage(ActionWindow.claimCounterMessageByType[counterType], this.activePlayer);
        this.game.claimCounter(this.activePlayer, counterType);

        // Taking a counter is the player's pass (CR 12.5.3) and takes them out of the action phase for good
        this.endPhaseIfEveryoneHasPassed(true);

        this.complete();
    }

    /**
     * CR 11.2.4: the action phase ends once every player has passed in a row. Players who have left the phase for good
     * (claimed a counter) or been eliminated are skipped by the rotation, so each of them stands for a pass already and
     * only the players still acting have to pass since the last real action. With two players this is the usual
     * "both players passed in a row"; in a four-player game it lets the last player still acting keep going after all
     * three counters are gone, until they pass (CR 12.6.1c).
     *
     * @param isPermanentPass true when the active player is leaving the phase (claiming a counter): their pass is then
     * accounted for by leaving the still-acting set rather than by the running count of consecutive passes
     */
    private endPhaseIfEveryoneHasPassed(isPermanentPass: boolean) {
        const playersStillActing = this.game.getPlayers().filter((player) => !player.eliminated && !player.passedActionPhase);
        Contract.assertTrue(playersStillActing.includes(this.activePlayer), `Active player ${this.activePlayer.name} should still be acting when they pass`);

        if (this.game.isDoubles) {
            // A Doubles team is done for the round as a whole: by taking the initiative (the counter system marks both
            // players), or by passing once the other team has taken it, which leaves nobody still acting.
            if (!isPermanentPass) {
                for (const player of playersStillActing) {
                    player.passedActionPhase = true;
                }
            }
            return;
        }

        if (this.game.consecutivePassCount + 1 >= playersStillActing.length) {
            // Everyone still acting has now passed in a row → action phase ends
            for (const player of playersStillActing) {
                player.passedActionPhase = true;
            }
        } else if (!isPermanentPass) {
            this.setPassStatus(true);
        }
    }

    public override complete() {
        this.game.emitEvent(EventName.OnActionTaken, null, {
            player: this.activePlayer,
            actionNumber: this.actionNumber
        });

        // this.teardownBonusActions();
        super.complete();
    }

    /** Closes the window without an action having been taken (a Doubles handoff to the teammate). */
    private completeWithoutAction() {
        super.complete();
    }

    protected override highlightSelectableCards() {
        const { cardsWithLegalActions: selectableCards } = this.getSelectableCards();

        this.activePlayer.setSelectableCards(selectableCards);
        for (const opponent of this.activePlayer.opponents) {
            opponent.setSelectableCards([]);
        }
    }

    private getSelectableCards() {
        if (!this.isContinuing) {
            return this.findSelectableCards();
        }
        this.selectableCardsThisContinue ??= this.findSelectableCards();
        return this.selectableCardsThisContinue;
    }

    private findSelectableCards() {
        let allPossibleCards: Card[] = this.game.findAnyCardsInPlay();
        allPossibleCards = allPossibleCards.concat(
            this.activePlayer.discardZone.cards,
            ...this.activePlayer.opponents.map((opponent) => opponent.discardZone.cards),
            this.activePlayer.resourceZone.cards,
            this.activePlayer.handZone.cards,
            this.activePlayer.baseZone.cards
        );

        let overrideActionPromptTitle: string | undefined;
        let mustTakeCardAction = false;
        const cardsWithLegalActions: Card[] = [];
        for (const card of allPossibleCards) {
            const legalActions = this.getCardLegalActions(card, this.activePlayer);
            if (card.hasOngoingEffect(EffectName.MustAttack) && legalActions.some((action) => action.isAttackAction())) {
                mustTakeCardAction = true;
                overrideActionPromptTitle = `You must attack with ${card.title} because of ${card.getOngoingEffectSources(EffectName.MustAttack)[0].title}`;
                cardsWithLegalActions.splice(0, cardsWithLegalActions.length, card);
                break;
            } else if (legalActions.length > 0) {
                cardsWithLegalActions.push(card);
            }
        }

        return { cardsWithLegalActions, mustTakeCardAction, overrideActionPromptTitle };
    }

    // IMPORTANT: the below code is referenced in the debugging guide (docs/debugging-guide.md). If you make changes here, make sure to update that document as well.
    private getCardLegalActions(card: Card, player: Player) {
        const actions = card.getActions();
        const legalActions = actions.filter((action) => action.meetsRequirements(action.createContext(player)) === '');

        // Show one button per source for gained abilities from multiple copies of the same card, and one button
        // for equivalent play permissions (e.g. two Boga triggers on the same card).
        // Deduplicating after the requirements filter keeps a copy at its use limit from hiding a usable one.
        const seenGainedSources = new Set<string>();
        const seenPermissionActions: { title: string; permission: IPlayPermission }[] = [];
        return legalActions.filter((action) => {
            if (action.isPlayCardAbility() && action.playPermission) {
                const title = action.getTitle(action.createContext(player));
                const permission = action.playPermission;
                if (seenPermissionActions.some((seen) => seen.title === title && PlayPermissionHelpers.isEquivalent(seen.permission, permission))) {
                    return false;
                }
                seenPermissionActions.push({ title, permission });
                return true;
            }

            const gainAbilitySource = action.isCardAbility() && !action.printedAbility ? action.gainAbilitySource : null;
            if (!gainAbilitySource) {
                return true;
            }
            if (seenGainedSources.has(gainAbilitySource.internalName)) {
                return false;
            }
            seenGainedSources.add(gainAbilitySource.internalName);
            return true;
        });
    }

    // markBonusActionsTaken() {
    //     if (this.bonusActions) {
    //         this.bonusActions[this.activePlayer.uuid].actionsTaken = true;
    //     }
    // }

    // attemptComplete() {
    //     if (!this.activePlayer.opponent) {
    //         this.complete();
    //     }

    //     if (!this.checkBonusActions()) {
    //         this.complete();
    //     }
    // }

    // TODO: this "bonus actions" code from L5R is for a case where a card lets a user take extra actions out of sequence.
    // Leaving it here in case we ever have something similar

    // checkBonusActions() {
    //     if (!this.bonusActions) {
    //         if (!this.setupBonusActions()) {
    //             return false;
    //         }
    //     }

    //     const player1 = this.game.initiativePlayer();
    //     const player2 = player1.opponent;

    //     const p1 = this.bonusActions[player1.uuid];
    //     const p2 = this.bonusActions[player2.uuid];

    //     if (p1.actionCount > 0) {
    //         if (!p1.actionsTaken) {
    //             this.game.addMessage('{0} has a bonus action during resolution!', player1);
    //             this.prevPlayerPassed = false;
    //             // Set the current player to player1
    //             if (this.activePlayer !== player1) {
    //                 this.activePlayer = player1;
    //             }
    //             return true;
    //         }
    //     }
    //     if (p2.actionCount > 0) {
    //         if (!p2.actionsTaken) {
    //             this.game.addMessage('{0} has a bonus action during resolution!', player2);
    //             this.prevPlayerPassed = false;
    //             // Set the current player to player2
    //             if (this.activePlayer !== player2) {
    //                 this.activePlayer = player2;
    //             }
    //             return true;
    //         }
    //     }

    //     return false;
    // }

    // setupBonusActions() {
    //     const player1 = this.game.initiativePlayer;
    //     const player2 = player1.opponent;
    //     let p1ActionsPostWindow = player1.sumEffects(EffectName.AdditionalActionAfterWindowCompleted);
    //     let p2ActionsPostWindow = player2.sumEffects(EffectName.AdditionalActionAfterWindowCompleted);

    //     this.bonusActions = {
    //         [player1.uuid]: {
    //             actionCount: p1ActionsPostWindow,
    //             actionsTaken: false
    //         },
    //         [player2.uuid]: {
    //             actionCount: p2ActionsPostWindow,
    //             actionsTaken: false
    //         },
    //     };

    //     return p1ActionsPostWindow + p2ActionsPostWindow > 0;
    // }

    // teardownBonusActions() {
    //     this.bonusActions = undefined;
    // }
}
