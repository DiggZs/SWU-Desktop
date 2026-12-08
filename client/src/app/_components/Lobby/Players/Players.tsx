/* eslint-disable @typescript-eslint/no-explicit-any */
// Players.tsx
import React, { useEffect, useRef } from 'react';
import { Card, Box, Typography } from '@mui/material';
import Grid from '@mui/material/Grid';
import { ILobbyUserProps, IPlayersProps } from '../LobbyTypes';
import LeaderBaseCard from '@/app/_components/_sharedcomponents/Cards/LeaderBaseCard';
import { useGame } from '@/app/_contexts/Game.context';
import { ICardData, LeaderBaseCardStyle } from '@/app/_components/_sharedcomponents/Cards/CardTypes';
import { useSoundHandler } from '@/app/_hooks/useSoundHandler';
import { useUser } from '@/app/_contexts/User.context';

const Players: React.FC<IPlayersProps> = ({ isLobbyView }) => {
    // ------------------------STYLES------------------------//
    const { connectedPlayer, lobbyState } = useGame();
    const { user } = useUser();
    const connectedUser = lobbyState ? lobbyState.users.find((u: ILobbyUserProps) => u.id === connectedPlayer) : null;
    const opponentUser = lobbyState ? lobbyState.users.find((u: ILobbyUserProps) => u.id !== connectedPlayer) : null;
    // Use undefined as initial value to distinguish "not initialized" from "no opponent (null)"
    const previousOpponentIdRef = useRef<string | null | undefined>(undefined);
    const { playFoundOpponentSound } = useSoundHandler({ user });
    useEffect(() => {
        const currentOpponentId = opponentUser?.id ?? null;
        const previousOpponentId = previousOpponentIdRef.current;

        const isInitialized = previousOpponentId !== undefined;
        const opponentJustJoined = previousOpponentId === null && currentOpponentId !== null;

        if (isInitialized && opponentJustJoined && connectedUser?.id === lobbyState?.lobbyOwnerId) {
            playFoundOpponentSound();
        }

        // Update the ref for next render
        previousOpponentIdRef.current = currentOpponentId;
    }, [opponentUser, playFoundOpponentSound, connectedUser?.id, lobbyState?.lobbyOwnerId]);

    // every other seat, filled or still open: one opponent, or two to three in Twin Suns
    const otherUsers: ILobbyUserProps[] = lobbyState ? lobbyState.users.filter((u: ILobbyUserProps) => u.id !== connectedPlayer) : [];
    const seatCount: number = lobbyState?.maxPlayers ?? 2;
    const opponentSlots: (ILobbyUserProps | null)[] = [
        ...otherUsers,
        ...Array(Math.max(0, seatCount - 1 - otherUsers.length)).fill(null),
    ];

    // set connectedPlayer
    const playerLeader = connectedUser?.deck?.leader;
    const playerSecondLeader = connectedUser?.deck?.secondLeader;
    const playerBase = connectedUser?.deck?.base;

    // set opponent
    const titleOpponent = opponentUser ? opponentUser.username : null;
    const opponentLeader = opponentUser ? opponentUser.deck?.leader : null;
    const opponentSecondLeader = opponentUser?.deck?.secondLeader;
    const opponentBase = opponentUser ? opponentUser.deck?.base : null;

    // check unimplemeneted list for players cards
    const notImplementedList = connectedUser?.unimplementedCards ?? [];
    const isCardNotImplemented = (cardId: number | undefined) =>
        notImplementedList.some((item:ICardData) => item.id === cardId);

    // check unimplemeneted list for opponents cards
    const opponentNotImplementedList = opponentUser?.unimplementedCards ?? [];
    const isOpponentCardNotImplemented = (cardId: number | undefined) =>
        opponentNotImplementedList.some((item:ICardData) => item.id === cardId);

    const cardStyle = {
        borderRadius: '1.1em',
        borderColor: '#FFFFFF00',
        height:'100%',
        width: '100%',
        display: 'flex',
        flexDirection: isLobbyView ? 'column' : 'row',
        justifyContent: isLobbyView ? 'flex-start' : 'center',
        pt: '.8em',
        backgroundColor: '#00000080',
        backdropFilter: 'blur(30px)',
    };

    const typographyStyle = {
        fontSize: '2.0em',
        fontWeight: 'bold',
        color: 'white',
        ml: '30px',
        mb: '0px'
    };

    const lobbyLeaderBaseContainer = {
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'center',
        width: '100%',
        gap: '10px',
        padding: {
            xs: '0 1rem',
            lg: '0 2rem'
        }
    }
    const containerStyle = {
        height: '100%',
        width: '100%',
        justifyContent: 'center',
        alignItems: 'center'
    };
    const leadersStyle = {
        display: 'grid',
        alignItems: 'start',
        width: '100%',
    };
    const overlappingLeadersStyle = {
        gridTemplateColumns: 'repeat(10, minmax(0, 1fr))',
        '& > :first-of-type': {
            gridArea: '1 / 1 / 2 / 8',
        },
        '& > :last-of-type': {
            gridArea: '1 / 4 / 2 / 11',
            marginTop: '30%',
        },
        '& > :hover': {
            zIndex: 1,
        },
    };
    const opponentsGridStyle = {
        width: '100%',
        display: 'grid',
        gridTemplateColumns: `repeat(${Math.min(opponentSlots.length, 3)}, minmax(0, 1fr))`,
        alignItems: 'start',
    };
    const compactLeaderBaseContainer = {
        ...lobbyLeaderBaseContainer,
        gap: '6px',
        padding: '0 0.4rem',
    };
    const rowStyle = {
        flexGrow: 1,
        width: '100%',
        alignItems: 'center',
        justifyContent: 'center',
        display: 'flex'
    };
    const titleTypographyStyle = {
        fontFamily: 'var(--font-barlow), sans-serif',
        fontWeight: '600',
        fontSize: '1.5em',
        textAlign: 'center',
        color: 'white',
    };
    const titleTypographyStyleOpponent = {
        fontFamily: 'var(--font-barlow), sans-serif',
        fontWeight: '600',
        fontSize: '1.5em',
        textAlign: 'center',
        color: 'white',
        opacity: '15%',
    }
    const renderOpponent = (slotUser: ILobbyUserProps | null, index: number) => {
        const slotLeader = slotUser?.deck?.leader ?? null;
        const slotSecondLeader = (slotUser?.deck as any)?.secondLeader;
        const slotBase = slotUser?.deck?.base ?? null;
        const slotName = slotUser ? slotUser.username : (opponentSlots.length > 1 ? 'Open seat' : 'Opponent');
        const slotNotImplemented: ICardData[] = (slotUser as any)?.unimplementedCards ?? [];
        const isSlotCardNotImplemented = (cardId: number | undefined) => slotNotImplemented.some((item: ICardData) => item.id === cardId);

        return (
            <Box key={slotUser?.id ?? `open-seat-${index}`} sx={opponentSlots.length > 1 ? compactLeaderBaseContainer : lobbyLeaderBaseContainer}>
                <Typography
                    variant="subtitle1"
                    sx={{
                        ...(slotUser ? titleTypographyStyle : titleTypographyStyleOpponent),
                        ...(opponentSlots.length > 1 && { fontSize: '1.1em' }),
                        ...(slotUser?.ready && { color: 'green' }),
                    }}
                >
                    {slotName}
                </Typography>
                <Box sx={[leadersStyle, !!slotSecondLeader && overlappingLeadersStyle]}>
                    <LeaderBaseCard
                        title={slotUser ? slotUser.username : undefined}
                        card={slotLeader ? { ...(slotLeader as any), unimplemented: isSlotCardNotImplemented((slotLeader as any)?.id) } : slotLeader}
                        disabled={true}
                        cardStyle={LeaderBaseCardStyle.PlainLeader}
                        isLeader={true}
                    />
                    {slotSecondLeader && (
                        <LeaderBaseCard
                            title={slotUser ? slotUser.username : undefined}
                            card={{ ...slotSecondLeader, unimplemented: isSlotCardNotImplemented(slotSecondLeader.id) }}
                            disabled={true}
                            cardStyle={LeaderBaseCardStyle.PlainLeader}
                            isLeader={true}
                        />
                    )}
                </Box>
                <LeaderBaseCard card={slotBase ? { ...(slotBase as any), unimplemented: isSlotCardNotImplemented((slotBase as any)?.id) } : slotBase} disabled={true}></LeaderBaseCard>
            </Box>
        );
    };

    return (
        <Card sx={cardStyle}>
            <Box sx={{ width: '100%' }}>
                <Typography sx={typographyStyle}>Players</Typography>
                <Grid container direction="column" sx={containerStyle}>
                    <Grid sx={rowStyle}>
                        <Box sx={lobbyLeaderBaseContainer}>
                            <Typography
                                variant="subtitle1"
                                sx={{
                                    ...titleTypographyStyle,
                                    ...(connectedUser?.ready && { color: 'green' })
                                }}
                            >
                                {connectedUser ? connectedUser.username : connectedPlayer}
                            </Typography>
                            <Box sx={[leadersStyle, !!playerSecondLeader && overlappingLeadersStyle]}>
                                <LeaderBaseCard
                                    title={connectedUser ? connectedUser.username : connectedPlayer}
                                    card={playerLeader ? { ...playerLeader, unimplemented: isCardNotImplemented(playerLeader?.id) } : playerLeader}
                                    disabled={true}
                                    cardStyle={LeaderBaseCardStyle.PlainLeader}
                                    isLeader={true}
                                />
                                {playerSecondLeader && (
                                    <LeaderBaseCard
                                        title={connectedUser ? connectedUser.username : connectedPlayer}
                                        card={{ ...playerSecondLeader, unimplemented: isCardNotImplemented(playerSecondLeader.id) }}
                                        disabled={true}
                                        cardStyle={LeaderBaseCardStyle.PlainLeader}
                                        isLeader={true}
                                    />
                                )}
                            </Box>
                            <LeaderBaseCard card={playerBase ? { ...playerBase, unimplemented: isCardNotImplemented(playerBase?.id) } : playerBase} disabled={true}></LeaderBaseCard>
                        </Box>
                    </Grid>
                    <Grid sx={rowStyle}>
                        <Box sx={opponentSlots.length > 1 ? opponentsGridStyle : { width: '100%' }}>
                            {opponentSlots.map((slotUser, index) => renderOpponent(slotUser, index))}
                        </Box>
                    </Grid>
                </Grid>
            </Box>
        </Card>
    );
};

export default Players;
