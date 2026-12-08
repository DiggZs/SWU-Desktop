import * as React from 'react';
import { useGame } from '@/app/_contexts/Game.context';
import EndGameOptions from '@/app/_components/_sharedcomponents/Preferences/_subComponents/EndGameOptions';
import { MatchmakingType } from '@/app/_constants/constants';

function EndGameTab() {
    // handle change based on what the match is.
    const { lobbyState } = useGame();
    const gameType = lobbyState?.gameType || MatchmakingType.PrivateLobby;

    return <EndGameOptions gameType={gameType} />;
}
export default EndGameTab;
