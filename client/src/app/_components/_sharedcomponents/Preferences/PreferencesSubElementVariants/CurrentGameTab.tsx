import React, {
    useState,
    useEffect,
} from 'react';
import Box from '@mui/material/Box';
import Typography from '@mui/material/Typography';
import { Divider } from '@mui/material';
import PreferenceButton from '@/app/_components/_sharedcomponents/Preferences/_subComponents/PreferenceButton';
import Bo3ScoreDisplay from '@/app/_components/_sharedcomponents/Preferences/_subComponents/Bo3ScoreDisplay';
import { useGame } from '@/app/_contexts/Game.context';
import { useRouter } from 'next/navigation';
import { GamesToWinMode, Bo3SetEndedReason, IBo3SetEndResult, MatchmakingType, QuickUndoAvailableState } from '@/app/_constants/constants';

enum PhaseName {
    Action = 'action',
    Regroup = 'regroup',
    Setup = 'setup',
}

type UndoPhase = PhaseName.Action | PhaseName.Regroup;

/** The part of a player's `availableSnapshots` that Advanced Undo reads. */
interface IAvailableSnapshots {
    actionPhaseSnapshots?: number;
    regroupPhaseSnapshots?: number;
    phaseSnapshotsAvailable?: Partial<Record<UndoPhase, QuickUndoAvailableState>>;
}

/**
 * What an undo to the start of the latest `phase` phase would do now, as the server reports it in
 * `phaseSnapshotsAvailable`. A server from before that field sends only how many snapshots each phase has, read here as
 * none or a free undo, as this tab read them before.
 */
const phaseUndoState = (availableSnapshots: IAvailableSnapshots | undefined, phase: UndoPhase): QuickUndoAvailableState => {
    const state = availableSnapshots?.phaseSnapshotsAvailable?.[phase];
    if (state) {
        return state;
    }

    const snapshotCount = phase === PhaseName.Action ? availableSnapshots?.actionPhaseSnapshots : availableSnapshots?.regroupPhaseSnapshots;
    return snapshotCount === 0 ? QuickUndoAvailableState.NoSnapshotAvailable : QuickUndoAvailableState.FreeUndoAvailable;
};

/** The server takes an undo that is free or a request to the opponent; in any other state it refuses it. */
const canSendUndo = (state: QuickUndoAvailableState) =>
    state === QuickUndoAvailableState.FreeUndoAvailable || state === QuickUndoAvailableState.RequestUndoAvailable;

const phaseUndoDescription = (phase: UndoPhase, state: QuickUndoAvailableState): string => {
    switch (state) {
        case QuickUndoAvailableState.RequestUndoAvailable:
            return `Ask your opponent to revert to the start of the most recent ${phase} phase`;
        case QuickUndoAvailableState.UndoRequestsBlocked:
            return 'Your opponent has blocked your undo requests';
        case QuickUndoAvailableState.WaitingForConfirmation:
            return 'Waiting for an answer to an undo request';
        default:
            return `Revert to the start of the most recent ${phase} phase`;
    }
};

/**
 * The in-game "Current game" tab. SWU Desktop games are local games against AI players, so Karabast's spectator
 * invite link, bug and player reports to its developer team and its Discord links are gone.
 */
