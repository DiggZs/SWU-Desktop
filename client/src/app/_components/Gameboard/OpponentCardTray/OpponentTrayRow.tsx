import React from 'react';
import { Box, Typography } from '@mui/material';
import DeckDiscard from '../_subcomponents/PlayerTray/DeckDiscard';
import { useGame } from '@/app/_contexts/Game.context';
import { usePopup } from '@/app/_contexts/Popup.context';
import { PopupSource } from '@/app/_components/_sharedcomponents/Popup/Popup.types';
import { localAssetURL, s3ImageURL } from '@/app/_utils/s3Utils';
import { getTableSeats } from '@/app/_components/Gameboard/_subcomponents/teamSeats';

interface IOpponentTrayRowProps {

    /** Every other player's id, in turn order starting after the connected player. */
    opponents: string[];

    /**
     * Which of them to draw a tray for. In Doubles the opponents' trays go along the top of the table and the
     * teammate's at the bottom, beside the connected player's own.
     */
    only?: 'enemies' | 'ally';

    /** Draws each tray on two lines (name, then piles and counts), for a narrow space. */
    stacked?: boolean;
}

/**
 * Compact trays for the other players of a game with more than two players (Twin Suns, Doubles): each with the
 * player's deck and discard, resources, credits and hand size. A teammate's tray comes last, and their hand can be
 * opened, since teammates may look at each other's hands.
 */
