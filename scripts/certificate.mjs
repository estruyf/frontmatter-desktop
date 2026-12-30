import { execFileSync } from 'node:child_process';
import { X509Certificate } from 'node:crypto';

const read = (...args) => execFileSync('security', args, { encoding: 'utf8', maxBuffer: 50_000_000, stdio: ['ignore', 'pipe', 'pipe'] });

/** The certificate that is valid the longest: after renewing one there are two with the same name. */
export function certificate() {
  const usable = read('find-identity', '-v', '-p', 'codesigning');
  const all = read('find-certificate', '-a', '-c', 'Developer ID Application', '-p').match(/-----BEGIN[^]+?-----END CERTIFICATE-----/g) ?? [];
  const found = all.map((pem) => new X509Certificate(pem)).map((c) => ({ hash: c.fingerprint.replaceAll(':', ''), until: new Date(c.validTo) })).filter((c) => usable.includes(c.hash));
  return found.sort((a, b) => b.until - a.until)[0];
}
