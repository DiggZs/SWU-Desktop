import fs from 'fs';
import path from 'path';
import { logger } from '../../logger';
import type { ISimulationLimits } from './SimulationTypes';
import { processorShareOf } from './SimulationTypes';

/**
 * Where simulation reports and the daily usage count are kept: `SIM_DATA_DIR`, or `data\simulations` next to the
 * engine folder (this file runs from `engine\build\server\gamenode\sim`).
 */
export function getSimulationDataDir(): string {
    return process.env.SIM_DATA_DIR ?? path.resolve(__dirname, '../../../../../data/simulations');
}

/**
 * The settings file: `SIM_SETTINGS_FILE`, or `engine\simulator-settings.json`. It is read again for every new run, so
 * a change takes effect without restarting the engine. Missing entries take the defaults below, which suit one person
 * running the app on their own computer; a hosted copy should lower them (and set a daily quota) to control costs.
 */
export function getSimulationSettingsFile(): string {
    return process.env.SIM_SETTINGS_FILE ?? path.resolve(__dirname, '../../../../simulator-settings.json');
}

export const defaultSimulationLimits: ISimulationLimits = {
    maxGamesPerRun: 1000,
    dailyGameQuotaPerUser: 0,
    maxSimultaneousRuns: 1,
    maxParallelGames: 4,
    defaultParallelGames: 2,
    defaultProcessorShare: 1,
    maxGameMinutes: 30,
};

function positiveInteger(value: unknown, fallback: number, allowZero = false): number {
    const number = Number(value);
    if (!Number.isInteger(number) || number < (allowZero ? 0 : 1)) {
        return fallback;
    }
    return number;
}

/** The limits as the settings file sets them now. A missing or broken file gives the defaults. */
export function readSimulationLimits(simulationSettingsFile = getSimulationSettingsFile()): ISimulationLimits {
    let fromFile: Partial<Record<keyof ISimulationLimits, unknown>> = {};
    try {
        if (fs.existsSync(simulationSettingsFile)) {
            fromFile = JSON.parse(fs.readFileSync(simulationSettingsFile, 'utf8'));
        }
    } catch (error) {
        logger.warn(`Simulator: could not read ${simulationSettingsFile}, using the default limits`, { error: { message: error.message } });
    }

    const defaults = defaultSimulationLimits;
    const limits: ISimulationLimits = {
        maxGamesPerRun: positiveInteger(fromFile.maxGamesPerRun, defaults.maxGamesPerRun),
        dailyGameQuotaPerUser: positiveInteger(fromFile.dailyGameQuotaPerUser, defaults.dailyGameQuotaPerUser, true),
        maxSimultaneousRuns: positiveInteger(fromFile.maxSimultaneousRuns, defaults.maxSimultaneousRuns),
        maxParallelGames: positiveInteger(fromFile.maxParallelGames, defaults.maxParallelGames),
        defaultParallelGames: positiveInteger(fromFile.defaultParallelGames, defaults.defaultParallelGames),
        defaultProcessorShare: processorShareOf(fromFile.defaultProcessorShare, defaults.defaultProcessorShare),
        maxGameMinutes: positiveInteger(fromFile.maxGameMinutes, defaults.maxGameMinutes),
    };
    limits.defaultParallelGames = Math.min(limits.defaultParallelGames, limits.maxParallelGames);
    return limits;
}
