import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { prepareImmutableRelease } from './prepare-immutable-release.mjs';

export const REVIEWED_CONTROLS = Object.freeze([
  'KERYX_REDEPLOY_PRESERVE_HELD_SCHEDULER',
  'KERYX_REDEPLOY_REVIEWED_PM2_CONFIG',
  'KERYX_REDEPLOY_REVIEWED_PM2_SHA256',
  'KERYX_REDEPLOY_EXPECTED_COMMIT',
]);
export const TRANSPORT_CONTROLS = Object.freeze([...REVIEWED_CONTROLS,
  'KERYX_REDEPLOY_ECONOMIC_MIGRATION_CONFIG', 'KERYX_REDEPLOY_ECONOMIC_MIGRATION_SHA256',
  'KERYX_REDEPLOY_STAGED_RELEASE']);
/** These inputs contain no credentials. They must reach bash unchanged before SSH or mutation. */
export function redeployEnvironment(environment, platform = process.platform) {
  const env = { ...environment };
  const selected = REVIEWED_CONTROLS.map(name => env[name] ?? '');
  const reviewed = Boolean(selected[1] || selected[2] || selected[0] === '1');
  if (reviewed && (selected[0] !== '1' ||
    !/^\/root\/\.local\/share\/[a-zA-Z0-9_./-]+\.json$/.test(selected[1]) || selected[1].includes('..') ||
    !/^[a-f0-9]{64}$/.test(selected[2]) || !/^[a-f0-9]{40}$/.test(selected[3])))
    throw new Error('Reviewed redeploy requires all four complete maintenance controls');
  if (!reviewed && (!['', '0'].includes(selected[0]) || selected[3] && !/^[a-f0-9]{40}$/.test(selected[3])))
    throw new Error('Invalid legacy deployment control');
  const economic = TRANSPORT_CONTROLS.slice(4, 6).map(name => env[name] ?? '');
  if ((economic[0] || economic[1]) && (!reviewed ||
    !/^\/root\/\.local\/share\/[a-zA-Z0-9_./-]+\.json$/.test(economic[0]) || economic[0].includes('..') ||
    !/^[a-f0-9]{64}$/.test(economic[1]))) throw new Error('Economic migration requires complete reviewed controls');
  const staged = env.KERYX_REDEPLOY_STAGED_RELEASE ?? '0';
  if (!['0', '1'].includes(staged) || staged === '1' && !reviewed)
    throw new Error('Staged release requires complete reviewed controls');
  if (reviewed && staged !== '1')
    throw new Error('Reviewed redeploy requires a prepared staged release; finish isolated preparation before maintenance');
  if (platform === 'win32') {
    const previous = (env.WSLENV ?? '').split(':').filter(Boolean)
      .filter(entry => !TRANSPORT_CONTROLS.includes(entry.split('/')[0]));
    // Values are already native Linux paths or scalars; never translate them with /p.
    env.WSLENV = [...previous, ...TRANSPORT_CONTROLS].join(':');
  }
  return env;
}
export function verifyRedeployTransport(env, probe = spawnSync) {
  const result = probe('bash', ['-c', 'for name in "$@"; do printf "%s\\n" "${!name-}"; done',
    'keryx-redeploy-preflight', ...TRANSPORT_CONTROLS], { env, encoding: 'utf8', windowsHide: true });
  const expected = TRANSPORT_CONTROLS.map(name => env[name] ?? '').join('\n') + '\n';
  if (result.error || result.signal || result.status !== 0 || result.stdout !== expected || result.stderr)
    throw new Error('Redeploy maintenance controls did not reach bash unchanged; no deployment started');
}
export async function runRedeploy(environment = process.env, launch = spawn, probe = spawnSync) {
  const env = redeployEnvironment(environment);
  verifyRedeployTransport(env, probe);
  const child = launch('bash', ['scripts/redeploy-vps.sh'], { env, stdio: 'inherit', windowsHide: true });
  return await new Promise((resolve, reject) => {
    child.once('error', reject);
    child.once('close', (code, signal) => signal ? reject(new Error('Redeploy terminated; inspect retained evidence')) : resolve(code ?? 1));
  });
}
/** Host-local entry shared by cutover and boot. Only the inspected immutable
 * controller may consume the protected server1 environment and role grants. */
export function nativeSuccessorCommand(args, entry) {
  const match = /^\/root\/\.local\/share\/keryx-releases\/([a-f0-9]{40})\/source\/scripts\/redeploy\.mjs$/.exec(entry);
  const [original, originalHash, renewal, renewalHash, prepHash, successor, successorHash, mode] = args;
  const protectedJson = file => typeof file === 'string' && /^\/root\/\.local\/share\/keryx-private-release-archives\/[A-Za-z0-9_/-]+\/[A-Za-z0-9_-]+\.json$/.test(file) && path.posix.resolve(file) === file;
  if (!match || ![7,8].includes(args.length) || ![original,renewal,successor].every(protectedJson) ||
      ![originalHash,renewalHash,prepHash,successorHash].every(hash => typeof hash === 'string' && /^[a-f0-9]{64}$/.test(hash)) ||
      (args.length === 8 && !['--verify-only','--verify-predecessor'].includes(mode)))
    throw Error('Invalid native successor boot controls');
  const source = path.posix.dirname(path.posix.dirname(entry));
  return ['--nonblock','/run/lock/keryx-server1-public-admission.lock',
    '/usr/bin/node','--env-file=/root/keryx/.env.local','--import',source+'/node_modules/tsx/dist/loader.mjs',
    source+'/scripts/postgres/server1-native-bootstrap.mts',original,originalHash,'--policy-renewal',renewal,renewalHash,prepHash,
    '--successor',successor,successorHash,...(mode ? [mode] : [])];
}

export async function runRedeployCommand(args, { prepare = prepareImmutableRelease, deploy = runRedeploy } = {}) {
  if (args.length === 0) return deploy();
  if (args[0] === '--activate-native-successor') {
    if (process.platform !== 'linux' || process.getuid() !== 0) throw Error('Successor admission requires server1');
    const argv = nativeSuccessorCommand(args.slice(1), fileURLToPath(import.meta.url));
    const child = spawnSync('/usr/bin/flock', argv, {cwd:'/root/keryx',stdio:'inherit',env:{PATH:'/usr/bin:/bin',HOME:'/root'}});
    if (child.error || child.signal || child.status === null) throw Error('Inspect native successor admission');
    return child.status;
  }
  if (args[0] !== '--prepare-release' || ![6, 7].includes(args.length) ||
      args.length === 7 && args[6] !== '--mainnet-public-build')
    throw Error('Expected --prepare-release REPO RELEASES FULL_COMMIT DEPENDENCIES NPM_CLI [--mainnet-public-build]');
  const [repo, releasesDir, commit, dependencies, npmCli] = args.slice(1);
  for (const directory of [repo, releasesDir, dependencies, npmCli])
    if (!path.isAbsolute(directory)) throw Error('Preparation requires absolute native paths');
  // Accept portable absolute Windows spelling; the staging API still verifies
  // canonical roots, nonsymlink ancestors and source/release separation.
  return prepare({ repo: path.resolve(repo), releasesDir: path.resolve(releasesDir), commit,
    dependencies: path.resolve(dependencies), npmCli: path.resolve(npmCli),
    ...(args.length === 7 ? { mainnetPublicBuild: true } : {}) });
}
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  runRedeployCommand(process.argv.slice(2)).then(result => {
    if (typeof result === 'number') process.exitCode = result;
    else console.log(JSON.stringify(result));
  }).catch(error => { console.error(error.message); process.exitCode = 1; });
}
