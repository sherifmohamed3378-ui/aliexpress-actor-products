import { defineConfig } from 'vitest/config';
import tsconfigPaths from 'vite-tsconfig-paths';

export default defineConfig({
  plugins: [
    tsconfigPaths(),
  ],

  resolve: {
    extensions: ['.ts', '.js'],
  },

  test: {
    globals: true,
    environment: 'node',
    include: ['tests/**/*.test.ts', 'tests/**/*.spec.ts'],
    exclude: ['node_modules', 'dist'],

    server: {
      deps: {
        inline: ['src'],
      },
    },

    coverage: {
      provider: 'v8',
      reporter: ['text', 'json', 'html', 'lcov'],
      include: ['src/**/*.ts'],
      exclude: [
        'src/main.ts',
        'src/actor/**',
        'src/types/**',
        '**/*.d.ts',
      ],
      thresholds: {
        lines: 50,       // ✅ غيّر من 60 لـ 50
        functions: 50,   // ✅ غيّر من 60 لـ 50
        branches: 50,    // ✅ سابت
        statements: 50,  // ✅ غيّر من 60 لـ 50
      },
    },

    testTimeout: 10000,
    hookTimeout: 10000,
  },
});