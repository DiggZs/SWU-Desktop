'use client';
import React, { createContext, useContext, useEffect, useState } from 'react';
import { Box, Popover } from '@mui/material';
import { s3CardImageURL } from '@/app/_utils/s3Utils';
import { useCardImageLocale } from '@/app/_contexts/CardImageLocale.context';
import { ISetCode } from '@/app/_components/_sharedcomponents/Cards/CardTypes';

/** Where a card's picture is filed, by the title a simulation report uses ("Title, Subtitle"). */
export interface ICardImageRef {
    setId: { set: string; number: number };
    types: string[];
}

const CardImagesContext = createContext<Record<string, ICardImageRef>>({});

/**
 * Asks the game server once where the pictures of these cards are, for {@link CardName} to show them on hover.
 * Names it does not know (tokens, say) are left out and show no picture.
 */
export function useCardImageRefs(titles: string[]): Record<string, ICardImageRef> {
    const [refs, setRefs] = useState<Record<string, ICardImageRef>>({});
    const key = [...new Set(titles)].sort().join('\n');
    useEffect(() => {
        if (!key) {
            return;
        }
        let stopped = false;
        fetch(`${process.env.NEXT_PUBLIC_ROOT_URL}/api/simulations/card-images`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ titles: key.split('\n') }),
            credentials: 'include',
        })
            .then((response) => (response.ok ? response.json() : null))
            .then((result) => {
                if (!stopped && result?.cards) {
                    setRefs(result.cards as Record<string, ICardImageRef>);
                }
            })
            .catch(() => null);
        return () => {
            stopped = true;
        };
    }, [key]);
    return refs;
}

export const CardImagesProvider: React.FC<{ refs: Record<string, ICardImageRef>; children: React.ReactNode }> = ({ refs, children }) => (
    <CardImagesContext.Provider value={refs}>{children}</CardImagesContext.Provider>
);

/** A card's name that shows the card's picture while the pointer is over it (or it has the keyboard focus). */
export const CardName: React.FC<{ title: string }> = ({ title }) => {
    const ref = useContext(CardImagesContext)[title];
    const locale = useCardImageLocale();
    const [anchor, setAnchor] = useState<HTMLElement | null>(null);
    if (!ref) {
        return <>{title}</>;
    }

    const isLeader = ref.types.includes('leader');
    const card: ISetCode = { setId: ref.setId, type: ref.types[0] ?? 'unit', types: ref.types, id: '' };
    const show = (event: React.SyntheticEvent<HTMLElement>) => setAnchor(event.currentTarget);
    const hide = () => setAnchor(null);
    return (
        <>
            <Box component="span" sx={styles.name} tabIndex={0} onMouseEnter={show} onMouseLeave={hide} onFocus={show} onBlur={hide} aria-haspopup="true">
                {title}
            </Box>
            <Popover
                open={!!anchor}
                anchorEl={anchor}
                onClose={hide}
                disableRestoreFocus
                disableScrollLock
                sx={{ pointerEvents: 'none' }}
                anchorOrigin={{ vertical: 'center', horizontal: 'right' }}
                transformOrigin={{ vertical: 'center', horizontal: 'left' }}
                slotProps={{ paper: { sx: styles.paper } }}
            >
                <Box component="img" src={s3CardImageURL(card, locale)} alt={title} sx={styles.image(isLeader)} />
            </Popover>
        </>
    );
};

// ----------------Styles----------------//
const styles = {
    name: {
        cursor: 'help',
        textDecoration: 'underline dotted',
        textUnderlineOffset: '3px',
        textDecorationColor: 'rgba(255, 255, 255, 0.35)',
        '&:hover, &:focus-visible': { textDecorationColor: 'currentColor', outline: 'none' },
    },
    paper: { backgroundColor: 'transparent', boxShadow: 'none', marginLeft: '0.75rem', overflow: 'visible' },
    image: (isLeader: boolean) => ({
        display: 'block',
        width: isLeader ? '24rem' : '17rem',
        maxWidth: '80vw',
        borderRadius: '0.6rem',
        boxShadow: '0 8px 30px rgba(0, 0, 0, 0.6)',
    }),
};
