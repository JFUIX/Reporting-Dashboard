import { randomBytes } from 'node:crypto';
import { sha256 } from './snapshot.mjs';

const name = process.argv[2];
if (!name || !/^[A-Za-z0-9._@-]{1,80}$/.test(name)) throw new Error('Supply a username consisting of letters, digits, dot, underscore, @ or hyphen.');
const password = randomBytes(32).toString('base64url');
console.log(JSON.stringify({ username: name, password, hash: sha256(password) }, null, 2));
