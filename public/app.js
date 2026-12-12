'use strict';

const byId = id => document.getElementById(id);
const number = new Intl.NumberFormat('en-GB', { maximumFractionDigits: 2 });
const day = new Intl.DateTimeFormat('en-GB', { dateStyle: 'medium', timeZone: 'UTC' });
const fmtDay = value => day.format(new Date(value));
const period = value => fmtDay(value.start) + ' – ' + fmtDay(value.end);
const statuses = { verified: 'Verified', pending: 'Pending', blocked: 'Blocked', 'in-progress': 'In progress', incomplete: 'Not complete', unconfirmed: 'Status unavailable' };
const count = section => section.verifiedCount ?? section.tasks.filter(task => task.status === 'verified').length;
const countSections = sections => sections.reduce((total, section) => total + count(section), 0);

function el(tag, content, className) {
  const node = document.createElement(tag);
  if (content !== undefined) node.textContent = content;
  if (className) node.className = className;
  return node;
}

function svg(tag, attributes) {
  const node = document.createElementNS('http://www.w3.org/2000/svg', tag);
  for (const [key, value] of Object.entries(attributes)) node.setAttribute(key, value);
  return node;
}

function graph(label, viewBox) {
  return svg('svg', { viewBox, role: 'img', 'aria-label': label });
}

function progress(done, total, label, bar = el('progress')) {
  bar.max = total || 1;
  bar.value = done;
  bar.setAttribute('aria-label', label);
  return bar;
}

function figure(title, chart, caption) {
  const box = el('figure', undefined, 'card');
  box.append(el('h3', title), chart, el('figcaption', caption));
  return box;
}

function bars(title, rows, caption) {
  const limit = Math.max(1, ...rows.map(row => row[1]));
  const chart = graph(title + '. ' + rows.map(([label, value]) => label + ' ' + number.format(value)).join(', '), '0 0 360 ' + (rows.length * 35));
  rows.forEach(([label, value], index) => {
    const y = index * 35;
    const name = svg('text', { x: 0, y: y + 13 });
    name.textContent = label;
    const amount = svg('text', { x: 359, y: y + 13, 'text-anchor': 'end' });
    amount.textContent = number.format(value);
    chart.append(name, amount,
      svg('rect', { x: 0, y: y + 18, width: 360, height: 8, rx: 4, class: 'track' }),
      svg('rect', { x: 0, y: y + 18, width: 360 * value / limit, height: 8, rx: 4, class: index % 2 ? 'series-b' : 'series-a' }));
  });
  return figure(title, chart, caption);
}

function table(labels, rows, label) {
  const result = el('table');
  result.setAttribute('aria-label', label);
  const top = result.createTHead().insertRow();
  for (const label of labels) {
    const header = el('th', label);
    header.scope = 'col';
    top.append(header);
  }
  const body = result.createTBody();
  for (const values of rows) {
    const row = body.insertRow();
    const heading = el('th', values[0]);
    heading.scope = 'row';
    row.append(heading);
    for (const value of values.slice(1)) {
      const cell = row.insertCell();
      if (value instanceof Node) cell.append(value);
      else cell.textContent = value;
    }
  }
  return result;
}

function renderMetrics(data) {
  for (const report of data.reports) {
    const box = el('article', undefined, 'card');
    const grid = el('dl', undefined, 'metrics');
    for (const metric of report.metrics) {
      const item = el('div');
      item.append(el('dt', metric.label), el('dd', number.format(metric.value) + metric.unit));
      grid.append(item);
      if (report.previous) {
        const previous = report.previous.metrics.find(item => item.label === metric.label);
        if (previous) byId('charts').append(bars(report.name + ' · ' + metric.label,
          [['Current', metric.value], ['Previous', previous.value]], period(report.current) + ' versus ' + period(report.previous)));
      }
    }
    box.append(el('h3', report.name), el('p', report.scope, 'muted'), el('p', period(report.current), 'muted'), grid);
    if (report.note) box.append(el('p', report.note, 'muted spaced'));
    byId('metrics').append(box);
  }
  for (const comparison of data.comparisons) {
    byId('charts').append(bars(comparison.title, comparison.rows.map(row => [row.label, row.value]), comparison.caption));
  }
}

function renderIndex(index) {
  const box = byId('indexation');
  const total = index.indexed + index.excluded;
  const share = total ? index.indexed / total : 0;
  box.append(el('p', index.scope + ' · report updated ' + fmtDay(index.reportDate), 'muted'));
  const list = el('ul', undefined, 'legend');
  list.append(el('li', number.format(index.indexed) + ' indexed'), el('li', number.format(index.excluded) + ' not indexed'));
  const layout = el('div', undefined, 'pie-layout');
  if (total) {
    const pie = graph(number.format(share * 100) + '% indexed', '0 0 120 120');
    pie.classList.add('pie');
    pie.append(svg('circle', { cx: 60, cy: 60, r: 56, class: 'series-b' }));
    if (share === 1) pie.append(svg('circle', { cx: 60, cy: 60, r: 56, class: 'series-a' }));
    else if (share > 0) {
      const angle = share * 2 * Math.PI;
      const end = [60 + 56 * Math.sin(angle), 60 - 56 * Math.cos(angle)];
      pie.append(svg('path', { d: 'M60 60 L60 4 A56 56 0 ' + Number(share > 0.5) + ' 1 ' + end.join(' ') + ' Z', class: 'series-a' }));
    }
    layout.append(pie);
  }
  layout.append(list);
  box.append(layout, el('p', index.note, 'muted spaced'));
}

