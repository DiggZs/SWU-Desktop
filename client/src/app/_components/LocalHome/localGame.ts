import { AiDifficulty, CardPool, GamesToWinMode, SwuGameFormat, SwuGameMode } from '@/app/_constants/constants';
import { DeckFetchError, fetchDeckData } from '@/app/_utils/fetchDeckData';
import { getDeckFetchErrorContent } from '@/app/_utils/deckFetchErrorContent';
import { parseInputAsDeckData } from '@/app/_utils/checkJson';
import { getUserPayload } from '@/app/_utils/ServerAndLocalStorageUtils';
import { IUser } from '@/app/_contexts/UserTypes';
import { IErrorFooterLink } from '@/app/_hooks/useDeckErrors';
import { rememberDeckRules } from '@/app/_hooks/useDeckRules';
import { IDeckValidationFailures } from '@/app/_validators/DeckValidation/DeckValidationTypes';
import { autoStartKey } from './localHomeTheme';

/**
 * SWU Desktop's two-step way into a game: the Play screen (home) sets up the table (format, seats, AI difficulty),
 * the deck screen (/play) chooses and shows every seat's deck and starts the game. The setup goes from one to the
 * other in session storage, so it survives a reload and "Change game" on the deck screen comes back to the same choices.
 */
/** Where a seat's deck comes from. The player's own seat uses every source but Mirror. */
export enum SeatDeckSource {

    /** An AI seat playing a copy of the player's deck as they will play it (the AI's default). */
    Mirror = 'mirror',
    Saved = 'saved',
    Link = 'link',
    Sample = 'sample',
}

export interface ISeatDeckChoice {
    source: SeatDeckSource;

    /** The deck from "My decks" (Saved). */
    savedDeckID?: string;

    /** A deck link or pasted deck JSON (Link). */
    link?: string;

    /** Sample: which deal this is; Randomise counts it up for a new deck. */
    seed?: number;
}

export interface IAiSeat {
    difficulty: AiDifficulty;

    /** Chosen on the deck screen; missing means a copy of the player's deck. */
    deck?: ISeatDeckChoice;
}

export interface IGameSetup {
    format: SwuGameFormat;
    cardPool: CardPool;
    playerCount: number;
    doubles: boolean;
    controlAlly: boolean;

    /** The AI seats in play, in seat order. In Doubles the first one is the player's teammate. */
    seats: IAiSeat[];

    /** The player's own deck choice, once made on the deck screen. */
    yourDeck?: ISeatDeckChoice;
}

const gameSetupKey = 'swuDesktop.gameSetup';

export const saveGameSetup = (setup: IGameSetup) => {
    sessionStorage.setItem(gameSetupKey, JSON.stringify(setup));
};

export const loadGameSetup = (): IGameSetup | null => {
    try {
        const stored = sessionStorage.getItem(gameSetupKey);
        if (!stored) {
            return null;
        }
        const setup = JSON.parse(stored) as IGameSetup;
        return setup && setup.format && Array.isArray(setup.seats) ? setup : null;
    } catch {
        return null;
    }
};

/** What went wrong on the way into a game, worded for the error dialog. */
export class LocalGameError extends Error {
    constructor(
        public readonly summary: string,
        public readonly details: IDeckValidationFailures | string | undefined,
        public readonly title: string,
        public readonly modalType: 'error' | 'warning' = 'error',
        public readonly footerLink?: IErrorFooterLink,
    ) {
        super(summary);
    }
}

/** Shows a failed start in the deck error dialog of the screen it happened on. */
export const showLocalGameError = (
    error: unknown,
    setError: (summary: string | null, details?: IDeckValidationFailures | string, title?: string, modalType?: 'error' | 'warning', footerLink?: IErrorFooterLink) => void,
    setModalOpen: (open: boolean) => void,
) => {
    if (error instanceof LocalGameError) {
        setError(error.summary, error.details, error.title, error.modalType, error.footerLink);
    } else {
        setError('The game could not be started.', 'Something went wrong. If this keeps happening, close the app and open it again.', 'Game server', 'error');
    }
    setModalOpen(true);
};

