import { defineConfig } from 'vitest/config';

// A small suite of things that break real players: saves, missions, scanning, terrain, startup.
// Looks, wording and layout are judged by playing, not by tests.
export default defineConfig({
  test: {
    environment: 'node',
    maxWorkers: 4,
    testTimeout: 30000,
    include: ['tests/unit/**/*.test.ts'],
  },
});
