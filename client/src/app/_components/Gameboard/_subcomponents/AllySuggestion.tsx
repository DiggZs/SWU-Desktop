import React from 'react';
import { Box, ButtonBase, Typography } from '@mui/material';
import { keyframes } from '@mui/system';
import { useGame } from '@/app/_contexts/Game.context';
import { allySeatColor } from './teamSeats';

const urgentGlow = keyframes`
    0%, 100% { box-shadow: 0 0 6px ${allySeatColor}66; }
    50% { box-shadow: 0 0 18px ${allySeatColor}; }
`;

// ----------------Styles----------------//
const styles = {
    bubble: (urgent: boolean) => ({
        position: 'absolute',
        right: '0.6rem',
        bottom: 'calc(100% + 0.45rem)',
        width: 'max-content',
        maxWidth: '19rem',
        zIndex: 5,
        padding: '0.5rem 0.7rem',
        borderRadius: '0.7rem 0.7rem 0.15rem 0.7rem',
        border: `1px solid ${allySeatColor}`,
        background: 'rgba(8, 20, 28, 0.94)',
        boxShadow: `0 0 6px ${allySeatColor}66`,
        animation: urgent ? `${urgentGlow} 1.6s ease-in-out infinite` : 'none',
        display: 'flex',
        flexDirection: 'column',
        gap: '0.35rem',
    }),
    name: {
        margin: 0,
        color: allySeatColor,
        fontWeight: 700,
        fontSize: '0.72rem',
        letterSpacing: '0.04em',
        textTransform: 'uppercase',
        lineHeight: 1.2,
    },
    text: {
        margin: 0,
        color: 'white',
        fontSize: '0.86rem',
        lineHeight: 1.3,
    },
    button: {
        alignSelf: 'flex-end',
        padding: '0.2rem 0.7rem',
        borderRadius: '999px',
        border: `1px solid ${allySeatColor}`,
        color: allySeatColor,
        fontSize: '0.78rem',
        fontWeight: 700,
        fontFamily: 'inherit',
        '&:hover': { background: `${allySeatColor}22` },
    },
};

/**
 * Doubles with an AI teammate: while you hold your team's action, the teammate says what it would do with it, and you
 * can leave the action to it from here. Drawn as a speech bubble above the teammate's tray; nothing when it has no
 * suggestion.
 */
const AllySuggestion: React.FC = () => {
    const { gameState, connectedPlayer, sendGameMessage } = useGame();
    const suggestion = gameState?.allySuggestion;
    if (!suggestion?.text) {
        return null;
    }

    // leaving the action to the teammate is the action window's own button, when it is on offer
    const buttons: { command: string; arg: string; uuid: string; disabled?: boolean }[] = gameState?.players?.[connectedPlayer]?.promptState?.buttons ?? [];
    const handOver = buttons.find((button) => button.arg === 'teammateActs' && !button.disabled);

    return (
        <Box sx={styles.bubble(!!suggestion.urgent)} data-testid="ally-suggestion" role="status">
            <Typography sx={styles.name}>{suggestion.name}</Typography>
            <Typography sx={styles.text}>
                {suggestion.urgent ? `Let me take this one: I would ${suggestion.text}.` : `I could ${suggestion.text}.`}
            </Typography>
            {handOver && (
                <ButtonBase sx={styles.button} onClick={() => sendGameMessage([handOver.command, handOver.arg, handOver.uuid])}>
                    Let ally act
                </ButtonBase>
            )}
        </Box>
    );
};

export default AllySuggestion;
