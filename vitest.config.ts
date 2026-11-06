import { defineConfig } from 'vitest/config';

export default defineConfig({
	test: {
		include: ['tests/**/*.test.ts'],
		// The tests spawn the CLI, git and fake tools: parallel files would compete for CPU and time out.
		fileParallelism: false,
		testTimeout: 30_000
	}
});
