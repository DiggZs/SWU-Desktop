'use client';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Box, ButtonBase, CircularProgress, InputBase, Popover, Typography } from '@mui/material';
import CasinoOutlinedIcon from '@mui/icons-material/CasinoOutlined';
import { useRouter } from 'next/navigation';
import { useUser } from '@/app/_contexts/User.context';
import { useServerSettings } from '@/app/_contexts/ServerSettings.context';
import { useCardImageLocale } from '@/app/_contexts/CardImageLocale.context';
import { useDeckManagement } from '@/app/_hooks/useDeckManagement';
import { useDeckErrors } from '@/app/_hooks/useDeckErrors';
import { ErrorModal } from '@/app/_components/_sharedcomponents/Error/ErrorModal';
import { CardStyle, IServerCardData, StoredDeck } from '@/app/_components/_sharedcomponents/Cards/CardTypes';
import { AiDifficultyLabels, GamesToWinMode, SwuGameFormat } from '@/app/_constants/constants';
import { DeckRules, deckNameMatches, groupDecksByRules, useDeckRules } from '@/app/_hooks/useDeckRules';
import { IDeckCard } from '@/app/_utils/fetchDeckData';
import { saveDeckToLocalStorage, saveDeckToServer } from '@/app/_utils/ServerAndLocalStorageUtils';
import { s3CardImageURL } from '@/app/_utils/s3Utils';
import { allFormats, featuredFormats, homeColors } from './localHomeTheme';
import { homeStyles } from './localHomeStyles';
import PlaySteps from './PlaySteps';
import {
    IGameSetup, ISeatDeckChoice, LocalGameError, SeatDeckSource, aiSeatName, createLocalGameAsync, fetchSampleDeckAsync,
    loadGameSetup, resolveDeckInputAsync, saveGameSetup, showLocalGameError
} from './localGame';

/** A seat at the table: yours, or an AI seat by its index in the setup. */
type SeatId = 'you' | number;

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type DeckData = any;

/** A deck read from its deck site (or built as a sample) this visit. */
interface IDeckEntry {
    status: 'loading' | 'ready' | 'error';
    data?: DeckData;
    problem?: string;
}

/** Where a seat's deck is to be read from, worked out from the seat's choice. */
type DeckRef =
    | { kind: 'mirror' }
    | { kind: 'waiting' }
    | { kind: 'missing'; message: string }
    | { kind: 'deck'; key: string; load: () => Promise<DeckData> };

/** Everything the screen shows about one seat's deck. */
interface ISeatView {
    id: SeatId;
    name: string;
    meta: string;
    color: string;
    choice: ISeatDeckChoice;
    status: 'loading' | 'ready' | 'problem' | 'missing';
    message?: string;
    data?: DeckData;
    deck: IDeckCard[];
    sideboard: IDeckCard[];
    deckName: string;
    art: { leader?: string; base?: string };
}

interface ISideboardEdit {
    deck: IDeckCard[];
    sideboard: IDeckCard[];
}

const seatKey = (id: SeatId) => (id === 'you' ? 'you' : `ai${id}`);
const cardCount = (cards: IDeckCard[]) => cards.reduce((sum, card) => sum + (card.count || 0), 0);

/** Moves one copy of a card from one list to the other. */
const moveOne = (from: IDeckCard[], to: IDeckCard[], id: string): [IDeckCard[], IDeckCard[]] => {
    const nextFrom = from
        .map((card) => (card.id === id ? { ...card, count: card.count - 1 } : card))
        .filter((card) => card.count > 0);
    const existing = to.find((card) => card.id === id);
    const nextTo = existing
        ? to.map((card) => (card.id === id ? { ...card, count: card.count + 1 } : card))
        : [...to, { id, count: 1 }];
    return [nextFrom, nextTo];
};

const deckWho = 'This deck';

/** What went wrong reading a deck, shown on its own seat (so without the "This deck:" the error starts with). */
const problemText = (error: unknown) => {
    if (!(error instanceof LocalGameError)) {
        return 'The deck could not be read.';
    }
    const text = error.summary.startsWith(`${deckWho}: `) ? error.summary.slice(deckWho.length + 2) : error.summary;
    return text.charAt(0).toUpperCase() + text.slice(1);
};

/**
 * The second step into a game. Across the top, every seat at the table (yours first) with the deck it will play;
 * below, the selected seat's deck: where it comes from (the same choices for every seat, and an AI seat can also play
 * a copy of yours) beside the cards themselves. Click a card of yours to move a copy between deck and sideboard.
 * Play creates the game and goes straight to the board.
 *
 * Every deck is read once into one store, keyed by where it comes from, and each seat looks its deck up there when it
 * is drawn: a seat never shows another seat's deck or a deck that is still being read.
 */