/** The name of an AI seat, as both screens show it. */
export const aiSeatName = (setup: Pick<IGameSetup, 'doubles' | 'controlAlly' | 'seats'>, index: number): string => {
    if (setup.doubles) {
        return index === 0 ? (setup.controlAlly ? 'Your ally' : 'AI ally') : `AI ${index}`;
    }
    return setup.seats.length === 1 ? 'AI' : `AI ${index + 1}`;
};

const deckProblem = (error: unknown, who: string): LocalGameError => {
    if (error instanceof DeckFetchError) {
        const content = getDeckFetchErrorContent(error);
        return new LocalGameError(`${who}: ${content.summary ?? 'the deck could not be imported.'}`, content.details, content.title, content.modalType, content.footerLink);
    }
    return new LocalGameError(`${who}: the deck could not be imported.`, 'Check the link, or try a different deck.', 'Deck problem');
};

/** Turns a deck link (or pasted deck JSON) into the deck data the game server takes, naming `who` if it fails. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export const resolveDeckInputAsync = async (input: string, who: string): Promise<any> => {
    const parsed = parseInputAsDeckData(input.trim());
    if (parsed.type === 'json' && parsed.data) {
        return parsed.data;
    }
    try {
        if (parsed.type !== 'url') {
            throw new Error('Unsupported deck input');
        }
        const deckData = await fetchDeckData(input.trim(), false);
        if (!deckData) {
            throw new Error('No deck data');
        }
        rememberDeckRules(input, deckData);
        return deckData;
    } catch (error) {
        throw deckProblem(error, who);
    }
};

/** A deck built to be played (one leader's aspects, mostly units, plays from the first round) for the format. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export const fetchSampleDeckAsync = async (format: SwuGameFormat, cardPool: CardPool): Promise<any> => {
    try {
        const query = new URLSearchParams({ format, cardPool, playable: 'true' });
        const response = await fetch(`${process.env.NEXT_PUBLIC_ROOT_URL}/api/test-deck?${query.toString()}`);
        const result = await response.json();
        if (!response.ok) {
            throw new Error(result.message);
        }
        return result.deck;
    } catch {
        throw new LocalGameError('A sample deck could not be built for this format.', 'The game server did not return a sample deck. Choose one of your own decks instead.', 'Sample deck');
    }
};

/**
 * Creates the game on the local game server with the player's deck and the AI seats, and marks it to start by itself:
 * the lobby page readies the player up and starts it, so the next thing the player sees is the board.
 * `aiDecks` holds each AI seat's deck in seat order; a missing one means a copy of the player's deck.
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export const createLocalGameAsync = async (setup: IGameSetup, deck: any, aiDecks: unknown[], user: IUser | null, formatName: string) => {
    const aiOpponents = setup.seats.map((seat, index) => (aiDecks[index]
        ? { difficulty: seat.difficulty, deck: aiDecks[index] }
        : { difficulty: seat.difficulty }));

    let response: Response;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    let result: any;
    try {
        response = await fetch(`${process.env.NEXT_PUBLIC_ROOT_URL}/api/create-lobby`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                user: getUserPayload(user),
                deck,
                isPrivate: true,
                format: setup.format,
                lobbyName: '',
                cardPool: setup.cardPool,
                gamesToWinMode: GamesToWinMode.BestOfOne,
                playerCount: setup.playerCount,
                aiOpponents,
                gameMode: setup.doubles ? SwuGameMode.Doubles : SwuGameMode.Standard,
                controlAlly: setup.doubles && setup.controlAlly,
                // no lobby step: the deck is checked in full now, sideboard included (see GameServer create-lobby)
                startImmediately: true,
            }),
            credentials: 'include',
        });
        result = await response.json();
    } catch {
        throw new LocalGameError('The game could not be started.', 'The game server did not answer. If this keeps happening, close the app and open it again.', 'Game server');
    }

    if (!response.ok) {
        if (response.status === 403) {
            throw new LocalGameError('The last game is still closing.', 'Wait about 20 seconds and press Play again.', 'Not yet');
        }
        const errors = result?.errors && Object.keys(result.errors).length > 0 ? result.errors : (result?.message ?? 'The game server refused this game.');
        throw new LocalGameError(result?.message ?? `This deck cannot be played in ${formatName}.`, errors, 'Cannot start the game');
    }

    sessionStorage.setItem(autoStartKey, '1');
};
