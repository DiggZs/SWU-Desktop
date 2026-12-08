'use client';
import React, { useState } from 'react';
import { Box, ButtonBase, Typography } from '@mui/material';
import { homeColors } from '@/app/_components/LocalHome/localHomeTheme';
import { homeStyles } from '@/app/_components/LocalHome/localHomeStyles';
import RichText from '@/app/_components/_sharedcomponents/RichText/RichText';
import { AiDifficulty, AiDifficultyLabels } from '@/app/_constants/constants';
import {
    ICardImpact, IConsistencyReport, IConsistencyTotals, IOpeningSequence, IReplay, ISideReport, ISimulationReport, ISimulationRunSummary, ISwingPlay, IWinCount,
    SimulationSide,
} from './simulatorTypes';
import { CardImagesProvider, CardName, useCardImageRefs } from './CardNamePreview';

const sideColors: Record<SimulationSide, string> = { [SimulationSide.A]: homeColors.you, [SimulationSide.B]: homeColors.seats[0] };

const percent = (count: IWinCount) => (count.winRate == null ? '-' : `${Math.round(count.winRate * 100)}%`);
const rateText = (count: IWinCount) => (count.games === 0 ? '-' : `${percent(count)} (${count.wins}/${count.games})`);
const decimal = (value: number | null, digits = 1) => (value == null ? '-' : value.toFixed(digits));
const duration = (seconds: number | null) => {
    if (seconds == null) {
        return '-';
    }
    if (seconds < 90) {
        return `${Math.round(seconds)} s`;
    }
    const minutes = seconds / 60;
    return minutes < 90 ? `${minutes.toFixed(1)} min` : `${(minutes / 60).toFixed(1)} h`;
};

/** A win rate drawn as a bar, green above 50% and red below. */
const RateBar: React.FC<{ count: IWinCount }> = ({ count }) => {
    const rate = count.winRate ?? 0;
    const color = count.winRate == null ? homeColors.lineStrong : rate >= 0.5 ? '#4fd08a' : homeColors.danger;
    return (
        <Box sx={styles.rateCell}>
            <Box sx={styles.rateTrack}>
                <Box sx={{ ...styles.rateFill, width: `${Math.round(rate * 100)}%`, backgroundColor: color }} />
            </Box>
            <Typography component="span" sx={styles.rateText}>{rateText(count)}</Typography>
        </Box>
    );
};

const Section: React.FC<{ title: string; hint?: string; children: React.ReactNode }> = ({ title, hint, children }) => (
    <Box component="section" sx={styles.section}>
        <Typography component="h3" sx={styles.sectionTitle}>{title}</Typography>
        {hint && <Typography sx={styles.sectionHint}>{hint}</Typography>}
        {children}
    </Box>
);

const Empty: React.FC<{ text?: string }> = ({ text = 'Not enough games yet.' }) => (
    <Typography sx={styles.empty}>{text}</Typography>
);

const TitledRates: React.FC<{ rows: { title: string; result: IWinCount }[]; label: string }> = ({ rows, label }) => (
    rows.length === 0 ? <Empty /> : (
        <Box component="table" sx={styles.table}>
            <thead><tr><th>{label}</th><th>Games</th><th>Win rate</th></tr></thead>
            <tbody>
                {rows.map((row) => (
                    <tr key={row.title}>
                        <td><CardName title={row.title} /></td>
                        <td>{row.result.games}</td>
                        <td><RateBar count={row.result} /></td>
                    </tr>
                ))}
            </tbody>
        </Box>
    )
);

const share = (value: number | null) => (value == null ? '-' : `${Math.round(value * 100)}%`);

/** How often something went wrong in a round, drawn as a bar that turns amber and then red as it gets more common. */
const ShareBar: React.FC<{ count: number; of: number }> = ({ count, of }) => {
    const rate = of > 0 ? count / of : 0;
    const color = rate >= 0.35 ? homeColors.danger : rate >= 0.15 ? '#e0a53a' : '#4fd08a';
    return (
        <Box sx={{ ...styles.rateCell, minWidth: '7.5rem' }}>
            <Box sx={styles.rateTrack}>
                <Box sx={{ ...styles.rateFill, width: `${Math.round(rate * 100)}%`, backgroundColor: color }} />
            </Box>
            <Typography component="span" sx={styles.rateText}>{of === 0 ? '-' : `${Math.round(rate * 100)}% (${count}/${of})`}</Typography>
        </Box>
    );
};

