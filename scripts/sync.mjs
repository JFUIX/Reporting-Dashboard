import { readFile, writeFile, rename, mkdir, rmdir, rm } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { canonical, digest, open, readJson, seal, sha256, validateSnapshot } from './snapshot.mjs';

const tasks = snapshot => snapshot.phases.flatMap(phase => phase.sections.flatMap(section => section.tasks));

export function reviewKeys(snapshot, previous) {
  const priorTasks = new Map(previous ? tasks(previous).map(task => [task.id, task]) : []);
  const changed = tasks(snapshot).filter(task => task.status === 'verified' &&
    canonical(task) !== canonical(priorTasks.get(task.id))).map(task => 'task:' + task.id);
  for (const field of ['verification','assessment','reports','comparisons','indexation','keywords','issues','activities','milestones']) {
    if (!previous || canonical(previous[field]) !== canonical(snapshot[field])) changed.push(field);
  }
  for (const section of snapshot.phases.flatMap(phase => phase.sections)) {
    if (!Object.hasOwn(section, 'verifiedCount')) continue;
    const prior = previous?.phases.flatMap(phase => phase.sections).find(item => item.id === section.id);
    if (canonical(section) !== canonical(prior)) changed.push('section:' + section.id);
  }
  return changed;
}

const [command, ...args] = process.argv.slice(2);
if (command === 'approve') {
  const [candidatePath, recordPath, reviewPath, privateKey, outputPath, previousPath, publicKey] = args;
  if (!outputPath || (previousPath && !publicKey)) throw new Error('Usage: approve SNAPSHOT REGISTER REVIEW PRIVATE_KEY OUT [CURRENT PUBLIC_KEY]');
  const snapshot = validateSnapshot(await readJson(candidatePath));
  const record = await readFile(recordPath);
  const review = await readJson(reviewPath);
  const prior = previousPath ? await readJson(previousPath) : null;
  const previous = prior ? open(prior, await readFile(publicKey), {id: snapshot.project.id}) : null;
  const fieldKeys = reviewKeys(snapshot, previous);
  if (previous && Date.parse(snapshot.verification.at) < Date.parse(previous.verification.at)) throw new Error('Snapshot verification date is older than current.');
  if (!review || review.snapshotHash !== digest(snapshot) || review.recordHash !== sha256(record) ||
    review.priorHash !== (prior ? digest(prior) : null) || review.approved !== true ||
    !review.excerpts || Object.keys(review.excerpts).length !== fieldKeys.length ||
    !fieldKeys.every(key => typeof review.excerpts[key] === 'string' && review.excerpts[key].trim().length >= 12 &&
      record.toString('utf8').includes(review.excerpts[key]))) {
    throw new Error('Candidate, register revision, previous envelope or required evidence excerpts do not match the review.');
  }
  const payload = { snapshot, recordHash: review.recordHash, priorHash: review.priorHash, approvedAt: new Date().toISOString() };
  await writeFile(outputPath, JSON.stringify(seal(payload, await readFile(privateKey))) + '\n', { flag: 'wx', mode: 0o600 });
  console.log('Signed reviewed snapshot for ' + snapshot.project.id);
} else if (command === 'publish') {
  const [incoming, destination, publicKey, id] = args;
  if (!id || !incoming || !destination || !publicKey) throw new Error('Usage: publish SIGNED_SNAPSHOT LIVE_PATH PUBLIC_KEY PROJECT_ID');
  const pem = await readFile(publicKey);
  const envelope = await readJson(incoming);
  const next = open(envelope, pem, {id});
  const lock = destination + '.lock';
  await mkdir(lock, { mode: 0o700 });
  const tmp = destination + '.' + randomUUID() + '.tmp';
  try {
    const current = await readJson(destination).catch(error => {
      if (error.code === 'ENOENT') return null;
      throw error;
    });
    if (current) {
      const previous = open(current, pem, {id});
      if (digest(current) === digest(envelope)) {
        console.log('Snapshot already current.');
        process.exitCode = 0;
      } else if (digest(current) !== envelope.payload.priorHash ||
        Date.parse(next.verification.at) < Date.parse(previous.verification.at)) throw new Error('Stale or out-of-order snapshot.');
    } else if (envelope.payload.priorHash !== null) throw new Error('Missing previous snapshot.');
    if (!current || digest(current) !== digest(envelope)) {
      await writeFile(tmp, JSON.stringify(envelope) + '\n', { flag: 'wx', mode: 0o640, flush: true });
      await rename(tmp, destination);
      console.log('Published verified snapshot for ' + id);
    }
  } finally {
    await rm(tmp, { force: true });
    await rmdir(lock);
  }
} else if (command === 'review') {
  const [candidatePath, recordPath, previousPath, publicKey] = args;
  if (!candidatePath || !recordPath || (previousPath && !publicKey)) throw new Error('Usage: review SNAPSHOT REGISTER [CURRENT PUBLIC_KEY]');
  const snapshot = validateSnapshot(await readJson(candidatePath));
  const prior = previousPath ? await readJson(previousPath) : null;
  const previous = prior ? open(prior, await readFile(publicKey), {id: snapshot.project.id}) : null;
  console.log(JSON.stringify({
    approved: false,
    snapshotHash: digest(snapshot),
    recordHash: sha256(await readFile(recordPath)),
    priorHash: prior ? digest(prior) : null,
    excerpts: Object.fromEntries(reviewKeys(snapshot, previous).map(key => [key, '']))
  }, null, 2));
} else if (command !== undefined) {
  throw new Error('Use review, approve or publish.');
}
