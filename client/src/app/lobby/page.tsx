'use client';
import React, { useEffect, useRef, useState } from 'react';
import { Box, CircularProgress, Grid, Typography } from '@mui/material';
import { usePathname, useRouter } from 'next/navigation';
import Players from '../_components/Lobby/Players/Players';
import Deck from '../_components/Lobby/Deck/Deck';
import SetUp from '../_components/Lobby/SetUp/SetUp';
import LobbyConcededPopup from '../_components/Lobby/_subcomponents/LobbyConcededPopup/LobbyConcededPopup';
import { useGame } from '@/app/_contexts/Game.context';
import { ILobbyUserProps } from '@/app/_components/Lobby/LobbyTypes';
import { autoStartKey } from '@/app/_components/LocalHome/localHomeTheme';
import { s3ImageURL } from '@/app/_utils/s3Utils';
import { Bo3SetEndedReason, GamesToWinMode, IBo3SetEndResult, MatchmakingType } from '@/app/_constants/constants';

const Lobby = () => {
    const pathname = usePathname();
    const isLobbyView = pathname === '/lobby';
    const { lobbyState, sendLobbyMessage, connectedPlayer } = useGame();
    const router = useRouter();

    // SWU Desktop: a game against AI players needs no lobby step. The deck screen (/play), quick play and a quick rematch
    // mark the game to start by itself, so this page readies the player up and starts it, showing only "Starting".
    // If the game server will not take the ready or the start (a deck problem), the lobby opens to sort it out.
    const autoStartStep = useRef<'idle' | 'readied' | 'started'>('idle');
    const [autoStartTimedOut, setAutoStartTimedOut] = useState(false);
    useEffect(() => {
        const timer = window.setTimeout(() => setAutoStartTimedOut(true), 12000);
        return () => window.clearTimeout(timer);
    }, []);
    useEffect(() => {
        if (!lobbyState || lobbyState.gameOngoing || sessionStorage.getItem(autoStartKey) !== '1') {
            return;
        }
        const users: ILobbyUserProps[] = lobbyState.users ?? [];
        const me = users.find((lobbyUser) => lobbyUser.id === connectedPlayer);
        const others = users.filter((lobbyUser) => lobbyUser.id !== connectedPlayer);
        const seatsFilled = others.length >= (lobbyState.maxPlayers ?? 2) - 1;
        if (!me || !seatsFilled || others.some((lobbyUser) => !lobbyUser.isBot) || lobbyState.lobbyOwnerId !== connectedPlayer) {
            return;
        }

        if (!me.ready && autoStartStep.current === 'idle') {
            autoStartStep.current = 'readied';
            sendLobbyMessage(['setReadyStatus', true]);
        } else if (me.ready && others.every((lobbyUser) => lobbyUser.ready) && autoStartStep.current !== 'started') {
            autoStartStep.current = 'started';
            sessionStorage.removeItem(autoStartKey);
            sendLobbyMessage(['startGameAsync']);
        }
    }, [lobbyState, connectedPlayer, sendLobbyMessage]);

    // Bo3 set end detection
    const winHistory = lobbyState?.winHistory || null;
    const gamesToWinMode = winHistory?.gamesToWinMode || GamesToWinMode.BestOfOne;
    const setEndResult: IBo3SetEndResult | null = winHistory?.setEndResult || null;
    const isBo3Mode = gamesToWinMode === GamesToWinMode.BestOfThree;
    // Show popup for concede, won games, or any timeout scenario
    const showSetEndedPopup = isBo3Mode && (
        setEndResult?.endedReason === Bo3SetEndedReason.Concede ||
        setEndResult?.endedReason === Bo3SetEndedReason.WonTwoGames ||
        setEndResult?.endedReason === Bo3SetEndedReason.OnePlayerLobbyTimeout ||
        setEndResult?.endedReason === Bo3SetEndedReason.BothPlayersLobbyTimeout
    );
    const gameType = lobbyState?.gameType || MatchmakingType.PrivateLobby;

    useEffect(() => {
        if(lobbyState && lobbyState.gameOngoing){
            router.push('/GameBoard');
        }
    }, [lobbyState, router]);

    if(!lobbyState){
        return null;
    }

    const me: ILobbyUserProps | undefined = (lobbyState.users ?? []).find((lobbyUser: ILobbyUserProps) => lobbyUser.id === connectedPlayer);
    const meDeckErrors = (me as { deckErrors?: object } | undefined)?.deckErrors;
    const autoStarting = typeof sessionStorage !== 'undefined' && sessionStorage.getItem(autoStartKey) === '1';
    const showStarting = (autoStarting || lobbyState.gameOngoing) && !autoStartTimedOut && !(meDeckErrors && Object.keys(meDeckErrors).length > 0);
    if (showStarting) {
        return (
            <Box sx={{ height: '100vh', display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: '1rem', backgroundColor: '#060a11', color: '#e9eef6' }}>
                <CircularProgress sx={{ color: '#f2b54a' }} />
                <Typography sx={{ fontSize: '1.2rem', fontWeight: 600, letterSpacing: '0.06em' }}>Starting your game...</Typography>
            </Box>
        );
    }
    // ------------------------STYLES------------------------//

    const styles = {
        containerStyle: {
            height: '100vh',
            overflow: 'hidden',
            backgroundImage: `url(${s3ImageURL('ui/board-background-1.webp')})`,
            backgroundSize: 'cover',
            backgroundPosition: 'center',
            width: '100%',
            padding: '1em',
        },

        setUpGridStyle: {
            justifyContent: 'center',
            height: '100%',
        },

        playersGridStyle: {
            justifyContent: 'center',
            height: '100%',
        },

        deckGridStyle: {
            justifyContent: 'center',
            height: '100%',
        },
    }

    return (
        <>
            {showSetEndedPopup && <LobbyConcededPopup gameType={gameType} />}
            <Grid container sx={styles.containerStyle} spacing={2}>
                <Grid size={4} sx={styles.setUpGridStyle}>
                    <SetUp/>
                </Grid>
                <Grid container size={8} direction={{ xs: 'column', lg: 'row' }} spacing={2} sx={{ height: '100%' }}>
                    <Grid size={{ xs: 3, lg: 3 }} sx={styles.playersGridStyle}>
                        <Players isLobbyView={isLobbyView} />
                    </Grid>
                    <Grid size={{ xs: 9, lg: 9 }} sx={styles.deckGridStyle}>
                        <Deck />
                    </Grid>
                </Grid>
            </Grid>
        </>
    );
};

export default Lobby;
