'use client';
import React, { useEffect, useMemo, useState } from 'react';
import { Box, ButtonBase, CircularProgress, InputBase, Typography } from '@mui/material';
import { AiDifficultyLabels, CardPool, LobbyFormatConfigs, SwuGameFormat, getFormatConfig } from '@/app/_constants/constants';
import { homeColors } from '@/app/_components/LocalHome/localHomeTheme';
import { homeStyles } from '@/app/_components/LocalHome/localHomeStyles';
import { CardImagesProvider, CardName, ICardImageRef } from './CardNamePreview';
import { IDeckEdit, cardImageRefOf, changeText, deckChangesOf, deckSize, editedCards, mostCopies, newDeckEdit, withCardAdded, withCopies } from './deckChanges';
import { ISimulationDeckCard, ISimulationDeckView, ISimulationRunSummary, SimulationSide } from './simulatorTypes';

/** Which earlier simulation the deck comes from: a single run, or a gauntlet (whose tested deck it is). */
export type DeckChangeSource = { runId: string } | { gauntletId: string };

interface IPostAnswer {
    ok: boolean;
    status: number;
    result: Record<string, unknown>;
}

interface IDeckChangePanelProps {
    source: DeckChangeSource;
    post: (route: string, body?: object) => Promise<IPostAnswer>;

    /** The most games a run may have, when the game server has said. */
    maxGames: number | null;
    onStarted: (runs: ISimulationRunSummary[]) => void;
    onRefused: (status: number, result: Record<string, unknown>) => void;
    onClose: () => void;
}

interface ISourceDecks {
    format: SwuGameFormat;
    games: number;
    parallelGames: number;
    opponents: number;
    decks: ISimulationDeckView[];
}

const searchDelayMs = 300;

const cardPoolOf = (format: SwuGameFormat) => getFormatConfig(LobbyFormatConfigs, format)?.cardPools[0] ?? CardPool.Current;

const typeLabel = (type: string) => (type ? type.charAt(0).toUpperCase() + type.slice(1) : '');

/**
 * Changes a deck of an earlier simulation card by card (fewer or more copies, cards taken out, cards added by name)
 * and plays the changed copy against the same opposing deck (or the same gauntlet opponents) at the same AI levels.
 * The page then sets the new result beside the original.
 */
