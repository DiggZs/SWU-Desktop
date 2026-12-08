'use client';
import React from 'react';
import { Box, ButtonBase, Typography } from '@mui/material';
import { homeColors } from '@/app/_components/LocalHome/localHomeTheme';
import { homeStyles } from '@/app/_components/LocalHome/localHomeStyles';
import { changeText, consistencyComparisons } from './deckChanges';
import { ICardImpact, ISimulationView, IWinCount, SimulationSide } from './simulatorTypes';

/** How many games a card must have been played in, in each run, for its change in win rate to be listed. */
const minimumPlayedGames = 5;
const listedCardChanges = 8;

const sides = [SimulationSide.A, SimulationSide.B];

const percent = (rate: number | null) => (rate == null ? '-' : `${Math.round(rate * 100)}%`);

/**
 * The change between two win rates, in percentage points, with the margin a change must beat to be more than chance:
 * 1.96 standard errors of the difference (a 95% interval), from the two runs' game counts.
 */
export function winRateChange(before: IWinCount, after: IWinCount): { points: number; margin: number } | null {
    if (before.winRate == null || after.winRate == null || before.games === 0 || after.games === 0) {
        return null;
    }
    const variance = (count: IWinCount) => ((count.winRate ?? 0) * (1 - (count.winRate ?? 0))) / count.games;

    // with no losses (or no wins) in a run the formula gives 0, so treat each run as having at least half a game each way
    const floor = (count: IWinCount) => Math.max(variance(count), 0.25 / (count.games * count.games));
    return {
        points: (after.winRate - before.winRate) * 100,
        margin: 1.96 * Math.sqrt(floor(before) + floor(after)) * 100,
    };
}

const ChangeCell: React.FC<{ before: IWinCount; after: IWinCount; lowerIsBetter?: boolean }> = ({ before, after, lowerIsBetter = false }) => {
    const change = winRateChange(before, after);
    if (!change) {
        return <td>-</td>;
    }
    const meaningful = Math.abs(change.points) > change.margin;
    const color = !meaningful ? homeColors.textDim : (change.points > 0) !== lowerIsBetter ? '#4fd08a' : homeColors.danger;
    return (
        <td>
            <Box component="span" sx={{ color, fontWeight: meaningful ? 700 : 400 }}>
                {change.points >= 0 ? '+' : ''}{Math.round(change.points)} pts
            </Box>
            <Box component="span" sx={styles.dim}> ±{Math.round(change.margin)}</Box>
        </td>
    );
};

const RateCell: React.FC<{ count: IWinCount }> = ({ count }) => (
    <td>{percent(count.winRate)} <Box component="span" sx={styles.dim}>({count.wins}/{count.games})</Box></td>
);

interface ICardChange {
    title: string;
    before: ICardImpact;
    after: ICardImpact;
    points: number;
}

/** One deck's cards across the two runs: what only one run saw, and the biggest moves in win rate when played. */
const CardChanges: React.FC<{ before: ICardImpact[]; after: ICardImpact[]; firstGames: number; secondGames: number }> = ({ before, after, firstGames, secondGames }) => {
    const beforeByTitle = new Map(before.map((card) => [card.title, card]));
    const afterByTitle = new Map(after.map((card) => [card.title, card]));
    const onlyBefore = before.filter((card) => !afterByTitle.has(card.title) && card.gamesDrawn > 0);
    const onlyAfter = after.filter((card) => !beforeByTitle.has(card.title) && card.gamesDrawn > 0);
    const changes: ICardChange[] = after
        .filter((card) => beforeByTitle.has(card.title))
        .map((card) => ({ title: card.title, before: beforeByTitle.get(card.title)!, after: card, points: 0 }))
        .filter((change) => change.before.whenPlayed.games >= minimumPlayedGames && change.after.whenPlayed.games >= minimumPlayedGames)
        .map((change) => ({ ...change, points: ((change.after.whenPlayed.winRate ?? 0) - (change.before.whenPlayed.winRate ?? 0)) * 100 }))
        .sort((a, b) => Math.abs(b.points) - Math.abs(a.points))
        .slice(0, listedCardChanges);

    const titles = (cards: ICardImpact[]) => (cards.length === 0 ? 'none' : cards.map((card) => card.title).join(', '));

    return (
        <Box sx={{ marginTop: '0.6rem' }}>
            <Typography sx={styles.line}><Box component="span" sx={styles.dim}>Seen only in the first run: </Box>{titles(onlyBefore)}</Typography>
            <Typography sx={styles.line}><Box component="span" sx={styles.dim}>Seen only in the second run: </Box>{titles(onlyAfter)}</Typography>
            {changes.length > 0 && (
                <Box component="table" sx={{ ...styles.table, marginTop: '0.5rem' }}>
                    <thead>
                        <tr><th>Card (win rate when played)</th><th>First run</th><th>Second run</th><th>Change</th></tr>
                    </thead>
                    <tbody>
                        {changes.map((change) => (
                            <tr key={change.title}>
                                <td>{change.title}</td>
                                <RateCell count={change.before.whenPlayed} />
                                <RateCell count={change.after.whenPlayed} />
                                <ChangeCell before={change.before.whenPlayed} after={change.after.whenPlayed} />
                            </tr>
                        ))}
                    </tbody>
                </Box>
            )}
            {changes.length === 0 && (
                <Typography sx={styles.dim}>
                    {Math.min(firstGames, secondGames) < minimumPlayedGames
                        ? `Card win rates are compared once both runs have ${minimumPlayedGames} games or more.`
                        : `No card was played in ${minimumPlayedGames}+ games in both runs.`}
                </Typography>
            )}
        </Box>
    );
};

