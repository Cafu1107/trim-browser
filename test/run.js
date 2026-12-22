'use strict';
// Usage: node test/run.js <scenario> [--keep]   Runs the app against a throwaway profile.
const { spawn } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const electron = require('electron');

const scenario = process.argv[2] || 'smoke';
const root = path.join(__dirname, '..');
const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'trim-test-'));
const seedFile = path.join(__dirname, 'scenarios', `${scenario}.seed.json`);
if (fs.existsSync(seedFile)) {
  const seed = JSON.parse(fs.readFileSync(seedFile, 'utf8'));
  for (const [name, data] of Object.entries(seed)) fs.writeFileSync(path.join(profile, `${name}.json`), JSON.stringify(data));
}
// Filter lists are downloaded once and shared by all test runs (each run has a fresh profile).
const adblockCache = process.env.TRIM_ADBLOCK_CACHE || path.join(os.tmpdir(), 'trim-test-adblock');
const shots = process.env.TRIM_SHOTS || path.join(__dirname, 'shots');
// TRIM_INSPECT=<port> opens the main process to a debugger (to see where it hangs)
const child = spawn(electron, [...(process.env.TRIM_INSPECT ? [`--inspect=${process.env.TRIM_INSPECT}`] : []), root], {
  stdio: 'inherit',
  env: { ...process.env, TRIM_TEST: '1', TRIM_PROFILE: profile, TRIM_SCENARIO: scenario, TRIM_SHOTS: shots, TRIM_ADBLOCK_CACHE: adblockCache, ...(scenario === 'drm' ? { TRIM_DRM: '1' } : {}) },
});
child.on('exit', (code) => {
  let result = '';
  try { result = fs.readFileSync(path.join(profile, 'test-result.txt'), 'utf8'); } catch { /* crashed before the end */ }
  if (!process.argv.includes('--keep')) fs.rmSync(profile, { recursive: true, force: true });
  else console.log('profile kept at', profile);
  process.exit(code === 0 && result === 'PASS' ? 0 : 1);
});