function CurrentGameTab() {
    const { sendGameMessage, getOpponent, connectedPlayer, gameState, isSpectator, lobbyState } = useGame();
    const isDev = process.env.NODE_ENV === 'development';
    const router = useRouter();
    const currentPlayer = gameState.players[connectedPlayer];
    const currentPlayerName = currentPlayer?.name;
    const [confirmConcede, setConfirmConcede] = useState<boolean>(false);

    const availableSnapshots: IAvailableSnapshots | undefined = currentPlayer?.availableSnapshots;
    const actionPhaseUndo = phaseUndoState(availableSnapshots, PhaseName.Action);
    const regroupPhaseUndo = phaseUndoState(availableSnapshots, PhaseName.Regroup);

    const isPrivateLobby = lobbyState?.gameType === MatchmakingType.PrivateLobby;

    // Bo3 state from lobbyState
    const winHistory = lobbyState?.winHistory || null;
    const gamesToWinMode = winHistory?.gamesToWinMode || GamesToWinMode.BestOfOne;
    const winsPerPlayer: Record<string, number> = winHistory?.winsPerPlayer || {};
    const currentGameNumber = winHistory?.currentGameNumber || 1;
    const setEndResult: IBo3SetEndResult | null = winHistory?.setEndResult || null;

    // Determine if we're in Bo3 mode and if the set is complete
    const isBo3Mode = gamesToWinMode === GamesToWinMode.BestOfThree;
    const isBo3SetComplete = isBo3Mode && (
        setEndResult?.endedReason === Bo3SetEndedReason.WonTwoGames ||
        setEndResult?.endedReason === Bo3SetEndedReason.Concede
    );

    useEffect(() => {
        if(confirmConcede){
            const timer = setTimeout(() => setConfirmConcede(false), 5000);
            return () => clearTimeout(timer);
        }
    }, [confirmConcede]);

    // Click handler for the Concede button.
    const handleConcede = () => {
        if (!confirmConcede) {
            setConfirmConcede(true);
        } else {
            // Send the game message only on the second click
            sendGameMessage(['concede', currentPlayerName]);
            // Reset the confirmation
            setConfirmConcede(false);
        }
    };

    // Click handler for the undo button
    const handleUndoPhase = (phaseName: PhaseName.Action | PhaseName.Regroup) => {
        sendGameMessage(['rollbackToSnapshot', {
            type: 'phase',
            phaseName
        }])
    }

    const handleUndoRegroup = () => {
        handleUndoPhase(PhaseName.Regroup);
    }

    const handleUndoAction = () => {
        handleUndoPhase(PhaseName.Action);
    }

    // Handler for spectators to leave the game
    const handleLeaveSpectatorMode = () => {
        router.push('/');
    };

    const styles = {
        typographyContainer: {
            mb: '0.5rem',
        },
        functionContainer:{
            mb:'3.5rem',
        },
        typeographyStyle:{
            ml: '2rem',
            color: '#878787',
            lineHeight: '15.6px',
            size: '13px',
            weight: '500',
        },
        contentContainer:{
            display:'flex',
            flexDirection:'row',
            alignItems: 'center'
        },
    }

    return (
        <>
            {isSpectator ? (
                <Box sx={styles.functionContainer}>
                    <Typography sx={styles.typographyContainer} variant={'h3'}>Leave</Typography>
                    <Divider sx={{ mb: '20px' }}/>
                    <Box sx={styles.contentContainer}>
                        <PreferenceButton variant={'concede'} text={'Leave game'} buttonFnc={handleLeaveSpectatorMode}/>
                        <Typography sx={styles.typeographyStyle}>
                            Stop watching the game and return to the home screen.
                        </Typography>
                    </Box>
                </Box>
            ):(
                <Box sx={styles.functionContainer}>
                    <Typography sx={styles.typographyContainer} variant={'h3'}>Concede</Typography>
                    <Divider sx={{ mb: '20px' }}/>
                    <Box sx={styles.contentContainer}>
                        <PreferenceButton
                            variant={'concede'}
                            text={confirmConcede ? 'Are you sure?' : 'Concede Game'}
                            buttonFnc={handleConcede}
                            sx={{ minWidth: '140px' }}
                        />
                        <Typography sx={styles.typeographyStyle}>
                            Yield current game. This game will count as a loss.
                        </Typography>
                    </Box>
                </Box>
            )}
            {/* Bo3 Score Section */}
            {isBo3Mode && gameState?.players && (
                <Bo3ScoreDisplay
                    currentGameNumber={currentGameNumber}
                    winsPerPlayer={winsPerPlayer}
                    players={gameState.players}
                    connectedPlayer={connectedPlayer}
                    isBo3SetComplete={isBo3SetComplete}
                    setEndResult={setEndResult}
                    isSpectator={isSpectator}
                    getOpponent={getOpponent}
                    playerNames={winHistory?.playerNames}
                />
            )}
            {(isDev || gameState.undoEnabled) && isPrivateLobby && (
                <Box sx={{ ...styles.functionContainer, mb: '0px' }}>
                    <Typography sx={styles.typographyContainer} variant={'h3'}>Advanced Undo</Typography>
                    <Divider sx={{ mb: '20px' }}/>
                    <Box sx={{ ...styles.contentContainer, mb: '20px' }}>
                        <PreferenceButton
                            variant={'standard'}
                            text={'Action Phase'}
                            buttonFnc={handleUndoAction}
                            disabled={!canSendUndo(actionPhaseUndo)}
                            sx={{ minWidth: '140px' }}
                        />
                        <Typography sx={styles.typeographyStyle}>
                            {phaseUndoDescription(PhaseName.Action, actionPhaseUndo)}
                        </Typography>
                    </Box>
                    <Box sx={styles.contentContainer}>
                        <PreferenceButton
                            variant={'standard'}
                            text={'Regroup Phase'}
                            buttonFnc={handleUndoRegroup}
                            disabled={!canSendUndo(regroupPhaseUndo)}
                            sx={{ minWidth: '140px' }}
                        />
                        <Typography sx={styles.typeographyStyle}>
                            {phaseUndoDescription(PhaseName.Regroup, regroupPhaseUndo)}
                        </Typography>
                    </Box>
                </Box>
            )}
        </>
    );
}
export default CurrentGameTab;
