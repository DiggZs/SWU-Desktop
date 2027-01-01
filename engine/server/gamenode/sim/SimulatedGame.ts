import { Game } from '../../game/core/Game';
import type { Player } from '../../game/core/Player';
import { InitiativeChoiceReason, SwuGameMode } from '../../game/core/Constants';
import { UndoMode } from '../../game/core/snapshot/SnapshotManager';
import { GameCardMetric } from '../../gameStatistics/GameStatisticsTracker';
import type { CardDataGetter } from '../../utils/cardData/CardDataGetter';
import { Deck } from '../../utils/deck/Deck';
import { RealScheduler } from '../../utils/RealScheduler';
import { getUserWithDefaultsSet } from '../../Settings';
import { BotBrain } from '../ai/BotBrain';
import { BotEvaluator } from '../ai/BotEvaluator';
import type { ISimulationTools } from '../ai/BotSandbox';
import type { Lobby } from '../Lobby';
import { SimulationRoundTracker } from './SimulationRoundTracker';
import type { ISimulatedAction, ISimulatedCardEvent, ISimulatedGameRecord, ISimulatedGameRequest } from './SimulationTypes';
import { SimulatedCardMetric, SimulatedGameOutcome, SimulationSide, processorShareOf } from './SimulationTypes';

/** A game held to a share of a processor core rests once it owes this long, not after every answer: short rests are imprecise. */
const leastRestMs = 20;

/** The commands an AI may give in a row with no game state change before the game counts as stuck. */
const maxFailedCommandsInARow = 25;

const cardMetricNames = new Map<GameCardMetric, SimulatedCardMetric>([
    [GameCardMetric.Drawn, SimulatedCardMetric.Drawn],
    [GameCardMetric.Played, SimulatedCardMetric.Played],
    [GameCardMetric.Resourced, SimulatedCardMetric.Resourced],
    [GameCardMetric.Discarded, SimulatedCardMetric.Discarded],
]);

/** A game log entry as plain text: names of cards and players, without the client's styling. */
function chatText(item: unknown): string {
    if (Array.isArray(item)) {
        return item.map(chatText).join('');
    }
    if (item != null && typeof item === 'object') {
        const entry = item as { name?: string; message?: unknown; alert?: { message?: unknown } };
        if (entry.name) {
            return entry.name;
        }
        if (entry.alert) {
            return chatText(entry.alert.message);
        }
        if (entry.message != null) {
            return chatText(entry.message);
        }
        return '';
    }
    return item == null ? '' : String(item);
}

/**
 * Plays one game between two AI players with nobody watching: no lobby, no sockets, no pauses between moves. Each AI
 * knows only its own deck, as in a game against a person. Records what the report needs: who won, how long it took,
 * every card drawn, played, resourced or discarded (with the round), each answer the AIs gave with how the acting AI's
 * own score of the position moved, and the game log.
 */
export class SimulatedGame {
    private readonly game: Game;
    private readonly brains = new Map<string, BotBrain>();
    private readonly evaluator = new BotEvaluator();
    private readonly cardEvents: ISimulatedCardEvent[] = [];
    private readonly actions: ISimulatedAction[] = [];
    private readonly titles = new Map<string, string>();
    private readonly roundTracker: SimulationRoundTracker;
    private metricsSeen = 0;
    private messagesSeen = 0;
    private firstPlayer: SimulationSide | null = null;
    private errorCount = 0;

