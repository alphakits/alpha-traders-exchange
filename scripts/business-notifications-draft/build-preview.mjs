import { readFile, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

const template = await readFile(new URL('./preview.template.html', import.meta.url), 'utf8');
const source = await readFile(new URL('./engine.mjs', import.meta.url), 'utf8');
const placeholder = '/*__ALPHA_ENGINE__*/';
if (template.split(placeholder).length !== 2) throw new Error('Exactly one engine placeholder is required.');
// Inline the same tested engine. Never maintain a second browser implementation.
const browserSource = source.replace(/^export /gm, '').replace(/<\/script/gi, '<\\/script');
const html = template.replace(placeholder, browserSource);
if (/\b(?:src|href)\s*=\s*["']https?:/i.test(html)) throw new Error('Preview must be self-contained.');
const output = new URL('./preview.html', import.meta.url);
await writeFile(output, html);
console.log(`Built offline preview: ${fileURLToPath(output)}`);
