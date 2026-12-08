'use client';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Box, ButtonBase, CircularProgress, Typography } from '@mui/material';
import { useRouter } from 'next/navigation';
import { useUser } from '@/app/_contexts/User.context';
import { getUserPayload } from '@/app/_utils/ServerAndLocalStorageUtils';
import { homeColors } from '@/app/_components/LocalHome/localHomeTheme';
import { homeStyles } from '@/app/_components/LocalHome/localHomeStyles';
import { downloadText } from '@/app/_components/Simulator/simulatorExport';
import {
    GameResult, IGameHistoryEntry, ITally, currentStreak, formatDuration, historyToCsv, modeName, opponentLevel, tallyAll, tallyByDeck, tallyByMode,
} from './gameHistoryStats';

const pageSize = 50;
const allFilter = 'All';

const resultLabels: Record<GameResult, string> = { [GameResult.Win]: 'Win', [GameResult.Loss]: 'Loss', [GameResult.Draw]: 'Draw' };
const resultColors: Record<GameResult, string> = { [GameResult.Win]: homeColors.ally, [GameResult.Loss]: homeColors.danger, [GameResult.Draw]: homeColors.textDim };

const percent = (rate: number | null) => (rate == null ? '–' : `${Math.round(rate * 100)}%`);

const finishedAtText = (iso: string) => {
    const date = new Date(iso);
    return Number.isNaN(date.getTime()) ? iso : date.toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });
};

/**
 * My games: every game the player finished on this computer, kept by the game server (data/history), with win rates by
 * deck and by mode and AI level. A game undone past its end leaves the list until it is finished again.
 */
