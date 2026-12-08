/* eslint-disable @typescript-eslint/no-explicit-any */
import React from 'react';
import { Box, Typography } from '@mui/material';
import { IBoardProps } from '@/app/_components/Gameboard/GameboardTypes';
import { useGame } from '@/app/_contexts/Game.context';
import LeaderBaseCard from '@/app/_components/_sharedcomponents/Cards/LeaderBaseCard';
import GameCard from '@/app/_components/_sharedcomponents/Cards/GameCard';
import { CardStyle, ICardData, LeaderBaseCardStyle } from '@/app/_components/_sharedcomponents/Cards/CardTypes';
import OngoingEffectsPanel from '@/app/_components/Gameboard/_subcomponents/PlayerTray/OngoingEffectsPanel';
import RichText from '@/app/_components/_sharedcomponents/RichText/RichText';
import BoardLeaders from '@/app/_components/Gameboard/_subcomponents/BoardLeaders';
import InitiativePlayerChoiceIndicator from '@/app/_components/Gameboard/_subcomponents/InitiativePlayerChoiceIndicator';
import { getInitiativePlayerChoice } from '@/app/_components/Gameboard/_subcomponents/InitiativePlayerChoice';
import { getTableSeats } from '@/app/_components/Gameboard/_subcomponents/teamSeats';
import LastActionLine from '@/app/_components/Gameboard/_subcomponents/LastAction/LastActionLine';

type ArenaName = 'spaceArena' | 'groundArena';

const arenaNames: Record<ArenaName, string> = { spaceArena: 'Space', groundArena: 'Ground' };

/**
 * The units one player controls in an arena, each with the upgrades attached to it and the cards it has captured.
 * Upgrades and captured cards are looked up across every player, since an upgrade sits in its controller's pile.
 */
const useArenaUnits = () => {
    const { gameState } = useGame();
    const allPlayers: any[] = Object.values(gameState.players);

    const childrenByParent = (cards: ICardData[]): Record<string, ICardData[]> => {
        const mapping: Record<string, ICardData[]> = {};
        for (const card of cards) {
            if (card.parentCardId) {
                (mapping[card.parentCardId] ??= []).push(card);
            }
        }
        return mapping;
    };

    const capturedByParent = childrenByParent(allPlayers.flatMap((player) => player.cardPiles['capturedZone'] ?? []));

    const unitsOf = (playerId: string, arena: ArenaName): ICardData[] => {
        const upgradesByParent = childrenByParent(allPlayers.flatMap((player) => player.cardPiles[arena] ?? []));
        const cards: ICardData[] = gameState.players[playerId].cardPiles[arena] ?? [];
        return cards
            .filter((card) => !card.parentCardId)
            .map((card) => ({
                ...card,
                subcards: card.uuid ? upgradesByParent[card.uuid] ?? [] : [],
                capturedCards: card.uuid ? capturedByParent[card.uuid] ?? [] : [],
            }));
    };

    const baseOf = (playerId: string): ICardData => {
        const base: ICardData = gameState.players[playerId].base;
        if (base?.uuid) {
            base.capturedCards = capturedByParent[base.uuid] ?? [];
        }
        return base;
    };

    return { unitsOf, baseOf };
};

interface ICounterChipProps {
    label: string;
    color: string;
    filled: boolean;
}

const CounterChip: React.FC<ICounterChipProps> = ({ label, color, filled }) => (
    <Box
        sx={{
            borderRadius: '20px',
            border: `2px solid ${color}`,
            backgroundColor: filled ? color : 'rgba(0, 0, 0, 0.55)',
            px: '0.6rem',
            lineHeight: 1.5,
            whiteSpace: 'nowrap',
        }}
        data-testid={`claim-counter-${label.toLowerCase()}`}
    >
        <Typography sx={{ fontSize: '0.8rem', fontWeight: 600, color: filled ? 'black' : color, userSelect: 'none' }}>
            {label}
        </Typography>
    </Box>
);

interface IPlayerAreaProps {
    playerId: string;
    color: string;

    /** Whether this side is on the near edge of the table: the connected player's own, or in Doubles their teammate's. */
    isSelf: boolean;

    /** Doubles: this is the connected player's teammate, sitting beside them. */
    isAlly?: boolean;

    /** Doubles: all four players get the same share of the table and the same card sizes. */
    uniform?: boolean;

    /** A short label beside the player's name, such as ALLY. */
    tag?: string;

