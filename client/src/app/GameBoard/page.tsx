/* eslint-disable @typescript-eslint/no-unused-vars */
'use client';
import React, { useState, useEffect } from 'react';
import { Box, Grid, useMediaQuery } from '@mui/material';
import ChatDrawer from '../_components/Gameboard/_subcomponents/Overlays/ChatDrawer/ChatDrawer';
import OpponentCardTray from '../_components/Gameboard/OpponentCardTray/OpponentCardTray';
import Board from '../_components/Gameboard/Board/Board';
import MultiplayerBoard from '../_components/Gameboard/Board/MultiplayerBoard';
import OpponentTrayRow from '../_components/Gameboard/OpponentCardTray/OpponentTrayRow';
import { getTableSeats } from '@/app/_components/Gameboard/_subcomponents/teamSeats';
import AllySuggestion from '@/app/_components/Gameboard/_subcomponents/AllySuggestion';
import PlayerCardTray from '../_components/Gameboard/PlayerCardTray/PlayerCardTray';
import { useGame } from '../_contexts/Game.context';
import PopupShell from '../_components/_sharedcomponents/Popup/Popup';
import PreferencesComponent from '@/app/_components/_sharedcomponents/Preferences/PreferencesComponent';
import { useRouter } from 'next/navigation';
import { Bo3SetEndedReason, GamesToWinMode, IBo3SetEndResult, MatchmakingType, SwuGameMode } from '@/app/_constants/constants';
import { localAssetURL, s3ImageURL } from '@/app/_utils/s3Utils';
import { Play } from 'next/font/google';

