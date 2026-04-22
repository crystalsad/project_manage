const util = require('util');

if (typeof util.isDate !== 'function') {
  util.isDate = v => v instanceof Date;
}
if (typeof util.isArray !== 'function') {
  util.isArray = Array.isArray;
}
if (typeof util.isRegExp !== 'function') {
  util.isRegExp = v => v instanceof RegExp;
}

const Datastore = require('nedb');

const projectsDb = new Datastore({ filename: 'data/projects_2024_import.db', autoload: true });
const costDb = new Datastore({ filename: 'data/project_cost.db', autoload: true });

function parseMoney(value) {
  const text = String(value == null ? '' : value).trim();
  if (!text) return 0;
  const m = text.replace(/,/g, '').match(/-?\d+(?:\.\d+)?/);
  return m ? Number(m[0]) : 0;
}

function toCents(num) {
  return Math.round((Number(num) || 0) * 100);
}

function fromCents(cents) {
  return Number(cents || 0) / 100;
}

function formatMoney(num) {
  const value = fromCents(toCents(num));
  if (Math.abs(value) < 1e-9) return '';
  return value.toFixed(2);
}

function hasText(value) {
  return String(value == null ? '' : value).trim() !== '';
}

function normalizeSummary(summary) {
  const src = summary && typeof summary === 'object' ? summary : {};
  return {
    materialCost: String(src.materialCost == null ? '' : src.materialCost).trim(),
    indirectCost: String(src.indirectCost == null ? '' : src.indirectCost).trim(),
    directCost: String(src.directCost == null ? '' : src.directCost).trim(),
    total: String(src.total == null ? '' : src.total).trim()
  };
}

function normalizeRows(rows) {
  return Array.isArray(rows) ? rows : [];
}

function recalcSummary(summary) {
  const next = normalizeSummary(summary);
  const hasBase = hasText(next.materialCost) || hasText(next.indirectCost) || hasText(next.directCost);
  if (hasBase) {
    const totalCents =
      toCents(parseMoney(next.materialCost)) +
      toCents(parseMoney(next.indirectCost)) +
      toCents(parseMoney(next.directCost));
    next.total = formatMoney(fromCents(totalCents));
  }
  return next;
}

function recalcBreakdownRows(rows) {
  return normalizeRows(rows).map(row => {
    const src = row && typeof row === 'object' ? row : {};
    const totalCents =
      toCents(parseMoney(src.materialCost)) +
      toCents(parseMoney(src.indirectFee)) +
      toCents(parseMoney(src.carryoverDirectFee)) +
      toCents(parseMoney(src.advancePayment));
    return {
      ...src,
      total: formatMoney(fromCents(totalCents))
    };
  });
}

function calcUsedExternalCost(rows) {
  const totalCents = normalizeRows(rows)
    .reduce((acc, row) => acc + toCents(parseMoney(row && row.total)), 0);
  return formatMoney(fromCents(totalCents));
}

function recalcProjectDoc(doc) {
  const legacy = doc && doc.projectCost && typeof doc.projectCost === 'object' ? doc.projectCost : {};

  const externalCostSummary = recalcSummary(doc.externalCostSummary || legacy.externalCostSummary || {});
  const externalCostBreakdownRows = recalcBreakdownRows(
    Array.isArray(doc.externalCostBreakdownRows) ? doc.externalCostBreakdownRows : legacy.externalCostBreakdownRows
  );
  const externalCost = calcUsedExternalCost(externalCostBreakdownRows);

  const externalCostProvided = (
    [
      externalCostSummary.materialCost,
      externalCostSummary.indirectCost,
      externalCostSummary.directCost,
      externalCostSummary.total,
      externalCost,
      doc.externalCost,
      legacy.externalCost
    ].some(hasText)
  ) ? 'Y' : 'N';

  return {
    ...doc,
    externalCostSummary,
    externalCostBreakdownRows,
    externalCost,
    externalCostProvided,
    projectCost: {
      ...legacy,
      externalCostSummary,
      externalCostBreakdownRows,
      externalCost,
      externalCostProvided
    }
  };
}

function recalcCostDoc(doc) {
  const externalCostSummary = recalcSummary(doc.externalCostSummary || {});
  const externalCostBreakdownRows = recalcBreakdownRows(doc.externalCostBreakdownRows);
  const externalCost = calcUsedExternalCost(externalCostBreakdownRows);
  const externalCostProvided = [
    externalCostSummary.materialCost,
    externalCostSummary.indirectCost,
    externalCostSummary.directCost,
    externalCostSummary.total,
    externalCost
  ].some(hasText) ? 'Y' : 'N';

  return {
    ...doc,
    externalCostSummary,
    externalCostBreakdownRows,
    externalCost,
    externalCostProvided,
    updatedAt: new Date().toISOString()
  };
}

function updateAll(db, docs, transform, done) {
  let index = 0;
  let updated = 0;

  function next() {
    if (index >= docs.length) {
      done(null, updated);
      return;
    }

    const doc = docs[index++];
    const nextDoc = transform(doc);
    db.update({ _id: doc._id }, nextDoc, {}, err => {
      if (err) {
        done(err);
        return;
      }
      updated += 1;
      next();
    });
  }

  next();
}

projectsDb.find({}, (err, projectDocs) => {
  if (err) {
    console.error(err);
    process.exit(1);
  }

  updateAll(projectsDb, projectDocs, recalcProjectDoc, (projectErr, projectUpdated) => {
    if (projectErr) {
      console.error(projectErr);
      process.exit(1);
    }

    costDb.find({}, (costErr, costDocs) => {
      if (costErr) {
        console.error(costErr);
        process.exit(1);
      }

      updateAll(costDb, costDocs, recalcCostDoc, (updateErr, costUpdated) => {
        if (updateErr) {
          console.error(updateErr);
          process.exit(1);
        }

        console.log(`projectsUpdated=${projectUpdated}`);
        console.log(`projectCostUpdated=${costUpdated}`);
      });
    });
  });
});
