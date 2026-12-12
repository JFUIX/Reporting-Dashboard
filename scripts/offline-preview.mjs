import { readFile, writeFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import { readJson, revline, validateSnapshot } from './snapshot.mjs';

export async function exportPreview(candidate, destination) {
  const snapshot = validateSnapshot(await readJson(candidate));
  if (snapshot.project.id === revline.id) validateSnapshot(snapshot, revline);
  const files = await Promise.all(['index.html', 'style.css', 'app.js'].map(name =>
    readFile(new URL('../public/' + name, import.meta.url), 'utf8')));
  const [html, css, script] = files;
  const entry = "\nfetch('/snapshot.json'";
  const index = script.lastIndexOf(entry);
  if (index < 0) throw new Error('Dashboard loading entry was not found.');
  const offlineScript = script.slice(0,index) +
    "\nrender(JSON.parse(document.getElementById('report-data').textContent));\n";
  const data = JSON.stringify(snapshot).replaceAll('<','\\u003c');
  const exported = html.replace('<link rel="stylesheet" href="/style.css">', () => '<style>\n'+css+'\n</style>')
    .replace('<script src="/app.js" defer></script>', '')
    .replace('</body>', () => '<script id="report-data" type="application/json">'+data+'</script>\n<script>\n'+offlineScript+'</script>\n</body>');
  if (Buffer.byteLength(exported) > 50_000) throw new Error('Offline preview exceeds the 50 KB budget.');
  await writeFile(destination, exported, { mode: 0o600, flag: 'wx' });
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  const [candidate, destination] = process.argv.slice(2);
  if (!candidate || !destination) throw new Error('Usage: offline-preview SNAPSHOT DESTINATION.html');
  await exportPreview(candidate,destination);
}
