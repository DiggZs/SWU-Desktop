'use client';
import React, { useState } from 'react';
import { Box, ButtonBase, Typography } from '@mui/material';
import { homeColors } from '@/app/_components/LocalHome/localHomeTheme';
import { homeStyles } from '@/app/_components/LocalHome/localHomeStyles';
import { changeText } from './deckChanges';
import { ISimulationRunSummary, SimulationRunStatus, SimulationSide, isRunActive } from './simulatorTypes';

const statusLabels: Record<SimulationRunStatus, string> = {
    [SimulationRunStatus.Queued]: 'Waiting',
    [SimulationRunStatus.Running]: 'Playing',
    [SimulationRunStatus.Finished]: 'Done',
    [SimulationRunStatus.Cancelled]: 'Stopped',
    [SimulationRunStatus.Failed]: 'Failed',
};

/** The tested deck's (side A's) wins and win rate in one matchup, with a 95% margin from its game count. */
export function matchupResult(run: ISimulationRunSummary): { wins: number; games: number; rate: number | null; margin: number | null } {
    const games = run.gamesPlayed;
    const wins = run.wins[SimulationSide.A];
    if (games === 0) {
        return { wins, games, rate: null, margin: null };
    }
    const rate = wins / games;

    // at 0% or 100% the formula gives no margin at all, so count at least half a game each way
    const variance = Math.max(rate * (1 - rate), 0.25 / games) / games;
    return { wins, games, rate, margin: 1.96 * Math.sqrt(variance) };
}

const percent = (rate: number | null) => (rate == null ? '-' : `${Math.round(rate * 100)}%`);

/** A changed deck's matchup beside the same matchup before the change: the earlier win rate, and the move with its ± margin. */
const ChangeCells: React.FC<{ before: ISimulationRunSummary | undefined; after: ISimulationRunSummary }> = ({ before, after }) => {
    const [was, now] = [before ? matchupResult(before) : null, matchupResult(after)];
    if (!was || was.rate == null || was.margin == null) {
        return <><td>-</td><td>-</td></>;
    }
    if (now.rate == null || now.margin == null) {
        return <><td>{percent(was.rate)}</td><td>-</td></>;
    }
    const points = (now.rate - was.rate) * 100;
    const margin = Math.sqrt(was.margin * was.margin + now.margin * now.margin) * 100;
    const clear = Math.abs(points) > margin;
    const color = !clear ? homeColors.textDim : points > 0 ? '#4fd08a' : homeColors.danger;
    return (
        <>
            <td>{percent(was.rate)} <Box component="span" sx={styles.dim}>({was.wins}/{was.games})</Box></td>
            <td>
                <Box component="span" sx={{ color, fontWeight: clear ? 700 : 400 }}>{points >= 0 ? '+' : ''}{Math.round(points)} pts</Box>
                <Box component="span" sx={styles.dim}> ±{Math.round(margin)}</Box>
            </td>
        </>
    );
};

enum MatchupOrder {
    Worst = 'worst',
    Played = 'played',
}

interface IGauntletViewProps {

    /** The gauntlet's runs, one per opponent. */
    runs: ISimulationRunSummary[];

    /** For the gauntlet of a changed deck: the runs of the gauntlet it was changed from, to show each result before the change. */
    originalRuns?: ISimulationRunSummary[];

    /** The panel that changes the deck's cards, while it is open. */
    changePanel?: React.ReactNode;
    onChangeDeck?: () => void;

    /** The gauntlet's forecast run time (or the time it took), shown under its title. */
    forecastLine?: React.ReactNode;
    onOpenRun: (id: string) => void;
    onStop: () => void;
    onDownloadCsv: () => void;
    onPrint: () => void;
}

/**
 * A gauntlet's results: how the deck fared against each opponent (worst matchups first, with the ± margin each
 * result has at its game count), and overall. Each matchup opens as an ordinary report.
 */
