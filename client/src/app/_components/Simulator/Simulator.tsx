'use client';
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Box, ButtonBase, CircularProgress, GlobalStyles, InputBase, MenuItem, Select, Typography } from '@mui/material';
import { useUser } from '@/app/_contexts/User.context';
import { useDeckManagement } from '@/app/_hooks/useDeckManagement';
import { useDeckErrors } from '@/app/_hooks/useDeckErrors';
import { ErrorModal } from '@/app/_components/_sharedcomponents/Error/ErrorModal';
import { AiDifficulty, AiDifficultyDescriptions, AiDifficultyLabels, CardPool, GamesToWinMode, LobbyFormatConfigs, SwuGameFormat, getFormatConfig } from '@/app/_constants/constants';
import { DeckFetchError, fetchDeckData } from '@/app/_utils/fetchDeckData';
import { getDeckFetchErrorContent } from '@/app/_utils/deckFetchErrorContent';
import { parseInputAsDeckData } from '@/app/_utils/checkJson';
import { getUserPayload } from '@/app/_utils/ServerAndLocalStorageUtils';
import { homeColors } from '@/app/_components/LocalHome/localHomeTheme';
import { homeStyles } from '@/app/_components/LocalHome/localHomeStyles';
import DeckChangePanel, { DeckChangeSource } from './DeckChangePanel';
import { originalRunOf } from './deckChanges';
import GauntletPicker from './GauntletPicker';
import GauntletView from './GauntletView';
import SimulationCompareView from './SimulationCompareView';
import SimulationReportView from './SimulationReportView';
import { downloadText, exportFileName, gauntletToCsv, reportToCsv } from './simulatorExport';
import { ISimulationLimits, ISimulationOpponent, ISimulationRunSummary, ISimulationView, SimulationRunStatus, SimulationSide, isRunActive } from './simulatorTypes';
import { IRunForecast, clockTime, forecastGroup, formatDuration, gauntletTaken, plannedSeconds, processorLoads, secondsTaken, secondsUntilFreePlace, useMinuteForecast } from './simulationForecast';
import RunForecastLine from './RunForecastLine';

/** The two-player formats a simulation can be played in. */
const simulationFormats: { format: SwuGameFormat; name: string }[] = [
    { format: SwuGameFormat.Premier, name: 'Premier' },
    { format: SwuGameFormat.Eternal, name: 'Eternal' },
    { format: SwuGameFormat.FauxSuns, name: '1v1 Twin Suns' },
    { format: SwuGameFormat.Open, name: 'Open' },
];

const pollMs = 2500;

interface IDeckChoice {
    useSaved: boolean;
    savedId: string;
    link: string;
    name: string;
    difficulty: AiDifficulty;
}

const newDeckChoice = (): IDeckChoice => ({ useSaved: true, savedId: '', link: '', name: '', difficulty: AiDifficulty.Normal });

const statusLabels: Record<SimulationRunStatus, string> = {
    [SimulationRunStatus.Queued]: 'Waiting',
    [SimulationRunStatus.Running]: 'Running',
    [SimulationRunStatus.Finished]: 'Finished',
    [SimulationRunStatus.Cancelled]: 'Stopped',
    [SimulationRunStatus.Failed]: 'Failed',
};

const gameCount = (count: number) => `${count} game${count === 1 ? '' : 's'}`;

/** A short line for the time a run (or gauntlet) has left, as last worked out: for the history rows. */
const shortForecast = (forecast: IRunForecast | null | undefined) => {
    if (!forecast) {
        return '';
    }
    if (forecast.secondsToStart != null && forecast.secondsToStart > 0) {
        return ` · starts in ${formatDuration(forecast.secondsToStart).replace('about ', '~')}`;
    }
    return forecast.secondsLeft <= 0 ? ' · finishing' : ` · ${formatDuration(forecast.secondsLeft).replace('about ', '~')} left`;
};

/** A short line for the time a stopped run took: for the history rows. */
const shortTaken = (run: ISimulationRunSummary) => {
    const taken = secondsTaken(run);
    return taken == null || run.gamesPlayed === 0 ? '' : ` · took ${formatDuration(taken).replace('about ', '~')}`;
};

/**
 * The deck simulator: two decks, each played by the AI at the level chosen for it, play each other as many times as
 * asked (two players only), on the game server in processes of their own. Neither AI is told the other deck's list. Shows
 * the report of the run chosen from the history: win rates, game length, turn 1 plays, card impact, openings, the
 * strongest and weakest plays, and the records of the biggest win and the worst loss.
 */