function renderKeywords(keywords) {
  const box = byId('keywords');
  box.append(el('p', keywords.summary));
  box.append(table(['Market', 'Mobile checks', 'With position'], keywords.markets.map(market =>
    [market.name, market.checked + '/' + market.total, String(market.positioned)]), 'Approved keyword coverage'));
  if (keywords.positions.length) {
    const details = el('details', undefined, 'spaced');
    details.append(el('summary', 'Reported mobile positions'),
      table(['Keyword', 'Market', 'Avg. position'], keywords.positions.map(item =>
        [item.term, item.market, number.format(item.position)]), 'Reported mobile positions'));
    box.append(details);
  }
  box.append(el('p', keywords.note, 'muted spaced'));
}

function timeline(id, items) {
  const list = el('ul', undefined, 'timeline');
  if (!items.length) list.append(el('li', 'No entries in this snapshot.'));
  for (const item of items) {
    const row = el('li', item.label);
    const date = el('time', fmtDay(item.date));
    date.dateTime = item.date;
    row.prepend(date);
    list.append(row);
  }
  byId(id).append(list);
}

function renderChecklist(data) {
  const root = byId('sections');
  const [query, filter] = [byId('query'), byId('filter')];
  byId('checklist-note').textContent = data.checklistNote;
  const details = data.phases.flatMap(phase => phase.sections.map(section => {
    const box = el('details');
    const summary = el('summary', section.id + ' · ' + section.title);
    summary.append(el('small', count(section) + '/' + section.tasks.length));
    const list = el('ul');
    box.append(summary, list);
    root.append(box);
    const tasks = section.tasks.map(task => {
      const row = el('li');
      row.append(el('small', task.id), el('span', task.title), el('span', statuses[task.status], 'pill ' + task.status));
      list.append(row);
      return { row, task };
    });
    return { box, tasks };
  }));
  const update = () => {
    const search = query.value.trim().toLowerCase();
    const active = Boolean(search || filter.value);
    let shown = 0;
    for (const { box, tasks } of details) {
      let matches = 0;
      for (const { row, task } of tasks) {
        row.hidden = Boolean((filter.value && task.status !== filter.value) ||
          !(task.id + ' ' + task.title).toLowerCase().includes(search));
        if (!row.hidden) matches++;
      }
      box.hidden = matches === 0;
      if (active && matches > 0) box.open = true;
      shown += matches;
    }
    byId('match').textContent = number.format(shown) + (shown === 1 ? ' task shown' : ' tasks shown');
  };
  query.addEventListener('input', update);
  filter.addEventListener('change', update);
  update();
}

function render(data) {
  const { project, assessment, phases } = data;
  const sections = phases.flatMap(phase => phase.sections);
  const tasks = sections.flatMap(section => section.tasks);
  const done = countSections(sections);
  document.title = project.client + ' · SEO dashboard';
  byId('agency').textContent = project.agency;
  byId('website').textContent = project.website;
  byId('client').textContent = project.client + ' SEO dashboard';
  const stamp = el('time', data.verification.precision === 'day' ? fmtDay(data.verification.at) + ' PKT' :
    new Intl.DateTimeFormat('en-GB', { dateStyle: 'medium', timeStyle: 'short', timeZone: project.timezone }).format(new Date(data.verification.at)) + ' (' + project.timezone + ')');
  stamp.dateTime = data.verification.at;
  byId('snapshot').replaceChildren('Last verified update · ', stamp);
  byId('percent').textContent = number.format(100 * done / tasks.length) + '%';
  byId('completion-caption').textContent = done + ' of ' + tasks.length + ' tasks verified';
  progress(done, tasks.length, 'Overall verified completion', byId('completion-bar'));
  byId('assessment-title').textContent = assessment.title;
  byId('assessment').textContent = assessment.summary;
  for (const phase of phases) {
    const tasks = phase.sections.flatMap(section => section.tasks);
    const done = countSections(phase.sections);
    const box = el('article', undefined, 'card');
    box.append(el('h3', phase.title), el('p', done + ' / ' + tasks.length + ' verified'),
      progress(done, tasks.length, phase.title));
    byId('phases').append(box);
  }
  renderMetrics(data);
  renderIndex(data.indexation);
  renderKeywords(data.keywords);
  byId('issues').append(table(['Issue', 'Status', 'Next step'], data.issues.map(issue =>
    [issue.title, el('span', issue.status, 'pill ' + (issue.resolved ? 'verified' : 'open')), issue.next]), 'SEO issue tracker'));
  timeline('activities', data.activities);
  timeline('milestones', data.milestones.filter(item => item.date >= data.verification.at.slice(0, 10)));
  renderChecklist(data);
  byId('footer').textContent = project.agency + ' × ' + project.client + ' · Read-only client dashboard';
  byId('content').hidden = false;
}

fetch('/snapshot.json', { cache: 'no-store' }).then(response => {
  if (!response.ok) throw new Error('Snapshot unavailable');
  return response.json();
}).then(render).catch(() => {
  const status = byId('snapshot');
  status.textContent = 'The verified snapshot could not be loaded. Reload to try again.';
  status.classList.add('error');
});
