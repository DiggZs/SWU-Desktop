import { SwuGameFormat } from '@/app/_constants/constants';
import { s3ImageURL } from '@/app/_utils/s3Utils';

/**
 * Colours of SWU Desktop's own screens, taken from Karabast's design (theme.ts, GradientBorderButton,
 * SegmentedControl, PreferenceButton) so every page reads as one app: translucent black panels on the star field,
 * white text, Karabast blue for what is selected and gold for the one main action. Seat colours match the ones the
 * multiplayer board draws each seat in.
 */
export const homeColors = {
    ink: '#000000',

    /** Karabast's black card (Card variant="black"). */
    panel: 'rgba(0, 0, 0, 0.6)',

    /** Karabast's button fill. */
    panelRaised: '#1E2D32',
    line: 'rgba(255, 255, 255, 0.14)',
    lineStrong: '#595A5B',
    text: '#ffffff',
    textDim: '#b5b5b5',

    /** Karabast blue: the gradient border of its buttons and what is selected. */
    select: '#038FC3',
    selectFill: 'rgba(3, 143, 195, 0.2)',
    selectFillHover: 'rgba(3, 143, 195, 0.3)',

    /** Karabast's segmented control: the track, the chosen option and a hovered one. */
    toggleTrack: '#1B2B38',
    toggleOn: '#557894',
    toggleHover: '#30485C',

    /** Karabast's input fields and menus. */
    field: '#394452',
    fieldHover: '#4C5C71',
    fieldFocus: '#7286A0',

    /** Karabast gold: the main action of a screen, and changes worth noticing. */
    sun: '#E0B54E',
    sunDeep: '#a07f26',
    danger: '#ff6b6b',
    you: '#4f9cf0',
    ally: '#3fc28a',
    seats: ['#ff85c0', '#e0a030', '#b06fe0'],
};

/** The background of SWU Desktop's own screens: the star field Karabast's Decks and Preferences pages use. */
export const pageBackground = s3ImageURL('ui/board-background-1.webp');

export interface IFormatInfo {
    format: SwuGameFormat;
    name: string;
    players: string;
    summary: string;
}

/**
 * The formats offered up front, in the order they are shown: the two-player games in the first row of the Play
 * screen, the four-seat tables (Twin Suns, and Doubles after it) in the second.
 */
export const featuredFormats: IFormatInfo[] = [
    { format: SwuGameFormat.Premier, name: 'Premier', players: '1 v 1', summary: 'The standard constructed format: one leader, one base, 50+ cards.' },
    { format: SwuGameFormat.Eternal, name: 'Eternal', players: '1 v 1', summary: 'Constructed with every set legal.' },
    { format: SwuGameFormat.FauxSuns, name: '1v1 Twin Suns', players: '1 v 1', summary: 'Twin Suns head to head: the same decks, with the Plan and Blast counters.' },
    { format: SwuGameFormat.TwinSuns, name: 'Twin Suns', players: '3-4 players', summary: 'Free-for-all: two leaders, an 80+ card deck with one copy of each card.' },
];

/** The remaining formats the game server knows, behind "More formats". */
export const otherFormats: IFormatInfo[] = [
    { format: SwuGameFormat.Open, name: 'Open', players: '1 v 1', summary: 'Anything goes, including cards that are not released yet.' },
    { format: SwuGameFormat.Limited, name: 'Limited', players: '1 v 1', summary: 'Sealed and draft decks: 30+ cards.' },
];

export const allFormats: IFormatInfo[] = [...featuredFormats, ...otherFormats];


/**
 * The rules, on FFG's own site (opened in the browser): the rules documents are FFG's and are not shipped with the
 * app. The rules page has the Comprehensive Rules, the Quickstart rules and the Doubles overview; the Twin Suns page
 * has the Twin Suns counters and the Comprehensive Event Guide.
 */
export const rulesDocuments: { label: string; href: string }[] = [
    { label: 'Rules documents (Comprehensive, Quickstart, Doubles)', href: 'https://starwarsunlimited.com/how-to-play?chapter=rules' },
    { label: 'Twin Suns rules and counters', href: 'https://starwarsunlimited.com/how-to-play?chapter=twin-suns' },
];

/**
 * Height of the app header (AppHeader) every page outside a game has at its top. In pixels, not rem: the Play screen
 * scales rem to fit the window, and the header must be the same size on every page.
 */
export const appHeaderHeight = '64px';
