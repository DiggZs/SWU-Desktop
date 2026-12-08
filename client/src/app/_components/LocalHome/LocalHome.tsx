'use client';
import React, { useEffect, useMemo, useState } from 'react';
import { Box, ButtonBase, Link as MuiLink, Typography } from '@mui/material';
import { useRouter } from 'next/navigation';
import { useServerSettings } from '@/app/_contexts/ServerSettings.context';
import { useDeckManagement } from '@/app/_hooks/useDeckManagement';
import { AiDifficulty, AiDifficultyDescriptions, AiDifficultyLabels, CardPool, FormatPlayerCounts, GamesToWinMode, LobbyFormatConfigs, SwuGameFormat, getFormatConfig } from '@/app/_constants/constants';
import TablePreview from './TablePreview';
import { IFormatInfo, allFormats, featuredFormats, homeColors, otherFormats } from './localHomeTheme';
import PlaySteps from './PlaySteps';
import { homeStyles as styles } from './localHomeStyles';
import { IAiSeat, IGameSetup, aiSeatName, loadGameSetup, saveGameSetup } from './localGame';

/** The window size the home screen is laid out for: at this size everything is on screen at the normal text size. */
const designSize = { width: 1500, height: 960 };

/**
 * Scales the home screen (which is sized in rem throughout) so that all of it fits the window without scrolling,
 * and fills a large window instead of sitting small in the middle of it. Text never goes below 60% of normal:
 * a window that small scrolls instead.
 */
const useFitToWindow = () => {
    useEffect(() => {
        const root = document.documentElement;
        const previous = root.style.fontSize;
        const update = () => {
            // the app header above the page is a fixed 64px and does not scale
            const scale = Math.min(window.innerWidth / designSize.width, (window.innerHeight - 64) / designSize.height);
            root.style.fontSize = `${(16 * Math.max(0.6, Math.min(2.4, scale))).toFixed(2)}px`;
        };
        update();
        window.addEventListener('resize', update);
        return () => {
            window.removeEventListener('resize', update);
            root.style.fontSize = previous;
        };
    }, []);
};

/** The deck formats a Doubles game can be played with. */
const doublesDeckFormats: SwuGameFormat[] = [SwuGameFormat.Premier, SwuGameFormat.Eternal];

const defaultSeats = (): IAiSeat[] => Array.from({ length: 3 }, () => ({ difficulty: AiDifficulty.Normal }));

/**
 * SWU Desktop's Play screen: sets up the table (format or Doubles, table size, each AI seat's difficulty). Every
 * seat's deck, yours and the AI players', is chosen on the next screen (/play), which shows them card by card and
 * starts the game, so nothing is asked twice. There is no matchmaking, public lobby list or account here.
 */
