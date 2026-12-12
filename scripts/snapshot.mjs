import { createHash, createPrivateKey, createPublicKey, sign, verify } from 'node:crypto';
import { readFile, stat } from 'node:fs/promises';

export const sha256 = value => createHash('sha256').update(value).digest('hex');
export const allowedStatuses = ['verified', 'in-progress', 'blocked', 'pending', 'incomplete', 'unconfirmed'];
const hex = /^[a-f0-9]{64}$/;

function requireValue(test, path) {
  if (!test) throw new Error('Invalid ' + path);
}

function object(value, keys, path) {
  requireValue(value && typeof value === 'object' && !Array.isArray(value) &&
    Object.keys(value).length === keys.length && keys.every(key => Object.hasOwn(value, key)), path);
}

function str(value, path) {
  requireValue(typeof value === 'string' && value.trim() && value.length <= 600 &&
    !/[\u0000-\u001f]/u.test(value) &&
    !/(?:https?:\/\/|oai-library:|libfile[_-]|\bEV-\d+\b|\bPKR\b|\b(?:payment|agreement|contractual|proof.of.work|acceptance procedure)\b)/iu.test(value), path);
}

function list(value, path, callback, min = 0, max = 200) {
  requireValue(Array.isArray(value) && value.length >= min && value.length <= max, path);
  value.forEach((item, index) => callback(item, path + '[' + index + ']', index));
}

function int(value, path) {
  requireValue(Number.isSafeInteger(value) && value >= 0, path);
}

function num(value, path) {
  requireValue(typeof value === 'number' && Number.isFinite(value) && value >= 0, path);
}

function date(value, path) {
  requireValue(typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value) &&
    Number.isFinite(Date.parse(value)) && new Date(value).toISOString().slice(0,10) === value, path);
}

function period(value, path) {
  object(value, ['start','end'], path);
  date(value.start, path + '.start');
  date(value.end, path + '.end');
  requireValue(value.start <= value.end, path + ' order');
}

function metric(value, path) {
  object(value, ['label','value','unit'], path);
  str(value.label, path + '.label');
  num(value.value, path + '.value');
  requireValue(['', '%', 's', ' USD'].includes(value.unit) && (value.unit !== '%' || value.value <= 100), path + '.unit');
}

