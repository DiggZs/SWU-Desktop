'use client';
import React, { useState } from 'react';
import NextLink from 'next/link';
import { usePathname } from 'next/navigation';
import { Box, ButtonBase, Link as MuiLink, Menu, MenuItem } from '@mui/material';
import ExpandMoreIcon from '@mui/icons-material/ExpandMore';
import { appHeaderHeight, homeColors, rulesDocuments } from '@/app/_components/LocalHome/localHomeTheme';

interface INavItem {
    label: string;
    href: string;

    /** Whether a page belongs to this item, so the item is shown as the current one there. */
    isCurrent: (path: string) => boolean;
}

/**
 * Every destination, in one fixed order. Nothing is added or taken away from page to page: the current page's item
 * is marked instead, so each item is always in the same place.
 */
const navItems: INavItem[] = [
    { label: 'Play', href: '/', isCurrent: (path) => path === '/' || path === '/play' || path === '/lobby' },
    { label: 'Decks', href: '/DeckPage', isCurrent: (path) => path.startsWith('/DeckPage') },
    { label: 'Simulator', href: '/simulator', isCurrent: (path) => path === '/simulator' },
    { label: 'My games', href: '/history', isCurrent: (path) => path === '/history' },
    { label: 'Card support', href: '/Unimplemented', isCurrent: (path) => path === '/Unimplemented' },
];

const preferencesItem: INavItem = { label: 'Preferences', href: '/Preferences', isCurrent: (path) => path === '/Preferences' };

/**
 * The one header of SWU Desktop, the same on every page outside a game: the name (back to Play) and the main menu.
 * Styled after Karabast's own navigation (a dark rounded bar of white links over the star field). Sized in pixels so
 * it does not change size between pages that scale their text differently.
 */
const AppHeader: React.FC = () => {
    const pathname = usePathname() ?? '/';
    const [rulesAnchor, setRulesAnchor] = useState<HTMLElement | null>(null);

    const renderItem = (item: INavItem) => {
        const current = item.isCurrent(pathname);
        return (
            <MuiLink
                key={item.href}
                component={NextLink}
                href={item.href}
                sx={styles.link(current)}
                aria-current={current ? 'page' : undefined}
            >
                {item.label}
            </MuiLink>
        );
    };

    return (
        <Box component="header" sx={styles.bar}>
            <MuiLink component={NextLink} href="/" sx={styles.wordmark} aria-label="SWU Desktop: Play">
                <Box component="img" src="/swu-desktop-eye.svg" alt="" sx={styles.logo} />
                SWU DESKTOP
            </MuiLink>
            <Box component="nav" sx={styles.nav} aria-label="Main">
                {navItems.map(renderItem)}
                <ButtonBase
                    sx={styles.link(false)}
                    onClick={(event) => setRulesAnchor(event.currentTarget)}
                    aria-haspopup="menu"
                    aria-expanded={!!rulesAnchor}
                >
                    Rules
                    <ExpandMoreIcon sx={{ fontSize: '18px', marginLeft: '2px' }} />
                </ButtonBase>
                <Box sx={styles.divider} aria-hidden="true" />
                {renderItem(preferencesItem)}
            </Box>
            <Menu
                anchorEl={rulesAnchor}
                open={!!rulesAnchor}
                onClose={() => setRulesAnchor(null)}
                anchorOrigin={{ vertical: 'bottom', horizontal: 'right' }}
                transformOrigin={{ vertical: 'top', horizontal: 'right' }}
            >
                {rulesDocuments.map((document) => (
                    <MenuItem key={document.href} component="a" href={document.href} target="_blank" rel="noopener" onClick={() => setRulesAnchor(null)}>
                        {document.label}
                    </MenuItem>
                ))}
            </Menu>
        </Box>
    );
};

// ----------------Styles----------------//
const styles = {
    bar: {
        position: 'sticky',
        top: 0,
        zIndex: 1100,
        height: appHeaderHeight,
        flex: '0 0 auto',
        display: 'flex',
        alignItems: 'center',
        gap: '24px',
        padding: '0 24px',
        fontSize: '16px',
        backgroundColor: 'rgba(0, 0, 0, 0.7)',
        backdropFilter: 'blur(20px)',
        borderBottom: `1px solid ${homeColors.line}`,
        '@media print': { display: 'none' },
    },
    wordmark: {
        flex: '0 0 auto',
        display: 'inline-flex',
        alignItems: 'center',
        gap: '12px',
        fontSize: '26px',
        fontWeight: 700,
        letterSpacing: '0.08em',
        lineHeight: 1,
        color: homeColors.text,
        textDecoration: 'none',
        whiteSpace: 'nowrap',
        '&:hover': { color: homeColors.text, opacity: 0.85 },
        '&:focus-visible': { outline: `2px solid ${homeColors.select}`, outlineOffset: '4px', borderRadius: '4px' },
    },

    /** The app icon's eye, without its tile. */
    logo: {
        display: 'block',
        width: '38px',
        height: '38px',
        flex: '0 0 auto',
    },
    nav: {
        marginLeft: 'auto',
        minWidth: 0,
        display: 'flex',
        alignItems: 'center',
        gap: '2px',
        height: '44px',
        padding: '0 8px',
        borderRadius: '50px',
        backgroundColor: 'rgba(0, 0, 0, 0.4)',
        border: `1px solid ${homeColors.line}`,
        overflowX: 'auto',
        scrollbarWidth: 'none',
        '&::-webkit-scrollbar': { display: 'none' },
    },
    link: (current: boolean) => ({
        position: 'relative',
        flex: '0 0 auto',
        display: 'inline-flex',
        alignItems: 'center',
        height: '34px',
        padding: '0 14px',
        borderRadius: '17px',
        fontFamily: 'inherit',
        fontSize: '16px',
        fontWeight: 600,
        lineHeight: 1,
        whiteSpace: 'nowrap',
        textDecoration: 'none',
        color: homeColors.text,
        backgroundColor: current ? homeColors.toggleOn : 'transparent',
        transition: 'background-color .15s',
        '&:hover': { color: homeColors.text, backgroundColor: current ? homeColors.toggleOn : homeColors.toggleHover },
        '&:focus-visible': { outline: `2px solid ${homeColors.select}`, outlineOffset: '1px' },
    }),
    divider: {
        flex: '0 0 auto',
        width: '1px',
        height: '22px',
        margin: '0 6px',
        backgroundColor: 'rgba(255, 255, 255, 0.3)',
    },
};

export default AppHeader;
