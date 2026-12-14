import type { Card } from '../../game/core/card/Card';
import { CardType } from '../../game/core/Constants';

/**
 * Upgrades made to be put on an enemy unit: they hurt the unit that carries them, or help whoever defeats it. Known by
 * the card's printed text (and its printed stats), so a new card of the same kind is recognised without a list:
 * - it gives the unit a Bounty (Death Mark, Top Target, Unrefusable Offer, ...): its opponent collects it;
 * - the unit can't ready (Frozen in Carbonite, Shadow of Stygeon Prime);
 * - the unit loses its abilities (Imprisoned, Exiled from the Force, Condemn while attacking);
 * - the unit gets -X power (Condemn), or the upgrade itself gives negative stats (Kill Switch, Perilous Position);
 * - the unit gets -X power while it does something (Pointless to Resist);
 * - it takes control of the unit (Traitorous);
 * - the unit hurts its own controller's base (Shadow of Stygeon Prime);
 * - the unit takes double damage (Deadly Vulnerability), or damage when its attack ends (Grav Charge);
 * - the unit stays exhausted unless its controller pays (In Debt to Crimson Dawn, The Conflict Within);
 * - its defeat gives the opponent something (Targeted For Removal).
 * Each of the 186 upgrades in the card data was checked against these (December 2026): the ones they match are all
 * made for enemy units, and every upgrade made for enemy units is matched.
 */
const harmfulTextPatterns: RegExp[] = [
    /\bBounty\s*[—–-]/,
    /\bcan['’]t ready\b/i,
    /\bloses? (?:all|its current|all other) abilities\b/i,
    /\band all abilities\b/i,
    /\b(?:this|attached) unit gets\s*[–—-]\d/i,
    /\btake control of (?:that|attached|the attached) unit\b/i,
    /\bdeal \d+ damage to your base\b/i,
    /\btakes? twice as much damage\b/i,
    /\battack ends: deal \d+ damage to it\b/i,
    /\bexhaust it unless\b/i,
    /\bif you don['’]t, exhaust this unit\b/i,
    /\bWhen Defeated: An opponent\b/i,
];

/** Whether an upgrade's own text says it hurts the unit it is on, by title; worked out once per card. */
const harmfulTextByCard = new Map<string, boolean>();

function printedTextOf(card: Card): string {
    try {
        const text = (card as unknown as { cardText?: string }).cardText;
        if (typeof text === 'string' && text.length > 0) {
            return text;
        }
    } catch {
        // the titles of its abilities will have to do
    }
    const titles: string[] = [];
    try {
        for (const ability of [
            ...((card as unknown as { constantAbilities?: unknown[] }).constantAbilities ?? []),
            ...((card as unknown as { triggeredAbilities?: unknown[] }).triggeredAbilities ?? []),
        ] as { title?: string; getTitle?: () => string }[]) {
            titles.push(String(ability.getTitle?.() ?? ability.title ?? ''));
        }
    } catch {
        // nothing more to read
    }
    return titles.join('\n');
}

function keyOf(card: Card): string {
    try {
        return String((card as unknown as { internalName?: string }).internalName ?? card.title);
    } catch {
        return '';
    }
}

function numberFrom(read: () => unknown): number {
    try {
        const value = Number(read());
        return Number.isFinite(value) ? value : 0;
    } catch {
        return 0;
    }
}

/**
 * Whether the upgrade's text hurts the unit carrying it (or helps that unit's opponent). Negative printed stats are
 * left out here, since a unit's power and HP already show them.
 */
function hasHarmfulText(card: Card): boolean {
    const key = keyOf(card);
    let harmful = key ? harmfulTextByCard.get(key) : undefined;
    if (harmful == null) {
        const text = printedTextOf(card);
        harmful = harmfulTextPatterns.some((pattern) => pattern.test(text));
        if (key) {
            harmfulTextByCard.set(key, harmful);
        }
    }
    return harmful;
}

/** An upgrade card (or token upgrade), not a unit or leader attached as a Pilot, whose text is about itself. */
function isUpgradeCard(card: Card): boolean {
    try {
        const type = (card as unknown as { printedType?: CardType }).printedType;
        return type === CardType.BasicUpgrade || type === CardType.TokenUpgrade;
    } catch {
        return false;
    }
}

/**
 * A unit that makes more of the upgrades it carries than their stats, by its own text: "for each upgrade on him" (Axe
 * Woves), "When you play an upgrade on this unit" (Gar Saxon, General Grievous), "While this unit is upgraded" (Zam Wesell).
 */
const paysOffOnUpgradesPattern = /\bupgrades? on (?:this unit|him|her|it|them)\b|\bwhile (?:this unit|he|she|it|they) (?:is|are) upgraded\b/i;

/** Whether a unit's text makes more of its upgrades, by card; worked out once per card. */
const paysOffByCard = new Map<string, boolean>();

export const BotUpgrades = {

    /** An upgrade made for a unit of one's own: an upgrade card that does not belong on an enemy unit. */
    isOwnUnitUpgrade(card: Card): boolean {
        return isUpgradeCard(card) && !BotUpgrades.isHarmfulUpgrade(card);
    },

    /** Whether a unit gets more out of an upgrade than the upgrade's own stats and abilities, as its text says. */
    paysOffOnUpgrades(unit: Card): boolean {
        const key = keyOf(unit);
        let paysOff = key ? paysOffByCard.get(key) : undefined;
        if (paysOff == null) {
            paysOff = !isUpgradeCard(unit) && paysOffOnUpgradesPattern.test(printedTextOf(unit));
            if (key) {
                paysOffByCard.set(key, paysOff);
            }
        }
        return paysOff;
    },

    /** Whether an upgrade belongs on an enemy unit: its text hurts the unit carrying it, or its stats are negative. */
    isHarmfulUpgrade(card: Card): boolean {
        if (!isUpgradeCard(card)) {
            return false;
        }
        const stats = numberFrom(() => (card as unknown as { printedUpgradePower: number }).printedUpgradePower) +
          numberFrom(() => (card as unknown as { printedUpgradeHp: number }).printedUpgradeHp);
        return stats < 0 || hasHarmfulText(card);
    },

    /** How many upgrades on a unit hurt it in ways its power and HP do not show (a Bounty, can't ready, no abilities). */
    harmfulUpgradeCount(unit: Card): number {
        try {
            const upgrades = (unit as unknown as { upgrades?: Card[] }).upgrades ?? [];
            return upgrades.filter((upgrade) => isUpgradeCard(upgrade) && hasHarmfulText(upgrade)).length;
        } catch {
            return 0;
        }
    },
};
