import type { PhaseName } from './game/core/Constants';
import type { ICosmeticEntity } from './utils/cosmetics/CosmeticsInterfaces';

const defaultWindows = {
    setup: true,
    action: true,
    regroup: true
};

const defaultSettings = {
    optionSettings: {
        autoSingleTarget: true
    },
};

export interface IUser {
    username: string;
    id: string;

    /** An AI player. The engine only uses this to decide which member of a Doubles team is asked to act first. */
    isBot?: boolean;
    blockList: string[];
    promptedActionWindows: Record<PhaseName, boolean>;
    settings: Partial<{
        optionSettings: Partial<{
            autoSingleTarget: boolean;

            /** The player is asked to click each of their triggered abilities, even when it is the only one waiting. */
            confirmTriggers: boolean;
        }>;
    }>;
    cosmetics?: Partial<{
        cardback: ICosmeticEntity;
        background: ICosmeticEntity;
    }>;
}

export function getUserWithDefaultsSet(user?: Partial<IUser> & Pick<IUser, 'username' | 'id'>): IUser | undefined {
    if (!user) {
        return undefined;
    }

    return {
        blockList: [],
        settings: defaultSettings,
        promptedActionWindows: defaultWindows,
        ...user
    };
}