const OpponentTrayRow: React.FC<IOpponentTrayRowProps> = ({ opponents: others, only, stacked = false }) => {
    const { gameState, isSpectator, connectedPlayer } = useGame();
    const { togglePopup, popups } = usePopup();
    const { teammate, opponents: enemies, colors } = getTableSeats(gameState, connectedPlayer, others);

    // same order as the areas on the multiplayer board: the opponents, then the teammate
    let opponents = teammate ? [...enemies, teammate] : enemies;
    if (only === 'enemies') {
        opponents = enemies;
    } else if (only === 'ally') {
        opponents = teammate ? [teammate] : [];
    }

    const openPile = (playerId: string, pile: 'resources' | 'credits' | 'hand', label: string) => {
        const uuid = `${playerId}-${pile}`;
        const existingPopup = popups.find((popup) => popup.uuid === uuid);
        if (existingPopup && existingPopup.source === PopupSource.PromptState) {
            return;
        }
        togglePopup('pile', {
            uuid,
            title: label,
            cards: gameState?.players[playerId]?.cardPiles[pile] ?? [],
            source: PopupSource.User,
            buttons: null,
            largeCards: pile === 'hand',
        });
    };

    // ----------------Styles----------------//
    const styles = {
        row: {
            height: '100%',
            display: 'grid',
            gridTemplateColumns: `repeat(${Math.max(1, opponents.length)}, minmax(0, 1fr))`,
            gap: '0.5rem',
            padding: '0.3rem 0.6rem',
            boxSizing: 'border-box',
            position: 'relative',
            zIndex: 2,
        },
        tray: {
            minWidth: 0,
            height: '100%',
            display: 'flex',
            alignItems: 'center',
            flexWrap: stacked ? 'wrap' : 'nowrap',
            alignContent: 'center',
            gap: stacked ? '0.35rem 0.5rem' : '0.6rem',
            padding: '0.25rem 0.6rem',
            boxSizing: 'border-box',
            borderRadius: '8px',
            backgroundColor: 'rgba(0, 0, 0, 0.45)',
        },
        piles: {
            flex: stacked ? '0 0 34%' : '0 0 22%',
            height: stacked ? '55%' : '100%',
            display: 'flex',
            alignItems: 'center',
            minWidth: 0,
        },
        name: {
            fontFamily: 'var(--font-barlow), sans-serif',
            fontWeight: 800,
            fontSize: '0.95rem',
            whiteSpace: 'nowrap',
            overflow: 'hidden',
            textOverflow: 'ellipsis',
            minWidth: 0,
            flex: stacked ? '1 1 100%' : '1 1 auto',
            order: stacked ? -1 : 0,
        },
        stat: {
            flex: '0 0 auto',
            display: 'flex',
            alignItems: 'center',
            gap: '0.3rem',
            padding: '0.15rem 0.5rem',
            borderRadius: '6px',
            backgroundColor: 'rgba(255, 255, 255, 0.08)',
            fontFamily: 'var(--font-barlow), sans-serif',
            fontWeight: 700,
            fontSize: '0.9rem',
            color: 'white',
            whiteSpace: 'nowrap',
        },
        clickableStat: {
            cursor: 'pointer',
            '&:hover': { backgroundColor: 'rgba(255, 255, 255, 0.18)' },
        },
        statLabel: {
            fontSize: '0.7rem',
            fontWeight: 600,
            color: '#b8c4d0',
            textTransform: 'uppercase',
            letterSpacing: '0.04em',
        },
        handCard: {
            height: '1.4rem',
            aspectRatio: '1 / 1.4',
            borderRadius: '2px',
            backgroundSize: 'cover',
            backgroundPosition: 'center',
        },
    };

    return (
        <Box sx={styles.row}>
            {opponents.map((playerId) => {
                const player = gameState?.players[playerId];
                if (!player) {
                    return <Box key={playerId} sx={styles.tray} />;
                }

                const color = colors[playerId];
                const isAlly = playerId === teammate && !isSpectator;
                const cardback = localAssetURL(isSpectator ? undefined : player.user?.cosmetics?.cardback?.path);
                const playerName = isSpectator ? `Player ${Object.keys(gameState.players).indexOf(playerId) + 1}` : (player.user?.username ?? 'Opponent');
                const handCount = (player.cardPiles?.hand ?? []).length;
                const resources = player.cardPiles?.resources ?? [];
                const credits = player.cardPiles?.credits ?? [];
                const selectableResource = resources.some((item: { selectable: boolean }) => item.selectable === true);
                const selectableCredit = credits.some((item: { selectable: boolean }) => item.selectable === true);

                return (
                    <Box
                        key={playerId}
                        sx={{
                            ...styles.tray,
                            borderTop: `3px solid ${color}`,
                            opacity: player.eliminated ? 0.45 : 1,
                        }}
                    >
                        <Box sx={styles.piles}>
                            <DeckDiscard trayPlayer={playerId} cardback={cardback} />
                        </Box>
                        <Typography sx={{ ...styles.name, color }}>{isAlly ? `${playerName} · ally` : playerName}</Typography>
                        <Box
                            sx={{ ...styles.stat, ...(isAlly && styles.clickableStat) }}
                            title={isAlly ? 'Cards in hand: click to look at your ally\'s hand' : 'Cards in hand'}
                            onClick={isAlly ? () => openPile(playerId, 'hand', `${playerName}'s Hand`) : undefined}
                        >
                            <Box sx={{ ...styles.handCard, backgroundImage: `url(${cardback ?? s3ImageURL('game/swu-cardback.webp')})` }} />
                            {isAlly && <Typography component="span" sx={styles.statLabel}>Hand</Typography>}
                            {handCount}
                        </Box>
                        <Box
                            sx={{
                                ...styles.stat,
                                ...styles.clickableStat,
                                ...(selectableResource && { outline: '2px solid var(--selection-red)' }),
                            }}
                            title="Ready resources / total resources"
                            onClick={() => openPile(playerId, 'resources', `${playerName}'s Resources`)}
                        >
                            <Typography component="span" sx={styles.statLabel}>Res</Typography>
                            {player.availableResources}/{resources.length}
                        </Box>
                        {(credits.length > 0 || selectableCredit) && (
                            <Box
                                sx={{
                                    ...styles.stat,
                                    ...styles.clickableStat,
                                    ...(selectableCredit && { outline: '2px solid var(--selection-red)' }),
                                }}
                                title="Credit tokens"
                                onClick={() => openPile(playerId, 'credits', `${playerName}'s Credits`)}
                            >
                                <Typography component="span" sx={styles.statLabel}>Cr</Typography>
                                {credits.length}
                            </Box>
                        )}
                    </Box>
                );
            })}
        </Box>
    );
};

export default OpponentTrayRow;
