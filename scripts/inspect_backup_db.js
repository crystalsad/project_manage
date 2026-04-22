const path = require('path');
const util = require('util');
if (typeof util.isDate !== 'function') util.isDate = v => v instanceof Date;
if (typeof util.isArray !== 'function') util.isArray = Array.isArray;
if (typeof util.isRegExp !== 'function') util.isRegExp = v => v instanceof RegExp;
const Datastore = require('nedb');
const db = new Datastore({ filename: path.join(process.cwd(),'data','projects_2024_import.db.bak-before-clear-20260403-095427'), autoload: true });
db.find({}, (err, docs) => {
  if (err) throw err;
  docs.sort((a,b) => (a.id||0)-(b.id||0));
  const rows = docs.slice(0,5).map(d => ({ id:d.id, projectSeq:d.projectSeq, name:d.name, contractNo:d.contractNo, projectCostNo:d.projectCostNo, createdAt:d.createdAt }));
  console.log(JSON.stringify(rows, null, 2));
});
