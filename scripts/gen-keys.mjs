import crypto from 'crypto';
import fs from 'fs';

const { privateKey, publicKey } = crypto.generateKeyPairSync('ec', {
  namedCurve: 'prime256v1',
  publicKeyEncoding: { type: 'spki', format: 'pem' },
  privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
});

const escapePem = (pem) => pem.trim().replace(/\n/g, '\\n');

const envContent = [
  'POSTGRES_USER=civicproof',
  'POSTGRES_PASSWORD=civicproof_dev_pass',
  'POSTGRES_DB=civicproof',
  'GEMINI_API_KEY=PASTE_YOUR_GEMINI_KEY_HERE',
  `CIVICPROOF_PRIVATE_KEY_PEM="${escapePem(privateKey)}"`,
  `CIVICPROOF_PUBLIC_KEY_PEM="${escapePem(publicKey)}"`,
].join('\n') + '\n';

fs.writeFileSync('.env', envContent);
console.log('Created .env with fresh ES256 keypair.');