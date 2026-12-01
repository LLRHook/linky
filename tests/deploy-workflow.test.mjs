import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';

const workflow = readFileSync(new URL('../.github/workflows/deploy.yml', import.meta.url), 'utf8').replace(/\r\n/g, '\n');
const script = workflow.split('        run: |\n')[1].split('\n      - name:')[0].split('\n').map(line => line.slice(10)).join('\n');
const sha = 'a'.repeat(40);
const bash = process.platform === 'win32' ? 'C:/Program Files/Git/bin/bash.exe' : 'bash';

// Execute the real step, replacing only the network boundary. No host or key is used.
function run(mode) {
  const dir = mkdtempSync(join(tmpdir(), 'L3-deploy-'));
  const output = join(dir, 'output'), calls = join(dir, 'calls');
  writeFileSync(output, '');
  writeFileSync(calls, '');
  const mock = `ssh() {
    printf 'CALL\\n' >> "$CALLS"
    printf '%s\\n' "$@" >> "$CALLS"
    case "$MODE" in
      connected) printf 'LINKY_DEPLOYED_SHA=%s\\n' "$DEPLOY_SHA" ;;
      silent-drop) return 255 ;;
      mid-drop) printf 'Deployment started\\n'; return 255 ;;
      marker-drop) printf 'LINKY_DEPLOYED_SHA=%s\\n' "$DEPLOY_SHA"; return 255 ;;
      superseded) printf 'Skipping superseded revision\\n' ;;
      wrong-marker) printf 'LINKY_DEPLOYED_SHA=%040d\\n' 0 ;;
      trailing-output) printf 'LINKY_DEPLOYED_SHA=%s\\nextra output\\n' "$DEPLOY_SHA" ;;
    esac
  }
`;
  try {
    const result = spawnSync(bash, ['--noprofile', '--norc'], { input: mock + script, encoding: 'utf8',
      env: { ...process.env, MODE: mode, CALLS: calls.replaceAll('\\', '/'), GITHUB_OUTPUT: output.replaceAll('\\', '/'),
        RUNNER_TEMP: dir.replaceAll('\\', '/'), DEPLOY_SHA: sha, DEPLOY_HOST: 'invalid.test',
        DEPLOY_KEY: 'test-placeholder', DEPLOY_KNOWN_HOSTS: 'test-placeholder' } });
    assert.ifError(result.error);
    const args = readFileSync(calls, 'utf8').trim().split('\n');
    assert.equal(args.filter(line => line === 'CALL').length, 1, 'never replay an uncertain remote command');
    assert(args.includes('ConnectTimeout=30'), 'thirty-second connect timeout');
    assert(args.includes('ConnectionAttempts=6'), 'six connection-establishment attempts');
    assert.equal(args.at(-1), `deploy ${sha}`);
    assert(args.includes('StrictHostKeyChecking=yes'));
    return { status: result.status, output: readFileSync(output, 'utf8') };
  } finally { rmSync(dir, { recursive: true, force: true }); }
}

test('deploy gives connection establishment about three minutes and confirms the final SHA', () => {
  assert.deepEqual(run('connected'), { status: 0, output: 'verified=true\n' });
});

for (const mode of ['silent-drop', 'mid-drop', 'marker-drop']) {
  test(`deploy does not replay or confirm a failed SSH session: ${mode}`, () => {
    assert.deepEqual(run(mode), { status: 255, output: '' });
  });
}

for (const mode of ['superseded', 'wrong-marker', 'trailing-output']) {
  test(`deploy requires the matching SHA on the last line: ${mode}`, () => {
    assert.deepEqual(run(mode), { status: 0, output: '' });
  });
}

test('deploy job timeout covers the whole connection budget plus the host deploy limit', () => {
  const minutes = Number(workflow.match(/^    timeout-minutes: (\d+)$/m)[1]);
  const connect = Number(script.match(/ConnectTimeout=(\d+)/)[1]);
  const attempts = Number(script.match(/ConnectionAttempts=(\d+)/)[1]);
  const host = readFileSync(new URL('../ops/ssh-deploy.sh', import.meta.url), 'utf8');
  const [, kill, limit] = host.match(/--kill-after=(\d+)s (\d+)m /);
  // OpenSSH waits one second between connection attempts; one minute is left for the runner steps.
  const worstCase = connect * attempts + (attempts - 1) + Number(limit) * 60 + Number(kill) + 60;
  assert(worstCase <= minutes * 60, `${worstCase} s worst case exceeds the ${minutes}-minute job timeout`);
});