const LocalHome: React.FC = () => {
    const router = useRouter();
    const { gamesEnabled, hasLoaded } = useServerSettings();
    const { deckPreferences, deckPreferencesHandlers } = useDeckManagement();
    const { setFormat, setCardPool, setGamesToWinMode } = deckPreferencesHandlers;

    useFitToWindow();

    // coming back from the deck screen ("Change game") restores what was chosen before
    const [restored] = useState<IGameSetup | null>(() => (typeof sessionStorage === 'undefined' ? null : loadGameSetup()));
    const [showOtherFormats, setShowOtherFormats] = useState(false);
    const [requestedPlayerCount, setRequestedPlayerCount] = useState(restored?.playerCount ?? 4);
    const [doublesRequested, setDoublesRequested] = useState(restored?.doubles ?? false);
    const [controlAllyRequested, setControlAllyRequested] = useState(restored?.controlAlly ?? false);
    const [aiSeats, setAiSeats] = useState<IAiSeat[]>(() => defaultSeats().map((seat, index) => restored?.seats[index] ?? seat));

    const format = allFormats.some((info) => info.format === deckPreferences.matchConfig.format)
        ? deckPreferences.matchConfig.format
        : SwuGameFormat.Premier;
    const formatInfo = allFormats.find((info) => info.format === format) ?? featuredFormats[0];
    const cardPool = getFormatConfig(LobbyFormatConfigs, format)?.cardPools[0] ?? CardPool.Current;
    const isOtherFormat = otherFormats.some((info) => info.format === format);

    // Doubles (2 v 2) is played with the decks of any two-player format: you and an AI ally against two AI opponents.
    // Twin Suns is a free-for-all with its own deck rules, so it has no Doubles.
    const isDoubles = doublesRequested && doublesDeckFormats.includes(format);

    // Doubles: the teammate's seat is either an AI or played by you as well, from the same screen
    const controlAlly = isDoubles && controlAllyRequested;

    const playerCountChoices = isDoubles ? [4] : (FormatPlayerCounts[format] ?? [2]);
    const playerCount = playerCountChoices.includes(requestedPlayerCount) ? requestedPlayerCount : playerCountChoices[playerCountChoices.length - 1];
    const activeSeats = useMemo(() => aiSeats.slice(0, playerCount - 1), [aiSeats, playerCount]);

    const setup: IGameSetup = { format, cardPool, playerCount, doubles: isDoubles, controlAlly, seats: activeSeats };
    const seatName = (index: number) => aiSeatName(setup, index);
    const seatColor = (index: number): string => {
        if (isDoubles) {
            return index === 0 ? homeColors.ally : homeColors.seats[index - 1];
        }
        return homeColors.seats[index];
    };

    const serverReady = hasLoaded && gamesEnabled;

    const chooseFormat = (value: SwuGameFormat) => {
        setFormat(value);
        setCardPool(getFormatConfig(LobbyFormatConfigs, value)?.cardPools[0] ?? CardPool.Current);
        setGamesToWinMode(GamesToWinMode.BestOfOne);
    };

    const updateSeat = (index: number, change: Partial<IAiSeat>) => {
        setAiSeats((current) => current.map((seat, i) => (i === index ? { ...seat, ...change } : seat)));
    };

    const chooseDeck = () => {
        // your own deck choice was made on the deck screen; keep it for the next visit there
        saveGameSetup({ ...setup, yourDeck: restored?.yourDeck });
        router.push('/play');
    };

    const renderFormat = (info: IFormatInfo) => (
        <ButtonBase
            key={info.format}
            sx={styles.choice(!isDoubles && format === info.format)}
            onClick={() => {
                setDoublesRequested(false);
                chooseFormat(info.format);
            }}
            aria-pressed={!isDoubles && format === info.format}
        >
            <Typography sx={styles.choiceMeta}>{info.players}</Typography>
            <Typography sx={styles.choiceTitle}>{info.name}</Typography>
            <Typography sx={styles.choiceText}>{info.summary}</Typography>
        </ButtonBase>
    );

    /** Doubles is a game mode on top of a deck format, offered as a tile of its own beside the formats. */
    const chooseDoubles = () => {
        setDoublesRequested(true);
        if (!doublesDeckFormats.includes(format)) {
            chooseFormat(SwuGameFormat.Premier);
        }
    };
    const doublesTile = (
        <ButtonBase key="doubles" sx={styles.choice(isDoubles)} onClick={chooseDoubles} aria-pressed={isDoubles}>
            <Typography sx={styles.choiceMeta}>2 v 2</Typography>
            <Typography sx={styles.choiceTitle}>Doubles</Typography>
            <Typography sx={styles.choiceText}>Two teams of two: you and an AI ally against two AI opponents.</Typography>
        </ButtonBase>
    );

    const serverStatusText = !hasLoaded
        ? 'Checking the game server...'
        : serverReady ? 'Game server ready' : 'Game server is not running. Close the app and open it again.';

    return (
        <Box sx={styles.page}>
            <PlaySteps current={1} />

            <Box component="main" sx={styles.main}>
                <Box sx={styles.panel}>
                    <Box sx={styles.step}>
                        <Box sx={styles.stepNumber} aria-hidden="true">1</Box>
                        <Box>
                            <Typography component="h2" sx={styles.stepTitle}>Game</Typography>
                            <Box sx={styles.featuredGrid}>{[...featuredFormats.map(renderFormat), doublesTile]}</Box>
                            {(showOtherFormats || isOtherFormat) && (
                                <Box sx={{ ...styles.formatGrid, marginTop: '0.7rem' }}>{otherFormats.map(renderFormat)}</Box>
                            )}
                            {!isOtherFormat && (
                                <ButtonBase sx={styles.quietButton} onClick={() => setShowOtherFormats((shown) => !shown)} aria-expanded={showOtherFormats}>
                                    {showOtherFormats ? 'Fewer formats' : 'More formats'}
                                </ButtonBase>
                            )}
                            {isDoubles && (
                                <>
                                    <Box sx={styles.modeRow}>
                                        <Typography sx={{ color: homeColors.textDim, fontSize: '0.95rem' }}>Doubles decks</Typography>
                                        <Box sx={styles.toggleRow} role="group" aria-label="Deck format for Doubles">
                                            {doublesDeckFormats.map((deckFormat) => (
                                                <ButtonBase key={deckFormat} sx={styles.toggle(format === deckFormat)} onClick={() => chooseFormat(deckFormat)} aria-pressed={format === deckFormat}>
                                                    {allFormats.find((info) => info.format === deckFormat)?.name ?? deckFormat}
                                                </ButtonBase>
                                            ))}
                                        </Box>
                                    </Box>
                                    <Typography sx={styles.hint}>
                                        Each of the four players brings a {formatInfo.name} deck. Your team takes one action a turn, by either of
                                        you, and wins when both enemy bases are defeated.
                                    </Typography>
                                </>
                            )}
                        </Box>
                    </Box>

                    <Box sx={styles.step}>
                        <Box sx={styles.stepNumber} aria-hidden="true">2</Box>
                        <Box>
                            <Typography component="h2" sx={styles.stepTitle}>{isDoubles ? 'Ally and opponents' : activeSeats.length === 1 ? 'Opponent' : 'Opponents'}</Typography>
                            {playerCountChoices.length > 1 && (
                                <Box sx={{ display: 'flex', alignItems: 'center', gap: '0.8rem', marginBottom: '0.3rem' }}>
                                    <Typography sx={{ color: homeColors.textDim, fontSize: '0.95rem' }}>Table size</Typography>
                                    <Box sx={styles.toggleRow} role="group" aria-label="Table size">
                                        {playerCountChoices.map((count) => (
                                            <ButtonBase key={count} sx={styles.toggle(playerCount === count)} onClick={() => setRequestedPlayerCount(count)} aria-pressed={playerCount === count}>
                                                {count} players
                                            </ButtonBase>
                                        ))}
                                    </Box>
                                </Box>
                            )}
                            {activeSeats.map((seat, index) => (
                                <Box key={index} sx={styles.seatRow}>
                                    <Typography sx={styles.seatLabel(seatColor(index))}>{seatName(index)}</Typography>
                                    <Box sx={styles.toggleRow} role="group" aria-label={isDoubles && index === 0 ? 'Who plays your ally' : `${seatName(index)} difficulty`}>
                                        {isDoubles && index === 0 && (
                                            <ButtonBase sx={styles.toggle(controlAlly)} onClick={() => setControlAllyRequested(true)} aria-pressed={controlAlly}>
                                                You
                                            </ButtonBase>
                                        )}
                                        {Object.values(AiDifficulty).map((difficulty) => {
                                            const selected = seat.difficulty === difficulty && !(controlAlly && index === 0);
                                            return (
                                                <ButtonBase
                                                    key={difficulty}
                                                    sx={styles.toggle(selected)}
                                                    onClick={() => {
                                                        updateSeat(index, { difficulty });
                                                        if (index === 0) {
                                                            setControlAllyRequested(false);
                                                        }
                                                    }}
                                                    aria-pressed={selected}
                                                    title={AiDifficultyDescriptions[difficulty]}
                                                >
                                                    {AiDifficultyLabels[difficulty]}
                                                </ButtonBase>
                                            );
                                        })}
                                    </Box>
                                </Box>
                            ))}
                            <Typography sx={styles.hint}>
                                Everyone&apos;s deck is chosen on the next screen. Each AI plays a copy of your deck unless you pick another.
                            </Typography>
                        </Box>
                    </Box>
                </Box>

                <Box sx={styles.side}>
                    <Box sx={styles.panel}>
                        <TablePreview opponents={activeSeats} doubles={isDoubles} controlAlly={controlAlly} />
                        <Box component="dl" sx={styles.summary}>
                            <dt>Game</dt>
                            <dd>{isDoubles ? `${formatInfo.name} Doubles` : formatInfo.name}</dd>
                            <dt>Players</dt>
                            <dd>{controlAlly ? 'You play both seats v 2 AI' : isDoubles ? 'You and an AI ally v 2 AI' : `You and ${activeSeats.length} AI`}</dd>
                        </Box>
                    </Box>
                    <ButtonBase sx={styles.start} disabled={!serverReady} onClick={chooseDeck}>
                        CHOOSE DECKS &rarr;
                    </ButtonBase>
                    <Typography sx={styles.status(serverReady || !hasLoaded)} role="status">{serverStatusText}</Typography>
                </Box>
            </Box>

            <Box component="footer" sx={styles.footer}>
                Runs entirely on this computer. Rules engine from the open-source{' '}
                <MuiLink href="https://github.com/SWU-Karabast" target="_blank" rel="noopener" sx={{ color: homeColors.textDim }}>Karabast</MuiLink>
                {' '}project (MIT licence). Not affiliated with Disney or Fantasy Flight Games; Star Wars characters, cards, logos and art are
                their property.
            </Box>
        </Box>
    );
};

export default LocalHome;
