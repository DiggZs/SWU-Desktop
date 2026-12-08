import type { Game } from '../../game/core/Game';
import type { Player } from '../../game/core/Player';
import type { Card } from '../../game/core/card/Card';
import { EventName, PhaseName } from '../../game/core/Constants';
import { PromptType } from '../../game/core/gameSteps/PromptInterfaces';
import type { ISimulatedRoundRecord } from './SimulationTypes';
import { SimulationSide } from './SimulationTypes';

/**
 * Watches a game and keeps, for each player and each round played to the end of its action phase, what the report's
 * consistency figures are made of: the cards the player held at their first action and how many of those the game
 * would have let them play, the cards they played, and the resources still ready when the action phase ended (the
 * regroup phase that follows readies them all again, so it is read at that moment).
 *
 * `sideOf` says which side of the simulation a player is (a simulated game gives its players the sides as ids); a
 * player it has no side for is not kept track of.
 */
export class SimulationRoundTracker {
    public readonly rounds: ISimulatedRoundRecord[] = [];

    /** What each side held at its first action of each round, and the cards it has played in it, by side and round. */
    private readonly starts = new Map<string, { hand: number; playable: number }>();
    private readonly played = new Map<string, number>();

    public constructor(
        private readonly game: Game,
        private readonly sideOf: (player: Player) => SimulationSide | null = (player) => (player.id === SimulationSide.A || player.id === SimulationSide.B ? player.id : null),
    ) {
        game.on(EventName.OnCardPlayed, (event: { player?: Player }) => {
            if (event?.player) {
                const key = this.keyOf(event.player.id);
                this.played.set(key, (this.played.get(key) ?? 0) + 1);
            }
        });
        game.on(EventName.OnPhaseEnded, (event: { phase?: PhaseName }) => {
            if (event?.phase === PhaseName.Action) {
                this.noteActionPhaseEnd();
            }
        });
    }

    private keyOf(playerId: string): string {
        return `${playerId}:${this.game.roundNumber}`;
    }

    /**
     * To be called before each answer `actor` gives. At their first action of a round it reads how many cards they
     * hold and how many of them the game offers to be played: those they have the resources for, with the aspect
     * penalties and discounts the rules give.
     */
    public noteBeforeAnswer(actor: Player): void {
        const key = this.keyOf(actor.id);
        if (this.game.currentPhase !== PhaseName.Action || actor.promptState.promptType !== PromptType.ActionWindow || this.starts.has(key)) {
            return;
        }
        const hand = actor.handZone.cards as Card[];
        const selectable = new Set(actor.promptState.selectableCards as Card[]);
        this.starts.set(key, { hand: hand.length, playable: hand.filter((card) => selectable.has(card)).length });
    }

    private noteActionPhaseEnd(): void {
        for (const player of this.game.getPlayers()) {
            const side = this.sideOf(player);
            if (side == null) {
                continue;
            }
            const key = this.keyOf(player.id);
            const start = this.starts.get(key);
            this.rounds.push({
                side,
                round: this.game.roundNumber,
                resources: player.resources.length,
                unspent: player.readyResourceCount,
                handAtStart: start?.hand ?? null,
                playableAtStart: start?.playable ?? null,
                cardsPlayed: this.played.get(key) ?? 0,
            });
        }
    }
}
