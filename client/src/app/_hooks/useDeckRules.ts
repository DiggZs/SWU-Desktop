'use client';
import { useEffect, useMemo, useState } from 'react';
import { fetchExternalDeckListAsync } from '@/app/_utils/deckProviders/core/registry';

/** The deck rules a deck is built to: Twin Suns (two leaders) or the normal rules of the other formats. */
export enum DeckRules {
    TwinSuns = 'twinSuns',
    Normal = 'normal',
}

/** A deck list split by its deck rules, for showing under one heading each. */
export interface IDeckRulesGroup<T> {
    key: DeckRules | 'unknown';
    label: string;
    decks: T[];
}

// what each saved deck is built to, by its deck link: a saved deck keeps only its leader and base, so its rules are
// read from its deck site once and remembered here
// (not under swu_deck_, where every key is taken to be a saved deck)
// ("2": until sw-unlimited-db's second leader was read, its Twin Suns decks were remembered as normal rules, so every
// deck is read once more)
const storeKey = 'deckRulesByLink2';
const replacedStoreKey = 'deckRulesByLink';

// links that could not be read this visit, so they are not asked for again until the app is opened again
const unreadable = new Set<string>();

// how many decks are read from their sites at once
const readersAtOnce = 2;

const readStore = (): Record<string, DeckRules> => {
    try {
        localStorage.removeItem(replacedStoreKey);
        const stored = JSON.parse(localStorage.getItem(storeKey) ?? '{}');
        return stored && typeof stored === 'object' ? stored : {};
    } catch {
        return {};
    }
};

/** The deck rules a deck's data is built to. */
export const rulesOfDeckData = (data: { secondleader?: { id?: string } | null } | null | undefined): DeckRules => (
    data?.secondleader?.id ? DeckRules.TwinSuns : DeckRules.Normal
);

/** Remembers the deck rules of the deck read from `link`, so the deck lists can sort it without reading it again. */
export const rememberDeckRules = (link: string, data: { secondleader?: { id?: string } | null } | null | undefined) => {
    const key = link.trim();
    if (!key || !data) {
        return;
    }
    try {
        const stored = readStore();
        const rules = rulesOfDeckData(data);
        if (stored[key] !== rules) {
            localStorage.setItem(storeKey, JSON.stringify({ ...stored, [key]: rules }));
        }
    } catch {
        // without local storage the deck is read again next time
    }
};

/**
 * The deck rules of each of `links` (by link), and whether some are still being read. A link not read before is read
 * from its deck site in the background, a couple at a time, and remembered.
 */
export const useDeckRules = (links: string[]): { rules: Record<string, DeckRules>; checking: boolean } => {
    const [rules, setRules] = useState<Record<string, DeckRules>>({});
    const [checking, setChecking] = useState(false);
    const wanted = useMemo(() => [...new Set(links.map((link) => link.trim()).filter(Boolean))], [links]);

    useEffect(() => {
        let stopped = false;
        const known = readStore();
        setRules(known);
        const queue = wanted.filter((link) => !known[link] && !unreadable.has(link));
        if (queue.length === 0) {
            setChecking(false);
            return;
        }
        setChecking(true);
        const readNextAsync = async (): Promise<void> => {
            const link = queue.shift();
            if (link == null || stopped) {
                return;
            }
            try {
                rememberDeckRules(link, await fetchExternalDeckListAsync(link));
            } catch {
                unreadable.add(link);
            }
            if (!stopped) {
                setRules(readStore());
            }
            return readNextAsync();
        };
        Promise.all(Array.from({ length: readersAtOnce }, readNextAsync)).finally(() => {
            if (!stopped) {
                setChecking(false);
            }
        });
        return () => {
            stopped = true;
        };
    }, [wanted]);

    return { rules, checking };
};

/**
 * `decks` under a heading for each deck rules, `first` first, keeping their order within each; a deck not yet read
 * (or that could not be) goes last. Empty groups are left out.
 */
export const groupDecksByRules = <T>(
    decks: T[], linkOf: (deck: T) => string, rules: Record<string, DeckRules>, first: DeckRules, checking: boolean
): IDeckRulesGroup<T>[] => {
    const order = first === DeckRules.TwinSuns ? [DeckRules.TwinSuns, DeckRules.Normal] : [DeckRules.Normal, DeckRules.TwinSuns];
    const labels: Record<DeckRules, string> = { [DeckRules.TwinSuns]: 'Twin Suns', [DeckRules.Normal]: 'Normal rules' };
    const groups: IDeckRulesGroup<T>[] = order.map((key) => ({
        key,
        label: labels[key],
        decks: decks.filter((deck) => rules[linkOf(deck).trim()] === key),
    }));
    groups.push({
        key: 'unknown',
        label: checking ? 'Checking deck rules…' : 'Deck rules unknown (the deck site could not be read)',
        decks: decks.filter((deck) => !rules[linkOf(deck).trim()]),
    });
    return groups.filter((group) => group.decks.length > 0);
};

/** Whether `name` matches what was typed in a deck search: every word typed appears in it, in any order. */
export const deckNameMatches = (name: string, search: string): boolean => {
    const words = search.toLowerCase().split(/\s+/).filter(Boolean);
    const lowerName = name.toLowerCase();
    return words.every((word) => lowerName.includes(word));
};