const totalsLine = (label: string, totals: IConsistencyTotals) => (
    <>
        <dt>{label}</dt>
        <dd>
            {totals.rounds === 0 ? '-' : (
                <>
                    nothing to play in <b>{share(totals.nothingPlayableShare)}</b> of rounds, no card played in <b>{share(totals.noCardPlayedShare)}</b>,
                    {' '}<b>{share(totals.spentShare)}</b> of resources spent ({decimal(totals.averageUnspent)} left a round)
                </>
            )}
        </dd>
    </>
);

/**
 * How reliably the deck had something to do with its resources: round by round, how often it held nothing it could
 * play (drawing dead), how often it played no card, and how many resources it left unspent.
 */
const Consistency: React.FC<{ consistency: IConsistencyReport | null | undefined }> = ({ consistency }) => {
    if (!consistency) {
        return <Empty text="Not recorded for this run: it was made before rounds were kept. Run it again to see these figures." />;
    }
    if (consistency.rounds.length === 0) {
        return <Empty />;
    }
    const dead = consistency.gamesWithEarlyDeadRound;
    return (
        <>
            <Box component="dl" sx={{ ...homeStyles.summary, marginBottom: '0.6rem' }}>
                {totalsLine('Rounds 1 to 4', consistency.early)}
                {totalsLine('All rounds', consistency.all)}
                <dt>Dead round early</dt>
                <dd>
                    {dead.games === 0
                        ? 'in no game was there a round from 1 to 4 with nothing to play'
                        : <>in {dead.games} game{dead.games === 1 ? '' : 's'} at least one of rounds 1 to 4 had nothing to play; {dead.wins} of them won ({percent(dead)})</>}
                </dd>
            </Box>
            <Box sx={styles.tableScroll}>
                <Box component="table" sx={styles.table}>
                    <thead>
                        <tr>
                            <th>Round</th>
                            <th title="Games in which this round was played to its end">Games</th>
                            <th title="Resources the deck had in this round, on average">Resources</th>
                            <th title="No card in hand that it had the resources to play, at its first action of the round">Nothing to play</th>
                            <th title="Win rate of the games in which it had nothing to play in this round">Won then</th>
                            <th title="No card was played in the round, whether or not one could have been">No card played</th>
                            <th title="Games with at least one resource still ready when the round ended">Resources left over</th>
                            <th title="Resources still ready when the round ended, on average">Left, average</th>
                        </tr>
                    </thead>
                    <tbody>
                        {consistency.rounds.map((round) => (
                            <tr key={round.round}>
                                <td>{round.round}</td>
                                <td>{round.games}</td>
                                <td>{decimal(round.averageResources)}</td>
                                <td><ShareBar count={round.nothingPlayable.games} of={round.games} /></td>
                                <td>{round.nothingPlayable.games === 0 ? '-' : rateText(round.nothingPlayable)}</td>
                                <td><ShareBar count={round.noCardPlayed.games} of={round.games} /></td>
                                <td><ShareBar count={round.leftUnspent.games} of={round.games} /></td>
                                <td>{decimal(round.averageUnspent)} ({share(round.unspentShare)})</td>
                            </tr>
                        ))}
                    </tbody>
                </Box>
            </Box>
        </>
    );
};

type CardSort = 'played' | 'whenPlayed' | 'drawnNotPlayed' | 'resourced';

const cardSorts: { key: CardSort; label: string; value: (card: ICardImpact) => number }[] = [
    { key: 'played', label: 'Most played', value: (card) => card.gamesPlayed },
    { key: 'whenPlayed', label: 'Best when played', value: (card) => (card.whenPlayed.games >= 2 ? (card.whenPlayed.winRate ?? 0) : -1) },
    { key: 'drawnNotPlayed', label: 'Stuck in hand', value: (card) => card.gamesDrawnNotPlayed },
    { key: 'resourced', label: 'Most resourced', value: (card) => card.gamesResourced },
];