const DeckChangePanel: React.FC<IDeckChangePanelProps> = ({ source, post, maxGames, onStarted, onRefused, onClose }) => {
    const sourceKey = 'runId' in source ? `run:${source.runId}` : `gauntlet:${source.gauntletId}`;
    const [loaded, setLoaded] = useState<ISourceDecks | null>(null);
    const [problem, setProblem] = useState<string | null>(null);
    const [side, setSide] = useState(SimulationSide.A);
    const [edits, setEdits] = useState<Partial<Record<SimulationSide, IDeckEdit>>>({});
    const [query, setQuery] = useState('');
    const [found, setFound] = useState<ISimulationDeckCard[] | null>(null);
    const [gamesText, setGamesText] = useState('');
    const [isStarting, setIsStarting] = useState(false);

    // the deck lists of the simulation being changed
    useEffect(() => {
        let stopped = false;
        setLoaded(null);
        setProblem(null);
        setEdits({});
        post('deck', source)
            .then(({ ok, result }) => {
                if (stopped) {
                    return;
                }
                const decks = (result.decks ?? []) as ISimulationDeckView[];
                if (!ok || decks.length === 0) {
                    setProblem('The deck lists of this simulation are not kept any more.');
                    return;
                }
                setLoaded({ format: result.format, games: result.games, parallelGames: result.parallelGames, opponents: result.opponents, decks } as ISourceDecks);
                setEdits(Object.fromEntries(decks.map((deck) => [deck.side, newDeckEdit(deck.cards)])));
                setSide(decks[0].side);
                setGamesText(String(result.games ?? ''));
            })
            .catch(() => !stopped && setProblem('The game server did not answer.'));
        return () => {
            stopped = true;
        };
        // eslint-disable-next-line react-hooks/exhaustive-deps -- the source is named by sourceKey; `post` keeps its identity
    }, [sourceKey]);

    // cards by name, asked for once the typing pauses
    useEffect(() => {
        const wanted = query.trim();
        if (wanted.length < 2) {
            setFound(null);
            return;
        }
        let stopped = false;
        const timer = setTimeout(() => {
            post('card-search', { query: wanted, format: loaded?.format, cardPool: loaded ? cardPoolOf(loaded.format) : undefined })
                .then(({ ok, result }) => !stopped && setFound(ok ? (result.cards ?? []) as ISimulationDeckCard[] : []))
                .catch(() => !stopped && setFound([]));
        }, searchDelayMs);
        return () => {
            stopped = true;
            clearTimeout(timer);
        };
    }, [query, post, loaded]);

    const edit = edits[side];
    const cards = useMemo(() => (edit ? editedCards(edit) : []), [edit]);
    const changes = useMemo(() => (edit ? deckChangesOf(edit) : []), [edit]);
    const imageRefs = useMemo(() => {
        const refs: Record<string, ICardImageRef> = {};
        for (const card of [...cards, ...(found ?? [])]) {
            const ref = cardImageRefOf(card);
            if (ref) {
                refs[card.title] = ref;
            }
        }
        return refs;
    }, [cards, found]);

    if (problem || !loaded || !edit) {
        return (
            <Box sx={styles.panel} className="sim-no-print">
                <Box sx={styles.header}>
                    <Typography component="h3" sx={styles.title}>Try card changes</Typography>
                    <ButtonBase sx={styles.button} onClick={onClose}>Close</ButtonBase>
                </Box>
                {problem ? <Typography sx={{ ...styles.dim, color: homeColors.danger }}>{problem}</Typography> : <CircularProgress size={22} />}
            </Box>
        );
    }

    const deck = loaded.decks.find((candidate) => candidate.side === side) ?? loaded.decks[0];
    const sizeBefore = deckSize(edit.original);
    const sizeNow = deckSize(cards);
    const games = Number(gamesText);
    const mostGames = Math.max(1, Math.floor((maxGames ?? 1000) / Math.max(1, loaded.opponents)));
    const gamesValid = Number.isInteger(games) && games >= 1 && games <= mostGames;
    const isGauntlet = 'gauntletId' in source;
    const updateEdit = (next: IDeckEdit) => setEdits((current) => ({ ...current, [side]: next }));

    const startAsync = async () => {
        setIsStarting(true);
        try {
            const { ok, status, result } = await post('start-variant', {
                ...source,
                side,
                cards: cards.map((card) => ({ id: card.id, count: card.count })),
                cardPool: cardPoolOf(loaded.format),
                games,
                parallelGames: loaded.parallelGames,
            });
            if (!ok) {
                onRefused(status, result);
                return;
            }
            onStarted((result.runs ?? []) as ISimulationRunSummary[]);
        } catch {
            onRefused(0, { message: 'The game server did not answer.' });
        } finally {
            setIsStarting(false);
        }
    };

    return (
        <CardImagesProvider refs={imageRefs}>
            <Box sx={styles.panel} className="sim-no-print">
                <Box sx={styles.header}>
                    <Typography component="h3" sx={styles.title}>Try card changes</Typography>
                    <ButtonBase sx={styles.button} onClick={onClose}>Close</ButtonBase>
                </Box>
                <Typography sx={styles.dim}>
                    Change the deck below, then play the changed copy against
                    {isGauntlet ? ` the same ${loaded.opponents} opponent${loaded.opponents === 1 ? '' : 's'}` : ' the same opposing deck'} at the same AI levels.
                    The result is set beside this one, so you can see what the change did. Your saved deck is not touched.
                </Typography>

                {loaded.decks.length > 1 && (
                    <Box sx={styles.sideRow}>
                        <Typography sx={styles.dim}>Deck to change:</Typography>
                        <Box sx={homeStyles.toggleRow} role="group" aria-label="Deck to change">
                            {loaded.decks.map((candidate) => (
                                <ButtonBase key={candidate.side} sx={homeStyles.toggle(side === candidate.side)} onClick={() => setSide(candidate.side)} aria-pressed={side === candidate.side}>
                                    {candidate.name}
                                </ButtonBase>
                            ))}
                        </Box>
                    </Box>
                )}
                <Typography sx={{ ...styles.dim, marginTop: '0.4rem' }}>
                    {deck.leader}{deck.base ? ` · ${deck.base}` : ''} · {AiDifficultyLabels[deck.difficulty] ?? deck.difficulty} AI. The leader and base stay as they are.
                </Typography>

                <Box sx={styles.columns}>
                    <Box sx={styles.listBox}>
                        <Box component="table" sx={styles.table}>
                            <thead>
                                <tr><th>Cost</th><th>Card</th><th>Type</th><th>Copies</th></tr>
                            </thead>
                            <tbody>
                                {cards.map((card) => {
                                    const had = edit.original.find((original) => original.id === card.id)?.count ?? 0;
                                    return (
                                        <tr key={card.id} style={card.count === 0 ? { opacity: 0.55 } : undefined}>
                                            <td>{card.cost ?? '-'}</td>
                                            <td><CardName title={card.title} /></td>
                                            <td><Box component="span" sx={styles.dim}>{typeLabel(card.type)}</Box></td>
                                            <td>
                                                <Box sx={styles.copies}>
                                                    <ButtonBase
                                                        sx={styles.step}
                                                        onClick={() => updateEdit(withCopies(edit, card.id, card.count - 1))}
                                                        disabled={card.count === 0}
                                                        aria-label={`One copy fewer of ${card.title}`}
                                                    >
                                                        −
                                                    </ButtonBase>
                                                    <Box component="span" sx={styles.count(card.count !== had)}>{card.count}</Box>
                                                    <ButtonBase
                                                        sx={styles.step}
                                                        onClick={() => updateEdit(withCopies(edit, card.id, card.count + 1))}
                                                        disabled={card.count >= mostCopies}
                                                        aria-label={`One copy more of ${card.title}`}
                                                    >
                                                        +
                                                    </ButtonBase>
                                                    {card.count !== had && <Box component="span" sx={styles.dim}>was {had}</Box>}
                                                </Box>
                                            </td>
                                        </tr>
                                    );
                                })}
                            </tbody>
                        </Box>
                    </Box>

                    <Box>
                        <Typography sx={styles.label}>Add a card</Typography>
                        <InputBase
                            sx={homeStyles.input}
                            value={query}
                            onChange={(event) => setQuery(event.target.value)}
                            placeholder="Type part of a card's name"
                            inputProps={{ 'aria-label': 'Search for a card to add' }}
                        />
                        {found && (
                            <Box sx={styles.results}>
                                {found.length === 0 && <Typography sx={styles.dim}>No card with that name is legal in this format.</Typography>}
                                {found.map((card) => (
                                    <Box key={card.id} sx={styles.result}>
                                        <Box sx={{ minWidth: 0 }}>
                                            <CardName title={card.title} />
                                            <Box component="span" sx={styles.dim}> · {card.cost ?? '-'} · {typeLabel(card.type)}</Box>
                                        </Box>
                                        <ButtonBase sx={styles.button} onClick={() => updateEdit(withCardAdded(edit, card))} aria-label={`Add a copy of ${card.title}`}>Add</ButtonBase>
                                    </Box>
                                ))}
                            </Box>
                        )}

                        <Typography sx={{ ...styles.label, marginTop: '0.9rem' }}>Your changes</Typography>
                        {changes.length === 0 ? (
                            <Typography sx={styles.dim}>None yet. Use − and + beside a card, or add one by name.</Typography>
                        ) : (
                            <Box component="ul" sx={styles.changes}>
                                {changes.map((change) => (
                                    <Box component="li" key={change.title} sx={{ color: change.after > change.before ? '#4fd08a' : homeColors.danger }}>
                                        {changeText(change)}
                                    </Box>
                                ))}
                            </Box>
                        )}
                        <Typography sx={{ ...styles.dim, marginTop: '0.4rem' }}>
                            Deck size: <Box component="span" sx={{ color: sizeNow === sizeBefore ? homeColors.text : homeColors.sun, fontWeight: 700 }}>{sizeNow} cards</Box>
                            {sizeNow !== sizeBefore && ` (was ${sizeBefore})`}
                        </Typography>
                        {changes.length > 0 && (
                            <ButtonBase sx={{ ...styles.button, marginTop: '0.4rem' }} onClick={() => updateEdit(newDeckEdit(edit.original))}>Undo all changes</ButtonBase>
                        )}

                        <Box component="label" sx={styles.gamesRow}>
                            <Typography component="span" sx={styles.dim}>{isGauntlet ? 'Games against each' : 'Games'}</Typography>
                            <InputBase
                                sx={{ ...homeStyles.input, width: '6rem' }}
                                value={gamesText}
                                onChange={(event) => setGamesText(event.target.value.replace(/[^0-9]/g, ''))}
                                inputProps={{ inputMode: 'numeric', 'aria-label': 'Number of games' }}
                            />
                        </Box>
                        <Typography sx={styles.dim}>
                            {gamesValid
                                ? `The original played ${loaded.games}. The same number makes the fairest comparison; more games make a smaller margin.`
                                : <Box component="span" sx={{ color: homeColors.danger }}>Choose between 1 and {mostGames} games.</Box>}
                        </Typography>
                        <ButtonBase
                            sx={{ ...homeStyles.start, marginTop: '0.7rem' }}
                            onClick={startAsync}
                            disabled={isStarting || changes.length === 0 || !gamesValid}
                        >
                            {isStarting ? <CircularProgress size={24} sx={{ color: '#1b1204' }} /> : 'PLAY THE CHANGED DECK'}
                        </ButtonBase>
                    </Box>
                </Box>
            </Box>
        </CardImagesProvider>
    );
};

