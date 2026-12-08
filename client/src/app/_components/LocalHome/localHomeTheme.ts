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
    seats: ['#e5534b', '#e0a030', '#b06fe0'],
};

/** The background of SWU Desktop's own screens: the star field Karabast's Decks and Preferences pages use. */
export const pageBackground = s3ImageURL('ui/board-background-1.webp');

export interface IFormatInfo {
    format: SwuGameFormat;
    name: string;
    players: string;
    summary: string;
}

/** The formats offered up front, in the order they are shown. */
export const featuredFormats: IFormatInfo[] = [
    { format: SwuGameFormat.Premier, name: 'Premier', players: '1 v 1', summary: 'The standard constructed format: one leader, one base, 50+ cards.' },
    { format: SwuGameFormat.Eternal, name: 'Eternal', players: '1 v 1', summary: 'Constructed with every set legal.' },
    { format: SwuGameFormat.TwinSuns, name: 'Twin Suns', players: '3-4 players', summary: 'Free-for-all: two leaders, an 80+ card deck with one copy of each card.' },
];

/** The remaining formats the game server knows, behind "More formats". */
export const otherFormats: IFormatInfo[] = [
    { format: SwuGameFormat.Open, name: 'Open', players: '1 v 1', summary: 'Anything goes, including cards that are not released yet.' },
    { format: SwuGameFormat.Limited, name: 'Limited', players: '1 v 1', summary: 'Sealed and draft decks: 30+ cards.' },
    { format: SwuGameFormat.FauxSuns, name: 'Faux Suns', players: '1 v 1', summary: 'A Twin Suns deck played head to head.' },
];

export const allFormats: IFormatInfo[] = [...featuredFormats, ...otherFormats];

/** Set in session storage by the home screen so the lobby readies up and starts a game against AI players by itself. */
export const autoStartKey = 'swuDesktop.autoStart';

/** The rules documents kept with the app (public/rules). */
export const rulesDocuments: { label: string; href: string }[] = [
    { label: 'Comprehensive Rules v9.0', href: '/rules/SWU_Comprehensive_Rules_v9.0.pdf' },
    { label: 'Twin Suns counters', href: '/rules/SWU_Twin_Suns_Counters.pdf' },
    { label: 'Doubles (2 v 2) game mode', href: '/rules/SWU_Doubles_Game_Mode_Overview.pdf' },
    { label: 'Quickstart rules', href: '/rules/SWU_Quickstart_Rules_Set2.pdf' },
    { label: 'Comprehensive Event Guide v1.6', href: '/rules/SWU_Comprehensive_Event_Guide_v1.6.pdf' },
];

/**
 * Height of the app header (AppHeader) every page outside a game has at its top. In pixels, not rem: the Play screen
 * scales rem to fit the window, and the header must be the same size on every page.
 */
export const appHeaderHeight = '64px';