const CardImpactTable: React.FC<{ cards: ICardImpact[] }> = ({ cards }) => {
    const [sort, setSort] = useState<CardSort>('played');
    const [showAll, setShowAll] = useState(false);
    if (cards.length === 0) {
        return <Empty />;
    }
    const sortValue = cardSorts.find((option) => option.key === sort)!.value;
    const sorted = [...cards].sort((a, b) => sortValue(b) - sortValue(a) || a.title.localeCompare(b.title));
    const shown = showAll ? sorted : sorted.slice(0, 15);

    return (
        <>
            <Box sx={{ ...homeStyles.toggleRow, marginBottom: '0.6rem' }} role="group" aria-label="Sort cards by">
                {cardSorts.map((option) => (
                    <ButtonBase key={option.key} sx={homeStyles.toggle(sort === option.key)} onClick={() => setSort(option.key)} aria-pressed={sort === option.key}>
                        {option.label}
                    </ButtonBase>
                ))}
            </Box>
            <Box sx={styles.tableScroll}>
                <Box component="table" sx={styles.table}>
                    <thead>
                        <tr>
                            <th>Card</th>
                            <th title="Games in which it was drawn">Drawn</th>
                            <th title="Games in which it was played">Played</th>
                            <th title="Games in which it was put into resources">Resourced</th>
                            <th title="Average round it was first played">First round</th>
                            <th>Win rate when played</th>
                            <th>Win rate when drawn, not played</th>
                        </tr>
                    </thead>
                    <tbody>
                        {shown.map((card) => (
                            <tr key={card.title}>
                                <td><CardName title={card.title} /></td>
                                <td>{card.gamesDrawn}</td>
                                <td>{card.gamesPlayed}</td>
                                <td>{card.gamesResourced}</td>
                                <td>{decimal(card.averageFirstPlayRound)}</td>
                                <td><RateBar count={card.whenPlayed} /></td>
                                <td><RateBar count={card.whenDrawnNotPlayed} /></td>
                            </tr>
                        ))}
                    </tbody>
                </Box>
            </Box>
            {sorted.length > 15 && (
                <ButtonBase sx={homeStyles.quietButton} onClick={() => setShowAll((all) => !all)}>
                    {showAll ? 'Show the top 15' : `Show all ${sorted.length} cards`}
                </ButtonBase>
            )}
        </>
    );
};

const Openings: React.FC<{ openings: IOpeningSequence[] }> = ({ openings }) => (
    openings.length === 0 ? <Empty /> : (
        <Box component="ol" sx={styles.list}>
            {openings.map((opening) => (
                <li key={opening.cards.join('|')}>
                    <Typography component="span" sx={styles.line}>
                        {opening.cards.map((title, index) => <React.Fragment key={index}>{index > 0 && ' → '}<CardName title={title} /></React.Fragment>)}
                    </Typography>
                    <RateBar count={opening.result} />
                </li>
            ))}
        </Box>
    )
);

const Swings: React.FC<{ swings: ISwingPlay[] }> = ({ swings }) => (
    swings.length === 0 ? <Empty /> : (
        <Box component="ol" sx={styles.list}>
            {swings.map((swing) => (
                <li key={`${swing.gameIndex}-${swing.round}-${swing.description}`}>
                    <Typography component="span" sx={styles.line}>
                        <Box component="span" sx={styles.dim}>Game {swing.gameIndex}, round {swing.round}: </Box>
                        <RichText text={swing.description} />
                    </Typography>
                    <Typography component="span" sx={{ ...styles.swingValue, color: swing.change >= 0 ? '#4fd08a' : homeColors.danger }}>
                        {swing.change >= 0 ? '+' : ''}{Math.round(swing.change)}
                        <Box component="span" sx={styles.dim}> {swing.wonGame ? 'won' : 'lost'}</Box>
                    </Typography>
                </li>
            ))}
        </Box>
    )
);

