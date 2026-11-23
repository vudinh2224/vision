process.env.QLTA_TEST = '1';
process.env.QLTA_TEST_CHANNEL ||= 'msedge';
console.log(`[E2E] QLTA_TEST=1; channel=${process.env.QLTA_TEST_CHANNEL}; browserPath=${process.env.QLTA_BROWSER_PATH || '(Playwright channel)'}`);
await import('./run-e2e-groups.mjs');
