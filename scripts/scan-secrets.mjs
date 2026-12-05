import fs from 'node:fs';
import path from 'node:path';

const ROOT = process.cwd();
const IGNORE_DIRS = new Set([
  '.git',
  'node_modules',
  '.wrangler',
  'test-results',
  'playwright-report',
  'companion/windows/build',
]);

const FORBIDDEN_FILENAMES = [/^\.dev\.vars$/, /\.dpapi$/i, /\.sqlite$/i, /\.db$/i, /\.pem$/i, /\.key$/i];

const SECRET_PATTERNS = [
  { name: 'Google OAuth client secret', regex: /GOCSPX-[A-Za-z0-9._-]{10,}/g },
  { name: 'Google OAuth access token', regex: /ya29\.[A-Za-z0-9._-]{15,}/g },
  { name: 'Google OAuth refresh token', regex: /1\/\/[A-Za-z0-9._/-]{15,}/g },
  { name: 'Private key block', regex: /-----BEGIN (RSA |EC |OPENSSH |)PRIVATE KEY-----/g },
  { name: 'Personal Gmail exposure', regex: /[A-Za-z0-9._%+-]+@gmail\.com/gi },
  { name: 'Cloudflare API token pattern', regex: /\b[A-Za-z0-9_-]{40}\b.*CLOUDFLARE_API_TOKEN/i },
];

const ALLOWLIST_PATHS = new Set([
  'scripts/scan-secrets.mjs',
  'src/shared/domain/quotaTime.ts',
  'companion/windows/src/Security.cs',
  'companion/windows/src/SelfTest.cs',
  'tests/unit/validationAndSecurity.test.ts',
]);

function walk(dir, files = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    const rel = path.relative(ROOT, full).replace(/\\/g, '/');
    if (entry.isDirectory()) {
      if (IGNORE_DIRS.has(entry.name) || IGNORE_DIRS.has(rel)) continue;
      walk(full, files);
    } else {
      files.push({ full, rel, name: entry.name });
    }
  }
  return files;
}

const findings = [];
for (const file of walk(ROOT)) {
  if (FORBIDDEN_FILENAMES.some((re) => re.test(file.name))) {
    findings.push(`Forbidden secret/runtime file present: ${file.rel}`);
    continue;
  }
  if (ALLOWLIST_PATHS.has(file.rel)) continue;
  if (/\.(png|jpg|jpeg|webp|woff|woff2|zip|exe|ico)$/i.test(file.name)) continue;

  const content = fs.readFileSync(file.full, 'utf8');
  for (const pat of SECRET_PATTERNS) {
    pat.regex.lastIndex = 0;
    if (pat.regex.test(content)) {
      findings.push(`Potential ${pat.name} in ${file.rel}`);
    }
  }
}

if (findings.length > 0) {
  console.error('Secret scan failed:');
  for (const f of findings) console.error(' -', f);
  process.exit(1);
}

console.log('Secret scan passed: 0 leaks detected.');