const Replay: React.FC<{ replay: IReplay | null; title: string; names: Record<SimulationSide, string> }> = ({ replay, title, names }) => {
    const [open, setOpen] = useState(false);
    if (!replay) {
        return null;
    }
    return (
        <Box sx={{ marginTop: '0.5rem' }}>
            <ButtonBase sx={styles.replayButton} onClick={() => setOpen((shown) => !shown)} aria-expanded={open}>
                {open ? '▾' : '▸'} {title}: game {replay.gameIndex}, {replay.rounds} rounds. Bases left: {names.A} {replay.baseHpLeft.A}, {names.B} {replay.baseHpLeft.B}
            </ButtonBase>
            {open && (
                <Box sx={styles.log}>
                    {replay.log.map((line, index) => <RichText key={index} text={line} sx={{ display: 'block' }} />)}
                </Box>
            )}
        </Box>
    );
};

const SideColumn: React.FC<{ side: ISideReport; name: string; names: Record<SimulationSide, string> }> = ({ side, name, names }) => (
    <Box sx={styles.sideColumn}>
        <Typography component="h2" sx={styles.sideTitle(sideColors[side.side])}>{name}</Typography>

        <Section
            title="Consistency"
            hint={'Round by round: how often the deck held nothing it had the resources to play (drawing dead), how often it played no card, and how many resources were still ready when the round ended. '
              + '"Nothing to play" is the deck\'s doing; "no card played" and resources left over also include rounds where the AI chose to hold its cards or spent on something else, such as a leader ability. '
              + 'The round a game ended in is not counted.'}
        >
            <Consistency consistency={side.consistency} />
        </Section>
        <Section title="Turn 1 plays" hint="Cards played in round 1, and how those games went.">
            <TitledRates rows={side.roundOnePlays} label="Card" />
        </Section>
        <Section title="Resourced at setup" hint="Cards put into resources from the opening hand.">
            <TitledRates rows={side.setupResources} label="Card" />
        </Section>
        <Section title="Strongest openings" hint="Cards played in rounds 1 and 2, in order, by win rate.">
            <Openings openings={side.strongestOpenings} />
        </Section>
        <Section title="Weakest openings">
            <Openings openings={side.weakestOpenings} />
        </Section>
        <Section title="Strongest plays" hint="The single actions that moved the AI's own reading of the game most in its favour.">
            <Swings swings={side.bestSwings} />
        </Section>
        <Section title="Weakest plays" hint="The actions that moved it most against itself.">
            <Swings swings={side.worstSwings} />
        </Section>
        <Section title="Card impact">
            <CardImpactTable cards={side.cards} />
        </Section>
        <Section title="Game records">
            {!side.bestWin && !side.worstLoss && <Empty />}
            <Replay replay={side.bestWin} title="Biggest win" names={names} />
            <Replay replay={side.worstLoss} title="Worst loss" names={names} />
        </Section>
    </Box>
);

