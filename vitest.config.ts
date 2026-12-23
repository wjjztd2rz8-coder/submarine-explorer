import { defineConfig } from 'vitest/config';

declare const process: { env: Record<string, string | undefined> };

export default defineConfig({
  test: {
    environment: 'node',
    // Terrain/prop audits build dense meshes. Limit simultaneous builds so
    // shared runners do not turn CPU contention into individual test timeouts.
    // A 12-core workstation has room for more.
    maxWorkers: process.env.CI ? 2 : 6,
    testTimeout: 120000,
    include: ['tests/unit/**/*.test.ts'],
  },
});