const runLabel = (view: ISimulationView) =>
    `${view.summary.decks.map((deck) => deck.name).join(' vs ')} · ${new Date(view.summary.createdAt).toLocaleString(undefined, { dateStyle: 'short', timeStyle: 'short' })} · ${view.summary.gamesPlayed} games`;

/**
 * Two runs side by side, deck by deck (deck A against deck A, deck B against deck B): win rates and how much they
 * moved, game length, and the cards that changed. Meant for a deck before and after an edit, played against the same
 * opponent. A change smaller than its ± margin is within what chance alone gives at these game counts.
 */
const SimulationCompareView: React.FC<{ first: ISimulationView; second: ISimulationView; onClose: () => void }> = ({ first, second, onClose }) => {
    if (!first.report || !second.report) {
        return null;
    }
    const firstReport = first.report;
    const secondReport = second.report;
    const nameOf = (view: ISimulationView, side: SimulationSide) => view.summary.decks.find((deck) => deck.side === side)?.name ?? `Deck ${side}`;

    // the second run may be a changed copy of a deck of the first: then what was changed is known
    const variant = second.summary.variantOf;
    const consistency = sides.map((side) => ({
        side,
        rows: consistencyComparisons(firstReport.sides[side].consistency, secondReport.sides[side].consistency, firstReport.sides[side].overall.games, secondReport.sides[side].overall.games),
    })).filter((entry) => entry.rows.length > 0);

    return (
        <Box sx={styles.panel}>
            <Box sx={styles.header}>
                <Typography component="h3" sx={styles.title}>Comparison</Typography>
                <ButtonBase sx={styles.close} onClick={onClose}>Close comparison</ButtonBase>
            </Box>
            <Typography sx={styles.line}><Box component="span" sx={styles.dim}>First: </Box>{runLabel(first)}</Typography>
            <Typography sx={styles.line}><Box component="span" sx={styles.dim}>Second: </Box>{runLabel(second)}</Typography>
            {variant && variant.changes.length > 0 && (
                <Typography sx={styles.line}>
                    <Box component="span" sx={styles.dim}>Card changes in {nameOf(second, variant.side)}: </Box>
                    {variant.changes.map(changeText).join(', ')}
                </Typography>
            )}
            <Typography sx={{ ...styles.dim, fontSize: '0.8rem', margin: '0.3rem 0 0.6rem' }}>
                A change in bold is bigger than its ± margin (95%), so it is unlikely to be chance. Changes within the margin
                need more games to tell. The card lists show the biggest moves out of many cards, so even a bold one there
                is worth checking with a longer run.
            </Typography>

            <Box component="table" sx={styles.table}>
                <thead>
                    <tr><th>Deck</th><th>Win rate</th><th>First run</th><th>Second run</th><th>Change</th></tr>
                </thead>
                <tbody>
                    {sides.flatMap((side) => {
                        const before = firstReport.sides[side];
                        const after = secondReport.sides[side];
                        const name = nameOf(first, side) === nameOf(second, side) ? nameOf(first, side) : `${nameOf(first, side)} → ${nameOf(second, side)}`;
                        return [
                            { label: 'Overall', before: before.overall, after: after.overall },
                            { label: 'Going first', before: before.goingFirst, after: after.goingFirst },
                            { label: 'Going second', before: before.goingSecond, after: after.goingSecond },
                        ].map((row, index) => (
                            <tr key={`${side}-${row.label}`}>
                                <td>{index === 0 ? name : ''}</td>
                                <td>{row.label}</td>
                                <RateCell count={row.before} />
                                <RateCell count={row.after} />
                                <ChangeCell before={row.before} after={row.after} />
                            </tr>
                        ));
                    })}
                    <tr>
                        <td>Both</td>
                        <td>Average rounds</td>
                        <td>{firstReport.length.averageRounds?.toFixed(1) ?? '-'}</td>
                        <td>{secondReport.length.averageRounds?.toFixed(1) ?? '-'}</td>
                        <td>
                            {firstReport.length.averageRounds != null && secondReport.length.averageRounds != null
                                ? `${secondReport.length.averageRounds - firstReport.length.averageRounds >= 0 ? '+' : ''}${(secondReport.length.averageRounds - firstReport.length.averageRounds).toFixed(1)}`
                                : '-'}
                        </td>
                    </tr>
                </tbody>
            </Box>

            {consistency.length > 0 && (
                <Box component="table" sx={{ ...styles.table, marginTop: '0.9rem' }}>
                    <thead>
                        <tr><th>Deck</th><th>Consistency</th><th>First run</th><th>Second run</th><th>Change</th></tr>
                    </thead>
                    <tbody>
                        {consistency.flatMap(({ side, rows }) => rows.map((row, index) => (
                            <tr key={`${side}-${row.label}`}>
                                <td>{index === 0 ? nameOf(second, side) : ''}</td>
                                <td title={row.hint}>{row.label}</td>
                                <td>{percent(row.before.winRate)}</td>
                                <td>{percent(row.after.winRate)}</td>
                                <ChangeCell before={row.before} after={row.after} lowerIsBetter={row.lowerIsBetter} />
                            </tr>
                        )))}
                    </tbody>
                </Box>
            )}
            {consistency.length === 0 && (
                <Typography sx={{ ...styles.dim, fontSize: '0.8rem', marginTop: '0.6rem' }}>
                    Dead rounds and resources spent are compared when both runs recorded them; a run made before they were kept has none.
                </Typography>
            )}

            <Box sx={styles.sides}>
                {sides.map((side) => (
                    <Box key={side}>
                        <Typography sx={styles.sideTitle}>{nameOf(second, side)}: cards</Typography>
                        <CardChanges
                            before={firstReport.sides[side].cards}
                            after={secondReport.sides[side].cards}
                            firstGames={first.summary.gamesPlayed}
                            secondGames={second.summary.gamesPlayed}
                        />
                    </Box>
                ))}
            </Box>
        </Box>
    );
};

