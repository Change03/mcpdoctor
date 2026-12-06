/**
 * Secret detection for MCP configuration files.
 *
 * MCP configs are checked into dotfiles directories and pasted into issues, so a
 * literal token in them is both a credential leak and a rotation problem.
 * We match known token prefixes plus a few structural patterns (Bearer headers,
 * URLs with credentials), and never print the whole secret back.
 *
 * Zero dependencies, browser-safe.
 */

export const SECRET_PATTERNS = [
  { id: 'openai', label: 'OpenAI API key', re: /\bsk-(?!ant-)(?:proj-|svcacct-|admin-)?[A-Za-z0-9_-]{16,}/g, severity: 'error' },
  { id: 'anthropic', label: 'Anthropic API key', re: /\bsk-ant-[A-Za-z0-9_-]{16,}/g, severity: 'error' },
  { id: 'github-pat', label: 'GitHub token', re: /\b(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{20,}\b/g, severity: 'error' },
  { id: 'github-fine', label: 'GitHub fine-grained token', re: /\bgithub_pat_[A-Za-z0-9_]{20,}\b/g, severity: 'error' },
  { id: 'slack', label: 'Slack token', re: /\bxox[abposr]-[A-Za-z0-9-]{10,}\b/g, severity: 'error' },
  { id: 'google', label: 'Google API key', re: /\bAIza[0-9A-Za-z_-]{30,}\b/g, severity: 'error' },
  { id: 'aws-akid', label: 'AWS access key id', re: /\bAKIA[0-9A-Z]{16}\b/g, severity: 'error' },
  { id: 'aws-secret', label: 'AWS secret access key', re: /\b(?=[A-Za-z0-9/+=]{40}\b)[A-Za-z0-9/+=]{40}\b/g, severity: 'warning' },
  { id: 'gitlab', label: 'GitLab token', re: /\bglpat-[A-Za-z0-9_-]{16,}\b/g, severity: 'error' },
  { id: 'stripe', label: 'Stripe key', re: /\b(?:sk|rk)_(?:live|test)_[A-Za-z0-9]{16,}\b/g, severity: 'error' },
  { id: 'bearer', label: 'Literal Bearer token', re: /\bBearer\s+(?!\$)[A-Za-z0-9._~+/-]{20,}=*/g, severity: 'error' },
  { id: 'basic-auth', label: 'Basic auth header', re: /\bBasic\s+(?!\$)[A-Za-z0-9+/]{16,}=*/g, severity: 'error' },
  { id: 'jwt', label: 'JSON Web Token', re: /\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\b/g, severity: 'error' },
  { id: 'url-credential', label: 'Password in URL', re: /\b[a-z][a-z0-9+.-]*:\/\/[^\s:/@]+:[^\s:/@]+@[^\s/]+/gi, severity: 'error' },
  { id: 'private-key', label: 'Private key block', re: /-----BEGIN (?:RSA |EC |OPENSSH |PGP )?PRIVATE KEY-----/g, severity: 'error' },
];

/** Keep enough to recognise the token, never enough to use it. */
export function maskSecret(value) {
  const str = String(value);
  if (str.length <= 8) return '*'.repeat(str.length);
  return `${str.slice(0, 4)}${'*'.repeat(Math.min(12, Math.max(4, str.length - 8)))}${str.slice(-2)}`;
}

/**
 * Find secrets in a string.
 * @returns {Array<{id,label,severity,index,length,masked,excerpt}>}
 */
export function findSecrets(value, patterns = SECRET_PATTERNS) {
  if (typeof value !== 'string' || value.length === 0) return [];
  const hits = [];
  for (const pattern of patterns) {
    const re = new RegExp(pattern.re.source, pattern.re.flags.includes('g') ? pattern.re.flags : `${pattern.re.flags}g`);
    let m;
    while ((m = re.exec(value)) !== null) {
      if (m[0].length === 0) {
        re.lastIndex += 1;
        continue;
      }
      // A placeholder or an already-redacted value is not a secret.
      if (m[0].includes('${') || /^\*+$/.test(m[0])) continue;
      hits.push({
        id: pattern.id,
        label: pattern.label,
        severity: pattern.severity,
        index: m.index,
        length: m[0].length,
        masked: maskSecret(m[0]),
        value: m[0],
      });
    }
  }
  return hits.sort((a, b) => a.index - b.index);
}

/** The environment variable name a secret should be extracted to. */
export function suggestEnvName(serverName, context, secretId) {
  const server = String(serverName || 'MCP').replace(/[^A-Za-z0-9]+/g, '_').replace(/^_+|_+$/g, '').toUpperCase();
  const map = {
    openai: 'OPENAI_API_KEY',
    anthropic: 'ANTHROPIC_API_KEY',
    'github-pat': 'GITHUB_TOKEN',
    'github-fine': 'GITHUB_TOKEN',
    slack: 'SLACK_BOT_TOKEN',
    google: 'GOOGLE_API_KEY',
    'aws-akid': 'AWS_ACCESS_KEY_ID',
    'aws-secret': 'AWS_SECRET_ACCESS_KEY',
    gitlab: 'GITLAB_TOKEN',
    stripe: 'STRIPE_API_KEY',
    bearer: 'AUTH_TOKEN',
    'basic-auth': 'AUTH_BASIC',
    jwt: 'JWT_TOKEN',
    'url-credential': 'DATABASE_URL',
    'private-key': 'PRIVATE_KEY',
  };
  if (context === 'headers' && (secretId === 'bearer' || secretId === 'jwt')) return map[secretId];
  if (map[secretId]) return map[secretId];
  const upperContext = String(context || 'VALUE').replace(/[^A-Za-z0-9]+/g, '_').toUpperCase();
  return `${server}_${upperContext}`;
}
