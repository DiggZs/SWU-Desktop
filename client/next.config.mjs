import path from 'path';
import { fileURLToPath } from 'url';

const clientDir = path.dirname(fileURLToPath(import.meta.url));

// SWU-Desktop: the local app's production build (toolsuild-client.cmd). See scripts/localAppModeLoader.js.
const localBuild = process.env.SWU_LOCAL_BUILD === 'true';
const buildCpus = Number(process.env.SWU_BUILD_CPUS);

/** @type {import('next').NextConfig} */
const nextConfig = {
    // SWU-Desktop: the production build is kept apart from the dev server's .next, so building never disturbs a running app
    distDir: process.env.NEXT_DIST_DIR || '.next',
    // SWU-Desktop: the local build also leaves a copy that runs on its own (with only the modules it needs), for the
    // package that installs the app on another computer (tools/package)
    ...(localBuild ? { output: 'standalone' } : {}),
    ...(Number.isInteger(buildCpus) && buildCpus > 0 ? { experimental: { cpus: buildCpus } } : {}),
    images: {
        domains: ['karabast-data.s3.amazonaws.com'],
        // SWU-Desktop: images are shown as they are, read by the window straight from the image store (like Karabast
        // in a browser) or from a local mirror if NEXT_PUBLIC_LOCAL_ASSETS_PATH is set, never re-encoded by the
        // interface's server
        unoptimized: localBuild || !!process.env.NEXT_PUBLIC_LOCAL_ASSETS_PATH,
    },
    eslint: {
        // TODO: re-enable linting if we can get vscode to do auto-fixes like with the BE repo setup
        ignoreDuringBuilds: true,
        // `next lint` only covers src/ by default
        dirs: ['src', 'test'],
    },
    webpack(config) {
        if (localBuild) {
            config.module.rules.unshift({
                test: /.(ts|tsx)$/,
                include: path.join(clientDir, 'src'),
                enforce: 'pre',
                use: [{ loader: path.join(clientDir, 'scripts', 'localAppModeLoader.js') }],
            });
        }
        // Add SVGR loader for importing SVGs as React components
        config.module.rules.push({
            test: /\.svg$/,
            use: [
                {
                    loader: '@svgr/webpack',
                    options: {
                        svgoConfig: {
                            plugins: [
                                {
                                    name: 'removeStyleElement',
                                },
                                {
                                    name: 'removeAttrs',
                                    params: {
                                        attrs: 'class',
                                    },
                                },
                                {
                                    name: 'addAttributesToSVGElement',
                                    params: {
                                        attributes: [{ fill: 'currentColor' }],
                                    },
                                },
                            ],
                        },
                    },
                },
            ],
        });
        return config;
    },
};

export default nextConfig;