const GameHistory: React.FC = () => {
    const router = useRouter();
    const { user } = useUser();
    const userRef = useRef(user);
    userRef.current = user;

    const [games, setGames] = useState<IGameHistoryEntry[] | null>(null);
    const [problem, setProblem] = useState<string | null>(null);
    const [modeFilter, setModeFilter] = useState(allFilter);
    const [levelFilter, setLevelFilter] = useState(allFilter);
    const [shown, setShown] = useState(pageSize);
    const [confirmingDelete, setConfirmingDelete] = useState<string | null>(null);
    const [confirmingClear, setConfirmingClear] = useState(false);

    const postAsync = useCallback(async (route: string, body: object = {}) => {
        const response = await fetch(`${process.env.NEXT_PUBLIC_ROOT_URL}/api/game-history/${route}`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ ...body, user: getUserPayload(userRef.current) }),
            credentials: 'include',
        });
        let result: Record<string, unknown> = {};
        try {
            result = await response.json();
        } catch {
            // an empty or non-JSON answer: the status says enough
        }
        return { ok: response.ok, result };
    }, []);

    const loadAsync = useCallback(async () => {
        try {
            const { ok, result } = await postAsync('list');
            if (!ok) {
                setProblem('The game server would not send your games. Try again in a moment.');
                return;
            }
            setGames(Array.isArray(result.games) ? result.games as IGameHistoryEntry[] : []);
            setProblem(null);
        } catch {
            setProblem('The game server is not running. Start the app with its launcher, then reload this page.');
        }
    }, [postAsync]);

    // the user's identity is known once the user context has loaded; their games are read again if it changes
    useEffect(() => {
        void loadAsync();
    }, [loadAsync, user?.id]);

    const deleteAsync = async (gameId: string) => {
        setConfirmingDelete(null);
        await postAsync('delete', { gameId });
        await loadAsync();
    };

    const clearAsync = async () => {
        setConfirmingClear(false);
        await postAsync('clear');
        await loadAsync();
    };

    const modes = useMemo(() => [...new Set((games ?? []).map(modeName))].sort(), [games]);
    const levels = useMemo(() => [...new Set((games ?? []).map(opponentLevel))].sort(), [games]);
    const filtered = useMemo(() => (games ?? []).filter((entry) =>
        (modeFilter === allFilter || modeName(entry) === modeFilter) && (levelFilter === allFilter || opponentLevel(entry) === levelFilter)
    ), [games, modeFilter, levelFilter]);

    const total = tallyAll(filtered);
    const streak = modeFilter === allFilter && levelFilter === allFilter ? currentStreak(filtered) : null;

    const renderFilter = (label: string, options: string[], value: string, onChange: (value: string) => void) => (options.length > 1 && (
        <Box sx={styles.filterRow}>
            <Typography sx={styles.fieldLabel}>{label}</Typography>
            <Box sx={homeStyles.toggleRow} role="group" aria-label={label}>
                {[allFilter, ...options].map((option) => (
                    <ButtonBase key={option} sx={homeStyles.toggle(value === option)} onClick={() => { onChange(option); setShown(pageSize); }} aria-pressed={value === option}>
                        {option}
                    </ButtonBase>
                ))}
            </Box>
        </Box>
    ));

    const renderStat = (label: string, value: string, color?: string) => (
        <Box sx={styles.stat}>
            <Typography sx={{ ...styles.statValue, color: color ?? homeColors.text }}>{value}</Typography>
            <Typography sx={styles.statLabel}>{label}</Typography>
        </Box>
    );

    const renderTally = (title: string, tallies: ITally[]) => (
        <Box sx={homeStyles.panel}>
            <Typography component="h2" sx={homeStyles.stepTitle}>{title}</Typography>
            <Box component="table" sx={styles.table}>
                <thead>
                    <tr>
                        <th />
                        <th>Games</th>
                        <th>W–L{tallies.some((tally) => tally.draws > 0) ? '–D' : ''}</th>
                        <th>Win rate</th>
                    </tr>
                </thead>
                <tbody>
                    {tallies.map((tally) => (
                        <tr key={tally.key}>
                            <td>
                                <Typography sx={styles.rowTitle}>{tally.label}</Typography>
                                {tally.detail && <Typography sx={styles.rowMeta}>{tally.detail}</Typography>}
                            </td>
                            <td>{tally.games}</td>
                            <td>{tally.wins}–{tally.losses}{tallies.some((other) => other.draws > 0) ? `–${tally.draws}` : ''}</td>
                            <td>
                                <Box sx={styles.rateCell}>
                                    <Box sx={styles.rateTrack} aria-hidden="true">
                                        <Box sx={{ ...styles.rateFill, width: `${(tally.winRate ?? 0) * 100}%` }} />
                                    </Box>
                                    <span>{percent(tally.winRate)}</span>
                                </Box>
                            </td>
                        </tr>
                    ))}
                </tbody>
            </Box>
        </Box>
    );

    const renderGame = (entry: IGameHistoryEntry) => {
        const opposing = entry.others.filter((seat) => !seat.ally);
        const allies = entry.others.filter((seat) => seat.ally);
        const seatText = (seat: IGameHistoryEntry['others'][number]) => seat.leaders.join(' & ');
        return (
            <Box key={entry.gameId} sx={styles.gameRow}>
                <Box sx={styles.resultPill(resultColors[entry.result] ?? homeColors.textDim)}>{resultLabels[entry.result] ?? entry.result}</Box>
                <Box sx={styles.gameMain}>
                    <Typography sx={styles.rowTitle}>
                        {entry.deck.name}
                        <Box component="span" sx={styles.versus}> vs </Box>
                        {opposing.map(seatText).join(', ') || 'nobody'}
                    </Typography>
                    <Typography sx={styles.rowMeta}>
                        {[
                            modeName(entry),
                            `${opponentLevel(entry)}${opponentLevel(entry) === 'People' ? '' : ' AI'}`,
                            allies.length > 0 ? `with ${allies.map(seatText).join(', ')}` : null,
                            entry.rounds > 0 ? `${entry.rounds} round${entry.rounds === 1 ? '' : 's'}` : 'ended in setup',
                            formatDuration(entry.durationSeconds) || null,
                            finishedAtText(entry.finishedAt),
                        ].filter(Boolean).join(' · ')}
                    </Typography>
                </Box>
                {confirmingDelete === entry.gameId ? (
                    <Box sx={styles.confirmRow}>
                        <ButtonBase sx={styles.dangerAction} onClick={() => void deleteAsync(entry.gameId)}>Delete</ButtonBase>
                        <ButtonBase sx={styles.rowAction} onClick={() => setConfirmingDelete(null)}>Keep</ButtonBase>
                    </Box>
                ) : (
                    <ButtonBase sx={styles.rowAction} onClick={() => setConfirmingDelete(entry.gameId)} aria-label={`Delete the game of ${finishedAtText(entry.finishedAt)}`}>
                        Delete
                    </ButtonBase>
                )}
            </Box>
        );
    };

    const renderBody = () => {
        if (problem) {
            return <Box sx={homeStyles.panel}><Typography sx={homeStyles.status(false)}>{problem}</Typography></Box>;
        }
        if (games == null) {
            return <Box sx={styles.loading}><CircularProgress size={28} /></Box>;
        }
        if (games.length === 0) {
            return (
                <Box sx={{ ...homeStyles.panel, ...styles.empty }}>
                    <Typography component="h2" sx={homeStyles.stepTitle}>No finished games yet</Typography>
                    <Typography sx={homeStyles.hint}>
                        Each game you finish against the AI is kept here, with your win rate by deck, format and AI level.
                    </Typography>
                    <ButtonBase sx={{ ...homeStyles.start, width: 'auto', padding: '0.7rem 2.2rem', marginTop: '1rem' }} onClick={() => router.push('/')}>PLAY A GAME</ButtonBase>
                </Box>
            );
        }
        return (
            <>
                <Box sx={homeStyles.panel}>
                    {renderFilter('Mode', modes, modeFilter, setModeFilter)}
                    {renderFilter('Opponents', levels, levelFilter, setLevelFilter)}
                    <Box sx={styles.stats}>
                        {renderStat('Games', String(total.games))}
                        {renderStat('Won', String(total.wins), homeColors.ally)}
                        {renderStat('Lost', String(total.losses), homeColors.danger)}
                        {total.draws > 0 && renderStat('Drawn', String(total.draws))}
                        {renderStat('Win rate', percent(total.winRate), homeColors.sun)}
                        {streak && renderStat('Streak', streak)}
                    </Box>
                </Box>

                {filtered.length > 0 && (
                    <Box sx={styles.tallyGrid}>
                        {renderTally('By deck', tallyByDeck(filtered))}
                        {renderTally('By mode and AI level', tallyByMode(filtered))}
                    </Box>
                )}

                <Box sx={homeStyles.panel}>
                    <Box sx={styles.listHeader}>
                        <Typography component="h2" sx={homeStyles.stepTitle}>Games</Typography>
                        <Box sx={styles.confirmRow}>
                            <ButtonBase sx={styles.rowAction} onClick={() => downloadText(historyToCsv(filtered), 'my-games.csv')}>Download CSV</ButtonBase>
                            {confirmingClear ? (
                                <>
                                    <ButtonBase sx={styles.dangerAction} onClick={() => void clearAsync()}>Delete all {games.length}</ButtonBase>
                                    <ButtonBase sx={styles.rowAction} onClick={() => setConfirmingClear(false)}>Keep them</ButtonBase>
                                </>
                            ) : (
                                <ButtonBase sx={styles.rowAction} onClick={() => setConfirmingClear(true)}>Clear history</ButtonBase>
                            )}
                        </Box>
                    </Box>
                    <Box sx={styles.gameList}>
                        {filtered.slice(0, shown).map(renderGame)}
                        {filtered.length === 0 && <Typography sx={homeStyles.hint}>No games match these filters.</Typography>}
                    </Box>
                    {filtered.length > shown && (
                        <ButtonBase sx={{ ...styles.rowAction, alignSelf: 'center', marginTop: '0.8rem' }} onClick={() => setShown(shown + pageSize)}>
                            Show {Math.min(pageSize, filtered.length - shown)} more of {filtered.length - shown}
                        </ButtonBase>
                    )}
                </Box>
            </>
        );
    };

    return (
        <Box sx={homeStyles.page}>
            <Box sx={homeStyles.pageHead}>
                <Box>
                    <Typography component="h1" sx={homeStyles.pageTitle}>My games</Typography>
                    <Typography sx={homeStyles.pageSubtitle}>Every game you have finished on this computer</Typography>
                </Box>
            </Box>
            <Box component="main" sx={styles.main}>{renderBody()}</Box>
        </Box>
    );
};

