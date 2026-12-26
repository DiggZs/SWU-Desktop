import { useMemo } from 'react';
import type { Theme } from '@mui/material';
import type { SystemStyleObject } from '@mui/system';
import { keyframes } from '@mui/system';
import { useGame } from '@/app/_contexts/Game.context';
import { ChatObjectType, IChatMessageContent, IChatObject } from '@/app/_components/_sharedcomponents/Chat/ChatTypes';
import { getTableSeats, opponentSeatColors, ownSeatColor } from '@/app/_components/Gameboard/_subcomponents/teamSeats';

/** One player's most recent action, as the server sends it: a stretch of the game log, `start` up to `end`. */
export interface IActionLogEntry {
    playerId: string;
    round: number;
    start: number;
    end: number;
}

interface IActionLogState {
    actions?: IActionLogEntry[];
    currentPlayerId?: string;
}

/** The lines of the game log an action wrote, without anything a player typed into the chat meanwhile. */
export const actionLines = (messages: ({ message: IChatMessageContent } | undefined)[], entry: IActionLogEntry): IChatMessageContent[] =>
    messages.slice(entry.start, entry.end)
        .map((messageEntry) => messageEntry?.message)
        .filter((message): message is IChatMessageContent => {
            if (!message) {
                return false;
            }
            const first = Array.isArray(message) ? message[0] : null;
            return !(first && typeof first === 'object' && 'type' in first && first.type === 'playerChat');
        });

/**
 * The seat colour of each player: the colours of the multiplayer table, or the connected player's and the first
 * opponent's at a table of two. Never red for an opponent: see {@link opponentSeatColors}.
 */
export const usePlayerColor = (): ((playerId: string) => string) => {
    const { gameState, connectedPlayer, getOpponents } = useGame();
    const others = gameState?.players && connectedPlayer ? getOpponents(connectedPlayer) : [];
    const seats = others.length > 1 ? getTableSeats(gameState, connectedPlayer, others) : null;
    return (playerId: string) => {
        if (seats) {
            return playerId === connectedPlayer ? seats.selfColor : (seats.colors[playerId] ?? opponentSeatColors[0]);
        }
        return playerId === connectedPlayer ? ownSeatColor : opponentSeatColors[0];
    };
};

/** The action log of the game: each player's last action, whose action is under way, and the latest of them all. */
export const useActionLog = () => {
    const { gameState, connectedPlayer } = useGame();
    const log: IActionLogState | undefined = gameState?.actionLog;
    return useMemo(() => {
        const actions = log?.actions ?? [];
        const byPlayer = new Map(actions.map((entry) => [entry.playerId, entry]));
        const latest = actions.reduce<IActionLogEntry | null>((found, entry) => (!found || entry.start > found.start ? entry : found), null);
        return {
            byPlayer,
            currentPlayerId: log?.currentPlayerId,

            /** The action finished last, if someone other than the connected player took it: the one to point out. */
            latestOther: latest && latest.playerId !== connectedPlayer ? latest : null,
        };
    }, [log, connectedPlayer]);
};

const glow = (color: string) => keyframes`
  0%   { box-shadow: 0 0 0 2px ${color}, 0 0 6px ${color}; }
  50%  { box-shadow: 0 0 0 3px ${color}, 0 0 20px ${color}; }
  100% { box-shadow: 0 0 0 2px ${color}, 0 0 6px ${color}; }
`;

const EMPTY_SX: SystemStyleObject<Theme> = {};

/**
 * The cards named in the last action another player took (an AI, at this table) glow in that player's colour: they
 * pulse a few times when the action ends and keep a steady outline until the next action ends, so that whatever that
 * player played, attacked with or targeted stands out on the board.
 */
export const useLastActionCards = (): { uuids: ReadonlySet<string>; color: string; key: number } | null => {
    const { gameMessages } = useGame();
    const { latestOther } = useActionLog();
    const colorOf = usePlayerColor();
    const color = latestOther ? colorOf(latestOther.playerId) : '';

    return useMemo(() => {
        if (!latestOther) {
            return null;
        }
        const uuids = new Set<string>();
        for (const line of actionLines(gameMessages, latestOther)) {
            const parts = 'alert' in line ? line.alert.message : line;
            for (const part of parts as (IChatObject | string | number)[]) {
                if (part && typeof part === 'object' && part.type === ChatObjectType.Card && part.uuid) {
                    uuids.add(part.uuid);
                }
            }
        }
        return uuids.size > 0 ? { uuids, color, key: latestOther.start } : null;
    }, [gameMessages, latestOther, color]);
};

/** The glow of {@link useLastActionCards} for one card, or nothing. */
export const useLastActionCardSx = (cardUuid?: string): SystemStyleObject<Theme> => {
    const cards = useLastActionCards();
    if (!cardUuid || !cards?.uuids.has(cardUuid)) {
        return EMPTY_SX;
    }
    return {
        animation: `${glow(cards.color)} 1.1s ease-in-out 3`,
        boxShadow: `0 0 0 2px ${cards.color}, 0 0 6px ${cards.color}`,
        borderRadius: '6px',
    };
};
