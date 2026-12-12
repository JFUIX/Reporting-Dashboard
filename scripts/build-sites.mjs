import { cp, mkdir, readFile, writeFile } from 'node:fs/promises';

const source = name => new URL('../'+name, import.meta.url);
const text = name => readFile(source(name),'utf8');
const paths = {
  '/':['text/html','public/index.html'],
  '/style.css':['text/css','public/style.css'],
  '/app.js':['text/javascript','public/app.js']
};
const assets = Object.fromEntries(await Promise.all(Object.entries(paths).map(async ([route,[type,path]]) =>
  [route,[type,await text(path)]])));
const original = await text('scripts/snapshot.mjs');
const start = original.indexOf('export const allowedStatuses');
const end = original.indexOf('export const canonical');
if (start < 0 || end <= start) throw new Error('Cannot locate the shared snapshot schema.');
const schema = original.slice(start,end).replace("const hex = /^[a-f0-9]{64}$/;\n","");
const project = original.split('\n').find(line => line.startsWith('export const revline = '));
if (!project) throw new Error('Cannot locate project validation settings.');
await mkdir(source('dist/server'),{recursive:true});
await mkdir(source('dist/.openai'),{recursive:true});
await cp(source('.openai/hosting.json'),source('dist/.openai/hosting.json'));
await cp(source('deploy/sites/drizzle'),source('dist/.openai/drizzle'),{recursive:true});
await writeFile(source('dist/server/index.js'),
  schema + '\n' + project + '\nconst assets = ' + JSON.stringify(assets) + ';\n' + await text('deploy/sites/worker.mjs'));