export function validateSnapshot(data, expected = {}) {
  object(data, ['version','project','verification','checklistNote','assessment','reports','comparisons','indexation','keywords','issues','activities','milestones','phases'], 'snapshot');
  requireValue(data.version === 1, 'schema version');
  const { project, verification, assessment, indexation, keywords } = data;
  object(project, ['id','agency','client','website','timezone'], 'project');
  requireValue(typeof project.id === 'string' && /^[a-z0-9-]{1,64}$/.test(project.id) &&
    (!expected.id || expected.id === project.id), 'project id');
  for (const key of ['agency','client','website','timezone']) str(project[key], 'project.' + key);
  new Intl.DateTimeFormat('en', { timeZone: project.timezone });
  object(verification, ['at','precision'], 'verification');
  if (verification.precision === 'day') date(verification.at, 'verification date');
  else requireValue(verification.precision === 'second' && typeof verification.at === 'string' &&
    /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:Z|[+-]\d{2}:\d{2})$/.test(verification.at) &&
    Number.isFinite(Date.parse(verification.at)), 'verification timestamp');
  const verifiedDay = verification.at.slice(0,10);
  str(data.checklistNote, 'checklist note');
  object(assessment, ['title','summary'], 'assessment');
  str(assessment.title, 'assessment title');
  str(assessment.summary, 'assessment summary');

  list(data.reports, 'reports', (report, path) => {
    object(report, ['name','scope','current','previous','metrics','note'], path);
    for (const key of ['name','scope','note']) str(report[key], path + '.' + key);
    period(report.current, path + '.current');
    requireValue(report.current.end <= verifiedDay, path + '.current end');
    list(report.metrics, path + '.metrics', metric, 1, 16);
    requireValue(new Set(report.metrics.map(item => item.label)).size === report.metrics.length, path + ' duplicate metrics');
    if (report.previous !== null) {
      object(report.previous, ['start','end','metrics'], path + '.previous');
      period({start: report.previous.start, end: report.previous.end}, path + '.previous');
      requireValue(report.previous.end < report.current.start &&
        Date.parse(report.previous.end) - Date.parse(report.previous.start) ===
        Date.parse(report.current.end) - Date.parse(report.current.start), path + ' comparison periods');
      list(report.previous.metrics, path + '.previous.metrics', metric, 1, 16);
      requireValue(new Set(report.previous.metrics.map(item => item.label)).size === report.previous.metrics.length &&
        report.previous.metrics.every(item => report.metrics.some(current => current.label === item.label &&
          current.unit === item.unit)), path + ' scope-compatible metrics');
    }
  }, 1, 8);
  list(data.comparisons, 'comparisons', (comparison, path) => {
    object(comparison, ['title','rows','caption'], path);
    str(comparison.title, path + '.title');
    str(comparison.caption, path + '.caption');
    list(comparison.rows, path + '.rows', (row, at) => {
      object(row, ['label','value'], at);
      str(row.label, at + '.label');
      num(row.value, at + '.value');
    }, 2, 8);
  }, 0, 12);

  object(indexation, ['indexed','excluded','scope','reportDate','note'], 'indexation');
  int(indexation.indexed, 'indexed count');
  int(indexation.excluded, 'excluded count');
  requireValue(Number.isSafeInteger(indexation.indexed + indexation.excluded), 'indexation total');
  str(indexation.scope, 'indexation scope');
  str(indexation.note, 'indexation note');
  date(indexation.reportDate, 'indexation date');
  requireValue(indexation.reportDate <= verifiedDay, 'indexation source date');

  object(keywords, ['summary','markets','positions','note'], 'keywords');
  str(keywords.summary, 'keyword summary');
  str(keywords.note, 'keyword note');
  const markets = new Map();
  list(keywords.markets, 'keywords.markets', (market, path) => {
    object(market, ['name','checked','total','positioned'], path);
    str(market.name, path + '.name');
    for (const key of ['checked','total','positioned']) int(market[key], path + '.' + key);
    requireValue(!markets.has(market.name) && market.positioned <= market.checked && market.checked <= market.total, path);
    markets.set(market.name, market.positioned);
  }, 1, 20);
  const terms = new Set();
  list(keywords.positions, 'keywords.positions', (item, path) => {
    object(item, ['term','market','position'], path);
    str(item.term, path + '.term');
    str(item.market, path + '.market');
    num(item.position, path + '.position');
    const key = item.market + '\n' + item.term.toLowerCase();
    requireValue(item.position >= 1 && markets.get(item.market) > 0 && !terms.has(key), path);
    terms.add(key);
    markets.set(item.market, markets.get(item.market) - 1);
  });
  requireValue([...markets.values()].every(value => value === 0), 'keyword position counts');

  list(data.issues, 'issues', (issue, path) => {
    object(issue, ['title','status','next','resolved'], path);
    for (const key of ['title','status','next']) str(issue[key], path + '.' + key);
    requireValue(typeof issue.resolved === 'boolean', path + '.resolved');
  }, 0, 100);
  for (const key of ['activities','milestones']) list(data[key], key, (item, path) => {
    object(item, ['date','label'], path);
    date(item.date, path + '.date');
    requireValue(key !== 'activities' || item.date <= verifiedDay, path + '.date after verification');
    str(item.label, path + '.label');
  }, 0, 50);

  let letters = '';
  let total = 0;
  list(data.phases, 'phases', (phase, path) => {
    object(phase, ['title','sections'], path);
    str(phase.title, path + '.title');
    list(phase.sections, path + '.sections', (section, sectionPath) => {
      const hasCount = section && Object.hasOwn(section, 'verifiedCount');
      object(section, hasCount ? ['id','title','tasks','verifiedCount'] : ['id','title','tasks'], sectionPath);
      requireValue(typeof section.id === 'string' && /^[A-Z]$/.test(section.id) && !letters.includes(section.id), sectionPath + '.id');
      letters += section.id;
      str(section.title, sectionPath + '.title');
      list(section.tasks, sectionPath + '.tasks', (task, taskPath, index) => {
        object(task, ['id','title','status'], taskPath);
        requireValue(task.id === section.id + String(index + 1).padStart(2,'0'), taskPath + '.id');
        str(task.title, taskPath + '.title');
        requireValue(allowedStatuses.includes(task.status), taskPath + '.status');
        total++;
      }, 1, 99);
      const knownVerified = section.tasks.filter(task => task.status === 'verified').length;
      const unknown = section.tasks.filter(task => task.status === 'unconfirmed').length;
      if (hasCount) {
        int(section.verifiedCount, sectionPath + '.verifiedCount');
        requireValue(section.verifiedCount >= knownVerified && section.verifiedCount <= knownVerified + unknown,
          sectionPath + '.verifiedCount conflicts with row statuses');
      } else {
        requireValue(unknown === 0, sectionPath + ' requires a verifiedCount for unconfirmed rows');
      }
    }, 1, 26);
  }, 1, 26);
  requireValue(letters === [...letters].sort().join('') &&
    (!expected.alphabet || letters === expected.alphabet) && (!expected.total || total === expected.total), 'checklist sections and task count');
  return data;
}

export const canonical = value => JSON.stringify(value, (_, item) => item && typeof item === 'object' && !Array.isArray(item)
  ? Object.fromEntries(Object.entries(item).sort(([left], [right]) => left < right ? -1 : left > right ? 1 : 0))
  : item);
export const digest = value => sha256(canonical(value));
export const revline = { id: 'revline-clothing', total: 193, alphabet: 'ABCDEFGHIJKLMNOPQRSTUVWXYZ' };

export function seal(payload, pem) {
  const key = createPrivateKey(pem);
  requireValue(key.asymmetricKeyType === 'ed25519', 'signing key type');
  return { payload, signature: sign(null, Buffer.from(canonical(payload)), key).toString('base64') };
}

export function open(envelope, pem, expected) {
  object(envelope, ['payload','signature'], 'signed envelope');
  const { payload, signature } = envelope;
  object(payload, ['snapshot','recordHash','priorHash','approvedAt'], 'signed payload');
  const key = createPublicKey(pem);
  requireValue(key.asymmetricKeyType === 'ed25519' && typeof signature === 'string' &&
    /^[A-Za-z0-9+/]{86}==$/.test(signature) && verify(null, Buffer.from(canonical(payload)), key, Buffer.from(signature,'base64')), 'snapshot signature');
  requireValue(typeof payload.recordHash === 'string' && hex.test(payload.recordHash) &&
    (payload.priorHash === null || (typeof payload.priorHash === 'string' && hex.test(payload.priorHash))) &&
    typeof payload.approvedAt === 'string' && Number.isFinite(Date.parse(payload.approvedAt)), 'approval metadata');
  return validateSnapshot(payload.snapshot, expected);
}

export async function readJson(path) {
  requireValue((await stat(path)).size <= 256_000, 'JSON size');
  return JSON.parse(await readFile(path, 'utf8'));
}