export default GameHistory;

// ----------------Styles----------------//

const styles = {
    main: {
        position: 'relative',
        zIndex: 1,
        width: '100%',
        maxWidth: '72rem',
        margin: '0 auto',
        padding: { xs: '0 1rem 2rem', md: '0 2rem 2.5rem' },
        display: 'flex',
        flexDirection: 'column',
        gap: '1rem',
    },
    loading: { display: 'flex', justifyContent: 'center', padding: '3rem' },
    empty: { display: 'flex', flexDirection: 'column', alignItems: 'flex-start' },
    filterRow: { display: 'flex', alignItems: 'center', flexWrap: 'wrap', gap: '0.8rem', marginBottom: '0.7rem' },
    fieldLabel: { color: homeColors.textDim, fontSize: '0.95rem', minWidth: '5.5rem' },
    stats: { display: 'flex', flexWrap: 'wrap', gap: '0.8rem', marginTop: '0.4rem' },
    stat: {
        minWidth: '7rem',
        padding: '0.6rem 0.9rem',
        borderRadius: '8px',
        border: `1px solid ${homeColors.line}`,
        backgroundColor: homeColors.panelRaised,
    },
    statValue: { fontSize: '1.6rem', fontWeight: 700, lineHeight: 1.1 },
    statLabel: { fontSize: '0.78rem', color: homeColors.textDim, textTransform: 'uppercase', letterSpacing: '0.06em', marginTop: '0.2rem' },
    tallyGrid: { display: 'grid', gridTemplateColumns: { xs: '1fr', md: 'repeat(2, minmax(0, 1fr))' }, gap: '1rem', alignItems: 'start' },
    table: {
        width: '100%',
        borderCollapse: 'collapse',
        fontSize: '0.9rem',
        '& th': { textAlign: 'left', fontWeight: 600, color: homeColors.textDim, fontSize: '0.78rem', padding: '0 0.5rem 0.4rem 0', whiteSpace: 'nowrap' },
        '& td': { padding: '0.45rem 0.5rem 0.45rem 0', borderTop: `1px solid ${homeColors.line}`, verticalAlign: 'middle', whiteSpace: 'nowrap' },
        '& td:first-of-type': { whiteSpace: 'normal', width: '100%' },
    },
    rateCell: { display: 'flex', alignItems: 'center', gap: '0.5rem' },
    rateTrack: { width: '4.5rem', height: '0.4rem', borderRadius: '4px', backgroundColor: 'rgba(255, 255, 255, 0.08)', overflow: 'hidden' },
    rateFill: { height: '100%', backgroundColor: homeColors.sun },
    listHeader: { display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: '0.5rem' },
    gameList: { display: 'flex', flexDirection: 'column', gap: '0.45rem', marginTop: '0.4rem' },
    gameRow: {
        display: 'flex',
        alignItems: 'center',
        gap: '0.8rem',
        padding: '0.55rem 0.7rem',
        borderRadius: '8px',
        border: `1px solid ${homeColors.line}`,
        backgroundColor: homeColors.panelRaised,
    },
    resultPill: (color: string) => ({
        flex: '0 0 3.6rem',
        textAlign: 'center',
        fontSize: '0.78rem',
        fontWeight: 700,
        textTransform: 'uppercase',
        letterSpacing: '0.05em',
        color,
        border: `1px solid ${color}`,
        borderRadius: '5px',
        padding: '0.2rem 0',
    }),
    gameMain: { flex: 1, minWidth: 0 },
    versus: { color: homeColors.textDim, fontWeight: 400 },
    rowTitle: { fontSize: '0.92rem', fontWeight: 600, lineHeight: 1.25 },
    rowMeta: { fontSize: '0.78rem', color: homeColors.textDim, marginTop: '0.15rem' },
    confirmRow: { display: 'flex', gap: '0.4rem', flexShrink: 0 },
    rowAction: {
        fontSize: '0.8rem',
        color: homeColors.textDim,
        border: `1px solid ${homeColors.line}`,
        borderRadius: '6px',
        padding: '0.3rem 0.65rem',
        flexShrink: 0,
        '&:hover': { color: homeColors.text, borderColor: homeColors.lineStrong },
    },
    dangerAction: {
        fontSize: '0.8rem',
        color: homeColors.danger,
        border: `1px solid ${homeColors.danger}`,
        borderRadius: '6px',
        padding: '0.3rem 0.65rem',
    },
};