    /**
     * Doubles: this seat is on the right half of the table, so its arenas swap places. As on the four-seat mat, every
     * player's ground arena is towards the middle of the table and their space arena at its outer end.
     */
    groundOnLeft?: boolean;
}

/**
 * One player's side of the table: space arena, base and leaders, ground arena (the two arenas the other way round
 * with `groundOnLeft`).
 */
const PlayerArea: React.FC<IPlayerAreaProps> = ({ playerId, color, isSelf, isAlly = false, uniform = false, tag, groundOnLeft = false }) => {
    const { gameState, isSpectator } = useGame();
    const { unitsOf, baseOf } = useArenaUnits();
    const player = gameState.players[playerId];
    const leaders: ICardData[] = player.leaders ?? [];
    const base = baseOf(playerId);
    const isActive = player.isActionPhaseActivePlayer === true;
    const isEliminated = player.eliminated === true;
    const isCounterFormat = player.hasClaimedPlan !== undefined;

    const isOwn = isSelf && !isAlly;
    const leftArena: ArenaName = groundOnLeft ? 'groundArena' : 'spaceArena';
    const rightArena: ArenaName = groundOnLeft ? 'spaceArena' : 'groundArena';
    let unitSize = isOwn ? 'clamp(3.4rem, 5.2vw, 6.5rem)' : 'clamp(2.6rem, 4.2vw, 5rem)';
    let middleWidth = isOwn ? 'clamp(7rem, 17vh, 12rem)' : 'clamp(4.5rem, 10vh, 7.5rem)';
    if (uniform) {
        unitSize = 'clamp(2.9rem, 4.4vw, 5.4rem)';
        middleWidth = 'clamp(5.5rem, 12.5vh, 9rem)';
    }

    const styles = {
        area: {
            position: 'relative',
            flex: 1,
            minWidth: 0,
            height: '100%',
            display: 'flex',
            flexDirection: 'column',
            borderRadius: '10px',
            border: `2px solid ${isActive ? color : 'rgba(255, 255, 255, 0.12)'}`,
            boxShadow: isActive ? `0 0 14px 1px ${color}` : 'none',
            transition: 'box-shadow .4s, border-color .4s',
            backgroundColor: 'rgba(0, 0, 0, 0.22)',
            opacity: isEliminated ? 0.35 : 1,
            overflow: 'hidden',
        },
        header: {
            flex: '0 0 auto',
            display: 'flex',
            alignItems: 'center',
            gap: '0.4rem',
            px: '0.5rem',
            py: '2px',
            order: isSelf ? 2 : 0,
            backgroundColor: 'rgba(0, 0, 0, 0.45)',
            minHeight: '1.6rem',
        },
        name: {
            color,
            fontWeight: 700,
            fontSize: '0.9rem',
            overflow: 'hidden',
            textOverflow: 'ellipsis',
            whiteSpace: 'nowrap',
            flex: '0 1 auto',
        },
        lastActionRow: {
            flex: '0 0 auto',
            order: isSelf ? 2 : 0,
            display: 'flex',
            alignItems: 'center',
            minWidth: 0,
            minHeight: '1.5rem',
            px: '0.4rem',
            py: '2px',
            backgroundColor: 'rgba(0, 0, 0, 0.3)',
        },
        body: {
            flex: 1,
            minHeight: 0,
            display: 'flex',
            flexDirection: 'row',
            order: 1,
        },
        arena: (arena: ArenaName) => ({
            flex: 1,
            minWidth: 0,
            height: '100%',
            display: 'grid',
            gridTemplateColumns: `repeat(auto-fill, ${unitSize})`,
            gridAutoRows: 'max-content',
            gap: 'clamp(3px, .5vw, 10px)',
            // both arenas fill from the base and leaders outwards: the one on their left from right to left
            direction: arena === rightArena ? 'ltr' : 'rtl',
            // units sit towards the middle of the table; `safe` keeps a full arena scrollable from its first row
            alignContent: isSelf ? 'start' : 'safe end',
            justifyContent: 'start',
            padding: isSelf ? '1.2rem 0.5rem 0.6rem' : '0.6rem 0.4rem 1.2rem',
            overflowY: 'auto',
            overflowX: 'hidden',
            scrollbarWidth: 'thin',
        }),
        unit: {
            direction: 'ltr',
        },
        middle: {
            flex: `0 0 ${middleWidth}`,
            width: middleWidth,
            display: 'flex',
            flexDirection: isSelf ? 'column' : 'column-reverse',
            alignItems: 'center',
            justifyContent: 'center',
            gap: 'clamp(2px, 0.8vh, 8px)',
            padding: '0.3rem 0.2rem',
        },
        baseWrapper: {
            width: '100%',
            display: 'flex',
            justifyContent: 'center',
        },
        arenaLabel: {
            position: 'absolute',
            [isSelf ? 'top' : 'bottom']: '2px',
            fontSize: '0.6rem',
            letterSpacing: '0.08em',
            textTransform: 'uppercase',
            color: 'rgba(255, 255, 255, 0.35)',
            pointerEvents: 'none',
            userSelect: 'none',
        },
        eliminated: {
            position: 'absolute',
            inset: 0,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            pointerEvents: 'none',
            zIndex: 3,
        },
    };

    const renderArena = (arena: ArenaName) => (
        <Box sx={styles.arena(arena)} data-testid={`arena-${arena}`}>
            {unitsOf(playerId, arena).map((card) => (
                <Box key={card.uuid} sx={styles.unit}>
                    <GameCard card={card} subcards={card.subcards} capturedCards={card.capturedCards} cardStyle={CardStyle.InPlay} />
                </Box>
            ))}
        </Box>
    );

    return (
        <Box sx={styles.area} data-testid={`player-area-${isAlly ? 'ally' : isSelf ? 'self' : 'opponent'}`}>
            <Box sx={styles.header}>
                <Typography sx={styles.name}>
                    {isSpectator ? `Player ${Object.keys(gameState.players).indexOf(playerId) + 1}` : player.user?.username}
                </Typography>
                {tag && <Typography sx={{ fontSize: '0.7rem', fontWeight: 700, letterSpacing: '0.08em', color }}>{tag}</Typography>}
                {isEliminated && <Typography sx={{ fontSize: '0.75rem', color: '#bbb' }}>eliminated</Typography>}
                <OngoingEffectsPanel trayPlayer={playerId} inline color={color.startsWith('#') ? color : undefined} />
                <Box sx={{ flex: 1 }} />
                {player.hasInitiative && <CounterChip label="Initiative" color={color} filled={!!gameState.initiativeClaimed} />}
                {isCounterFormat && player.hasClaimedPlan && <CounterChip label="Plan" color={color} filled />}
                {isCounterFormat && player.hasClaimedBlast && <CounterChip label="Blast" color={color} filled />}
            </Box>
            {!isOwn && !isEliminated && (
                // what this player did on their last turn, or that they are thinking now: in a row of its own, so that
                // the turns of several AI players in a row can each be read in full
                <Box sx={styles.lastActionRow}>
                    <LastActionLine playerId={playerId} />
                </Box>
            )}
            <Box sx={styles.body}>
                <Typography sx={{ ...styles.arenaLabel, left: '8px' }} data-testid="arena-label-left">{arenaNames[leftArena]}</Typography>
                <Typography sx={{ ...styles.arenaLabel, right: '8px' }} data-testid="arena-label-right">{arenaNames[rightArena]}</Typography>
                {renderArena(leftArena)}
                <Box sx={styles.middle}>
                    <Box sx={styles.baseWrapper}>
                        <LeaderBaseCard
                            cardStyle={LeaderBaseCardStyle.Base}
                            card={base}
                            capturedCards={base?.capturedCards || []}
                            upgrades={base?.upgrades || []}
                        />
                    </Box>
                    <BoardLeaders leaders={leaders} title="" isCompact={true} />
                </Box>
                {renderArena(rightArena)}
            </Box>
            {isEliminated && (
                <Box sx={styles.eliminated}>
                    <Typography sx={{ fontSize: '1.6rem', fontWeight: 800, color: 'white', textShadow: '0 0 8px black', letterSpacing: '0.2em' }}>
                        ELIMINATED
                    </Typography>
                </Box>
            )}
        </Box>
    );
};

