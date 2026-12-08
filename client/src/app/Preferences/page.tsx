'use client';
import { Box, Typography } from '@mui/material';
import PreferencesComponent from '@/app/_components/_sharedcomponents/Preferences/PreferencesComponent';
import React, { Suspense } from 'react';
import { s3ImageURL } from '@/app/_utils/s3Utils';
import { useSearchParams } from 'next/navigation'
import { useUser } from '../_contexts/User.context';

const PreferencesInner: React.FC = () => {
    const { user } = useUser();
    const searchParams = useSearchParams();
    const initialTab = searchParams?.get('tab') ?? undefined;

    // ----------------------Styles-----------------------------//
    const styles = {
        mainContainer:{
            // the app header (64px) sits above every page
            minHeight: 'calc(100vh - 64px)',
            height: { xs: 'auto', md: 'calc(100vh - 64px)' },
            overflowX: 'hidden',
            overflowY: { xs: 'visible', md: 'hidden' },
            backgroundImage: `url(${s3ImageURL('ui/board-background-1.webp')})`,
            backgroundSize: 'cover',
            backgroundPosition: 'center',
            display:'grid',
        },
        disclaimer: {
            position: { xs: 'relative', md: 'absolute' },
            bottom: { xs: 'auto', md: 0 },
            width: '100%',
            padding: '1rem',
            textAlign: 'center',
            fontSize: '0.90rem',
        }
    };

    return (
        <Box sx={styles.mainContainer}>
            <PreferencesComponent
                sidebarOpen={false}
                isPreferenceOpen={true}
                tabs={user ? ['general','gameOptions','soundOptions','cosmetics'] : ['general','gameOptions','soundOptions']}
                variant={'homePage'}
                initialTab={initialTab}
            />
            <Typography variant="body1" sx={styles.disclaimer}>
                SWU Desktop is in no way affiliated with Disney or Fantasy Flight Games.
                Star Wars characters, cards, logos, and art are property of Disney
                and/or Fantasy Flight Games.
            </Typography>
        </Box>
    );
};

const Preferences: React.FC = () => (
    <Suspense fallback={null}>
        <PreferencesInner />
    </Suspense>
);

export default Preferences;