/** Everything a simulation found, for both decks side by side. */
const ReportBody: React.FC<{ summary: ISimulationRunSummary; report: ISimulationReport }> = ({ summary, report }) => {
    const deckOf = (side: SimulationSide) => summary.decks.find((deck) => deck.side === side);
    const names: Record<SimulationSide, string> = { A: deckOf(SimulationSide.A)?.name ?? 'Deck A', B: deckOf(SimulationSide.B)?.name ?? 'Deck B' };
    const histogram = Object.entries(report.length.roundsHistogram).map(([round, games]) => ({ round: Number(round), games }));
    const tallest = Math.max(1, ...histogram.map((bar) => bar.games));

    return (
        <Box>
            <Box sx={styles.overview}>
                <Box sx={styles.overviewCard}>
                    <Typography component="h3" sx={styles.sectionTitle}>Win rates</Typography>
                    <Box component="table" sx={styles.table}>
                        <thead><tr><th>Deck</th><th>AI</th><th>Overall</th><th>Going first</th><th>Going second</th></tr></thead>
                        <tbody>
                            {[SimulationSide.A, SimulationSide.B].map((side) => (
                                <tr key={side}>
                                    <td><Box component="span" sx={styles.sideDot(sideColors[side])} />{names[side]}</td>
                                    <td>{AiDifficultyLabels[deckOf(side)?.difficulty ?? AiDifficulty.Normal] ?? deckOf(side)?.difficulty}</td>
                                    <td><RateBar count={report.sides[side].overall} /></td>
                                    <td><RateBar count={report.sides[side].goingFirst} /></td>
                                    <td><RateBar count={report.sides[side].goingSecond} /></td>
                                </tr>
                            ))}
                        </tbody>
                    </Box>
                    <Typography sx={styles.sectionHint}>
                        {report.gamesPlayed} games played, {report.gamesFinished} finished
                        {report.draws > 0 ? `, ${report.draws} drawn` : ''}
                        {report.unfinished.length > 0 ? `, ${report.unfinished.length} unfinished` : ''}. The first player alternates between the decks.
                    </Typography>
                    {report.unfinished.length > 0 && (
                        <Box component="ul" sx={{ ...styles.list, marginTop: '0.3rem' }}>
                            {report.unfinished.slice(0, 5).map((game) => (
                                <li key={game.gameIndex}><Typography component="span" sx={styles.dim}>Game {game.gameIndex}: {game.problem}</Typography></li>
                            ))}
                        </Box>
                    )}
                </Box>

                <Box sx={styles.overviewCard}>
                    <Typography component="h3" sx={styles.sectionTitle}>Game length</Typography>
                    <Box component="dl" sx={homeStyles.summary}>
                        <dt>Average rounds</dt><dd>{decimal(report.length.averageRounds)} (fewest {report.length.fewestRounds ?? '-'}, most {report.length.mostRounds ?? '-'})</dd>
                        <dt>Average game time</dt><dd>{duration(report.length.averageGameSeconds)}</dd>
                        <dt>Average actions</dt><dd>{decimal(report.length.averageActions, 0)}</dd>
                        <dt>Total time</dt><dd>{duration(report.length.totalSeconds)}</dd>
                    </Box>
                    {histogram.length > 0 && (
                        <Box sx={styles.histogram} aria-label="Finished games by the round they ended in">
                            {histogram.map((bar) => (
                                <Box key={bar.round} sx={styles.histogramColumn} title={`${bar.games} games ended in round ${bar.round}`}>
                                    <Typography sx={styles.histogramCount}>{bar.games}</Typography>
                                    <Box sx={{ ...styles.histogramBar, height: `${(bar.games / tallest) * 4}rem` }} />
                                    <Typography sx={styles.histogramLabel}>R{bar.round}</Typography>
                                </Box>
                            ))}
                        </Box>
                    )}
                </Box>
            </Box>

            <Box sx={styles.sides}>
                <SideColumn side={report.sides.A} name={names.A} names={names} />
                <SideColumn side={report.sides.B} name={names.B} names={names} />
            </Box>
        </Box>
    );
};

/** Every card title a report names: its picture is asked for once, to show when the name is hovered. */
function reportCardTitles(report: ISimulationReport): string[] {
    return Object.values(report.sides).flatMap((side) => [
        ...side.cards.map((card) => card.title),
        ...side.roundOnePlays.map((row) => row.title),
        ...side.setupResources.map((row) => row.title),
        ...[...side.strongestOpenings, ...side.weakestOpenings].flatMap((opening) => opening.cards),
    ]);
}

/** The report, with each card's name showing the card when it is hovered. */
const SimulationReportView: React.FC<{ summary: ISimulationRunSummary; report: ISimulationReport }> = ({ summary, report }) => {
    const cardImages = useCardImageRefs(reportCardTitles(report));
    return (
        <CardImagesProvider refs={cardImages}>
            <ReportBody summary={summary} report={report} />
        </CardImagesProvider>
    );
};

export default SimulationReportView;