const GameBoard = () => {
    const { getOpponent, getOpponents, connectedPlayer, gameState, lobbyState, isSpectator } = useGame();
    const router = useRouter();
    const sidebarState = localStorage.getItem('sidebarState') !== null ? localStorage.getItem('sidebarState') === 'true' : true;
    const [sidebarOpen, setSidebarOpen] = useState(sidebarState);
    const isMobileLandscape = useMediaQuery('(orientation: landscape) and (max-width: 932px)');
    const [isPreferenceOpen, setPreferenceOpen] = useState(false);
    const [userClosedWinScreen, setUserClosedWinScreen] = useState(false);
    const user = gameState?.players[connectedPlayer]?.user;
    const backgroundPath = localAssetURL(isSpectator ? undefined : user?.cosmetics?.background?.path) ?? s3ImageURL('ui/board-background-1.webp');
    // const playMatsDisabled = isSpectator ? true : user?.cosmetics?.disablePlaymats ?? true;
    // const myPlaymatId = !playMatsDisabled ? user?.cosmetics?.playmat : 'none';
    // const myPlaymat = myPlaymatId && myPlaymatId !== 'none' ? getPlaymat(myPlaymatId) : null;
    // const opponentUser = gameState?.players[getOpponent(connectedPlayer)].user;
    // const theirPlaymatId = !playMatsDisabled ? opponentUser?.cosmetics?.playmat : null;
    // const theirPlaymat = !playMatsDisabled && theirPlaymatId && theirPlaymatId ? getPlaymat(theirPlaymatId) : null;

    useEffect(() => {
        if (isMobileLandscape) {
            setSidebarOpen(true);
        }
    }, [isMobileLandscape]);

    useEffect(() => {
        if(lobbyState && !lobbyState.gameOngoing && (lobbyState.gameType !== MatchmakingType.Quick || lobbyState.winHistory.gamesToWinMode === GamesToWinMode.BestOfThree)) {
            router.push('/lobby');
        }
    }, [lobbyState, router]);

    useEffect(() => {
        const hasWinners = !!gameState?.winners.length;
        // open preferences automatically if game ended and user hasn't closed it themselves yet.
        if (hasWinners && !userClosedWinScreen) {
            setPreferenceOpen(true);
        } else if (!hasWinners && userClosedWinScreen) {
            setUserClosedWinScreen(false);
        }
    }, [gameState?.winners, userClosedWinScreen]);

    const toggleSidebar = () => {
        localStorage.setItem('sidebarState', !sidebarOpen ? 'true' : 'false');
        setSidebarOpen(!sidebarOpen);
    }

    const handlePreferenceToggle = () => {
        if(!!gameState?.winners.length) {
            setUserClosedWinScreen(true);
        }
        setPreferenceOpen(!isPreferenceOpen);
    };

    // check if game ended already.
    const winners = !!gameState?.winners.length ? gameState.winners : undefined;
    // const winners = ['order66']
    // we set tabs
    // ['endGame','keyboardShortcuts','cardSleeves','gameOptions']
    const preferenceTabs = winners
        ? ['endGame','soundOptions','gameOptions']
        : ['currentGame','soundOptions','gameOptions'];

    // Get game number from winHistory for Bo3 mode
    const winHistory = lobbyState?.winHistory;
    const isBo3Mode = winHistory?.gamesToWinMode === GamesToWinMode.BestOfThree;
    const currentGameNumber = winHistory?.currentGameNumber || 1;
    const winsPerPlayer: Record<string, number> = winHistory?.winsPerPlayer || {};
    const setEndResult: IBo3SetEndResult | null = winHistory?.setEndResult || null;
    const isBo3SetComplete = isBo3Mode && !!setEndResult;

    const gameEndedTitle = isBo3Mode
        ? (isBo3SetComplete ? 'Best-of-Three Set Ended' : `Game ${currentGameNumber} ended`)
        : 'Game ended';

    // Get display name for winner (spectator-aware)
    const getWinnerDisplayName = (winnerName: string): string => {
        if (isSpectator && gameState?.players) {
            const player1Name = gameState.players[connectedPlayer]?.user?.username;
            const opponentId = getOpponent(connectedPlayer);
            const player2Name = gameState.players[opponentId]?.user?.username;

            if (winnerName === player1Name) return 'Player 1';
            if (winnerName === player2Name) return 'Player 2';
        }
        return winnerName;
    };

    // in Doubles (2 v 2) the two players of the winning team win together; in Twin Suns, players tied for the most base
    // HP share the victory (CR 12.7.3); a draw lists every player
    const winnersText = (names: string[]): string => {
        if (names.length === 1) {
            return `Winner is ${getWinnerDisplayName(names[0])}`;
        }
        const players: { user?: { username?: string }; name?: string; eliminated?: boolean }[] = Object.values(gameState?.players ?? {});
        const winnerSurvived = (name: string) => players.some((player) => (player.user?.username ?? player.name) === name && player.eliminated !== true);
        if (gameState?.gameMode !== SwuGameMode.Doubles && players.length > 2 && names.every(winnerSurvived)) {
            return `Shared victory: ${names.join(' and ')}`;
        }
        if (gameState?.gameMode === SwuGameMode.Doubles && names.length === 2) {
            const ownName = gameState.players[connectedPlayer]?.user?.username;
            if (!isSpectator && ownName) {
                return names.includes(ownName) ? `Your team wins: ${names.join(' and ')}` : `Your team is defeated: ${names.join(' and ')} win`;
            }
            return `Winners are ${names.join(' and ')}`;
        }
        return 'Game ended in a draw';
    };

    if (!gameState || !connectedPlayer || (!(connectedPlayer in gameState?.players) && !(connectedPlayer in gameState?.spectators))) {
        return null;
    }

    // with more than one opponent (Twin Suns) every opponent gets a share of the top of the table
    const opponents = getOpponents(connectedPlayer);
    const isMultiplayer = opponents.length > 1;

    // Doubles: the teammate's tray sits at the bottom beside the player's own, and only the other team's along the top
    const allyAtBottom = isMultiplayer && !isSpectator && !!getTableSeats(gameState, connectedPlayer, opponents).teammate;

    // ----------------------Styles-----------------------------//
    const styles = {
        mainBoxStyle: {
            pr: sidebarOpen ? { xs: 0, md: 'min(20%, 280px)' } : '0',
            '@media (orientation: landscape) and (max-width: 932px)': {
                paddingRight: sidebarOpen ? 'min(20%, 280px)' : 0,
            },
            width: '100%',
            transition: 'padding-right 0.3s ease-in-out',
            height: '100dvh',
            position: 'relative',
            backgroundImage: `url(${backgroundPath}?v=2)`,
            WebkitTouchCallout: 'none', /* Disables the long-press menu on iOS */
            WebkitUserSelect: 'none',   /* Prevents image selection */
            userSelect: 'none',
            backgroundSize: 'cover',
            backgroundPosition: 'center',
            display: 'flex',
            flexDirection: 'column',
        },

        playerPlaymat: {
            position: 'absolute',
            bottom: 0, // Touch bottom edge
            left: '2rem', // Add left margin to constrain width
            right: sidebarOpen ? { xs: '2rem', md: 'calc(min(20%, 280px) + 2rem)' } : '2rem', // Add right margin to match
            '@media (orientation: landscape) and (max-width: 932px)': {
                right: sidebarOpen ? 'calc(min(20%, 280px) + 2rem)' : '2rem',
            },
            height: '47dvh', // Reduced height for middle spacing
            backgroundSize: 'cover', // Fill container width, crop overflow edges
            backgroundPosition: 'center center',
            backgroundRepeat: 'no-repeat',
            borderRadius: '8px', // Add subtle rounded corners
            zIndex: 1, // Above background and darkening overlay, below UI elements
            transition: 'right 0.3s ease-in-out',
            pointerEvents: 'none',
        },
        opponentPlaymat: {
            position: 'absolute',
            top: 0, // Touch top edge
            left: '2rem', // Add left margin to constrain width
            right: sidebarOpen ? { xs: '2rem', md: 'calc(min(20%, 280px) + 2rem)' } : '2rem', // Add right margin to match
            '@media (orientation: landscape) and (max-width: 932px)': {
                right: sidebarOpen ? 'calc(min(20%, 280px) + 2rem)' : '2rem',
            },
            height: '47dvh', // Reduced height for middle spacing
            backgroundSize: 'cover', // Fill container width, crop overflow edges
            backgroundPosition: 'center center',
            backgroundRepeat: 'no-repeat',
            borderRadius: '8px', // Add subtle rounded corners
            zIndex: 1, // Above background and darkening overlay, below UI elements
            transition: 'right 0.3s ease-in-out',
            pointerEvents: 'none',
        }
    };

    return (
        <Grid container sx={{ height: '100dvh', overflow: 'clip' }}>
            <Box component="main" sx={styles.mainBoxStyle} data-testid="gameboard-main-box">
                {/* Opponent Playmat - top half
                {theirPlaymat && (
                    <Box
                        sx={{
                            ...styles.opponentPlaymat,
                            backgroundImage: `url("${theirPlaymat.path}")`,
                        }}
                    />
                )}

                {/* Player Playmat - bottom half
                {myPlaymat && (
                    <Box
                        sx={{
                            ...styles.playerPlaymat,
                            backgroundImage: `url("${myPlaymat.path}")`,
                        }}
                        onError={(e) => {
                            console.error('Playmat image failed to load:', myPlaymat.path);
                        }}
                    />
                )} */}
                <Box sx={{ height: isMultiplayer ? '10dvh' : '15dvh' }}>
                    {isMultiplayer ? (
                        <OpponentTrayRow opponents={opponents} only={allyAtBottom ? 'enemies' : undefined} />
                    ) : (
                        <OpponentCardTray
                            trayPlayer={getOpponent(connectedPlayer)}
                        />
                    )}
                </Box>
                <Box sx={{ height: isMultiplayer ? '72dvh' : '67dvh', position: 'relative', zIndex: 2 }}>
                    {isMultiplayer ? <MultiplayerBoard sidebarOpen={sidebarOpen} /> : <Board sidebarOpen={sidebarOpen} />}
                </Box>
                <Box sx={{ height: '18dvh', display: 'flex' }}>
                    <Box sx={{ flex: '1 1 0', minWidth: 0, height: '100%' }}>
                        <PlayerCardTray
                            trayPlayer={connectedPlayer}
                        />
                    </Box>
                    {allyAtBottom && (
                        <Box sx={{ flex: '0 0 21%', minWidth: 0, height: '100%', position: 'relative', zIndex: 3 }} data-testid="ally-tray">
                            <AllySuggestion />
                            <OpponentTrayRow opponents={opponents} only="ally" stacked />
                        </Box>
                    )}
                </Box>
            </Box>

            <ChatDrawer
                sidebarOpen={sidebarOpen}
                toggleSidebar={toggleSidebar}
                preferenceToggle={handlePreferenceToggle}
            />

            <PopupShell sidebarOpen={sidebarOpen}/>
            {isPreferenceOpen && <PreferencesComponent
                sidebarOpen={sidebarOpen}
                isPreferenceOpen={isPreferenceOpen}
                preferenceToggle={handlePreferenceToggle}
                tabs={preferenceTabs}
                title={winners ? gameEndedTitle : 'PREFERENCES'}
                subtitle={winners ? winnersText(winners) : undefined}
            />}
        </Grid>
    );
};

export default GameBoard;
