import React, { useState } from 'react';
import { Box, Popover, Typography } from '@mui/material';
import { keyframes } from '@mui/system';
import { useGame } from '@/app/_contexts/Game.context';
import RichText from '@/app/_components/_sharedcomponents/RichText/RichText';
import ChatCard from '@/app/_components/_sharedcomponents/Chat/ChatCard';
import { ChatObjectType, IChatMessageContent, IChatObject } from '@/app/_components/_sharedcomponents/Chat/ChatTypes';
import { actionLines, useActionLog, usePlayerColor } from './useActionLog';

interface ILastActionLineProps {
    playerId: string;

    /** Bigger type, for a line that has a row of its own rather than sitting in a player's name bar. */
    large?: boolean;
}

const flash = (color: string) => keyframes`
  0%   { background-color: color-mix(in srgb, ${color} 70%, transparent); }
  100% { background-color: color-mix(in srgb, ${color} 18%, transparent); }
`;

const thinkingDots = keyframes`
  0%, 100% { opacity: 0.35; }
  50%      { opacity: 1; }
`;

/**
 * What a player did on their last action, in one line beside their name: the first line it wrote in the game log, with
 * the rest of it on hover. It flashes in the player's colour when a new action of theirs ends, and while their action
 * is under way it says they are thinking, so the turns of several AI players in a row can each be followed.
 */
const LastActionLine: React.FC<ILastActionLineProps> = ({ playerId, large = false }) => {
    const { gameMessages, connectedPlayer } = useGame();
    const { byPlayer, currentPlayerId } = useActionLog();
    const colorOf = usePlayerColor();
    const [anchor, setAnchor] = useState<HTMLElement | null>(null);

    const color = colorOf(playerId);
    const entry = byPlayer.get(playerId);
    const lines = entry ? actionLines(gameMessages, entry) : [];
    const isActing = currentPlayerId === playerId;

    const renderPart = (part: IChatObject | string | number, index: number, skipActor: boolean) => {
        if (part == null) {
            return null;
        }
        if (typeof part === 'object') {
            if (part.type === ChatObjectType.Card) {
                return (
                    <ChatCard key={index} chatObject={part} isPlayerCard={part.controllerId === connectedPlayer}>
                        <span style={{ color: colorOf(part.controllerId ?? ''), textDecoration: 'underline', textDecorationStyle: 'dotted' }}>{part.name}</span>
                    </ChatCard>
                );
            }
            // the line already sits in the player's own area: their name at its start is left out
            if (skipActor && index === 0 && part.id === playerId) {
                return null;
            }
            return <span key={index} style={{ color: colorOf(part.id) }}>{part.name}</span>;
        }
        const text = part.toString();
        return <RichText key={index} text={skipActor && index === 1 ? text.replace(/^\s+/, '') : text} />;
    };

    const renderLine = (line: IChatMessageContent, skipActor: boolean) => {
        const parts = 'alert' in line ? line.alert.message : (line as (IChatObject | string | number)[]);
        return parts.map((part, index) => renderPart(part, index, skipActor));
    };

    const styles = {
        line: {
            display: 'flex',
            alignItems: 'center',
            gap: '0.35rem',
            minWidth: 0,
            maxWidth: '100%',
            px: '0.5rem',
            py: large ? '0.15rem' : '1px',
            borderRadius: '12px',
            border: `1px solid color-mix(in srgb, ${color} 55%, transparent)`,
            backgroundColor: `color-mix(in srgb, ${color} 18%, transparent)`,
            animation: entry && !isActing ? `${flash(color)} 2.5s ease-out 1` : 'none',
            cursor: lines.length > 0 ? 'default' : 'auto',
            pointerEvents: 'auto',
        },
        label: {
            flex: '0 0 auto',
            fontSize: large ? '0.75rem' : '0.65rem',
            fontWeight: 700,
            letterSpacing: '0.06em',
            textTransform: 'uppercase',
            color,
        },
        text: {
            flex: '0 1 auto',
            minWidth: 0,
            fontSize: large ? '0.9rem' : '0.78rem',
            color: 'white',
            whiteSpace: 'nowrap',
            overflow: 'hidden',
            textOverflow: 'ellipsis',
        },
        dots: {
            animation: `${thinkingDots} 1.2s ease-in-out infinite`,
        },
        popover: {
            backgroundColor: 'rgba(0, 0, 0, 0.9)',
            border: `1px solid ${color}`,
            borderRadius: '8px',
            padding: '0.5rem 0.75rem',
            maxWidth: '26rem',
        },
        popoverLine: {
            fontSize: '0.85rem',
            color: 'white',
            lineHeight: 1.35,
            '& + &': { marginTop: '0.3rem' },
        },
    };

    if (isActing) {
        return (
            <Box sx={styles.line} data-testid={`last-action-${playerId}`}>
                <Typography component="span" sx={styles.label}>Now</Typography>
                <Typography component="span" sx={{ ...styles.text, fontStyle: 'italic' }}>
                    thinking<Box component="span" sx={styles.dots}>…</Box>
                </Typography>
            </Box>
        );
    }
    if (!entry || lines.length === 0) {
        return null;
    }

    return (
        <>
            <Box
                key={entry.start}
                sx={styles.line}
                data-testid={`last-action-${playerId}`}
                onMouseEnter={(event) => setAnchor(event.currentTarget)}
                onMouseLeave={() => setAnchor(null)}
            >
                <Typography component="span" sx={styles.label}>Last turn</Typography>
                <Typography component="span" sx={styles.text}>
                    {lines.map((line, index) => (
                        <React.Fragment key={index}>
                            {index > 0 && <span style={{ color: 'rgba(255, 255, 255, 0.45)' }}>{' · '}</span>}
                            {renderLine(line, true)}
                        </React.Fragment>
                    ))}
                </Typography>
            </Box>
            <Popover
                open={!!anchor}
                anchorEl={anchor}
                onClose={() => setAnchor(null)}
                disableRestoreFocus
                sx={{ pointerEvents: 'none' }}
                anchorOrigin={{ vertical: 'bottom', horizontal: 'left' }}
                transformOrigin={{ vertical: 'top', horizontal: 'left' }}
                slotProps={{ paper: { sx: styles.popover } }}
            >
                {lines.map((line, index) => (
                    <Typography key={index} component="div" sx={styles.popoverLine}>{renderLine(line, false)}</Typography>
                ))}
            </Popover>
        </>
    );
};

export default LastActionLine;