// ----------------Styles----------------//
const styles = {
    overview: {
        display: 'grid',
        gridTemplateColumns: { xs: '1fr', lg: 'minmax(0, 1.6fr) minmax(0, 1fr)' },
        gap: '1rem',
        marginBottom: '1rem',
    },
    overviewCard: {
        ...homeStyles.panel,
        padding: '1rem 1.2rem',
    },
    sides: {
        display: 'grid',
        gridTemplateColumns: { xs: '1fr', lg: 'repeat(2, minmax(0, 1fr))' },
        gap: '1rem',
    },
    sideColumn: {
        ...homeStyles.panel,
        padding: '1rem 1.2rem',
        minWidth: 0,
    },
    sideTitle: (color: string) => ({
        ...homeStyles.seatLabel(color),
        fontSize: '1.3rem',
        marginBottom: '0.4rem',
    }),
    sideDot: (color: string) => ({
        display: 'inline-block',
        width: '0.6rem',
        height: '0.6rem',
        borderRadius: '50%',
        backgroundColor: color,
        marginRight: '0.45rem',
    }),
    section: {
        borderTop: `1px solid ${homeColors.line}`,
        paddingTop: '0.8rem',
        marginTop: '0.8rem',
    },
    sectionTitle: { fontSize: '1.05rem', fontWeight: 700, marginBottom: '0.3rem' },
    sectionHint: { fontSize: '0.82rem', color: homeColors.textDim, marginBottom: '0.5rem', lineHeight: 1.4 },
    empty: { fontSize: '0.85rem', color: homeColors.textDim, fontStyle: 'italic' },
    dim: { color: homeColors.textDim },
    tableScroll: { overflowX: 'auto', scrollbarWidth: 'thin' },
    table: {
        width: '100%',
        borderCollapse: 'collapse',
        fontSize: '0.85rem',
        '& th': { textAlign: 'left', color: homeColors.textDim, fontWeight: 600, padding: '0.25rem 0.5rem 0.25rem 0', whiteSpace: 'nowrap' },
        '& td': { padding: '0.25rem 0.5rem 0.25rem 0', borderTop: `1px solid ${homeColors.line}`, verticalAlign: 'middle' },
    },
    rateCell: { display: 'flex', alignItems: 'center', gap: '0.5rem', minWidth: '9rem' },
    rateTrack: { flex: '0 0 3.5rem', height: '0.45rem', borderRadius: '4px', backgroundColor: 'rgba(255, 255, 255, 0.08)', overflow: 'hidden' },
    rateFill: { height: '100%', borderRadius: '4px' },
    rateText: { fontSize: '0.82rem', whiteSpace: 'nowrap' },
    list: {
        margin: 0,
        paddingLeft: '1.3rem',
        fontSize: '0.85rem',
        '& li': { padding: '0.2rem 0' },
        '& li > *': { verticalAlign: 'middle' },
    },
    line: { fontSize: '0.85rem', marginRight: '0.6rem' },
    swingValue: { fontSize: '0.85rem', fontWeight: 700, whiteSpace: 'nowrap' },
    replayButton: {
        ...homeStyles.quietButton,
        marginTop: 0,
        textAlign: 'left',
        justifyContent: 'flex-start',
    },
    log: {
        maxHeight: '22rem',
        overflow: 'auto',
        margin: '0.4rem 0 0',
        padding: '0.6rem 0.8rem',
        borderRadius: '8px',
        backgroundColor: 'rgba(0, 0, 0, 0.4)',
        border: `1px solid ${homeColors.line}`,
        fontSize: '0.78rem',
        lineHeight: 1.45,
        whiteSpace: 'pre-wrap',
        color: homeColors.text,
        scrollbarWidth: 'thin',
    },
    histogram: {
        display: 'flex',
        alignItems: 'flex-end',
        gap: '0.3rem',
        marginTop: '0.8rem',
        overflowX: 'auto',
    },
    histogramColumn: { display: 'flex', flexDirection: 'column', alignItems: 'center', minWidth: '1.6rem' },
    histogramBar: { width: '1.1rem', borderRadius: '3px 3px 0 0', backgroundColor: homeColors.select, minHeight: '2px' },
    histogramCount: { fontSize: '0.7rem', color: homeColors.textDim },
    histogramLabel: { fontSize: '0.7rem', color: homeColors.textDim },
};
