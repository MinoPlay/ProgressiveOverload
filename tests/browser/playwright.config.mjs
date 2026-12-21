import { defineConfig } from '@playwright/test';
import { fileURLToPath } from 'node:url';

const origin = 'http://127.0.0.1:3001';

export default defineConfig({
    testDir: '.',
    outputDir: '../../node_modules/.cache/ascend-browser',
    use: {
        baseURL: origin,
        viewport: { width: 320, height: 800 },
        serviceWorkers: 'block'
    },
    webServer: {
        command: 'node server.js',
        cwd: fileURLToPath(new URL('../../', import.meta.url)),
        url: `${origin}/ascend/index.html`
    }
});
