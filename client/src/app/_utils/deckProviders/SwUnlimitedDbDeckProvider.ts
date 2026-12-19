import { DeckSource, IDeckCard, IDeckData } from '../deckTypes';
import { DeckProviderBase, IStatusErrorOverride } from './core/DeckProviderBase';
import { DeckFetchErrorReason } from './core/types';

export class SwUnlimitedDbDeckProvider extends DeckProviderBase {
    public override readonly source = DeckSource.SWUnlimitedDB;
    public override readonly displayName = 'sw-unlimited-db.com';
    public override readonly hostNameMatch = 'sw-unlimited-db.com';
    public override readonly tagColor = '#4CFF85';
    public override readonly hiddenFromPublicList = false;
    // Deck Links in the form: https://sw-unlimited-db.com/decks/${deckId} or https://sw-unlimited-db.com/twin-suns-decks/${deckId}
    protected override readonly deckIdRegex = /sw-unlimited-db\.com\/(?:twin-suns-)?decks\/(\d+)\/?$/;

    protected override readonly statusErrorOverrides: Partial<Record<number, IStatusErrorOverride>> = {
        404: {
            reason: DeckFetchErrorReason.NotFound,
            message: 'Deck not found. Make sure it is set to Published on sw-unlimited-db.',
        },
    };

    protected override buildApiUrl(deckId: string): string {
        return `https://sw-unlimited-db.com/umbraco/api/deckapi/get?id=${deckId}`;
    }

    /**
     * sw-unlimited-db sends a Twin Suns deck's second leader as one of the deck cards (`unit: 'Leader'`) and no
     * `secondleader`, so the deck would read as a one-leader deck with a leader among its cards. The leader is moved
     * to `secondleader`, where every other deck site puts it.
     */
    public override async fetchAsync(deckLink: string): Promise<IDeckData> {
        const data = await super.fetchAsync(deckLink);
        const deckCards: (IDeckCard & { unit?: string })[] = Array.isArray(data.deck) ? data.deck : [];
        const leaders = deckCards.filter((card) => card.unit === 'Leader');
        if (!data.secondleader && leaders.length === 1) {
            data.secondleader = { id: leaders[0].id, count: 1 };
            data.deck = deckCards.filter((card) => card !== leaders[0]);
        }
        return data;
    }
}
