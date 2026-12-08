import { changeText } from './deckChanges';
import { ISimulationReport, ISimulationRunSummary, IWinCount, SimulationSide } from './simulatorTypes';

// Simulation reports as CSV, for a spreadsheet: one file with a section per table, each headed by its name.

type Cell = string | number | null | undefined;

/** One CSV field: quoted when it holds a comma, quote or line break, as spreadsheets expect. */
export function csvField(value: Cell): string {
    if (value == null) {
        return '';
    }
    const text = typeof value === 'number' ? String(Number(value.toFixed(3))) : value;
    return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

const csvLine = (cells: Cell[]) => cells.map(csvField).join(',');

const rate = (count: IWinCount) => (count.winRate == null ? null : Math.round(count.winRate * 1000) / 10);

const sharePercent = (value: number | null) => (value == null ? null : Math.round(value * 1000) / 10);

const sideName = (summary: ISimulationRunSummary, side: SimulationSide) => summary.decks.find((deck) => deck.side === side)?.name ?? `Deck ${side}`;

/**
 * A run's report as CSV: the run, win rates, game length, and each deck's consistency (dead rounds and resources left
 * unspent, round by round), card impact, setup resources and turn 1 plays.
 */
export function reportToCsv(summary: ISimulationRunSummary, report: ISimulationReport): string {
    const lines: string[] = [];
    const sides = [SimulationSide.A, SimulationSide.B];

    lines.push(csvLine(['Simulation', summary.decks.map((deck) => deck.name).join(' vs ')]));
    lines.push(csvLine(['Format', summary.format]));
    lines.push(csvLine(['Started', summary.createdAt]));
    lines.push(csvLine(['Games played', report.gamesPlayed]));
    lines.push(csvLine(['Games finished', report.gamesFinished]));
    lines.push(csvLine(['Draws', report.draws]));
    if (summary.variantOf && summary.variantOf.changes.length > 0) {
        lines.push(csvLine([`Card changes in ${sideName(summary, summary.variantOf.side)}`, summary.variantOf.changes.map(changeText).join('; ')]));
    }
    lines.push('');

    lines.push(csvLine(['Win rates']));
    lines.push(csvLine(['Deck', 'Leader', 'Base', 'AI', 'Games', 'Wins', 'Win %', 'Games going first', 'Wins going first', 'Win % going first', 'Games going second', 'Wins going second', 'Win % going second']));
    for (const side of sides) {
        const deck = summary.decks.find((entry) => entry.side === side);
        const result = report.sides[side];
        lines.push(csvLine([
            sideName(summary, side), deck?.leader, deck?.base, deck?.difficulty,
            result.overall.games, result.overall.wins, rate(result.overall),
            result.goingFirst.games, result.goingFirst.wins, rate(result.goingFirst),
            result.goingSecond.games, result.goingSecond.wins, rate(result.goingSecond),
        ]));
    }
    lines.push('');

    lines.push(csvLine(['Game length']));
    lines.push(csvLine(['Average rounds', 'Fewest rounds', 'Most rounds', 'Average seconds', 'Average actions']));
    lines.push(csvLine([report.length.averageRounds, report.length.fewestRounds, report.length.mostRounds, report.length.averageGameSeconds, report.length.averageActions]));
    lines.push(csvLine(['Rounds', 'Games ending then']));
    for (const [rounds, games] of Object.entries(report.length.roundsHistogram)) {
        lines.push(csvLine([Number(rounds), games]));
    }

    for (const side of sides) {
        const result = report.sides[side];
        const consistency = result.consistency;
        if (consistency && consistency.rounds.length > 0) {
            lines.push('');
            lines.push(csvLine([`Consistency: ${sideName(summary, side)}`]));
            lines.push(csvLine([
                'Round', 'Games', 'Average resources', 'Games with nothing to play', 'Nothing to play %', 'Win % then',
                'Games with no card played', 'No card played %', 'Games with resources left over', 'Resources left over %', 'Average resources left', 'Resources left % of those held',
            ]));
            for (const round of consistency.rounds) {
                lines.push(csvLine([
                    round.round, round.games, round.averageResources,
                    round.nothingPlayable.games, sharePercent(round.nothingPlayable.games / round.games), rate(round.nothingPlayable),
                    round.noCardPlayed.games, sharePercent(round.noCardPlayed.games / round.games),
                    round.leftUnspent.games, sharePercent(round.leftUnspent.games / round.games), round.averageUnspent, sharePercent(round.unspentShare),
                ]));
            }
            lines.push(csvLine(['Span', 'Rounds counted', 'Nothing to play %', 'No card played %', 'Resources left over %', 'Resources spent %', 'Average resources left']));
            for (const [label, totals] of [['Rounds 1 to 4', consistency.early], ['All rounds', consistency.all]] as const) {
                lines.push(csvLine([
                    label, totals.rounds, sharePercent(totals.nothingPlayableShare), sharePercent(totals.noCardPlayedShare),
                    sharePercent(totals.leftUnspentShare), sharePercent(totals.spentShare), totals.averageUnspent,
                ]));
            }
            lines.push(csvLine(['Games with a dead round in rounds 1 to 4', consistency.gamesWithEarlyDeadRound.games, 'won', consistency.gamesWithEarlyDeadRound.wins]));
        }

        lines.push('');
        lines.push(csvLine([`Card impact: ${sideName(summary, side)}`]));
        lines.push(csvLine([
            'Card', 'Games drawn', 'Games played', 'Games resourced', 'Games drawn, not played', 'Average first round played',
            'Win % when played', 'Wins when played', 'Win % when drawn, not played', 'Wins when drawn, not played',
        ]));
        for (const card of result.cards) {
            lines.push(csvLine([
                card.title, card.gamesDrawn, card.gamesPlayed, card.gamesResourced, card.gamesDrawnNotPlayed, card.averageFirstPlayRound,
                rate(card.whenPlayed), card.whenPlayed.wins, rate(card.whenDrawnNotPlayed), card.whenDrawnNotPlayed.wins,
            ]));
        }

        lines.push('');
        lines.push(csvLine([`Resourced at setup: ${sideName(summary, side)}`]));
        lines.push(csvLine(['Card', 'Games', 'Wins', 'Win %']));
        result.setupResources.forEach((entry) => lines.push(csvLine([entry.title, entry.result.games, entry.result.wins, rate(entry.result)])));

        lines.push('');
        lines.push(csvLine([`Turn 1 plays: ${sideName(summary, side)}`]));
        lines.push(csvLine(['Card', 'Games', 'Wins', 'Win %']));
        result.roundOnePlays.forEach((entry) => lines.push(csvLine([entry.title, entry.result.games, entry.result.wins, rate(entry.result)])));
    }

    return lines.join('\r\n') + '\r\n';
}

/** A gauntlet's matchups as CSV: one row per opponent, from the tested deck's side. */
export function gauntletToCsv(runs: ISimulationRunSummary[]): string {
    const name = runs[0]?.gauntlet?.name ?? sideName(runs[0], SimulationSide.A);
    const lines = [
        csvLine(['Gauntlet', name]),
        csvLine(['Format', runs[0]?.format]),
        csvLine(['Started', runs[0]?.createdAt]),
        '',
        csvLine(['Opponent', 'Leader', 'Base', 'AI', 'Status', 'Games', 'Wins', 'Losses', 'Win %']),
    ];
    const ordered = [...runs].sort((a, b) => (a.gauntlet?.index ?? 0) - (b.gauntlet?.index ?? 0));
    for (const run of ordered) {
        const opponent = run.decks.find((deck) => deck.side === SimulationSide.B);
        const wins = run.wins[SimulationSide.A];
        lines.push(csvLine([
            opponent?.name, opponent?.leader, opponent?.base, opponent?.difficulty, run.status,
            run.gamesPlayed, wins, run.wins[SimulationSide.B], run.gamesPlayed > 0 ? Math.round((wins / run.gamesPlayed) * 1000) / 10 : null,
        ]));
    }
    return lines.join('\r\n') + '\r\n';
}

/** A file name from a title: letters, digits and dashes only. */
export function exportFileName(title: string, extension: string): string {
    const base = title.toLowerCase().replace(/[^a-z0-9]+/g, '-')
        .replace(/^-+|-+$/g, '')
        .slice(0, 80) || 'simulation';
    return `${base}.${extension}`;
}

/** Has the browser save `text` as a file. */
export function downloadText(text: string, fileName: string, mimeType = 'text/csv'): void {
    // a byte order mark, so that a spreadsheet reads the card names (accents, em dashes) as UTF-8
    const blob = new Blob(['﻿', text], { type: `${mimeType};charset=utf-8` });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = fileName;
    document.body.appendChild(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
}
