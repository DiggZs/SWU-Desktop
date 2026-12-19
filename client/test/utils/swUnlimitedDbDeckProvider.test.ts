import { afterEach, describe, expect, it, vi } from 'vitest';
import { SwUnlimitedDbDeckProvider } from '@/app/_utils/deckProviders/SwUnlimitedDbDeckProvider';

// what the site's deck API sends, cut down to a few cards
const respondWith = (deck: object) => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify(deck), { status: 200 })));
};

const fetchDeckAsync = (path: string) => new SwUnlimitedDbDeckProvider().fetchAsync(`https://sw-unlimited-db.com/${path}`);

describe('sw-unlimited-db deck import', () => {
    afterEach(() => {
        vi.unstubAllGlobals();
    });

    it('reads the leader among a Twin Suns deck\'s cards as its second leader', async () => {
        respondWith({
            metadata: { name: 'Kylo + Sidious' },
            leader: { id: 'LOF_001', count: 1 },
            base: { id: 'HMW_024', count: 1 },
            deck: [
                { unit: 'Leader', id: 'HMW_011', count: 1 },
                { unit: 'Unit', id: 'IC27_056', count: 1 },
                { unit: 'Event', id: 'SOR_168', count: 1 },
            ],
        });

        const deck = await fetchDeckAsync('twin-suns-decks/175204');

        expect(deck.leader).toEqual({ id: 'LOF_001', count: 1 });
        expect(deck.secondleader).toEqual({ id: 'HMW_011', count: 1 });
        expect(deck.deck.map((card) => card.id)).toEqual(['IC27_056', 'SOR_168']);
        expect(deck.deckID).toBe('175204');
    });

    it('leaves a one-leader deck as it was sent', async () => {
        const cards = [
            { unit: 'Unit', id: 'IC27_056', count: 3 },
            { unit: 'Event', id: 'SOR_168', count: 2 },
        ];
        respondWith({
            metadata: { name: 'Kylo' },
            leader: { id: 'LOF_001', count: 1 },
            base: { id: 'HMW_024', count: 1 },
            deck: cards,
        });

        const deck = await fetchDeckAsync('decks/1');

        expect(deck.secondleader).toBeUndefined();
        expect(deck.deck).toEqual(cards);
    });
});