    public constructor(
        private readonly request: ISimulatedGameRequest,
        private readonly cardDataGetter: CardDataGetter,
        private readonly tools: ISimulationTools | null,
    ) {
        const [deckA, deckB] = request.decks;
        // the game reports to its lobby; a simulated game has none, so it reports here and nothing is sent anywhere
        const router = {
            id: `simulation-${request.gameIndex}`,
            handleGameEnd: () => undefined,
            handleUndoGameEnd: () => undefined,
            sendGameState: () => undefined,
            handleError: () => {
                this.errorCount++;
            },
            handleSerializationFailure: () => undefined,
        };

        this.game = new Game({
            id: `sim-${request.gameIndex}`,
            owner: deckA.name,
            format: request.format,
            gameMode: SwuGameMode.Standard,
            players: request.decks.map((deck) => getUserWithDefaultsSet({
                id: deck.side,
                username: deck.name,
                isBot: true,
                settings: { optionSettings: { autoSingleTarget: false, confirmTriggers: false } },
            })),
            cardDataGetter,
            undoMode: UndoMode.Disabled,
            useActionTimer: false,
            pushUpdate: () => undefined,
            scheduler: new RealScheduler(),
            // the sides take turns choosing, as the loser of the last game would
            initiativeChooser: { playerId: request.firstChooser, reason: InitiativeChoiceReason.LostPreviousGame },
        }, { router: router as unknown as Lobby });

        for (const deck of [deckA, deckB]) {
            this.brains.set(deck.side, new BotBrain(deck.difficulty));
        }

        this.roundTracker = new SimulationRoundTracker(this.game);
    }

    public async playAsync(): Promise<ISimulatedGameRecord> {
        const started = Date.now();
        let problem: string | undefined;

        for (const deck of this.request.decks) {
            this.game.selectDeck(deck.side, new Deck(deck.decklist, this.cardDataGetter));
        }
        await this.game.initialiseAsync();
        this.collectNewEvents();

        // held to a share of a core, the game rests after its work for as long as keeps it to that share
        const restPerWorkedMs = 1 / processorShareOf(this.request.processorShare) - 1;
        let restOwedMs = 0;

        let failedInARow = 0;
        while (!this.game.isEnded) {
            if (Date.now() - started > this.request.maxGameMs) {
                problem = `the game was still going after ${Math.round(this.request.maxGameMs / 60000)} minutes`;
                break;
            }

            const actor = this.game.getPlayers().find((player) => BotBrain.needsToAct(this.game, player));
            if (!actor) {
                problem = 'neither AI had anything to answer, but the game had not ended';
                break;
            }

            const workStarted = Date.now();
            const acted = await this.actAsync(actor);
            restOwedMs += (Date.now() - workStarted) * restPerWorkedMs;
            if (restOwedMs >= leastRestMs) {
                await new Promise((resolve) => setTimeout(resolve, restOwedMs));
                restOwedMs = 0;
            }
            failedInARow = acted ? 0 : failedInARow + 1;
            if (failedInARow >= maxFailedCommandsInARow) {
                problem = `the AI playing ${actor.name} kept giving answers the game refused`;
                break;
            }
        }

        return this.buildRecord(Date.now() - started, problem);
    }

    /** One answer of `actor`'s AI. Whether the game took it. */
    private async actAsync(actor: Player): Promise<boolean> {
        const brain = this.brains.get(actor.id);
        for (const player of this.game.getPlayers()) {
            this.brains.get(player.id).observe(this.game, player);
        }

        this.roundTracker.noteBeforeAnswer(actor);
        const command = await brain.chooseCommandAsync(this.game, actor, this.tools);
        if (!command) {
            brain.noteCommandResult(true);
            return false;
        }

        const scoreBefore = this.evaluator.evaluate(this.game, actor);
        const round = this.game.roundNumber;
        const errorsBefore = this.errorCount;
        const promptBefore = actor.promptState.promptUuid;
        const [commandName, ...args] = command;
        try {
            await (this.game[commandName] as (...commandArgs: unknown[]) => unknown)(actor.id, ...args);
            this.game.continue();
        } catch {
            this.errorCount++;
        }

        const failed = this.errorCount > errorsBefore;
        brain.noteCommandResult(failed);
        // the initiative is first set by the choice made during setup: whoever has it then goes first in round 1
        if (this.firstPlayer == null && this.game.initiativePlayer) {
            this.firstPlayer = this.game.initiativePlayer.id as SimulationSide;
        }

        // setup (mulligans, the opening resources) is not part of the play lines the report looks at
        const newLines = this.collectNewEvents();
        if (!failed && round >= 1 && (newLines.length > 0 || actor.promptState.promptUuid !== promptBefore)) {
            this.actions.push({
                side: actor.id as SimulationSide,
                round,
                description: newLines.length > 0 ? newLines.join(' / ') : this.describeCommand(actor.id as SimulationSide, commandName, args),
                scoreBefore,
                scoreAfter: this.evaluator.evaluate(this.game, actor),
                endsRound: this.game.roundNumber !== round,
            });
        }
        return !failed;
    }