export default SimulationCompareView;

// ----------------Styles----------------//
const styles = {
    panel: {
        ...homeStyles.panel,
        padding: '1rem 1.2rem',
        marginBottom: '1rem',
        borderColor: homeColors.select,
    },
    header: { display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '1rem', marginBottom: '0.3rem' },
    title: { fontSize: '1.15rem', fontWeight: 700 },
    close: {
        padding: '0.3rem 0.65rem',
        borderRadius: '6px',
        fontFamily: 'inherit',
        fontSize: '0.82rem',
        color: homeColors.textDim,
        border: `1px solid ${homeColors.line}`,
        '&:hover': { color: homeColors.text, borderColor: homeColors.lineStrong },
    },
    line: { fontSize: '0.88rem', lineHeight: 1.45 },
    dim: { color: homeColors.textDim },
    sides: {
        display: 'grid',
        gridTemplateColumns: { xs: '1fr', lg: 'repeat(2, minmax(0, 1fr))' },
        gap: '1rem',
        marginTop: '0.9rem',
        borderTop: `1px solid ${homeColors.line}`,
        paddingTop: '0.7rem',
    },
    sideTitle: { fontSize: '1rem', fontWeight: 700 },
    table: {
        width: '100%',
        borderCollapse: 'collapse',
        fontSize: '0.85rem',
        '& th': { textAlign: 'left', color: homeColors.textDim, fontWeight: 600, padding: '0.25rem 0.6rem 0.25rem 0', whiteSpace: 'nowrap' },
        '& td': { padding: '0.25rem 0.6rem 0.25rem 0', borderTop: `1px solid ${homeColors.line}` },
    },
};
