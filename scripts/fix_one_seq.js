const path = require('path');
const util = require('util');
if (typeof util.isDate !== 'function') util.isDate = v => v instanceof Date;
if (typeof util.isArray !== 'function') util.isArray = Array.isArray;
if (typeof util.isRegExp !== 'function') util.isRegExp = v => v instanceof RegExp;
const Datastore = require('nedb');
const db = new Datastore({ filename: path.join(process.cwd(),'data','projects_2024_import.db'), autoload: true });
db.find({}, (err, docs) => {
  if (err) throw err;
  let max2022 = 0;
  for (const d of docs) {
    const m = String(d.projectSeq || '').match(/^2022--(\d+)$/);
    if (m) max2022 = Math.max(max2022, Number(m[1]));
  }
  const target = docs.find(d => String(d.projectSeq || '') === '2022');
  if (!target) { console.log('targetNotFound'); return; }
  const next = max2022 + 1;
  const newSeq = `2022--${String(next).padStart(2,'0')}`;
  target.projectSeq = newSeq;
  db.update({ _id: target._id }, target, {}, (e) => {
    if (e) throw e;
    console.log(`fixedId=${target.id},newSeq=${newSeq}`);
  });
});
