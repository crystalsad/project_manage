const path = require('path');
const util = require('util');
if (typeof util.isDate !== 'function') util.isDate = v => v instanceof Date;
if (typeof util.isArray !== 'function') util.isArray = Array.isArray;
if (typeof util.isRegExp !== 'function') util.isRegExp = v => v instanceof RegExp;
const Datastore = require('nedb');
const db = new Datastore({ filename: path.join(process.cwd(),'data','projects_2024_import.db.bak-before-clear-20260403-095427'), autoload: true });
db.findOne({ id: 1 }, (err, doc) => {
  if (err) throw err;
  console.log(JSON.stringify({
    id: doc.id,
    projectSeq: doc.projectSeq,
    name: doc.name,
    contractNo: doc.contractNo,
    rawKeys: Object.keys(doc.rawData || {}).slice(0, 15),
    rawName: doc.rawData && doc.rawData['项目名称/合同名称'],
    rawContractNo: doc.rawData && doc.rawData['合同号'],
    rawSeq: doc.rawData && doc.rawData['项目序号'],
    rawStatus: doc.rawData && doc.rawData['项目状态']
  }, null, 2));
});
