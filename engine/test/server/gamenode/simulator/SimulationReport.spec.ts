import { buildSimulationReport } from '../../../../server/gamenode/sim/SimulationReport';
import type { ISimulatedAction, ISimulatedCardEvent, ISimulatedGameRecord } from '../../../../server/gamenode/sim/SimulationTypes';
import { SimulatedCardMetric, SimulatedGameOutcome, SimulationSide } from '../../../../server/gamenode/sim/SimulationTypes';

const { A, B } = SimulationSide;

function event(side: SimulationSide, metric: SimulatedCardMetric, title: string, round: number): ISimulatedCardEvent {
    return { side, metric, title, round };
}

function action(side: SimulationSide, round: number, description: string, change: number, endsRound = false): ISimulatedAction {
    return { side, round, description, scoreBefore: 0, scoreAfter: change, endsRound };
}

function game(gameIndex: number, winner: SimulationSide | null, firstPlayer: SimulationSide, extra: Partial<ISimulatedGameRecord> = {}): ISimulatedGameRecord {
    return {
        gameIndex,
        outcome: winner ? SimulatedGameOutcome.Win : SimulatedGameOutcome.Unfinished,
        winner,
        firstPlayer,
        rounds: 6,
        durationMs: 6000,
        actionCount: 80,
        baseHpLeft: { [A]: winner === A ? 10 : 0, [B]: winner === B ? 10 : 0 },
        cardEvents: [],
        actions: [],
        log: [`game ${gameIndex}`],
        ...extra,
    };
}

describe('Simulation report', function() {
    it('counts win rates over finished games only, overall and by who went first', function() {
        const report = buildSimulationReport([
            game(1, A, A),
            game(2, A, B),
            game(3, B, A),
            game(4, null, B, { problem: 'Ran out of time' }),
        ]);

        expect(report.gamesPlayed).toBe(4);
        expect(report.gamesFinished).toBe(3);
        expect(report.unfinished).toEqual([{ gameIndex: 4, problem: 'Ran out of time' }]);
        expect(report.sides.A.overall).toEqual({ games: 3, wins: 2, winRate: 2 / 3 });
        expect(report.sides.A.goingFirst).toEqual({ games: 2, wins: 1, winRate: 0.5 });
        expect(report.sides.A.goingSecond).toEqual({ games: 1, wins: 1, winRate: 1 });
        expect(report.sides.B.overall).toEqual({ games: 3, wins: 1, winRate: 1 / 3 });
        expect(report.length.averageRounds).toBe(6);
    });

    it('reads round 1 plays, the setup resources and the card impact from the card events', function() {
        const report = buildSimulationReport([
            game(1, A, A, {
                cardEvents: [
                    event(A, SimulatedCardMetric.Drawn, 'Wampa', 0),
                    event(A, SimulatedCardMetric.Drawn, 'Battlefield Marine', 0),
                    event(A, SimulatedCardMetric.Drawn, 'Resupply', 0),
                    event(A, SimulatedCardMetric.Resourced, 'Resupply', 0),
                    event(A, SimulatedCardMetric.Played, 'Battlefield Marine', 1),
                    event(A, SimulatedCardMetric.Played, 'Wampa', 2),
                ],
            }),
            game(2, B, B, {
                cardEvents: [
                    event(A, SimulatedCardMetric.Drawn, 'Wampa', 0),
                    event(A, SimulatedCardMetric.Played, 'Battlefield Marine', 1),
                ],
            }),
        ]);
        const side = report.sides.A;

        expect(side.roundOnePlays).toEqual([{ title: 'Battlefield Marine', result: { games: 2, wins: 1, winRate: 0.5 } }]);
        expect(side.setupResources).toEqual([{ title: 'Resupply', result: { games: 1, wins: 1, winRate: 1 } }]);

        const wampa = side.cards.find((card) => card.title === 'Wampa');
        expect(wampa.gamesDrawn).toBe(2);
        expect(wampa.gamesPlayed).toBe(1);
        expect(wampa.whenPlayed).toEqual({ games: 1, wins: 1, winRate: 1 });
        expect(wampa.whenDrawnNotPlayed).toEqual({ games: 1, wins: 0, winRate: 0 });
        expect(wampa.averageFirstPlayRound).toBe(2);
    });

    it('never lists an opening as both strongest and weakest', function() {
        const opening = (title: string, round: number) => event(A, SimulatedCardMetric.Played, title, round);
        const report = buildSimulationReport([
            game(1, A, A, { cardEvents: [opening('Wampa', 1)] }),
            game(2, B, B, { cardEvents: [opening('Battlefield Marine', 1), opening('Wampa', 2)] }),
        ]);
        const strongest = report.sides.A.strongestOpenings.map((entry) => entry.cards.join(' → '));
        const weakest = report.sides.A.weakestOpenings.map((entry) => entry.cards.join(' → '));

        expect(strongest).toEqual(['Wampa']);
        expect(weakest).toEqual(['Battlefield Marine → Wampa']);
    });

    it('lists only real gains as strong plays and real losses as weak ones, leaving out steps that end a round', function() {
        const report = buildSimulationReport([
            game(1, A, A, {
                actions: [
                    action(A, 2, 'plays Wampa', 12),
                    action(A, 2, 'chooses Wampa', 0),
                    action(A, 3, 'attacks with Wampa', -8),
                    action(A, 3, 'passes / Round: 4', 30, true),
                    action(B, 3, 'plays Battlefield Marine', 5),
                ],
            }),
        ]);

        expect(report.sides.A.bestSwings.map((swing) => [swing.description, swing.change])).toEqual([['plays Wampa', 12]]);
        expect(report.sides.A.worstSwings.map((swing) => [swing.description, swing.change])).toEqual([['attacks with Wampa', -8]]);
        expect(report.sides.B.bestSwings.length).toBe(1);
    });

    it('keeps the game log of the biggest win and the worst loss', function() {
        const report = buildSimulationReport([
            game(1, A, A, { baseHpLeft: { [A]: 3, [B]: 0 } }),
            game(2, A, B, { baseHpLeft: { [A]: 20, [B]: 0 } }),
            game(3, B, A, { baseHpLeft: { [A]: 0, [B]: 5 } }),
        ]);

        expect(report.sides.A.bestWin.gameIndex).toBe(2);
        expect(report.sides.A.bestWin.log).toEqual(['game 2']);
        expect(report.sides.A.worstLoss.gameIndex).toBe(3);
        expect(report.sides.B.bestWin.gameIndex).toBe(3);
    });
});

