import { defineConfig } from 'vitest/config';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

// api/ ships its own node_modules (standalone deployable package). During
// tests, force the bare specifier to resolve to a single canonical copy
// (the root devDependency) so vi.mock('@anthropic-ai/sdk', ...) in
// test/api.test.js reliably intercepts the import inside api/server.js,
// regardless of Node's nearest-node_modules resolution order.
export default defineConfig({
  resolve: {
    alias: {
      '@anthropic-ai/sdk': path.resolve(__dirname, 'node_modules/@anthropic-ai/sdk')
    }
  }
});