const GauntletView: React.FC<IGauntletViewProps> = ({ runs, originalRuns = [], changePanel, onChangeDeck, forecastLine, onOpenRun, onStop, onDownloadCsv, onPrint }) => {
    const [order, setOrder] = useState(MatchupOrder.Worst);
    const ordered = [...runs].sort((a, b) => (a.gauntlet?.index ?? 0) - (b.gauntlet?.index ?? 0));
    if (order === MatchupOrder.Worst) {
        ordered.sort((a, b) => (matchupResult(a).rate ?? 2) - (matchupResult(b).rate ?? 2));
    }

    const name = runs[0]?.gauntlet?.name ?? runs[0]?.decks.find((deck) => deck.side === SimulationSide.A)?.name ?? 'Deck';
    const played = runs.filter((run) => run.gamesPlayed > 0);
    const totalWins = runs.reduce((sum, run) => sum + run.wins[SimulationSide.A], 0);
    const totalGames = runs.reduce((sum, run) => sum + run.gamesPlayed, 0);
    const averageMatchup = played.length > 0 ? played.reduce((sum, run) => sum + (matchupResult(run).rate ?? 0), 0) / played.length : null;
    const done = runs.filter((run) => !isRunActive(run)).length;
    const active = runs.some((run) => isRunActive(run));

    // the same opponent's result before the deck was changed: a changed gauntlet keeps the original's order
    const originalOf = (run: ISimulationRunSummary) => originalRuns.find((other) => other.gauntlet?.index === run.gauntlet?.index);
    const changes = runs[0]?.variantOf?.changes ?? [];
    const hasOriginal = originalRuns.length > 0;
    const originalWins = originalRuns.reduce((sum, run) => sum + run.wins[SimulationSide.A], 0);
    const originalGames = originalRuns.reduce((sum, run) => sum + run.gamesPlayed, 0);
    const favoured = played.filter((run) => {
        const result = matchupResult(run);
        return result.rate != null && result.margin != null && result.rate - result.margin > 0.5;
    }).length;
    const unfavoured = played.filter((run) => {
        const result = matchupResult(run);
        return result.rate != null && result.margin != null && result.rate + result.margin < 0.5;
    }).length;

    return (
        <Box sx={styles.panel}>
            <Box sx={styles.header}>
                <Box>
                    <Typography component="h2" sx={{ ...homeStyles.stepTitle, marginBottom: 0 }}>Gauntlet: {name}</Typography>
                    <Typography sx={styles.dim}>
                        {runs.length} opponents · {done} of {runs.length} matchups played · {runs[0]?.gamesRequested ?? 0} games each
                    </Typography>
                </Box>
                <Box sx={styles.actions} className="sim-no-print">
                    {active && <ButtonBase sx={styles.button} onClick={onStop}>Stop the gauntlet</ButtonBase>}
                    {!active && onChangeDeck && (
                        <ButtonBase
                            sx={{ ...styles.button, color: homeColors.sun, borderColor: 'rgba(242, 181, 74, 0.5)' }}
                            onClick={onChangeDeck}
                            title="Swap cards in the deck and play the changed deck against the same opponents"
                        >
                            Try card changes
                        </ButtonBase>
                    )}
                    <ButtonBase sx={styles.button} onClick={onDownloadCsv} title="Every matchup's result, for a spreadsheet">Download CSV</ButtonBase>
                    <ButtonBase sx={styles.button} onClick={onPrint} title="Print the results, or save them as a PDF">Print / PDF</ButtonBase>
                </Box>
            </Box>
            {forecastLine && <Box sx={{ marginTop: '0.5rem' }}>{forecastLine}</Box>}
            {changes.length > 0 && (
                <Typography sx={{ fontSize: '0.88rem', marginTop: '0.5rem' }}>
                    <Box component="span" sx={styles.dim}>Card changes{hasOriginal ? '' : ' (the gauntlet they were made from is not kept any more)'}: </Box>
                    {changes.map(changeText).join(', ')}
                </Typography>
            )}
            {changePanel && <Box sx={{ marginTop: '0.8rem' }}>{changePanel}</Box>}

            <Box sx={styles.stats}>
                <Box><Typography sx={styles.statLabel}>Games won</Typography><Typography sx={styles.statValue}>{percent(totalGames > 0 ? totalWins / totalGames : null)}</Typography><Typography sx={styles.dim}>{totalWins} of {totalGames}{hasOriginal && originalGames > 0 ? ` · was ${percent(originalWins / originalGames)} before the changes` : ''}</Typography></Box>
                <Box><Typography sx={styles.statLabel}>Average matchup</Typography><Typography sx={styles.statValue}>{percent(averageMatchup)}</Typography><Typography sx={styles.dim}>each opponent counted once</Typography></Box>
                <Box><Typography sx={styles.statLabel}>Favoured</Typography><Typography sx={{ ...styles.statValue, color: '#4fd08a' }}>{favoured}</Typography><Typography sx={styles.dim}>clearly above 50%</Typography></Box>
                <Box><Typography sx={styles.statLabel}>Unfavoured</Typography><Typography sx={{ ...styles.statValue, color: homeColors.danger }}>{unfavoured}</Typography><Typography sx={styles.dim}>clearly below 50%</Typography></Box>
            </Box>

            <Box sx={styles.orderRow}>
                <Typography sx={styles.dim}>Order:</Typography>
                <Box sx={homeStyles.toggleRow} role="group" aria-label="Order of the matchups">
                    <ButtonBase sx={homeStyles.toggle(order === MatchupOrder.Worst)} onClick={() => setOrder(MatchupOrder.Worst)} aria-pressed={order === MatchupOrder.Worst}>Hardest first</ButtonBase>
                    <ButtonBase sx={homeStyles.toggle(order === MatchupOrder.Played)} onClick={() => setOrder(MatchupOrder.Played)} aria-pressed={order === MatchupOrder.Played}>As played</ButtonBase>
                </Box>
            </Box>

            <Box component="table" sx={styles.table}>
                <thead>
                    <tr><th>Opponent</th><th>Leader · base</th><th>Played</th><th>Win rate</th>{hasOriginal && <th>Before the changes</th>}{hasOriginal && <th>Change</th>}<th /></tr>
                </thead>
                <tbody>
                    {ordered.map((run) => {
                        const opponent = run.decks.find((deck) => deck.side === SimulationSide.B);
                        const result = matchupResult(run);
                        const clear = result.rate != null && result.margin != null && Math.abs(result.rate - 0.5) > result.margin;
                        const color = !clear ? homeColors.text : (result.rate ?? 0) > 0.5 ? '#4fd08a' : homeColors.danger;
                        return (
                            <tr key={run.id}>
                                <td>{opponent?.name ?? 'Opponent'}</td>
                                <td><Box component="span" sx={styles.dim}>{opponent?.leader}{opponent?.base ? ` · ${opponent.base}` : ''}</Box></td>
                                <td>
                                    {run.gamesPlayed}/{run.gamesRequested}
                                    {run.status !== SimulationRunStatus.Finished && <Box component="span" sx={styles.dim}> · {statusLabels[run.status]}</Box>}
                                </td>
                                <td>
                                    <Box component="span" sx={{ color, fontWeight: clear ? 700 : 400 }}>{percent(result.rate)}</Box>
                                    {result.margin != null && <Box component="span" sx={styles.dim}> ±{Math.round(result.margin * 100)}</Box>}
                                </td>
                                {hasOriginal && <ChangeCells before={originalOf(run)} after={run} />}
                                <td className="sim-no-print">
                                    {run.gamesPlayed > 0 && <ButtonBase sx={styles.button} onClick={() => onOpenRun(run.id)}>Report</ButtonBase>}
                                </td>
                            </tr>
                        );
                    })}
                </tbody>
            </Box>
            <Typography sx={{ ...styles.dim, marginTop: '0.5rem' }}>
                A win rate in colour is clearly above or below 50%: further than its ± margin (95%) at that many games. Each
                matchup&apos;s report has the card impact, openings and replays for that opponent.
            </Typography>
        </Box>
    );
};