describe('Simulation report: consistency', function() {
    const round = (side: SimulationSide, number: number, resources: number, unspent: number, playableAtStart: number | null, cardsPlayed: number) =>
        ({ side, round: number, resources, unspent, handAtStart: 4, playableAtStart, cardsPlayed });

    it('counts, round by round, the games with nothing to play, with no card played and with resources left over', function() {
        const report = buildSimulationReport([
            game(1, A, A, { roundStats: [round(A, 1, 2, 0, 2, 1), round(A, 2, 3, 1, 1, 1), round(B, 1, 2, 2, 0, 0)] }),
            game(2, B, A, { roundStats: [round(A, 1, 2, 2, 0, 0), round(A, 2, 3, 3, 1, 0), round(B, 1, 2, 0, 1, 1)] }),
            game(3, null, A, { problem: 'Ran out of time', roundStats: [round(A, 1, 2, 2, 0, 0)] }),
        ]);

        const consistency = report.sides.A.consistency;
        expect(consistency.rounds.map((entry) => entry.round)).toEqual([1, 2]);
        const [first, second] = consistency.rounds;
        // the unfinished game is left out, as in every other figure
        expect(first.games).toBe(2);
        expect(first.nothingPlayable).toEqual({ games: 1, wins: 0, winRate: 0 });
        expect(first.noCardPlayed).toEqual({ games: 1, wins: 0, winRate: 0 });
        expect(first.leftUnspent).toEqual({ games: 1, wins: 0, winRate: 0 });
        expect(first.averageUnspent).toBe(1);
        expect(first.unspentShare).toBe(0.5);
        // held a card it could play in round 2 of game 2, and played none
        expect(second.nothingPlayable.games).toBe(0);
        expect(second.noCardPlayed.games).toBe(1);
        expect(second.averageResources).toBe(3);
        expect(second.leftUnspent.games).toBe(2);

        expect(consistency.all.rounds).toBe(4);
        expect(consistency.all.nothingPlayableShare).toBe(0.25);
        expect(consistency.all.noCardPlayedShare).toBe(0.5);
        expect(consistency.all.spentShare).toBe(0.4);
        expect(consistency.early).toEqual(consistency.all);
        expect(consistency.gamesWithEarlyDeadRound).toEqual({ games: 1, wins: 0, winRate: 0 });

        expect(report.sides.B.consistency.rounds[0].nothingPlayable).toEqual({ games: 1, wins: 0, winRate: 0 });
    });

    it('leaves a round out of the count of dead rounds when what the deck could play was not seen', function() {
        const report = buildSimulationReport([
            game(1, A, A, { roundStats: [round(A, 1, 2, 2, null, 0), round(A, 2, 3, 0, 0, 0)] }),
        ]);

        expect(report.sides.A.consistency.rounds[0].nothingPlayable.games).toBe(0);
        expect(report.sides.A.consistency.all.nothingPlayableShare).toBe(1);
        expect(report.sides.A.consistency.all.noCardPlayedShare).toBe(1);
    });

    it('has no consistency figures for games recorded without their rounds', function() {
        const report = buildSimulationReport([game(1, A, A), game(2, B, B)]);

        expect(report.sides.A.consistency).toBeNull();
        expect(report.sides.B.consistency).toBeNull();
    });
});