const DeckScreen: React.FC = () => {
    const router = useRouter();
    const { user } = useUser();
    const locale = useCardImageLocale();
    const { gamesEnabled, hasLoaded } = useServerSettings();
    const { deckPreferences, deckPreferencesHandlers, savedDecks, fetchDecks, isLoadingSavedDecks } = useDeckManagement();
    const { errorState, setError, setModalOpen } = useDeckErrors();
    const { favoriteDeck } = deckPreferences;
    const { setShowSavedDecks, setFavoriteDeck } = deckPreferencesHandlers;

    const [setup, setSetup] = useState<IGameSetup | null>(null);
    const [selected, setSelected] = useState<SeatId>('you');
    const [decks, setDecks] = useState<Record<string, IDeckEntry>>({});
    const [edits, setEdits] = useState<Record<string, ISideboardEdit>>({});
    const [linkDrafts, setLinkDrafts] = useState<Record<string, string>>({});
    const [keptLinks, setKeptLinks] = useState<string[]>([]);
    const [isStarting, setIsStarting] = useState(false);
    const [deckSearch, setDeckSearch] = useState('');
    const [zoom, setZoom] = useState<{ anchor: HTMLElement; url: string } | null>(null);
    const zoomTimer = useRef<number | undefined>(undefined);
    const reading = useRef(new Set<string>());

    // the table was set up on the Play screen; without that, start there
    useEffect(() => {
        const stored = loadGameSetup();
        if (!stored) {
            router.replace('/');
            return;
        }
        setSetup(stored);
    }, [router]);

    useEffect(() => {
        fetchDecks();
    }, [fetchDecks]);

    const formatName = allFormats.find((info) => info.format === setup?.format)?.name ?? featuredFormats[0].name;

    // your deck until you choose one: the last deck you played from My decks, or a sample deck if you have none
    const yourChoice: ISeatDeckChoice | null = useMemo(() => {
        if (setup?.yourDeck) {
            return setup.yourDeck;
        }
        if (isLoadingSavedDecks && savedDecks.length === 0) {
            return null;
        }
        if (savedDecks.length > 0) {
            const favourite = savedDecks.find((deck) => deck.deckID === favoriteDeck) ?? savedDecks[0];
            return { source: SeatDeckSource.Saved, savedDeckID: favourite.deckID };
        }
        return { source: SeatDeckSource.Sample, seed: 0 };
    }, [setup?.yourDeck, isLoadingSavedDecks, savedDecks, favoriteDeck]);

    const choiceOf = useCallback((id: SeatId): ISeatDeckChoice | null => {
        if (id === 'you') {
            return yourChoice;
        }
        return setup?.seats[id]?.deck ?? { source: SeatDeckSource.Mirror };
    }, [setup, yourChoice]);

    // My decks under a heading for each deck rules, the table's own first, narrowed to the names that match the search
    const savedDeckLinks = useMemo(() => savedDecks.map((deck) => deck.deckLink), [savedDecks]);
    const deckRules = useDeckRules(savedDeckLinks);
    const savedDeckGroups = useMemo(() => {
        const tableRules = setup?.format === SwuGameFormat.TwinSuns || setup?.format === SwuGameFormat.FauxSuns ? DeckRules.TwinSuns : DeckRules.Normal;
        const matching = savedDecks.filter((deck) => deckNameMatches(deck.name, deckSearch));
        return groupDecksByRules(matching, (deck) => deck.deckLink, deckRules.rules, tableRules, deckRules.checking);
    }, [savedDecks, deckSearch, deckRules, setup?.format]);

    const savedDeckOf = useCallback((choice: ISeatDeckChoice): StoredDeck | undefined => (
        choice.source === SeatDeckSource.Saved ? savedDecks.find((deck) => deck.deckID === choice.savedDeckID) : undefined
    ), [savedDecks]);

    const deckRefOf = useCallback((id: SeatId, choice: ISeatDeckChoice | null): DeckRef => {
        if (!setup || !choice) {
            return { kind: 'waiting' };
        }
        switch (choice.source) {
            case SeatDeckSource.Mirror:
                return id === 'you' ? { kind: 'waiting' } : { kind: 'mirror' };
            case SeatDeckSource.Saved: {
                const saved = savedDeckOf(choice);
                if (!saved) {
                    return isLoadingSavedDecks
                        ? { kind: 'waiting' }
                        : { kind: 'missing', message: 'Choose a deck from My decks.' };
                }
                return { kind: 'deck', key: `saved:${saved.deckID}`, load: () => resolveDeckInputAsync(saved.deckLink, deckWho) };
            }
            case SeatDeckSource.Link: {
                const link = choice.link?.trim() ?? '';
                if (!link) {
                    return { kind: 'missing', message: 'Paste a deck link from swudb.com or swustats.net.' };
                }
                return { kind: 'deck', key: `link:${link}`, load: () => resolveDeckInputAsync(link, deckWho) };
            }
            case SeatDeckSource.Sample: {
                // each seat deals its own sample deck; Randomise deals the next one
                const key = `sample:${setup.format}:${setup.cardPool}:${seatKey(id)}:${choice.seed ?? 0}`;
                return { kind: 'deck', key, load: () => fetchSampleDeckAsync(setup.format, setup.cardPool) };
            }
            default:
                return { kind: 'waiting' };
        }
    }, [setup, savedDeckOf, isLoadingSavedDecks]);

    const seatIds: SeatId[] = useMemo(() => (setup ? ['you', ...setup.seats.map((_, index) => index)] : []), [setup]);
    const deckRefs = useMemo(() => seatIds.map((id) => deckRefOf(id, choiceOf(id))), [seatIds, deckRefOf, choiceOf]);

    // read every seat's deck as soon as it is chosen, so each is ready by the time it is looked at or played
    useEffect(() => {
        for (const ref of deckRefs) {
            if (ref.kind !== 'deck' || decks[ref.key] || reading.current.has(ref.key)) {
                continue;
            }
            const { key } = ref;
            reading.current.add(key);
            setDecks((current) => ({ ...current, [key]: { status: 'loading' } }));
            ref.load()
                .then((data) => setDecks((current) => ({
                    ...current,
                    [key]: data ? { status: 'ready', data } : { status: 'error', problem: 'The deck could not be read.' },
                })))
                .catch((error) => setDecks((current) => ({ ...current, [key]: { status: 'error', problem: problemText(error) } })))
                .finally(() => reading.current.delete(key));
        }
    }, [deckRefs, decks]);

    // ---------------- Changing a seat's deck ----------------

    const setChoice = (id: SeatId, choice: ISeatDeckChoice) => {
        setSetup((current) => {
            if (!current) {
                return current;
            }
            const next = id === 'you'
                ? { ...current, yourDeck: choice }
                : { ...current, seats: current.seats.map((seat, index) => (index === id ? { ...seat, deck: choice } : seat)) };
            saveGameSetup(next);
            return next;
        });
        if (id === 'you') {
            setShowSavedDecks(choice.source === SeatDeckSource.Saved);
            if (choice.source === SeatDeckSource.Saved && choice.savedDeckID) {
                setFavoriteDeck(choice.savedDeckID);
            }
        }
    };

    const chooseSource = (id: SeatId, source: SeatDeckSource) => {
        const current = choiceOf(id);
        if (current?.source === source) {
            return;
        }
        switch (source) {
            case SeatDeckSource.Saved: {
                const fallback = savedDecks.find((deck) => deck.deckID === favoriteDeck) ?? savedDecks[0];
                setChoice(id, { source, savedDeckID: fallback?.deckID });
                break;
            }
            case SeatDeckSource.Link:
                setChoice(id, { source, link: (linkDrafts[seatKey(id)] ?? '').trim() });
                break;
            default:
                setChoice(id, { source, seed: 0 });
        }
    };

    const commitLink = (id: SeatId, text: string) => {
        const link = text.trim();
        setLinkDrafts((drafts) => ({ ...drafts, [seatKey(id)]: text }));
        // pressing Show again after a failed read tries again
        if (decks[`link:${link}`]?.status === 'error') {
            setDecks((current) => {
                const next = { ...current };
                delete next[`link:${link}`];
                return next;
            });
        }
        setChoice(id, { source: SeatDeckSource.Link, link });
    };

    const randomise = (id: SeatId) => {
        const choice = choiceOf(id);
        setChoice(id, { source: SeatDeckSource.Sample, seed: (choice?.seed ?? 0) + 1 });
    };

    const keepDeckAsync = async (link: string, data: DeckData) => {
        try {
            if (user) {
                await saveDeckToServer(data, link, user);
            } else {
                saveDeckToLocalStorage(data, link);
            }
            setKeptLinks((links) => [...links, link]);
            fetchDecks();
        } catch {
            setError('The deck could not be kept.', 'Saving it to My decks failed. You can still play it from the link.', 'My decks', 'error');
            setModalOpen(true);
        }
    };

    const moveCard = (key: string, lists: ISideboardEdit, id: string, toSideboard: boolean) => {
        if (toSideboard) {
            const [deck, sideboard] = moveOne(lists.deck, lists.sideboard, id);
            setEdits((current) => ({ ...current, [key]: { deck, sideboard } }));
        } else {
            const [sideboard, deck] = moveOne(lists.sideboard, lists.deck, id);
            setEdits((current) => ({ ...current, [key]: { deck, sideboard } }));
        }
    };

    if (!setup) {
        return <Box sx={homeStyles.page} />;
    }

    // ---------------- What each seat shows ----------------

    const seatColor = (id: SeatId): string => {
        if (id === 'you') {
            return homeColors.you;
        }
        if (setup.doubles) {
            return id === 0 ? homeColors.ally : homeColors.seats[id - 1];
        }
        return homeColors.seats[id];
    };

    const yourRef = deckRefs[0];
    const yourKey = yourRef.kind === 'deck' ? yourRef.key : null;

    const viewOf = (id: SeatId, index: number): ISeatView => {
        const choice = choiceOf(id) ?? { source: SeatDeckSource.Saved };
        const name = id === 'you' ? 'You' : aiSeatName(setup, id);
        const meta = id === 'you'
            ? (setup.doubles ? 'Your team' : 'Your seat')
            : setup.doubles && id === 0 && setup.controlAlly
                ? 'You play this seat'
                : `${AiDifficultyLabels[setup.seats[id].difficulty]} AI${setup.doubles ? (id === 0 ? ' · your team' : ' · opponent') : ''}`;
        const base = { id, name, meta, color: seatColor(id), choice, deck: [], sideboard: [] };
        const ref = deckRefs[index];

        if (ref.kind === 'mirror') {
            const yours = viewOf('you', 0);
            return { ...yours, ...base, deck: yours.deck, sideboard: yours.sideboard, deckName: 'Copy of your deck' };
        }
        const saved = savedDeckOf(choice);
        const savedArt = saved ? { leader: saved.leader?.id, base: saved.base?.id } : {};
        if (ref.kind === 'waiting') {
            return { ...base, status: 'loading', deckName: saved?.name ?? 'Reading the deck...', art: savedArt };
        }
        if (ref.kind === 'missing') {
            return { ...base, status: 'missing', message: ref.message, deckName: 'No deck yet', art: {} };
        }
        const entry = decks[ref.key];
        const fallbackName = choice.source === SeatDeckSource.Sample ? 'Sample deck' : (saved?.name ?? 'Deck from a link');
        if (!entry || entry.status === 'loading') {
            return { ...base, status: 'loading', deckName: saved?.name ?? fallbackName, art: savedArt };
        }
        if (entry.status === 'error' || !entry.data) {
            return { ...base, status: 'problem', message: entry.problem ?? 'The deck could not be read.', deckName: saved?.name ?? fallbackName, art: savedArt };
        }
        const data = entry.data;
        const edit = id === 'you' ? edits[ref.key] : undefined;
        return {
            ...base,
            status: 'ready',
            data,
            deck: edit?.deck ?? data.deck ?? [],
            sideboard: edit?.sideboard ?? data.sideboard ?? [],
            deckName: saved?.name ?? (choice.source === SeatDeckSource.Link ? (data.metadata?.name || fallbackName) : fallbackName),
            art: { leader: data.leader?.id, base: data.base?.id },
        };
    };

    const seats = seatIds.map((id, index) => viewOf(id, index));
    const you = seats[0];
    const current = seats.find((seat) => seat.id === selected) ?? you;
    const serverReady = hasLoaded && gamesEnabled;
    const notReady = seats.filter((seat) => seat.status !== 'ready');
    const blocker = notReady.find((seat) => seat.status !== 'loading');
    const playHint = !serverReady
        ? (hasLoaded ? 'The game server is not running. Close the app and open it again.' : 'Connecting to the game server...')
        : blocker
            ? `${blocker.name === 'You' ? 'Your deck' : `${blocker.name}'s deck`} needs attention first.`
            : notReady.length > 0
                ? 'Reading the decks...'
                : `${formatName} · ${setup.seats.length + 1} players`;

    // ---------------- Play ----------------

    const playAsync = async () => {
        if (isStarting || notReady.length > 0 || !serverReady) {
            return;
        }
        setIsStarting(true);
        try {
            const deckData = { ...you.data, deck: you.deck, sideboard: you.sideboard };
            const saved = savedDeckOf(you.choice);
            if (saved) {
                deckData.deckID = saved.deckID;
                deckData.deckLink = saved.deckLink;
                deckData.isPresentInDb = !!user;
            } else if (you.choice.source === SeatDeckSource.Link) {
                deckData.deckLink = you.choice.link;
                deckData.isPresentInDb = false;
            }

            // a seat playing a copy of your deck sends none: the game server copies yours, sideboard changes included
            const aiDecks = seats.slice(1).map((seat) => (seat.choice.source === SeatDeckSource.Mirror ? undefined : seat.data));
            await createLocalGameAsync(setup, deckData, aiDecks, user, formatName);
            router.push('/lobby');
        } catch (error) {
            showLocalGameError(error, setError, setModalOpen);
            setIsStarting(false);
        }
    };

    // ---------------- Drawing ----------------

    const imageUrl = (id: string, style: CardStyle = CardStyle.Plain) => s3CardImageURL({ id, count: 1 } as IServerCardData, locale, style);

    const openZoom = (event: React.MouseEvent<HTMLElement>, url: string) => {
        const anchor = event.currentTarget;
        window.clearTimeout(zoomTimer.current);
        zoomTimer.current = window.setTimeout(() => setZoom({ anchor, url }), 350);
    };
    const closeZoom = () => {
        window.clearTimeout(zoomTimer.current);
        setZoom(null);
    };

    const statusLine = (seat: ISeatView) => {
        switch (seat.status) {
            case 'ready':
                return <Typography sx={styles.seatStatus(homeColors.textDim)}>{cardCount(seat.deck)} cards</Typography>;
            case 'loading':
                return <Typography sx={styles.seatStatus(homeColors.textDim)}>Reading...</Typography>;
            case 'missing':
                return <Typography sx={styles.seatStatus(homeColors.sun)}>Needs a deck</Typography>;
            default:
                return <Typography sx={styles.seatStatus(homeColors.danger)}>Cannot be read</Typography>;
        }
    };

    const renderSeatCard = (seat: ISeatView) => {
        const isSelected = seat.id === current.id;
        return (
            <ButtonBase
                key={seatKey(seat.id)}
                sx={styles.seatCard(isSelected, seat.color)}
                onClick={() => setSelected(seat.id)}
                aria-pressed={isSelected}
                aria-label={`${seat.name}: ${seat.deckName}`}
            >
                <Box sx={styles.seatArt} aria-hidden="true">
                    {seat.art.base && <Box sx={{ ...styles.seatArtCard, ...styles.seatArtBase, backgroundImage: `url(${imageUrl(seat.art.base)})` }} />}
                    {seat.art.leader
                        ? <Box sx={{ ...styles.seatArtCard, backgroundImage: `url(${imageUrl(seat.art.leader, CardStyle.PlainLeader)})` }} />
                        : <Box sx={{ ...styles.seatArtCard, ...styles.seatArtEmpty }}>
                            {seat.status === 'loading' && <CircularProgress size={18} sx={{ color: homeColors.textDim }} />}
                        </Box>}
                </Box>
                <Box sx={{ minWidth: 0 }}>
                    <Typography sx={{ ...homeStyles.seatLabel(seat.color), fontSize: '1rem' }}>{seat.name}</Typography>
                    <Typography sx={styles.seatMeta}>{seat.meta}</Typography>
                    <Typography sx={styles.seatDeckName}>{seat.deckName}</Typography>
                    {statusLine(seat)}
                </Box>
            </ButtonBase>
        );
    };

    const renderCards = (cards: IDeckCard[], inSideboard: boolean, onMove?: (id: string) => void) => (
        <Box sx={styles.cardGrid}>
            {cards.map((card) => {
                const url = imageUrl(card.id);
                const action = inSideboard ? 'Move one copy into the deck' : 'Move one copy to the sideboard';
                return (
                    <ButtonBase
                        key={card.id}
                        sx={styles.card(!!onMove)}
                        disableRipple={!onMove}
                        onClick={onMove ? () => {
                            closeZoom();
                            onMove(card.id);
                        } : undefined}
                        onMouseEnter={(event) => openZoom(event, url)}
                        onMouseLeave={closeZoom}
                        title={onMove ? action : undefined}
                        aria-label={`${card.id}, ${card.count} ${card.count === 1 ? 'copy' : 'copies'}${onMove ? `. ${action}` : ''}`}
                    >
                        <Box component="img" src={url} alt="" draggable={false} sx={styles.cardImage} />
                        <Box sx={styles.count}>{card.count}</Box>
                    </ButtonBase>
                );
            })}
        </Box>
    );

    const centred = (content: React.ReactNode) => <Box sx={styles.centred}>{content}</Box>;

    const renderPreview = (seat: ISeatView) => {
        if (seat.status === 'loading') {
            return centred(<>
                <CircularProgress size={30} sx={{ color: homeColors.select }} />
                <Typography sx={homeStyles.hint}>Reading the deck...</Typography>
            </>);
        }
        if (seat.status === 'missing') {
            return centred(<Typography sx={homeStyles.hint}>{seat.message}</Typography>);
        }
        if (seat.status === 'problem') {
            return centred(<>
                <Typography sx={{ color: homeColors.danger, fontWeight: 600 }}>{seat.message}</Typography>
                <Typography sx={homeStyles.hint}>Check the link, or choose another deck.</Typography>
            </>);
        }
        const editable = seat.id === 'you' && yourKey !== null;
        const onMove = (toSideboard: boolean) => (editable && yourKey
            ? (id: string) => moveCard(yourKey, { deck: seat.deck, sideboard: seat.sideboard }, id, toSideboard)
            : undefined);
        const isMirror = seat.choice.source === SeatDeckSource.Mirror;
        const leaderIds: string[] = [seat.data?.leader?.id, seat.data?.secondleader?.id].filter(Boolean);
        return (
            <>
                <Box sx={styles.previewHeader}>
                    <Box sx={styles.leaders}>
                        {leaderIds.map((id) => (
                            <Box key={id} component="img" src={imageUrl(id, CardStyle.PlainLeader)} alt="" sx={styles.leaderImage} />
                        ))}
                        {seat.data?.base?.id && <Box component="img" src={imageUrl(seat.data.base.id)} alt="" sx={styles.leaderImage} />}
                    </Box>
                    <Box sx={{ minWidth: 0 }}>
                        <Typography component="h2" sx={styles.deckTitle}>{seat.deckName}</Typography>
                        <Typography sx={{ color: homeColors.textDim, fontSize: '0.95rem' }}>
                            {cardCount(seat.deck)} cards in the deck
                            {seat.sideboard.length > 0 && ` · ${cardCount(seat.sideboard)} in the sideboard`}
                        </Typography>
                        <Typography sx={{ ...homeStyles.hint, marginTop: '0.2rem' }}>
                            {editable
                                ? 'Click a card to move one copy between deck and sideboard.'
                                : isMirror ? 'Your deck as you will play it, sideboard changes included.' : ''}
                        </Typography>
                    </Box>
                </Box>
                {renderCards(seat.deck, false, onMove(true))}
                {seat.sideboard.length > 0 && (
                    <>
                        <Typography component="h3" sx={styles.sectionTitle}>Sideboard</Typography>
                        {renderCards(seat.sideboard, true, onMove(false))}
                    </>
                )}
            </>
        );
    };

    const sourceOptions: { source: SeatDeckSource; label: string }[] = [
        ...(current.id === 'you' ? [] : [{ source: SeatDeckSource.Mirror, label: 'Copy of yours' }]),
        { source: SeatDeckSource.Saved, label: 'My decks' },
        { source: SeatDeckSource.Link, label: 'Deck link' },
        { source: SeatDeckSource.Sample, label: 'Sample' },
    ];

    const renderEditor = (seat: ISeatView) => {
        const key = seatKey(seat.id);
        const choice = seat.choice;
        const link = choice.source === SeatDeckSource.Link ? (choice.link ?? '') : '';
        const draft = linkDrafts[key] ?? link;
        const linkKept = !!link && (keptLinks.includes(link) || savedDecks.some((deck) => deck.deckLink === link));
        return (
            <Box sx={styles.editor}>
                <Typography component="h2" sx={styles.editorTitle}>
                    {seat.id === 'you' ? 'Your deck' : `${seat.name}'s deck`}
                </Typography>
                <Box sx={{ ...homeStyles.toggleRow, flexWrap: 'wrap' }} role="group" aria-label={`Where ${seat.id === 'you' ? 'your' : `${seat.name}'s`} deck comes from`}>
                    {sourceOptions.map((option) => (
                        <ButtonBase
                            key={option.source}
                            sx={{ ...homeStyles.toggle(choice.source === option.source), paddingX: '0.65rem' }}
                            onClick={() => chooseSource(seat.id, option.source)}
                            aria-pressed={choice.source === option.source}
                        >
                            {option.label}
                        </ButtonBase>
                    ))}
                </Box>

                <Box sx={{ marginTop: '0.9rem' }}>
                    {choice.source === SeatDeckSource.Mirror && (
                        <Typography sx={{ ...homeStyles.hint, marginTop: 0 }}>
                            {seat.name} plays the deck you play, with your sideboard changes. Good for practising the mirror.
                        </Typography>
                    )}

                    {choice.source === SeatDeckSource.Saved && (
                        <>
                            {isLoadingSavedDecks && savedDecks.length === 0 && <CircularProgress size={22} sx={{ color: homeColors.select }} />}
                            {!isLoadingSavedDecks && savedDecks.length === 0 && (
                                <Typography sx={{ ...homeStyles.hint, marginTop: 0 }}>
                                    No decks kept yet. Use Deck link to paste one from swudb.com or swustats.net, then keep it.
                                </Typography>
                            )}
                            {savedDecks.length > 0 && (
                                <InputBase
                                    sx={{ ...homeStyles.input, marginBottom: '0.6rem' }}
                                    value={deckSearch}
                                    onChange={(event) => setDeckSearch(event.target.value)}
                                    placeholder="Search my decks by name"
                                    inputProps={{ 'aria-label': 'Search my decks by name', type: 'search' }}
                                />
                            )}
                            {savedDecks.length > 0 && savedDeckGroups.length === 0 && (
                                <Typography sx={{ ...homeStyles.hint, marginTop: 0 }}>No deck name matches &quot;{deckSearch.trim()}&quot;.</Typography>
                            )}
                            <Box sx={styles.deckList}>
                                {savedDeckGroups.map((group) => (
                                    <Box key={group.key} component="section" aria-label={group.label} sx={styles.deckGroup}>
                                        <Typography component="h3" sx={styles.deckGroupTitle}>
                                            {group.label} <Box component="span" sx={styles.deckGroupCount}>{group.decks.length}</Box>
                                        </Typography>
                                        {group.decks.map((deck) => {
                                            const isChosen = deck.deckID === choice.savedDeckID;
                                            return (
                                                <ButtonBase
                                                    key={deck.deckID}
                                                    sx={homeStyles.deckRow(isChosen)}
                                                    onClick={() => setChoice(seat.id, { source: SeatDeckSource.Saved, savedDeckID: deck.deckID })}
                                                    aria-pressed={isChosen}
                                                >
                                                    <Box sx={homeStyles.deckArt} aria-hidden="true">
                                                        <Box sx={{ ...homeStyles.deckArtCard, left: '1.1rem', backgroundImage: `url(${imageUrl(deck.base.id)})` }} />
                                                        <Box sx={{ ...homeStyles.deckArtCard, left: 0, backgroundImage: `url(${imageUrl(deck.leader.id, CardStyle.PlainLeader)})` }} />
                                                    </Box>
                                                    <Typography sx={homeStyles.deckName}>{deck.name}</Typography>
                                                </ButtonBase>
                                            );
                                        })}
                                    </Box>
                                ))}
                            </Box>
                        </>
                    )}

                    {choice.source === SeatDeckSource.Link && (
                        <>
                            <Box sx={{ display: 'flex', gap: '0.5rem' }}>
                                <InputBase
                                    key={key}
                                    sx={homeStyles.input}
                                    value={draft}
                                    onChange={(event) => setLinkDrafts((drafts) => ({ ...drafts, [key]: event.target.value }))}
                                    onKeyDown={(event) => {
                                        if (event.key === 'Enter') {
                                            commitLink(seat.id, draft);
                                        }
                                    }}
                                    onPaste={(event) => {
                                        const pasted = event.clipboardData.getData('text').trim();
                                        if (pasted) {
                                            commitLink(seat.id, pasted);
                                            event.preventDefault();
                                        }
                                    }}
                                    placeholder="Paste a swudb.com or swustats.net deck link"
                                    inputProps={{ 'aria-label': `${seat.id === 'you' ? 'Your' : `${seat.name}'s`} deck link` }}
                                    autoFocus={!link}
                                />
                                <ButtonBase
                                    sx={{ ...homeStyles.secondary, width: 'auto' }}
                                    onClick={() => commitLink(seat.id, draft)}
                                    disabled={!draft.trim() || (draft.trim() === link && seat.status !== 'problem')}
                                >
                                    Show
                                </ButtonBase>
                            </Box>
                            {seat.status === 'ready' && seat.data?.deckID && (
                                linkKept
                                    ? <Typography sx={{ ...homeStyles.hint, color: '#4fd08a' }}>&#10003; In My decks</Typography>
                                    : (
                                        <ButtonBase sx={{ ...homeStyles.quietButton, marginLeft: '-0.5rem' }} onClick={() => keepDeckAsync(link, seat.data)}>
                                            + Keep in My decks
                                        </ButtonBase>
                                    )
                            )}
                        </>
                    )}

                    {choice.source === SeatDeckSource.Sample && (
                        <>
                            <Typography sx={{ ...homeStyles.hint, marginTop: 0 }}>
                                A playable {formatName} deck: one leader&apos;s aspects, mostly units.
                            </Typography>
                            <ButtonBase
                                sx={{ ...homeStyles.secondary, ...styles.iconButton, width: 'auto', marginTop: '0.6rem' }}
                                onClick={() => randomise(seat.id)}
                                disabled={seat.status === 'loading'}
                            >
                                <CasinoOutlinedIcon fontSize="small" />
                                Randomise
                            </ButtonBase>
                        </>
                    )}
                </Box>
            </Box>
        );
    };

    return (
        <Box sx={homeStyles.page}>
            <PlaySteps current={2} />

            <Box component="main" sx={styles.main}>
                <Box sx={styles.table}>
                    <Box sx={styles.seatStrip(seats.length)} role="group" aria-label="Seats at the table">
                        {seats.map(renderSeatCard)}
                    </Box>
                    <Box sx={styles.playBox}>
                        <ButtonBase sx={homeStyles.start} disabled={notReady.length > 0 || isStarting || !serverReady} onClick={playAsync}>
                            {isStarting ? 'STARTING...' : 'PLAY'}
                        </ButtonBase>
                        <Typography sx={{ ...homeStyles.hint, textAlign: 'center', color: blocker || !serverReady ? homeColors.sun : homeColors.textDim }} role="status">
                            {playHint}
                        </Typography>
                    </Box>
                </Box>

                <Box sx={{ ...homeStyles.panel, ...styles.deckPanel }}>
                    {renderEditor(current)}
                    <Box sx={styles.preview} aria-live="polite">
                        {renderPreview(current)}
                    </Box>
                </Box>
            </Box>

            <Popover
                sx={{ pointerEvents: 'none' }}
                open={!!zoom}
                anchorEl={zoom?.anchor}
                onClose={closeZoom}
                disableRestoreFocus
                anchorOrigin={{ vertical: 'center', horizontal: 'right' }}
                transformOrigin={{ vertical: 'center', horizontal: 'left' }}
                slotProps={{ paper: { sx: { backgroundColor: 'transparent', boxShadow: 'none' } } }}
            >
                {zoom && <Box component="img" src={zoom.url} alt="" sx={styles.zoomImage} />}
            </Popover>

            <ErrorModal
                open={errorState.modalOpen}
                onClose={() => setModalOpen(false)}
                title={errorState.title}
                errors={errorState.details}
                matchConfig={{ format: setup.format, cardPool: setup.cardPool, gamesToWinMode: GamesToWinMode.BestOfOne }}
                modalType={errorState.modalType}
                footerLink={errorState.footerLink}
            />
        </Box>
    );
};

// ----------------Styles----------------//
const styles = {
    main: {
        flex: 1,
        display: 'flex',
        flexDirection: 'column',
        gap: '1rem',
        padding: '0.75rem 2rem 1.5rem',
        maxWidth: '110rem',
        width: '100%',
        margin: '0 auto',
        zIndex: 1,
    },
    table: {
        display: 'grid',
        gridTemplateColumns: { xs: '1fr', md: 'minmax(0, 1fr) 13rem' },
        gap: '1rem',
        alignItems: 'stretch',
    },
    // every seat in one row on a wide screen, however many there are
    seatStrip: (count: number) => ({
        display: 'grid',
        gridTemplateColumns: { xs: 'repeat(auto-fill, minmax(15rem, 1fr))', lg: `repeat(${count}, minmax(0, 1fr))` },
        gap: '0.75rem',
    }),
    seatCard: (selected: boolean, color: string) => ({
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'flex-start',
        gap: '0.85rem',
        padding: '0.7rem 0.85rem',
        borderRadius: '12px',
        fontFamily: 'inherit',
        textAlign: 'left',
        color: homeColors.text,
        border: `1px solid ${selected ? homeColors.select : homeColors.line}`,
        borderTop: `3px solid ${color}`,
        background: selected ? `linear-gradient(${homeColors.selectFill}, ${homeColors.selectFill}), ${homeColors.panel}` : homeColors.panel,
        boxShadow: selected ? `0 0 0 1px ${homeColors.select}` : 'none',
        backdropFilter: 'blur(6px)',
        transition: 'background-color .15s, border-color .15s',
        '&:hover': { backgroundColor: selected ? homeColors.selectFillHover : 'rgba(255, 255, 255, 0.08)' },
        '&:focus-visible': { outline: `2px solid ${homeColors.select}`, outlineOffset: '2px' },
    }),
    seatArt: {
        flex: '0 0 auto',
        position: 'relative',
        width: '6.4rem',
        height: '3.6rem',
    },
    seatArtCard: {
        position: 'absolute',
        left: 0,
        top: 0,
        width: '5rem',
        height: '3.6rem',
        borderRadius: '6px',
        backgroundSize: 'cover',
        backgroundPosition: 'center',
        boxShadow: '0 2px 8px rgba(0, 0, 0, 0.7)',
    },
    seatArtBase: {
        left: '1.4rem',
        opacity: 0.85,
    },
    seatArtEmpty: {
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        border: `1px dashed ${homeColors.lineStrong}`,
        boxShadow: 'none',
        backgroundColor: 'rgba(0, 0, 0, 0.25)',
    },
    seatMeta: {
        fontSize: '0.75rem',
        fontWeight: 600,
        letterSpacing: '0.05em',
        textTransform: 'uppercase',
        color: homeColors.textDim,
        marginTop: '0.1rem',
    },
    seatDeckName: {
        fontSize: '0.95rem',
        fontWeight: 600,
        marginTop: '0.25rem',
        lineHeight: 1.2,
        overflow: 'hidden',
        textOverflow: 'ellipsis',
        whiteSpace: 'nowrap',
    },
    seatStatus: (color: string) => ({
        fontSize: '0.8rem',
        color,
        marginTop: '0.1rem',
    }),
    playBox: {
        display: 'flex',
        flexDirection: 'column',
        justifyContent: 'center',
        gap: '0.2rem',
    },
    deckPanel: {
        display: 'grid',
        gridTemplateColumns: { xs: '1fr', lg: '24rem minmax(0, 1fr)' },
        gap: '1.5rem',
        minHeight: '26rem',
    },
    editor: {
        alignSelf: 'start',
        position: { lg: 'sticky' },
        top: { lg: 'calc(64px + 0.75rem)' },
    },
    editorTitle: {
        fontSize: '1.25rem',
        fontWeight: 700,
        marginBottom: '0.7rem',
    },
    preview: {
        minWidth: 0,
        paddingLeft: { lg: '1.5rem' },
        borderLeft: { lg: `1px solid ${homeColors.line}` },
    },
    deckList: {
        display: 'flex',
        flexDirection: 'column',
        gap: '0.9rem',
        maxHeight: '26rem',
        overflowY: 'auto',
        paddingRight: '0.25rem',
        scrollbarWidth: 'thin',
    },
    deckGroup: {
        display: 'flex',
        flexDirection: 'column',
        gap: '0.45rem',
    },
    deckGroupTitle: {
        fontSize: '0.85rem',
        fontWeight: 700,
        textTransform: 'uppercase',
        letterSpacing: '0.04em',
        color: homeColors.textDim,
    },
    deckGroupCount: {
        fontWeight: 400,
        marginLeft: '0.3rem',
    },
    iconButton: {
        display: 'inline-flex',
        alignItems: 'center',
        justifyContent: 'center',
        gap: '0.45rem',
    },
    centred: {
        minHeight: '20rem',
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'center',
        justifyContent: 'center',
        gap: '0.6rem',
        textAlign: 'center',
    },
    previewHeader: {
        display: 'flex',
        alignItems: 'center',
        gap: '1.2rem',
        marginBottom: '1rem',
        flexWrap: 'wrap',
    },
    leaders: {
        display: 'flex',
        gap: '0.5rem',
    },
    leaderImage: {
        width: '10rem',
        aspectRatio: '1.4',
        borderRadius: '8px',
        objectFit: 'cover',
        boxShadow: '0 4px 14px rgba(0, 0, 0, 0.6)',
    },
    deckTitle: {
        fontSize: '1.5rem',
        fontWeight: 700,
        lineHeight: 1.2,
    },
    sectionTitle: {
        fontSize: '1.1rem',
        fontWeight: 700,
        margin: '1.2rem 0 0.6rem',
        color: homeColors.textDim,
    },
    cardGrid: {
        display: 'grid',
        gridTemplateColumns: 'repeat(auto-fill, minmax(6.6rem, 1fr))',
        gap: '0.9rem 0.7rem',
    },
    card: (editable: boolean) => ({
        position: 'relative',
        display: 'block',
        borderRadius: '7px',
        cursor: editable ? 'pointer' : 'default',
        ...(editable ? { '&:hover img': { outline: `2px solid ${homeColors.select}` } } : {}),
        '&:focus-visible': { outline: `2px solid ${homeColors.select}`, outlineOffset: '2px' },
    }),
    cardImage: {
        display: 'block',
        width: '100%',
        aspectRatio: '0.718',
        objectFit: 'cover',
        borderRadius: '7px',
        backgroundColor: 'rgba(255, 255, 255, 0.05)',
    },
    count: {
        position: 'absolute',
        right: '-0.35rem',
        bottom: '-0.35rem',
        minWidth: '1.7rem',
        height: '1.7rem',
        padding: '0 0.35rem',
        borderRadius: '0.85rem',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        fontWeight: 700,
        fontSize: '0.95rem',
        color: '#1b1204',
        background: `linear-gradient(180deg, ${homeColors.sun} 0%, ${homeColors.sunDeep} 100%)`,
        boxShadow: '0 2px 6px rgba(0, 0, 0, 0.6)',
    },
    zoomImage: {
        display: 'block',
        width: '17rem',
        aspectRatio: '0.718',
        borderRadius: '12px',
        marginLeft: '0.6rem',
        boxShadow: '0 10px 30px rgba(0, 0, 0, 0.7)',
    },
};

export default DeckScreen;
