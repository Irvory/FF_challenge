import { generateKeyPairSync } from 'node:crypto';
import { writeFileSync } from 'node:fs';

const subject = process.argv[2];
if (!subject || !/^(mailto:[^\s]+|https:\/\/[^\s]+)$/.test(subject)) {
  throw new Error('Usage: node generate-keys.mjs mailto:admin@example.com');
}
const { privateKey } = generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
const { x, y, d } = privateKey.export({ format: 'jwk' });
const publicKey = Buffer.concat([Buffer.from([4]), Buffer.from(x, 'base64url'), Buffer.from(y, 'base64url')]);
writeFileSync(new URL('vapid-secrets.json', import.meta.url), JSON.stringify({
  VAPID_PUBLIC_KEY: publicKey.toString('base64url'),
  VAPID_PRIVATE_KEY: d,
  VAPID_SUBJECT: subject,
}), { flag: 'wx', mode: 0o600 });
