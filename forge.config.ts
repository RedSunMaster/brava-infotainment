import { cp } from 'node:fs/promises';
import path from 'node:path';
import type { ForgeConfig } from '@electron-forge/shared-types';
import { MakerSquirrel } from '@electron-forge/maker-squirrel';
import { MakerZIP } from '@electron-forge/maker-zip';
import { MakerDeb } from '@electron-forge/maker-deb';
import { MakerRpm } from '@electron-forge/maker-rpm';
import { AutoUnpackNativesPlugin } from '@electron-forge/plugin-auto-unpack-natives';
import { WebpackPlugin } from '@electron-forge/plugin-webpack';
import { FusesPlugin } from '@electron-forge/plugin-fuses';
import { FuseV1Options, FuseVersion } from '@electron/fuses';

import { mainConfig } from './webpack.main.config';
import { rendererConfig, preloadConfig } from './webpack.renderer.config';

const config: ForgeConfig = {
  packagerConfig: {
    asar: true,
    // The offline map's fonts and icons, served by brava-map:// (offlineMapsMain.ts).
    extraResource: ['./public/map'],
    // The app runs on castLabs' Electron (the "+wvcus" builds, with Widevine for Spotify playback). Those builds are not on the standard
    // Electron downloads page, so package from the same place node_modules/electron installs them from (see its install.js).
    download: { mirrorOptions: { mirror: 'https://github.com/castlabs/electron-releases/releases/download/' } },
  },
  hooks: {
    // The natural voice runs in a process of its own with a native library, which cannot be loaded from inside app.asar, so
    // both go beside it (src/voiceMain.ts starts them from there). Only this computer's build of the library is taken.
    packageAfterCopy: async (_config, buildPath, _electronVersion, platform, arch) => {
      const voice = path.resolve(buildPath, '..', 'voice');
      const copy = (from: string, to: string) => cp(path.resolve(__dirname, from), path.join(voice, to), { recursive: true });
      await copy('src/voice/voiceProcess.js', 'voiceProcess.js');
      await copy('node_modules/onnxruntime-common', 'node_modules/onnxruntime-common');
      for (const part of ['package.json', 'dist', `bin/napi-v3/${platform}/${arch}`]) await copy(`node_modules/onnxruntime-node/${part}`, `node_modules/onnxruntime-node/${part}`);
    },
  },
  rebuildConfig: {},
  makers: [
    new MakerSquirrel({}),
    new MakerZIP({}, ['darwin']),
    new MakerRpm({}),
    new MakerDeb({}),
  ],
  plugins: [
    new AutoUnpackNativesPlugin({}),
    new WebpackPlugin({
      port: Number(process.env.BRAVA_DEV_PORT ?? 3000),
      loggerPort: Number(process.env.BRAVA_LOGGER_PORT ?? 9000),
      mainConfig,
      renderer: {
        config: rendererConfig,
        entryPoints: [
          {
            html: './src/index.html',
            js: './src/renderer.tsx',
            name: 'main_window',
            preload: {
              js: './src/preload.ts',
              config: preloadConfig,
            },
          },
        ],
      },
    }),
    // Fuses are used to enable/disable various Electron functionality
    // at package time, before code signing the application
    new FusesPlugin({
      version: FuseVersion.V1,
      [FuseV1Options.RunAsNode]: false,
      [FuseV1Options.EnableCookieEncryption]: true,
      [FuseV1Options.EnableNodeOptionsEnvironmentVariable]: false,
      [FuseV1Options.EnableNodeCliInspectArguments]: false,
      [FuseV1Options.EnableEmbeddedAsarIntegrityValidation]: true,
      [FuseV1Options.OnlyLoadAppFromAsar]: true,
    }),
  ],
};

export default config;
