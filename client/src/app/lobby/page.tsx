'use client';
import React, { useEffect, useRef, useState } from 'react';
import { Box, ButtonBase, CircularProgress, Typography } from '@mui/material';
import { useRouter } from 'next/navigation';
import { useGame } from '@/app/_contexts/Game.context';
import { ILobbyUserProps } from '@/app/_components/Lobby/LobbyTypes';

/**
 * SWU Desktop: there is no lobby screen. Every game here is against AI players, set up on the deck screen (/play), so
 * this page only gets the game going: it readies the player up and starts the game, showing "Starting your game" until
 * the board opens. A quick rematch comes back here and starts the same way. If the game server will not start the game,
 * it says so, with a way back to the deck screen. (A lobby comes back when games against other people do.)
 */
const Lobby = () => {
    const { lobbyState, sendLobbyMessage, sendMessage, connectedPlayer } = useGame();
    const router = useRouter();
    const step = useRef<'idle' | 'readied' | 'started'>('idle');
    const [refused, setRefused] = useState(false);
    const [timedOut, setTimedOut] = useState(false);

    useEffect(() => {
        const timer = window.setTimeout(() => setTimedOut(true), 12000);
        return () => window.clearTimeout(timer);
    }, []);

    useEffect(() => {
        if (lobbyState?.gameOngoing) {
            router.push('/GameBoard');
        }
    }, [lobbyState, router]);

    useEffect(() => {
        if (!lobbyState || lobbyState.gameOngoing || refused) {
            return;
        }
        const users: ILobbyUserProps[] = lobbyState.users ?? [];
        const me = users.find((lobbyUser) => lobbyUser.id === connectedPlayer);
        const others = users.filter((lobbyUser) => lobbyUser.id !== connectedPlayer);
        const seatsFilled = others.length >= (lobbyState.maxPlayers ?? 2) - 1;
        if (!me || !seatsFilled || lobbyState.lobbyOwnerId !== connectedPlayer) {
            return;
        }
        if (others.some((lobbyUser) => !lobbyUser.isBot) || lobbyState.winHistory?.setEndResult) {
            setRefused(true);
            return;
        }

        if (step.current === 'idle') {
            step.current = 'readied';
            if (!me.ready) {
                sendLobbyMessage(['setReadyStatus', true]);
                return;
            }
        }
        if (step.current === 'readied' && me.ready && others.every((lobbyUser) => lobbyUser.ready)) {
            step.current = 'started';
            sendLobbyMessage(['startGameAsync']);
        } else if (step.current === 'started' && !me.ready) {
            // the game server takes everyone's ready away when it refuses to start the game
            setRefused(true);
        }
    }, [lobbyState, connectedPlayer, sendLobbyMessage, refused]);

    const me = (lobbyState?.users ?? []).find((lobbyUser: ILobbyUserProps) => lobbyUser.id === connectedPlayer);
    const deckErrors = (me as { deckErrors?: object } | undefined)?.deckErrors;
    const hasDeckErrors = !!deckErrors && Object.keys(deckErrors).length > 0;
    const failed = refused || hasDeckErrors || (timedOut && !lobbyState?.gameOngoing);

    const backToDecks = () => {
        sendMessage('manualDisconnect');
        router.push('/play');
    };

    // ------------------------STYLES------------------------//

    const styles = {
        page: {
            height: '100vh',
            display: 'flex',
            flexDirection: 'column',
            alignItems: 'center',
            justifyContent: 'center',
            gap: '1rem',
            padding: '2rem',
            textAlign: 'center',
            backgroundColor: '#060a11',
            color: '#e9eef6',
        },
        title: {
            fontSize: '1.2rem',
            fontWeight: 600,
            letterSpacing: '0.06em',
        },
        detail: {
            maxWidth: '32rem',
            color: '#9aa6b8',
        },
        button: {
            mt: '0.5rem',
            padding: '0.7rem 2.2rem',
            borderRadius: '6px',
            backgroundColor: '#f2b54a',
            color: '#060a11',
            fontWeight: 700,
            letterSpacing: '0.08em',
            '&:hover': { backgroundColor: '#ffc965' },
        },
    };

    if (failed) {
        return (
            <Box sx={styles.page}>
                <Typography sx={styles.title}>The game could not start</Typography>
                <Typography sx={styles.detail}>
                    {hasDeckErrors
                        ? 'The game server would not accept your deck. Choose another deck or fix this one, then press Play again.'
                        : 'The game server did not start this game. Go back to the decks and press Play again.'}
                </Typography>
                <ButtonBase sx={styles.button} onClick={backToDecks}>BACK TO DECKS</ButtonBase>
            </Box>
        );
    }

    return (
        <Box sx={styles.page}>
            <CircularProgress sx={{ color: '#f2b54a' }} />
            <Typography sx={styles.title}>Starting your game...</Typography>
        </Box>
    );
};

export default Lobby;