export default DeckChangePanel;

// ----------------Styles----------------//
const styles = {
    panel: {
        ...homeStyles.panel,
        padding: '1rem 1.2rem',
        marginBottom: '1rem',
        borderColor: homeColors.sun,
    },
    header: { display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '1rem', marginBottom: '0.3rem' },
    title: { fontSize: '1.15rem', fontWeight: 700 },
    dim: { color: homeColors.textDim, fontSize: '0.85rem', lineHeight: 1.45 },
    label: { fontSize: '0.95rem', fontWeight: 700, marginBottom: '0.3rem' },
    button: {
        padding: '0.3rem 0.65rem',
        borderRadius: '6px',
        fontFamily: 'inherit',
        fontSize: '0.82rem',
        color: homeColors.textDim,
        border: `1px solid ${homeColors.line}`,
        flexShrink: 0,
        '&:hover': { color: homeColors.text, borderColor: homeColors.lineStrong },
        '&:focus-visible': { outline: `2px solid ${homeColors.select}` },
    },
    sideRow: { display: 'flex', alignItems: 'center', flexWrap: 'wrap', gap: '0.6rem', marginTop: '0.6rem' },
    columns: {
        display: 'grid',
        gridTemplateColumns: { xs: '1fr', lg: 'minmax(0, 1.4fr) minmax(18rem, 1fr)' },
        gap: '1.2rem',
        marginTop: '0.7rem',
        alignItems: 'start',
    },
    listBox: { maxHeight: '32rem', overflowY: 'auto', scrollbarWidth: 'thin', paddingRight: '0.3rem' },
    table: {
        width: '100%',
        borderCollapse: 'collapse',
        fontSize: '0.88rem',
        '& th': {
            textAlign: 'left',
            color: homeColors.textDim,
            fontWeight: 600,
            padding: '0.25rem 0.6rem 0.25rem 0',
            position: 'sticky',
            top: 0,
            backgroundColor: '#0d1420',
            zIndex: 1,
        },
        '& td': { padding: '0.2rem 0.6rem 0.2rem 0', borderTop: `1px solid ${homeColors.line}` },
    },
    copies: { display: 'flex', alignItems: 'center', gap: '0.4rem', whiteSpace: 'nowrap' },
    step: {
        width: '1.6rem',
        height: '1.6rem',
        borderRadius: '6px',
        fontFamily: 'inherit',
        fontSize: '1rem',
        color: homeColors.text,
        border: `1px solid ${homeColors.lineStrong}`,
        '&:hover': { borderColor: homeColors.select },
        '&:focus-visible': { outline: `2px solid ${homeColors.select}` },
        '&.Mui-disabled': { opacity: 0.35 },
    },
    count: (changed: boolean) => ({ minWidth: '1.2rem', textAlign: 'center', fontWeight: 700, color: changed ? homeColors.sun : homeColors.text }),
    results: {
        marginTop: '0.4rem',
        maxHeight: '13rem',
        overflowY: 'auto',
        scrollbarWidth: 'thin',
        display: 'flex',
        flexDirection: 'column',
        gap: '0.25rem',
        paddingRight: '0.3rem',
    },
    result: { display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '0.6rem', fontSize: '0.88rem' },
    changes: { margin: 0, paddingLeft: '1.1rem', fontSize: '0.9rem', lineHeight: 1.5 },
    gamesRow: { display: 'flex', alignItems: 'center', gap: '0.6rem', marginTop: '0.9rem', marginBottom: '0.3rem' },
};