export default GauntletView;

// ----------------Styles----------------//
const styles = {
    panel: { ...homeStyles.panel, padding: '1rem 1.2rem', marginTop: '1.25rem' },
    actions: { display: 'flex', gap: '0.4rem', flexWrap: 'wrap', justifyContent: 'flex-end' },
    header: { display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', gap: '1rem' },
    dim: { fontSize: '0.8rem', color: homeColors.textDim },
    button: {
        padding: '0.25rem 0.6rem',
        borderRadius: '6px',
        fontFamily: 'inherit',
        fontSize: '0.8rem',
        color: homeColors.textDim,
        border: `1px solid ${homeColors.line}`,
        whiteSpace: 'nowrap',
        '&:hover': { color: homeColors.text, borderColor: homeColors.lineStrong },
    },
    stats: {
        display: 'grid',
        gridTemplateColumns: { xs: 'repeat(2, 1fr)', md: 'repeat(4, 1fr)' },
        gap: '0.75rem',
        margin: '0.9rem 0',
    },
    statLabel: { fontSize: '0.78rem', color: homeColors.textDim },
    statValue: { fontSize: '1.5rem', fontWeight: 700, lineHeight: 1.2 },
    orderRow: { display: 'flex', alignItems: 'center', gap: '0.6rem', marginBottom: '0.5rem' },
    table: {
        width: '100%',
        borderCollapse: 'collapse',
        fontSize: '0.85rem',
        '& th': { textAlign: 'left', color: homeColors.textDim, fontWeight: 600, padding: '0.25rem 0.6rem 0.25rem 0', whiteSpace: 'nowrap' },
        '& td': { padding: '0.3rem 0.6rem 0.3rem 0', borderTop: `1px solid ${homeColors.line}`, verticalAlign: 'middle' },
    },
};