    /** Takes in the card metrics and game log lines added since the last look; returns the new log lines. */
    private collectNewEvents(): string[] {
        const metrics = this.game.statsTracker.cardMetrics;
        for (const tracked of metrics.slice(this.metricsSeen)) {
            const metric = cardMetricNames.get(tracked.metric);
            if (metric && (tracked.player === SimulationSide.A || tracked.player === SimulationSide.B)) {
                this.cardEvents.push({
                    side: tracked.player as SimulationSide,
                    metric,
                    title: this.titleOf(tracked.cardInternalName),
                    round: this.game.roundNumber,
                });
            }
        }
        this.metricsSeen = metrics.length;

        const messages = this.game.messages;
        const lines = messages.slice(this.messagesSeen)
            .map((entry) => chatText((entry as { message?: unknown }).message).trim())
            .filter((line) => line.length > 0);
        this.messagesSeen = messages.length;
        return lines;
    }

    private titleOf(internalName: string): string {
        let title = this.titles.get(internalName);
        if (title == null) {
            const card = this.game.allCards.find((candidate) => candidate.internalName === internalName);
            title = card ? (card.subtitle ? `${card.title}, ${card.subtitle}` : card.title) : internalName;
            this.titles.set(internalName, title);
        }
        return title;
    }

    /**
     * A readable line for a step that wrote nothing to the game log (choosing a target or a prompt button part way
     * through an action): "<deck> chooses <card or button>". Prompt ids are left out.
     */
    private describeCommand(side: SimulationSide, commandName: string, args: unknown[]): string {
        const deckName = this.request.decks.find((deck) => deck.side === side)?.name ?? side;
        const named = args
            .map((arg) => {
                if (typeof arg !== 'string') {
                    return JSON.stringify(arg);
                }
                const card = this.game.allCards.find((candidate) => candidate.uuid === arg);
                if (card) {
                    return card.title;
                }
                return SimulatedGame.uuidPattern.test(arg) ? null : `"${arg}"`;
            })
            .filter((text) => text != null);
        if (named.length === 0) {
            return `${deckName}: ${commandName}`;
        }
        return `${deckName} chooses ${named.join(', ')}`;
    }

    private static readonly uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

    private buildRecord(durationMs: number, problem: string | undefined): ISimulatedGameRecord {
        const winnerNames = this.game.winnerNames;
        const sides = this.request.decks.map((deck) => deck.side);
        const winners = sides.filter((side) => winnerNames.includes(this.request.decks.find((deck) => deck.side === side).name));

        let outcome = SimulatedGameOutcome.Unfinished;
        if (this.game.isEnded) {
            outcome = winners.length === 1 ? SimulatedGameOutcome.Win : SimulatedGameOutcome.Draw;
        }

        const baseHpLeft: Record<SimulationSide, number> = { [SimulationSide.A]: 0, [SimulationSide.B]: 0 };
        for (const player of this.game.getPlayers()) {
            baseHpLeft[player.id as SimulationSide] = Math.max(0, player.base.getHp() - player.base.damage);
        }

        return {
            gameIndex: this.request.gameIndex,
            outcome,
            winner: outcome === SimulatedGameOutcome.Win ? winners[0] : null,
            firstPlayer: this.firstPlayer,
            rounds: this.game.roundNumber,
            durationMs,
            actionCount: this.actions.length,
            baseHpLeft,
            cardEvents: this.cardEvents,
            actions: this.actions,
            roundStats: this.roundTracker.rounds,
            log: this.game.messages.map((entry) => chatText((entry as { message?: unknown }).message).trim()).filter((line) => line.length > 0),
            problem: outcome === SimulatedGameOutcome.Unfinished ? (problem ?? 'the game did not finish') : undefined,
        };
    }
}
