import fs from 'fs';
import path from 'path';
import { SwuGameFormat } from '../../game/core/Constants';
import type { ISwuDbFormatDecklist } from '../../utils/deck/DeckInterfaces';
import { logger } from '../../logger';

/** A published competitive deck list a gauntlet can play against. */
export interface ISimulationOpponent {

    /** `<format folder>/<swudb id>`, which a gauntlet request names it by. */
    id: string;
    name: string;
    author: string;
    team: string;
    decklist: ISwuDbFormatDecklist;
}

interface IDeckSource {
    id: string;
    author?: string;
    team?: string;
    name?: string;
}

/**
 * The folder of lists for each format. Open allows any card, so the Eternal lists (every set) suit it; 1v1 Twin Suns is
 * played with Twin Suns decks.
 */
const folderByFormat: Partial<Record<SwuGameFormat, string>> = {
    [SwuGameFormat.Premier]: 'premier',
    [SwuGameFormat.Eternal]: 'eternal',
    [SwuGameFormat.Open]: 'eternal',
    [SwuGameFormat.FauxSuns]: 'twinSuns',
};

export function getSimulationOpponentsDir(): string {
    return process.env.SIM_OPPONENTS_DIR ?? path.resolve(__dirname, '../../../../../tools/bench-decks');
}

/**
 * The benchmark deck lists (`tools/bench-decks`, fetched from swudb.com by `tools/fetch-bench-decks.js`) that are legal
 * in `format`, for a gauntlet to choose its opponents from. Read from disk on each call: the folder is small, and a
 * refreshed list shows up without a restart.
 */
export function listSimulationOpponents(format: SwuGameFormat, dir = getSimulationOpponentsDir()): ISimulationOpponent[] {
    const folder = folderByFormat[format];
    if (!folder) {
        return [];
    }

    let sources: IDeckSource[] = [];
    try {
        sources = JSON.parse(fs.readFileSync(path.join(dir, 'sources.json'), 'utf8')) as IDeckSource[];
    } catch {
        // without sources.json the lists still have their own names and authors
    }
    const sourceById = new Map(sources.map((source) => [source.id, source]));

    const opponents: ISimulationOpponent[] = [];
    let files: string[] = [];
    try {
        files = fs.readdirSync(path.join(dir, folder)).filter((file) => file.endsWith('.json'));
    } catch {
        return [];
    }
    for (const file of files) {
        const swudbId = file.slice(0, -'.json'.length);
        try {
            const decklist = JSON.parse(fs.readFileSync(path.join(dir, folder, file), 'utf8')) as ISwuDbFormatDecklist;
            const source = sourceById.get(swudbId);
            opponents.push({
                id: `${folder}/${swudbId}`,
                name: decklist.metadata?.name?.trim() || source?.name || swudbId,
                author: decklist.metadata?.author ?? source?.author ?? '',
                team: source?.team ?? source?.author ?? decklist.metadata?.author ?? '',
                decklist,
            });
        } catch (error) {
            logger.warn(`Simulator: could not read the deck list ${folder}/${file}`, { error: { message: error.message } });
        }
    }
    return opponents.sort((a, b) => a.team.localeCompare(b.team) || a.name.localeCompare(b.name));
}
