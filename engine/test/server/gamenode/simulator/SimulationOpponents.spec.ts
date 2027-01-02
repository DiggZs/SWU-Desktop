import fs from 'fs';
import os from 'os';
import path from 'path';
import { listSimulationOpponents } from '../../../../server/gamenode/sim/SimulationOpponents';
import { SwuGameFormat } from '../../../../server/game/core/Constants';

describe('Simulation opponents', function() {
    let dir: string;

    const writeList = (folder: string, id: string, name: string, author: string) => {
        fs.mkdirSync(path.join(dir, folder), { recursive: true });
        fs.writeFileSync(path.join(dir, folder, `${id}.json`), JSON.stringify({ metadata: { name, author }, leader: { id: 'SOR_001', count: 1 } }));
    };

    beforeEach(function() {
        dir = fs.mkdtempSync(path.join(os.tmpdir(), 'swu-sim-opponents-'));
        writeList('premier', 'aaa', 'Zeta list', 'Writer');
        writeList('premier', 'bbb', 'Alpha list', 'Writer');
        writeList('eternal', 'ccc', 'Eternal list', 'Someone');
        writeList('twinSuns', 'ddd', 'Twin Suns list', 'Someone');
        fs.writeFileSync(path.join(dir, 'premier', 'notes.txt'), 'not a list');
        fs.writeFileSync(path.join(dir, 'sources.json'), JSON.stringify([{ id: 'aaa', team: 'A Team' }]));
    });

    afterEach(function() {
        fs.rmSync(dir, { recursive: true, force: true });
    });

    it('lists the format\'s lists by team, then name, with ids that say where each came from', function() {
        const opponents = listSimulationOpponents(SwuGameFormat.Premier, dir);
        expect(opponents.map((opponent) => [opponent.id, opponent.name, opponent.team])).toEqual([
            ['premier/aaa', 'Zeta list', 'A Team'],
            ['premier/bbb', 'Alpha list', 'Writer'],
        ]);
        expect(opponents[0].decklist.leader.id).toBe('SOR_001');
    });

    it('gives Open the Eternal lists, 1v1 Twin Suns the Twin Suns lists, and other formats none', function() {
        expect(listSimulationOpponents(SwuGameFormat.Open, dir).map((opponent) => opponent.id)).toEqual(['eternal/ccc']);
        expect(listSimulationOpponents(SwuGameFormat.FauxSuns, dir).map((opponent) => opponent.id)).toEqual(['twinSuns/ddd']);
        // a simulation is between two decks: the Twin Suns table of three or four has none
        expect(listSimulationOpponents(SwuGameFormat.TwinSuns, dir)).toEqual([]);
    });

    it('skips a list it cannot read', function() {
        fs.writeFileSync(path.join(dir, 'premier', 'broken.json'), '{ not json');
        expect(listSimulationOpponents(SwuGameFormat.Premier, dir).length).toBe(2);
    });
});