/**
 * The board of a game with more than two players (Twin Suns, Doubles): every opponent's side of the table along the
 * top, in turn order from left to right, and the connected player's own side along the bottom, with the prompt and any
 * unclaimed counters between them. In Doubles the connected player's teammate sits beside them on the bottom, and the
 * four sides are laid out as on the four-seat mat: ground arenas towards the middle of the table, space arenas at its
 * two ends.
 */
const MultiplayerBoard: React.FC<IBoardProps> = () => {
    const { gameState, connectedPlayer, getOpponents } = useGame();
    const { teammate, opponents, colors, selfColor, firstSeat } = getTableSeats(gameState, connectedPlayer, getOpponents(connectedPlayer));

    // playing both seats of a Doubles team: the seats stay where they are, and the one being played is marked
    const playsBothSeats = !!firstSeat;
    const shownSeatIsSecond = playsBothSeats && firstSeat === teammate;
    const self = gameState.players[connectedPlayer];
    const allPlayers: any[] = Object.values(gameState.players);

    const promptTitle = self.promptState.promptTitle;
    const menuTitle = self.promptState.menuTitle;
    const initiativePlayerChoice = getInitiativePlayerChoice(self.promptState, Object.keys(gameState?.players ?? {}).length > 2);
    const hasPromptStatus = !!menuTitle && !!initiativePlayerChoice;
    const waitingTitle = hasPromptStatus ? initiativePlayerChoice.waitingTitle : undefined;
    const promptText = waitingTitle ?? menuTitle;
    const isOwnPrompt = !!promptTitle && !waitingTitle;

    const isCounterFormat = self.hasClaimedPlan !== undefined;
    const planUnclaimed = isCounterFormat && !allPlayers.some((player) => player.hasClaimedPlan);
    const blastUnclaimed = isCounterFormat && !allPlayers.some((player) => player.hasClaimedBlast);
    const unclaimedColor = 'rgba(255, 255, 255, 0.7)';

    const styles = {
        wrapper: {
            height: '100%',
            margin: '0 1rem',
            display: 'flex',
            flexDirection: 'column',
            gap: '4px',
        },
        opponentsRow: {
            // Doubles: the table is split evenly between the four players
            flex: teammate ? '1 1 0' : '0 0 43%',
            minHeight: 0,
            display: 'flex',
            flexDirection: 'row',
            gap: '6px',
        },
        centerStrip: {
            flex: '0 0 auto',
            minHeight: '2.2rem',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            gap: '0.75rem',
            pointerEvents: 'none',
        },
        prompt: {
            textAlign: 'center',
            fontSize: '1.15em',
            textShadow: '1px 1px 6px black',
            padding: '0.25rem 1.5rem',
            borderRadius: '20px',
            background: !menuTitle ? 'transparent' : isOwnPrompt
                ? 'radial-gradient(ellipse 90% 85% at center 55%, rgba(0, 123, 255, 1) 0%, rgba(0, 123, 255, 0.6) 60%, transparent 100%)'
                : 'radial-gradient(ellipse 90% 85% at center 55%, rgba(220, 53, 69, 0.8) 0%, rgba(220, 53, 69, 0.4) 60%, transparent 100%)',
            display: 'flex',
            flexDirection: 'column',
            alignItems: 'center',
            lineHeight: 1.2,
        },
        ownRow: {
            flex: 1,
            minHeight: 0,
            display: 'flex',
            flexDirection: shownSeatIsSecond ? 'row-reverse' : 'row',
            gap: '6px',
        },
    };

    return (
        <Box sx={styles.wrapper} data-testid="gameboard-multiplayer-wrapper">
            <Box sx={styles.opponentsRow}>
                {opponents.map((opponentId, index) => (
                    <PlayerArea
                        key={opponentId}
                        playerId={opponentId}
                        color={colors[opponentId]}
                        isSelf={false}
                        uniform={!!teammate}
                        groundOnLeft={!!teammate && index > 0}
                    />
                ))}
            </Box>
            <Box sx={styles.centerStrip}>
                {planUnclaimed && <CounterChip label="Plan" color={unclaimedColor} filled={false} />}
                <Box sx={styles.prompt}>
                    {menuTitle && <RichText text={promptText} />}
                    {hasPromptStatus && <InitiativePlayerChoiceIndicator choice={initiativePlayerChoice} />}
                </Box>
                {blastUnclaimed && <CounterChip label="Blast" color={unclaimedColor} filled={false} />}
            </Box>
            <Box sx={styles.ownRow}>
                <PlayerArea
                    playerId={connectedPlayer}
                    color={selfColor}
                    isSelf={true}
                    uniform={!!teammate}
                    tag={playsBothSeats ? 'PLAYING' : undefined}
                    groundOnLeft={shownSeatIsSecond}
                />
                {teammate && (
                    <PlayerArea
                        playerId={teammate}
                        color={colors[teammate]}
                        isSelf={true}
                        isAlly={true}
                        uniform={true}
                        tag={playsBothSeats ? undefined : 'ALLY'}
                        groundOnLeft={!shownSeatIsSecond}
                    />
                )}
            </Box>
        </Box>
    );
};

export default MultiplayerBoard;
