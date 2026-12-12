import { copyFile, mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { open, revline } from './snapshot.mjs';

export function assertPrivatePages(repository, pages) {
  if (repository.owner?.type !== 'Organization' || repository.visibility !== 'private' ||
      pages.public !== false || pages.https_enforced !== true ||
      !/^https:\/\/[a-z0-9-]+\.pages\.github\.io\/?$/i.test(pages.html_url ?? '')) {
    throw new Error('Publication requires a private organization repository and HTTPS-only private GitHub Pages.');
  }
}

export async function buildPages(envelope, publicKey, projectId, destination) {
  if (!projectId || !publicKey || !envelope) throw new Error('Missing project, reviewer key or signed snapshot.');
  const snapshot = open(envelope, publicKey, projectId === revline.id ? revline : {id:projectId});
  await mkdir(destination, {mode:0o700});
  for (const name of ['index.html','style.css','app.js']) {
    await copyFile(new URL('../public/'+name,import.meta.url),join(destination,name));
  }
  await writeFile(join(destination,'snapshot.json'),JSON.stringify(snapshot),{flag:'wx',mode:0o600});
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  const token = process.env.GITHUB_TOKEN;
  const repository = process.env.GITHUB_REPOSITORY;
  if (!token || !/^[\w.-]+\/[\w.-]+$/.test(repository ?? '')) throw new Error('Run within the GitHub deployment workflow.');
  async function get(endpoint) {
    const response = await fetch('https://api.github.com/repos/'+repository+endpoint,{
      headers:{Authorization:'Bearer '+token, Accept:'application/vnd.github+json'},
      redirect:'error'
    });
    if (!response.ok) throw new Error('Cannot verify GitHub Pages access settings.');
    return response.json();
  }
  assertPrivatePages(await get(''),await get('/pages'));
  if (process.argv[2] === 'build') {
    await buildPages(JSON.parse(process.env.SIGNED_SNAPSHOT ?? 'null'),
      process.env.REVIEWER_PUBLIC_KEY,process.env.PROJECT_ID,'release');
  }
}
