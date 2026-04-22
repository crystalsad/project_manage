const path = require('path');
const util = require('util');

if (typeof util.isDate !== 'function') {
  util.isDate = value => value instanceof Date;
}
if (typeof util.isArray !== 'function') {
  util.isArray = Array.isArray;
}
if (typeof util.isRegExp !== 'function') {
  util.isRegExp = value => value instanceof RegExp;
}

const Datastore = require('nedb');

const db = new Datastore({
  filename: path.join(__dirname, '..', 'data', 'projects.db'),
  autoload: true
});

function parseYearCandidate(value) {
  const text = String(value || '').trim();
  if (!text) return null;

  let match = text.match(/^(\d{4})/);
  if (match) return match[1];

  match = text.match(/^(\d{1,2})[\/-](\d{1,2})[\/-](\d{2,4})$/);
  if (match) {
    let year = match[3];
    if (year.length === 2) {
      const yy = Number(year);
      year = String(yy <= 50 ? 2000 + yy : 1900 + yy);
    }
    return year;
  }

  const time = Date.parse(text);
  if (!Number.isNaN(time)) {
    return String(new Date(time).getFullYear());
  }

  return null;
}

function pickYear(doc) {
  const candidates = [
    doc.rawData && doc.rawData['项目序号'],
    doc['项目序号'],
    doc.projectSeq,
    doc.rawData && doc.rawData['合同签订日期'],
    doc.contractSignDate,
    doc.createdAt
  ];

  for (const item of candidates) {
    const year = parseYearCandidate(item);
    if (year) return year;
  }

  return String(new Date().getFullYear());
}

function parseSortDate(value) {
  const text = String(value || '').trim();
  if (!text) return null;

  const match = text.match(/^(\d{1,2})[\/-](\d{1,2})[\/-](\d{2,4})$/);
  if (match) {
    let year = match[3];
    if (year.length === 2) {
      const yy = Number(year);
      year = String(yy <= 50 ? 2000 + yy : 1900 + yy);
    }
    return `${year}-${String(match[1]).padStart(2, '0')}-${String(match[2]).padStart(2, '0')}`;
  }

  const time = Date.parse(text);
  if (!Number.isNaN(time)) {
    return new Date(time).toISOString().slice(0, 10);
  }

  return null;
}

function getSortKey(doc) {
  return (
    parseSortDate(doc.rawData && doc.rawData['合同签订日期']) ||
    parseSortDate(doc.contractSignDate) ||
    parseSortDate(doc.createdAt) ||
    '9999-12-31'
  );
}

function findAll() {
  return new Promise((resolve, reject) => {
    db.find({}, (err, docs) => (err ? reject(err) : resolve(docs)));
  });
}

function updateDoc(doc) {
  return new Promise((resolve, reject) => {
    db.update({ _id: doc._id }, doc, {}, err => (err ? reject(err) : resolve()));
  });
}

async function main() {
  const docs = await findAll();
  docs.sort((a, b) => {
    const yearDiff = pickYear(a).localeCompare(pickYear(b));
    if (yearDiff !== 0) return yearDiff;

    const dateDiff = getSortKey(a).localeCompare(getSortKey(b));
    if (dateDiff !== 0) return dateDiff;

    return Number(a.id || 0) - Number(b.id || 0);
  });

  const counters = new Map();

  for (const doc of docs) {
    const year = pickYear(doc);
    const next = (counters.get(year) || 0) + 1;
    counters.set(year, next);

    const seq = `${year}-${String(next).padStart(4, '0')}`;
    doc.projectSeq = seq;
    doc['项目序号'] = seq;

    if (doc.rawData && typeof doc.rawData === 'object') {
      doc.rawData['项目序号'] = seq;
      if (Array.isArray(doc.excelColumns) && !doc.excelColumns.includes('项目序号')) {
        doc.excelColumns.unshift('项目序号');
      }
    }

    await updateDoc(doc);
  }

  console.log(JSON.stringify({
    updated: docs.length,
    years: Array.from(counters.entries())
  }, null, 2));
}

main().catch(err => {
  console.error(err);
  process.exit(1);
});
