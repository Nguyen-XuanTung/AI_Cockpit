import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

const isLocal = process.argv.includes('--local');
const isRotate = process.argv.includes('--rotate');
const workerName = 'ai-cockpit';
const dbName = 'ai-cockpit-db';

function generateHighEntropyAccessKey() {
  const raw = crypto.randomBytes(24).toString('base64url');
  return `ac_${raw}`;
}

function hashAccessKey(accessKey) {
  const saltHex = crypto.randomBytes(16).toString('hex');
  const digestHex = crypto
    .createHash('sha256')
    .update(`${saltHex}:${accessKey}`, 'utf8')
    .digest('hex');
  return `sha256$${saltHex}$${digestHex}`;
}

function resolveWranglerBin() {
  const binName = process.platform === 'win32' ? 'wrangler.cmd' : 'wrangler';
  const localBin = path.resolve(process.cwd(), 'node_modules', '.bin', binName);
  return fs.existsSync(localBin) ? localBin : binName;
}

function runWrangler(args, stdinValue) {
  const bin = resolveWranglerBin();
  if (process.platform === 'win32') {
    execFileSync('cmd.exe', ['/c', bin, ...args], {
      input: stdinValue,
      stdio: [stdinValue !== undefined ? 'pipe' : 'inherit', 'inherit', 'inherit'],
    });
    return;
  }
  execFileSync(bin, args, {
    input: stdinValue,
    stdio: [stdinValue !== undefined ? 'pipe' : 'inherit', 'inherit', 'inherit'],
  });
}

function updateDevVars(hashValue) {
  const devVarsPath = path.resolve(process.cwd(), '.dev.vars');
  const existing = fs.existsSync(devVarsPath) ? fs.readFileSync(devVarsPath, 'utf8') : '';
  const lines = existing ? existing.split(/\r?\n/) : [];
  let updated = false;
  const nextLines = lines.map((line) => {
    if (line.startsWith('ACCESS_KEY_HASH=')) {
      updated = true;
      return `ACCESS_KEY_HASH=${hashValue}`;
    }
    return line;
  });
  if (!updated) {
    nextLines.push(`ACCESS_KEY_HASH=${hashValue}`);
  }
  fs.writeFileSync(
    devVarsPath,
    `${nextLines.filter((l, i, arr) => i < arr.length - 1 || l !== '').join('\n')}\n`,
    'utf8',
  );
}

function main() {
  const accessKey = generateHighEntropyAccessKey();
  const hashValue = hashAccessKey(accessKey);

  if (isLocal) {
    updateDevVars(hashValue);
  } else {
    console.log(
      isRotate
        ? 'Rotating ACCESS_KEY_HASH on Cloudflare Worker ai-cockpit...'
        : 'Setting ACCESS_KEY_HASH on Cloudflare Worker ai-cockpit...',
    );
    runWrangler(['secret', 'put', 'ACCESS_KEY_HASH', '--name', workerName], hashValue);
    runWrangler([
      'd1',
      'execute',
      dbName,
      '--remote',
      '--command',
      "UPDATE sessions SET revoked_at = datetime('now') WHERE revoked_at IS NULL;",
      '-y',
    ]);
  }

  console.log('AI Cockpit access key configured. Key:', accessKey);
}

main();