const Simulator: React.FC = () => {
    const { user } = useUser();
    const { savedDecks, fetchDecks, isLoadingSavedDecks } = useDeckManagement();
    const { errorState, setError, clearErrorsFunc, setModalOpen } = useDeckErrors();

    const [format, setFormat] = useState<SwuGameFormat>(SwuGameFormat.Premier);
    const [decks, setDecks] = useState<[IDeckChoice, IDeckChoice]>(() => [newDeckChoice(), newDeckChoice()]);
    const [gamesText, setGamesText] = useState('20');
    const [parallelGames, setParallelGames] = useState<number | null>(null);
    const [processorShare, setProcessorShare] = useState<number | null>(null);
    const [limits, setLimits] = useState<ISimulationLimits | null>(null);
    const [remainingToday, setRemainingToday] = useState<number | null>(null);
    const [runs, setRuns] = useState<ISimulationRunSummary[]>([]);
    const [selectedId, setSelectedId] = useState<string | null>(null);
    const [view, setView] = useState<ISimulationView | null>(null);
    const [compareId, setCompareId] = useState<string | null>(null);
    const [compareView, setCompareView] = useState<ISimulationView | null>(null);
    const [isStarting, setIsStarting] = useState(false);

    // a gauntlet: Deck A against each of several opponents (published lists and the user's own decks)
    const [gauntletMode, setGauntletMode] = useState(false);
    const [opponents, setOpponents] = useState<ISimulationOpponent[] | null>(null);
    const [chosenOpponents, setChosenOpponents] = useState<Set<string>>(() => new Set());
    const [chosenSavedOpponents, setChosenSavedOpponents] = useState<Set<string>>(() => new Set());
    const [opponentDifficulty, setOpponentDifficulty] = useState(AiDifficulty.Normal);
    const [selectedGauntletId, setSelectedGauntletId] = useState<string | null>(null);
    const [changeSource, setChangeSource] = useState<DeckChangeSource | null>(null);
    const comparedFor = useRef<string | null>(null);
    const [serverProblem, setServerProblem] = useState<string | null>(null);
    const userRef = useRef(user);
    userRef.current = user;

    const cardPool = getFormatConfig(LobbyFormatConfigs, format)?.cardPools[0] ?? CardPool.Current;

    const postAsync = useCallback(async (route: string, body: object = {}) => {
        const response = await fetch(`${process.env.NEXT_PUBLIC_ROOT_URL}/api/simulations/${route}`, {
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
        return { ok: response.ok, status: response.status, result };
    }, []);

    const loadSettingsAsync = useCallback(async () => {
        try {
            const { ok, result } = await postAsync('settings');
            if (ok) {
                setLimits(result.limits as ISimulationLimits);
                setRemainingToday((result.remainingToday as number | null) ?? null);
                setServerProblem(null);
            }
        } catch {
            setServerProblem('The game server is not answering. Close the app and open it again.');
        }
    }, [postAsync]);

    const loadRunsAsync = useCallback(async () => {
        try {
            const { ok, result } = await postAsync('list');
            if (ok) {
                setRuns(result.runs as ISimulationRunSummary[]);
            }
        } catch {
            // the settings call reports the server being away
        }
    }, [postAsync]);

    useEffect(() => {
        fetchDecks();
    }, [fetchDecks]);

    useEffect(() => {
        loadSettingsAsync();
        loadRunsAsync();
    }, [loadSettingsAsync, loadRunsAsync]);

    // the chosen run's report, asked for again every few seconds while the run is going
    useEffect(() => {
        if (!selectedId) {
            setView(null);
            return;
        }
        let stopped = false;
        let timer: ReturnType<typeof setTimeout> | undefined;
        const loadAsync = async () => {
            try {
                const { ok, result } = await postAsync(`${selectedId}/view`);
                if (stopped) {
                    return;
                }
                if (!ok) {
                    setView(null);
                    return;
                }
                const loaded = { summary: result.summary, report: result.report ?? null } as ISimulationView;
                setView(loaded);
                setRuns((current) => current.map((run) => (run.id === loaded.summary.id ? loaded.summary : run)));
                if (isRunActive(loaded.summary)) {
                    timer = setTimeout(loadAsync, pollMs);
                } else {
                    loadSettingsAsync();
                }
            } catch {
                if (!stopped) {
                    timer = setTimeout(loadAsync, pollMs * 2);
                }
            }
        };
        loadAsync();
        return () => {
            stopped = true;
            clearTimeout(timer);
        };
    }, [selectedId, postAsync, loadSettingsAsync]);

    // the published lists a gauntlet can be played against, for the chosen format
    useEffect(() => {
        if (!gauntletMode) {
            return;
        }
        let stopped = false;
        setOpponents(null);
        postAsync('opponents', { format, cardPool })
            .then(({ ok, result }) => {
                if (!stopped) {
                    const listed = ok ? (result.opponents as ISimulationOpponent[]) : [];
                    setOpponents(listed);
                    // a list chosen for another format (or one that has rotated out) is not carried over
                    setChosenOpponents((current) => new Set([...current].filter((id) => listed.some((opponent) => opponent.id === id && opponent.legal))));
                }
            })
            .catch(() => !stopped && setOpponents([]));
        return () => {
            stopped = true;
        };
    }, [gauntletMode, format, cardPool, postAsync]);

    // the history list, asked for again while a run other than the one shown is going, so its row and the queue
    // notice keep up with it (the shown run is kept current by the report's own polling)
    const otherRunActive = runs.some((run) => run.id !== selectedId && isRunActive(run));
    useEffect(() => {
        if (!otherRunActive) {
            return;
        }
        const timer = setInterval(loadRunsAsync, pollMs * 2);
        return () => clearInterval(timer);
    }, [otherRunActive, loadRunsAsync]);

    // the run chosen to compare with: finished, so it is read once
    useEffect(() => {
        setCompareView(null);
        if (!compareId) {
            return;
        }
        let stopped = false;
        postAsync(`${compareId}/view`)
            .then(({ ok, result }) => {
                if (!stopped && ok) {
                    setCompareView({ summary: result.summary, report: result.report ?? null } as ISimulationView);
                }
            })
            .catch(() => null);
        return () => {
            stopped = true;
        };
    }, [compareId, postAsync]);

    // a changed copy of a deck opens beside the run it was changed from (once: the comparison can then be closed)
    useEffect(() => {
        if (!selectedId) {
            comparedFor.current = null;
            return;
        }
        const run = runs.find((candidate) => candidate.id === selectedId);
        if (!run || comparedFor.current === selectedId) {
            return;
        }
        comparedFor.current = selectedId;
        const original = originalRunOf(run, runs);
        if (original) {
            setCompareId(original.id);
        }
    }, [selectedId, runs]);

    // the card changes being tried belong to the simulation shown
    useEffect(() => {
        setChangeSource(null);
    }, [selectedId, selectedGauntletId]);

    /** The run (or the gauntlet's runs) of a changed deck has started: show it. */
    const showChangedRuns = (started: ISimulationRunSummary[]) => {
        if (started.length === 0) {
            return;
        }
        clearErrorsFunc();
        setRuns((current) => [...started, ...current.filter((existing) => !started.some((run) => run.id === existing.id))]);
        if (started[0].gauntlet) {
            setSelectedId(null);
            setSelectedGauntletId(started[0].gauntlet.id);
        } else {
            setSelectedGauntletId(null);
            setSelectedId(started[0].id);
        }
        loadSettingsAsync();
    };

    const updateDeck = (index: number, change: Partial<IDeckChoice>) => {
        setDecks((current) => current.map((deck, i) => (i === index ? { ...deck, ...change } : deck)) as [IDeckChoice, IDeckChoice]);
    };

    const deckLabel = (index: number) => (index === 0 ? 'Deck A' : 'Deck B');

    /** The deck list to send for one side, or null when it could not be had (the reason is then on screen). */
    const resolveDeckAsync = async (index: number) => {
        const choice = decks[index];
        const saved = savedDecks.find((deck) => deck.deckID === choice.savedId);
        const input = (choice.useSaved ? saved?.deckLink : choice.link)?.trim() ?? '';
        return resolveInputAsync(input, deckLabel(index), choice.useSaved ? 'Choose one of your decks.' : 'Paste a deck link from swudb.com or swustats.net.');
    };

    /** A deck list from a link or pasted JSON, or null when it could not be had (the reason is then on screen). */
    const resolveInputAsync = async (input: string, label: string, missingHint: string) => {
        const reportError = (error: unknown) => {
            clearErrorsFunc();
            if (error instanceof DeckFetchError) {
                const content = getDeckFetchErrorContent(error);
                setError(`${label}: ${content.summary ?? 'the deck could not be imported.'}`, content.details, `${label}: ${content.title}`, content.modalType, content.footerLink);
            } else {
                setError(`${label}: the deck could not be imported.`, 'Check the link, or choose a different deck.', `${label} could not be read`, 'error');
            }
            setModalOpen(true);
        };

        if (!input) {
            setError(`${label} is missing.`, missingHint, `${label} is missing`, 'error');
            setModalOpen(true);
            return null;
        }
        try {
            const parsed = parseInputAsDeckData(input);
            if (parsed.type === 'json' && parsed.data) {
                return parsed.data;
            }
            if (parsed.type !== 'url') {
                throw new Error('Unsupported deck input');
            }
            const data = await fetchDeckData(input, false);
            if (!data) {
                throw new Error('No deck data');
            }
            return data;
        } catch (error) {
            reportError(error);
            return null;
        }
    };

    const maxGames = Math.max(1, Math.min(limits?.maxGamesPerRun ?? 1000, remainingToday ?? Infinity));
    const games = Math.floor(Number(gamesText));
    const opponentCount = gauntletMode ? chosenOpponents.size + chosenSavedOpponents.size : 1;
    const gamesValid = Number.isFinite(games) && games >= 1 && games * Math.max(1, opponentCount) <= maxGames;
    const parallelChoices = Array.from({ length: limits?.maxParallelGames ?? 2 }, (_, i) => i + 1);
    const parallel = Math.min(parallelGames ?? limits?.defaultParallelGames ?? 2, parallelChoices.length);
    const share = processorShare ?? limits?.defaultProcessorShare ?? 1;
    const estimateSeconds = gamesValid ? plannedSeconds(games, parallel, [decks[0].difficulty, gauntletMode ? opponentDifficulty : decks[1].difficulty], share) * Math.max(1, opponentCount) : 0;
    const maxSimultaneousRuns = limits?.maxSimultaneousRuns ?? 1;
    const forecast = useMinuteForecast(runs, maxSimultaneousRuns);
    const newRunWait = secondsUntilFreePlace(forecast.byRun, maxSimultaneousRuns);
    const anyHard = decks[0].difficulty === AiDifficulty.Hard || (gauntletMode ? opponentDifficulty : decks[1].difficulty) === AiDifficulty.Hard;
    const quotaUsedUp = remainingToday === 0;
    const activeRun = runs.find((run) => isRunActive(run));

    const startAsync = async () => {
        if (isStarting || !gamesValid) {
            return;
        }
        setIsStarting(true);
        try {
            if (gauntletMode) {
                await startGauntletAsync();
                return;
            }
            const deckData: unknown[] = [];
            for (const index of [0, 1]) {
                const data = await resolveDeckAsync(index);
                if (!data) {
                    return;
                }
                deckData.push(data);
            }

            const { ok, status, result } = await postAsync('start', {
                format,
                cardPool,
                games,
                parallelGames: parallel,
                processorShare: share,
                decks: decks.map((choice, index) => ({ deck: deckData[index], name: choice.name.trim() || undefined, difficulty: choice.difficulty })),
            });
            if (!ok) {
                showStartRefusal(status, result);
                return;
            }

            clearErrorsFunc();
            const run = result.run as ISimulationRunSummary;
            setRuns((current) => [run, ...current.filter((existing) => existing.id !== run.id)]);
            setSelectedGauntletId(null);
            setSelectedId(run.id);
            loadSettingsAsync();
        } catch {
            setError('The simulation could not be started.', 'The game server did not answer. If this keeps happening, close the app and open it again.', 'Game server', 'error');
            setModalOpen(true);
        } finally {
            setIsStarting(false);
        }
    };

    const showStartRefusal = (status: number, result: Record<string, unknown>) => {
        const message = (result.message ?? result.error ?? 'The game server refused this simulation.') as string;
        const errors = result.errors && Object.keys(result.errors).length > 0 ? result.errors : message;
        const formatName = simulationFormats.find((info) => info.format === format)?.name ?? format;
        const deckName = typeof result.deckName === 'string' ? result.deckName : typeof result.deckIndex === 'number' ? deckLabel(result.deckIndex) : null;
        const title = status === 429 ? 'Limit reached' : deckName ? `${deckName} is not legal in ${formatName}` : 'Cannot start the simulation';
        setError(message, errors as string, title, 'error');
        setModalOpen(true);
    };

    const startGauntletAsync = async () => {
        if (opponentCount === 0) {
            setError('Choose at least one opponent.', 'Tick the published lists (or your own decks) to play Deck A against.', 'No opponents chosen', 'error');
            setModalOpen(true);
            return;
        }
        const tested = await resolveDeckAsync(0);
        if (!tested) {
            return;
        }
        const own: { deck: unknown; name: string }[] = [];
        for (const id of chosenSavedOpponents) {
            const saved = savedDecks.find((deck) => deck.deckID === id);
            if (!saved) {
                continue;
            }
            const data = await resolveInputAsync(saved.deckLink?.trim() ?? '', saved.name, 'Choose a different deck.');
            if (!data) {
                return;
            }
            own.push({ deck: data, name: saved.name });
        }

        const { ok, status, result } = await postAsync('start-gauntlet', {
            format,
            cardPool,
            games,
            parallelGames: parallel,
            processorShare: share,
            deck: { deck: tested, name: decks[0].name.trim() || undefined, difficulty: decks[0].difficulty },
            opponents: [...[...chosenOpponents].map((id) => ({ id })), ...own],
            opponentDifficulty,
        });
        if (!ok) {
            showStartRefusal(status, result);
            return;
        }
        clearErrorsFunc();
        const started = result.runs as ISimulationRunSummary[];
        setRuns((current) => [...started, ...current.filter((existing) => !started.some((run) => run.id === existing.id))]);
        setSelectedId(null);
        setSelectedGauntletId(started[0]?.gauntlet?.id ?? null);
        loadSettingsAsync();
    };

    const cancelGauntletAsync = async (id: string) => {
        await postAsync(`gauntlet/${id}/cancel`).catch(() => null);
        loadRunsAsync();
    };

    const deleteGauntletAsync = async (id: string) => {
        await postAsync(`gauntlet/${id}/delete`).catch(() => null);
        if (selectedGauntletId === id) {
            setSelectedGauntletId(null);
        }
        if (runs.some((run) => run.gauntlet?.id === id && (run.id === selectedId || run.id === compareId))) {
            setSelectedId(null);
            setCompareId(null);
        }
        loadRunsAsync();
    };

    const cancelAsync = async (id: string) => {
        await postAsync(`${id}/cancel`).catch(() => null);
        loadRunsAsync();
    };

    const deleteAsync = async (id: string) => {
        await postAsync(`${id}/delete`).catch(() => null);
        if (selectedId === id) {
            setSelectedId(null);
        }
        if (compareId === id) {
            setCompareId(null);
        }
        loadRunsAsync();
    };

    const renderDeck = (choice: IDeckChoice, index: number) => (
        <Box key={index} sx={styles.deckBox}>
            <Box sx={styles.deckHeader}>
                <Typography sx={homeStyles.seatLabel(index === 0 ? homeColors.you : homeColors.seats[0])}>
                    {index === 1 && gauntletMode ? 'Opponents' : deckLabel(index)}
                </Typography>
                {index === 1 && (
                    <Box sx={homeStyles.toggleRow} role="group" aria-label="One opponent or a gauntlet">
                        <ButtonBase sx={homeStyles.toggle(!gauntletMode)} onClick={() => setGauntletMode(false)} aria-pressed={!gauntletMode}>One deck</ButtonBase>
                        <ButtonBase
                            sx={homeStyles.toggle(gauntletMode)}
                            onClick={() => setGauntletMode(true)}
                            aria-pressed={gauntletMode}
                            title="Play Deck A against each of several decks: published competitive lists or your own"
                        >
                            Gauntlet
                        </ButtonBase>
                    </Box>
                )}
            </Box>
            {index === 1 && gauntletMode ? (
                <Box sx={{ marginTop: '0.6rem' }}>
                    <GauntletPicker
                        opponents={opponents}
                        chosen={chosenOpponents}
                        onChosenChange={setChosenOpponents}
                        savedDecks={savedDecks}
                        chosenSaved={chosenSavedOpponents}
                        onChosenSavedChange={setChosenSavedOpponents}
                        difficulty={opponentDifficulty}
                        onDifficultyChange={setOpponentDifficulty}
                    />
                </Box>
            ) : renderDeckSource(choice, index)}
        </Box>
    );

    const renderDeckSource = (choice: IDeckChoice, index: number) => (
        <>
            <Box sx={{ ...homeStyles.toggleRow, marginTop: '0.5rem' }} role="group" aria-label={`Where ${deckLabel(index)} comes from`}>
                <ButtonBase sx={homeStyles.toggle(choice.useSaved)} onClick={() => updateDeck(index, { useSaved: true })} aria-pressed={choice.useSaved}>My decks</ButtonBase>
                <ButtonBase sx={homeStyles.toggle(!choice.useSaved)} onClick={() => updateDeck(index, { useSaved: false })} aria-pressed={!choice.useSaved}>Deck link</ButtonBase>
            </Box>
            <Box sx={{ marginTop: '0.6rem' }}>
                {choice.useSaved ? (
                    isLoadingSavedDecks ? <CircularProgress size={20} sx={{ color: homeColors.select }} /> : savedDecks.length === 0 ? (
                        <Typography sx={{ ...homeStyles.hint, marginTop: 0 }}>No decks kept yet. Use Deck link, or keep decks from the home screen.</Typography>
                    ) : (
                        <Select
                            value={choice.savedId}
                            displayEmpty
                            onChange={(event) => updateDeck(index, { savedId: String(event.target.value) })}
                            input={<InputBase sx={homeStyles.input} />}
                            inputProps={{ 'aria-label': `${deckLabel(index)} from my decks` }}
                            MenuProps={{ PaperProps: { sx: { maxHeight: '22rem' } } }}
                        >
                            <MenuItem value="" disabled>Choose a deck</MenuItem>
                            {savedDecks.map((deck) => <MenuItem key={deck.deckID} value={deck.deckID}>{deck.name}</MenuItem>)}
                        </Select>
                    )
                ) : (
                    <InputBase
                        sx={homeStyles.input}
                        value={choice.link}
                        onChange={(event) => updateDeck(index, { link: event.target.value })}
                        placeholder="https://swudb.com/deck/...  or a swustats.net deck link"
                        inputProps={{ 'aria-label': `${deckLabel(index)} link` }}
                    />
                )}
            </Box>
            <InputBase
                sx={{ ...homeStyles.input, marginTop: '0.5rem' }}
                value={choice.name}
                onChange={(event) => updateDeck(index, { name: event.target.value })}
                placeholder="Name in the report (optional)"
                inputProps={{ maxLength: 60, 'aria-label': `${deckLabel(index)} name` }}
            />
            <Box sx={styles.levelRow}>
                <Typography sx={styles.fieldLabel}>Played by</Typography>
                <Box sx={homeStyles.toggleRow} role="group" aria-label={`${deckLabel(index)} AI level`}>
                    {[AiDifficulty.Normal, AiDifficulty.Hard].map((level) => (
                        <ButtonBase key={level} sx={homeStyles.toggle(choice.difficulty === level)} onClick={() => updateDeck(index, { difficulty: level })} aria-pressed={choice.difficulty === level} title={AiDifficultyDescriptions[level]}>
                            {AiDifficultyLabels[level]} AI
                        </ButtonBase>
                    ))}
                </Box>
            </Box>
        </>
    );

    /** Another run with games played can be compared with the one shown, once both have stopped playing. */
    const canCompareWith = (run: ISimulationRunSummary) =>
        !!view && run.id !== view.summary.id && !isRunActive(run) && run.gamesPlayed > 0 && !isRunActive(view.summary) && view.summary.gamesPlayed > 0;

    const renderRun = (run: ISimulationRunSummary) => {
        const [a, b] = [run.decks.find((deck) => deck.side === SimulationSide.A), run.decks.find((deck) => deck.side === SimulationSide.B)];
        const active = isRunActive(run);
        return (
            <Box key={run.id} sx={styles.runRow(run.id === selectedId)}>
                <ButtonBase sx={styles.runMain} onClick={() => { setSelectedGauntletId(null); setSelectedId(run.id); }} aria-pressed={run.id === selectedId}>
                    <Typography sx={styles.runTitle}>{a?.name ?? 'Deck A'} <Box component="span" sx={{ color: homeColors.textDim }}>vs</Box> {b?.name ?? 'Deck B'}</Typography>
                    <Typography sx={styles.runMeta}>
                        {run.variantOf && <Box component="span" sx={{ color: homeColors.sun }}>Card changes · </Box>}
                        {statusLabels[run.status]}
                        {run.status === SimulationRunStatus.Queued && run.queuePosition ? ` (${run.queuePosition} ahead)` : ''}
                        {' · '}{run.gamesPlayed}/{gameCount(run.gamesRequested)} · {run.wins.A}-{run.wins.B}
                        {active ? shortForecast(forecast.byRun.get(run.id)) : shortTaken(run)}
                        {' · '}{new Date(run.createdAt).toLocaleString(undefined, { dateStyle: 'short', timeStyle: 'short' })}
                    </Typography>
                </ButtonBase>
                {canCompareWith(run) && (
                    <ButtonBase
                        sx={styles.rowAction}
                        onClick={() => setCompareId(compareId === run.id ? null : run.id)}
                        aria-pressed={compareId === run.id}
                        title="Compare this run with the one shown below"
                    >
                        {compareId === run.id ? 'Comparing' : 'Compare'}
                    </ButtonBase>
                )}
                {active ? (
                    <ButtonBase sx={styles.rowAction} onClick={() => cancelAsync(run.id)}>Stop</ButtonBase>
                ) : (
                    <ButtonBase sx={styles.rowAction} onClick={() => deleteAsync(run.id)} aria-label="Delete this simulation">Delete</ButtonBase>
                )}
            </Box>
        );
    };

    /** A gauntlet's runs, as one row of the history. */
    const renderGauntletRow = (gauntletRuns: ISimulationRunSummary[]) => {
        const info = gauntletRuns[0].gauntlet!;
        const active = gauntletRuns.some((run) => isRunActive(run));
        const selected = selectedGauntletId === info.id && !selectedId;
        const done = gauntletRuns.filter((run) => !isRunActive(run)).length;
        const wins = gauntletRuns.reduce((sum, run) => sum + run.wins[SimulationSide.A], 0);
        const played = gauntletRuns.reduce((sum, run) => sum + run.gamesPlayed, 0);
        const status = active ? (gauntletRuns.some((run) => run.status === SimulationRunStatus.Running) ? 'Running' : 'Waiting')
            : gauntletRuns.some((run) => run.status === SimulationRunStatus.Cancelled) ? 'Stopped' : 'Finished';
        return (
            <Box key={info.id} sx={styles.runRow(selected)}>
                <ButtonBase sx={styles.runMain} onClick={() => { setSelectedId(null); setSelectedGauntletId(info.id); }} aria-pressed={selected}>
                    <Typography sx={styles.runTitle}>
                        <Box component="span" sx={{ color: homeColors.select }}>Gauntlet</Box> {info.name} <Box component="span" sx={{ color: homeColors.textDim }}>vs</Box> {info.size} decks
                    </Typography>
                    <Typography sx={styles.runMeta}>
                        {gauntletRuns[0].variantOf && <Box component="span" sx={{ color: homeColors.sun }}>Card changes · </Box>}
                        {status} · {done}/{info.size} matchups · {wins}-{played - wins}
                        {active && shortForecast(forecastGroup(gauntletRuns, forecast.byRun))}
                        {' · '}{new Date(gauntletRuns[0].createdAt).toLocaleString(undefined, { dateStyle: 'short', timeStyle: 'short' })}
                    </Typography>
                </ButtonBase>
                {active ? (
                    <ButtonBase sx={styles.rowAction} onClick={() => cancelGauntletAsync(info.id)}>Stop</ButtonBase>
                ) : (
                    <ButtonBase sx={styles.rowAction} onClick={() => deleteGauntletAsync(info.id)} aria-label="Delete this gauntlet">Delete</ButtonBase>
                )}
            </Box>
        );
    };

    /** The history: single runs as they are, each gauntlet's runs as one row. */
    const historyRows = () => {
        const rows: React.ReactNode[] = [];
        const shown = new Set<string>();
        for (const run of runs) {
            if (!run.gauntlet) {
                rows.push(renderRun(run));
            } else if (!shown.has(run.gauntlet.id)) {
                shown.add(run.gauntlet.id);
                rows.push(renderGauntletRow(runs.filter((other) => other.gauntlet?.id === run.gauntlet!.id)));
            }
        }
        return rows;
    };

    const selectedGauntletRuns = selectedGauntletId ? runs.filter((run) => run.gauntlet?.id === selectedGauntletId) : [];

    // the gauntlet a changed deck's gauntlet was made from, to show each matchup's result before the change
    const gauntletVariant = selectedGauntletRuns[0]?.variantOf;
    const originalGauntletRuns = gauntletVariant?.gauntletId ? runs.filter((run) => run.gauntlet?.id === gauntletVariant.gauntletId) : [];

    const changePanel = changeSource && (
        <DeckChangePanel
            source={changeSource}
            post={postAsync}
            maxGames={limits?.maxGamesPerRun ?? null}
            onStarted={showChangedRuns}
            onRefused={showStartRefusal}
            onClose={() => setChangeSource(null)}
        />
    );

    const selectedSummary = view?.summary;
    const progress = selectedSummary ? selectedSummary.gamesPlayed / Math.max(1, selectedSummary.gamesRequested) : 0;

    return (
        <Box sx={homeStyles.page}>
            <GlobalStyles styles={printStyles} />
            <Box sx={homeStyles.pageHead} className="sim-no-print">
                <Box>
                    <Typography component="h1" sx={homeStyles.pageTitle}>Deck simulator</Typography>
                    <Typography sx={homeStyles.pageSubtitle}>Two decks, played by the AI against each other</Typography>
                </Box>
            </Box>

            <Box component="main" sx={styles.main}>
                <Box sx={styles.top} className="sim-no-print">
                    <Box sx={homeStyles.panel}>
                        <Typography component="h2" sx={homeStyles.stepTitle}>New simulation</Typography>
                        <Box sx={styles.formatRow}>
                            <Typography sx={styles.fieldLabel}>Format</Typography>
                            <Box sx={homeStyles.toggleRow} role="group" aria-label="Format">
                                {simulationFormats.map((info) => (
                                    <ButtonBase key={info.format} sx={homeStyles.toggle(format === info.format)} onClick={() => setFormat(info.format)} aria-pressed={format === info.format}>
                                        {info.name}
                                    </ButtonBase>
                                ))}
                            </Box>
                            <Typography sx={styles.dimText}>Two players only. The first player alternates game by game.</Typography>
                        </Box>
                        <Box sx={styles.deckGrid}>{decks.map(renderDeck)}</Box>
                        <Typography sx={homeStyles.hint}>
                            Each AI plays as it does against you: it knows its own deck, but not the other deck&apos;s list.
                        </Typography>

                        <Box sx={styles.runSettings}>
                            <Box component="label" sx={styles.numberField}>
                                <Typography component="span" sx={styles.fieldLabel}>{gauntletMode ? 'Games against each' : 'Games'}</Typography>
                                <InputBase
                                    sx={{ ...homeStyles.input, width: '6.5rem' }}
                                    value={gamesText}
                                    onChange={(event) => setGamesText(event.target.value.replace(/[^0-9]/g, ''))}
                                    inputProps={{ inputMode: 'numeric', 'aria-label': 'Number of games' }}
                                />
                            </Box>
                            <Box sx={styles.numberField}>
                                <Typography component="span" sx={styles.fieldLabel}>Games at once</Typography>
                                <Box sx={homeStyles.toggleRow} role="group" aria-label="Games played at the same time">
                                    {parallelChoices.map((count) => (
                                        <ButtonBase key={count} sx={homeStyles.toggle(parallel === count)} onClick={() => setParallelGames(count)} aria-pressed={parallel === count}>
                                            {count}
                                        </ButtonBase>
                                    ))}
                                </Box>
                            </Box>
                            <Box sx={styles.numberField}>
                                <Typography component="span" sx={styles.fieldLabel}>Processor load</Typography>
                                <Box sx={homeStyles.toggleRow} role="group" aria-label="Share of a processor core each game uses">
                                    {processorLoads.map((load) => (
                                        <ButtonBase
                                            key={load.share}
                                            sx={homeStyles.toggle(share === load.share)}
                                            onClick={() => setProcessorShare(load.share)}
                                            aria-pressed={share === load.share}
                                            title={load.share === 1 ? 'Each game uses a whole processor core' : `Each game rests between moves, using about ${Math.round(load.share * 100)}% of a core: cooler, and ${1 / load.share} times as long`}
                                        >
                                            {load.name}
                                        </ButtonBase>
                                    ))}
                                </Box>
                            </Box>
                        </Box>
                        <Typography sx={homeStyles.hint}>
                            {gamesValid
                                ? <>
                                    Estimated time: {formatDuration(estimateSeconds)}
                                    {newRunWait > 0
                                        ? `, after the simulation${forecast.byRun.size === 1 ? '' : 's'} already going (${formatDuration(newRunWait)} more): finished around ${clockTime(forecast.at, newRunWait + estimateSeconds)}.`
                                        : `: finished around ${clockTime(forecast.at, estimateSeconds)} if started now.`}
                                    {' '}{share < 1
                                        ? `Each game at once uses about ${Math.round(share * 100)}% of a processor core and rests the remainder, so the run takes ${1 / share} times as long and the computer stays cooler.`
                                        : 'Each game at once uses one processor core; more games at once finish sooner but run the computer hotter. Half or Quarter load is cooler and slower.'}
                                </>
                                : <Box component="span" sx={{ color: homeColors.danger }}>
                                    {gauntletMode && opponentCount > 1
                                        ? `Choose games so that all ${opponentCount} matchups come to at most ${maxGames} games (${Math.floor(maxGames / opponentCount)} each).`
                                        : `Choose between 1 and ${maxGames} games.`}
                                </Box>}
                        </Typography>
                        {anyHard && (
                            <Typography sx={styles.warning}>
                                Hard AI plans up to 5 actions ahead, so its games take several times longer than Normal ones. A long run of
                                Hard games can take hours; try a few games first.
                            </Typography>
                        )}
                        <Typography sx={homeStyles.hint}>
                            Up to {limits?.maxGamesPerRun ?? '...'} games a run
                            {remainingToday != null ? `, ${remainingToday} left today` : ''}
                            {limits ? `. A game still going after ${limits.maxGameMinutes} minutes is abandoned.` : '.'}
                        </Typography>
                        <ButtonBase
                            sx={{ ...homeStyles.start, marginTop: '0.9rem' }}
                            onClick={startAsync}
                            disabled={isStarting || !gamesValid || quotaUsedUp || !limits}
                        >
                            {isStarting ? <CircularProgress size={24} sx={{ color: '#1b1204' }} /> : quotaUsedUp ? 'NO GAMES LEFT TODAY' : gauntletMode ? 'RUN GAUNTLET' : 'RUN SIMULATION'}
                        </ButtonBase>
                        {activeRun && runs.filter((run) => isRunActive(run)).length >= (limits?.maxSimultaneousRuns ?? 1) && (
                            <Typography sx={homeStyles.hint}>A simulation is running: a new one waits in line until it finishes.</Typography>
                        )}
                        {serverProblem && <Typography sx={{ ...homeStyles.hint, color: homeColors.danger }}>{serverProblem}</Typography>}
                    </Box>

                    <Box sx={{ ...homeStyles.panel, ...styles.historyPanel }}>
                        <Typography component="h2" sx={homeStyles.stepTitle}>History</Typography>
                        {runs.length === 0 ? (
                            <Typography sx={{ ...homeStyles.hint, marginTop: 0 }}>No simulations yet. Their reports are kept here.</Typography>
                        ) : (
                            <Box sx={styles.historyList}>{historyRows()}</Box>
                        )}
                    </Box>
                </Box>

                {!selectedId && selectedGauntletRuns.length > 0 && (
                    <GauntletView
                        runs={selectedGauntletRuns}
                        originalRuns={originalGauntletRuns}
                        changePanel={changePanel}
                        onChangeDeck={() => setChangeSource({ gauntletId: selectedGauntletId! })}
                        forecastLine={(
                            <RunForecastLine
                                forecast={forecastGroup(selectedGauntletRuns, forecast.byRun)}
                                at={forecast.at}
                                taken={gauntletTaken(selectedGauntletRuns)}
                                active={selectedGauntletRuns.some((run) => isRunActive(run))}
                            />
                        )}
                        onOpenRun={(id) => setSelectedId(id)}
                        onStop={() => cancelGauntletAsync(selectedGauntletId!)}
                        onDownloadCsv={() => downloadText(gauntletToCsv(selectedGauntletRuns), exportFileName(`gauntlet ${selectedGauntletRuns[0].gauntlet?.name ?? ''}`, 'csv'))}
                        onPrint={() => window.print()}
                    />
                )}

                {selectedSummary && (
                    <Box sx={{ marginTop: '1.25rem' }}>
                        {selectedSummary.gauntlet && (
                            <ButtonBase
                                className="sim-no-print"
                                sx={{ ...styles.rowAction, marginBottom: '0.6rem' }}
                                onClick={() => { setSelectedGauntletId(selectedSummary.gauntlet!.id); setSelectedId(null); }}
                            >
                                ← Back to the gauntlet ({selectedSummary.gauntlet.index} of {selectedSummary.gauntlet.size})
                            </ButtonBase>
                        )}
                        <Box sx={styles.reportHeader}>
                            <Typography component="h2" sx={{ ...homeStyles.stepTitle, marginBottom: 0 }}>
                                {selectedSummary.decks.map((deck) => deck.name).join(' vs ')}
                            </Typography>
                            <Typography sx={styles.dimText}>
                                {simulationFormats.find((info) => info.format === selectedSummary.format)?.name ?? selectedSummary.format}
                                {' · '}{statusLabels[selectedSummary.status]}
                                {' · '}{selectedSummary.gamesPlayed} of {gameCount(selectedSummary.gamesRequested)}
                                {' · '}{selectedSummary.parallelGames} at once
                                {selectedSummary.processorShare != null && selectedSummary.processorShare < 1 ? ` · ${Math.round(selectedSummary.processorShare * 100)}% processor load` : ''}
                            </Typography>
                            {isRunActive(selectedSummary) && (
                                <ButtonBase sx={styles.rowAction} className="sim-no-print" onClick={() => cancelAsync(selectedSummary.id)}>Stop</ButtonBase>
                            )}
                            {!isRunActive(selectedSummary) && (
                                <ButtonBase
                                    sx={{ ...styles.rowAction, ...styles.changeAction }}
                                    className="sim-no-print"
                                    onClick={() => setChangeSource({ runId: selectedSummary.id })}
                                    title="Swap cards in one of these decks and play the changed deck against the same opponent"
                                >
                                    Try card changes
                                </ButtonBase>
                            )}
                            {view?.report && view.report.gamesPlayed > 0 && (
                                <Box sx={styles.exportRow} className="sim-no-print">
                                    <ButtonBase
                                        sx={styles.rowAction}
                                        onClick={() => downloadText(reportToCsv(selectedSummary, view.report!), exportFileName(selectedSummary.decks.map((deck) => deck.name).join(' vs '), 'csv'))}
                                        title="Win rates, game length and card impact, for a spreadsheet"
                                    >
                                        Download CSV
                                    </ButtonBase>
                                    <ButtonBase sx={styles.rowAction} onClick={() => window.print()} title="Print the report, or save it as a PDF">Print / PDF</ButtonBase>
                                </Box>
                            )}
                        </Box>
                        {isRunActive(selectedSummary) && (
                            <Box sx={styles.progressTrack} role="progressbar" aria-valuenow={Math.round(progress * 100)} aria-valuemin={0} aria-valuemax={100}>
                                <Box sx={{ ...styles.progressFill, width: `${Math.max(2, progress * 100)}%` }} />
                            </Box>
                        )}
                        <RunForecastLine forecast={forecast.byRun.get(selectedSummary.id)} at={forecast.at} taken={secondsTaken(selectedSummary)} active={isRunActive(selectedSummary)} />
                        {selectedSummary.error && (
                            <Typography sx={{ ...homeStyles.hint, color: homeColors.danger }}>{selectedSummary.error}</Typography>
                        )}
                        {changePanel}
                        {view && compareView && compareView.summary.id !== view.summary.id && canCompareWith(compareView.summary) && (
                            <SimulationCompareView
                                // the older run is the "first", so a deck edit reads as before and after
                                first={compareView.summary.createdAt < view.summary.createdAt ? compareView : view}
                                second={compareView.summary.createdAt < view.summary.createdAt ? view : compareView}
                                onClose={() => setCompareId(null)}
                            />
                        )}
                        {view?.report && view.report.gamesPlayed > 0 ? (
                            <SimulationReportView summary={selectedSummary} report={view.report} />
                        ) : (
                            <Typography sx={homeStyles.hint}>
                                {isRunActive(selectedSummary) ? 'The report appears as the first games finish.' : 'No games were played in this simulation.'}
                            </Typography>
                        )}
                    </Box>
                )}
            </Box>

            <ErrorModal
                open={errorState.modalOpen}
                onClose={() => setModalOpen(false)}
                title={errorState.title}
                errors={errorState.details}
                matchConfig={{ format, cardPool, gamesToWinMode: GamesToWinMode.BestOfOne }}
                modalType={errorState.modalType}
                footerLink={errorState.footerLink}
            />
        </Box>
    );
};

export default Simulator;

// ----------------Styles----------------//

/** Printing (or saving as PDF) shows only the report, dark on white: the page's light text would not show on paper. */
const printStyles = {
    '@media print': {
        '.sim-no-print': { display: 'none !important' },
        'html, body': { background: '#fff !important' },
        'body *': { color: '#000 !important', backgroundColor: 'transparent !important', boxShadow: 'none !important', backdropFilter: 'none !important' },
        'table, tr, td, th': { borderColor: '#bbb !important' },
        'tr, li': { breakInside: 'avoid' },
    },
};
const styles = {
    main: {
        flex: 1,
        padding: '0.75rem 2rem 2rem',
        maxWidth: '110rem',
        width: '100%',
        margin: '0 auto',
        zIndex: 1,
    },
    top: {
        display: 'grid',
        gridTemplateColumns: { xs: '1fr', md: 'minmax(0, 1.6fr) minmax(19rem, 1fr)' },
        gap: '1.25rem',
        alignItems: 'start',
    },
    formatRow: { display: 'flex', alignItems: 'center', flexWrap: 'wrap', gap: '0.8rem', marginBottom: '0.9rem' },
    fieldLabel: { color: homeColors.textDim, fontSize: '0.95rem', whiteSpace: 'nowrap' },
    dimText: { color: homeColors.textDim, fontSize: '0.85rem' },
    deckGrid: { display: 'grid', gridTemplateColumns: { xs: '1fr', sm: 'repeat(2, minmax(0, 1fr))' }, gap: '0.9rem' },
    exportRow: { display: 'flex', gap: '0.4rem', marginLeft: 'auto' },
    deckHeader: { display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '0.5rem', flexWrap: 'wrap' },
    deckBox: {
        padding: '0.8rem 0.9rem',
        borderRadius: '10px',
        border: `1px solid ${homeColors.line}`,
        backgroundColor: 'rgba(255, 255, 255, 0.03)',
        minWidth: 0,
    },
    levelRow: { display: 'flex', alignItems: 'center', flexWrap: 'wrap', gap: '0.6rem', marginTop: '0.6rem' },
    runSettings: { display: 'flex', alignItems: 'center', flexWrap: 'wrap', gap: '0.8rem 1.6rem', marginTop: '1rem' },
    numberField: { display: 'flex', alignItems: 'center', gap: '0.6rem' },
    warning: {
        marginTop: '0.6rem',
        padding: '0.5rem 0.7rem',
        borderRadius: '8px',
        border: `1px solid ${homeColors.sun}`,
        backgroundColor: 'rgba(242, 181, 74, 0.1)',
        color: homeColors.text,
        fontSize: '0.85rem',
        lineHeight: 1.4,
    },
    historyPanel: { display: 'flex', flexDirection: 'column', maxHeight: { md: '42rem' } },
    historyList: { display: 'flex', flexDirection: 'column', gap: '0.45rem', overflowY: 'auto', scrollbarWidth: 'thin', paddingRight: '0.2rem' },
    runRow: (selected: boolean) => ({
        display: 'flex',
        alignItems: 'center',
        gap: '0.4rem',
        borderRadius: '9px',
        border: `1px solid ${selected ? homeColors.select : homeColors.line}`,
        backgroundColor: selected ? homeColors.selectFill : 'rgba(255, 255, 255, 0.05)',
    }),
    runMain: {
        flex: 1,
        minWidth: 0,
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'flex-start',
        padding: '0.5rem 0.7rem',
        borderRadius: '9px',
        fontFamily: 'inherit',
        textAlign: 'left',
        '&:hover': { backgroundColor: 'rgba(255, 255, 255, 0.05)' },
        '&:focus-visible': { outline: `2px solid ${homeColors.select}` },
    },
    runTitle: { fontSize: '0.92rem', fontWeight: 600, lineHeight: 1.25 },
    runMeta: { fontSize: '0.78rem', color: homeColors.textDim, marginTop: '0.15rem' },
    rowAction: {
        padding: '0.3rem 0.65rem',
        marginRight: '0.4rem',
        borderRadius: '6px',
        fontFamily: 'inherit',
        fontSize: '0.82rem',
        color: homeColors.textDim,
        border: `1px solid ${homeColors.line}`,
        '&:hover': { color: homeColors.text, borderColor: homeColors.lineStrong },
        '&:focus-visible': { outline: `2px solid ${homeColors.select}` },
    },
    changeAction: { color: homeColors.sun, borderColor: 'rgba(242, 181, 74, 0.5)', marginRight: 0 },
    reportHeader: { display: 'flex', alignItems: 'baseline', flexWrap: 'wrap', gap: '0.4rem 1rem', marginBottom: '0.6rem' },
    progressTrack: { height: '0.5rem', borderRadius: '5px', backgroundColor: 'rgba(255, 255, 255, 0.08)', overflow: 'hidden', marginBottom: '0.9rem' },
    progressFill: { height: '100%', backgroundColor: homeColors.select, transition: 'width .4s' },
};
