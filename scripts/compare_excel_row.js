const XLSX = require('xlsx');
const path = require('path');
const file = path.join(process.cwd(),'data','2024年度国际行业交付中心合同项目信息汇总表.xlsx');
const wb = XLSX.readFile(file, { cellDates: true });
const ws = wb.Sheets['合同项目索引表'];
const rows = XLSX.utils.sheet_to_json(ws, { header: 1, defval: '', raw: false });
const header = rows[0];
for (const target of ['2026--08','2026--07','2026--06']) {
  const row = rows.find(r => r[0] === target);
  if (!row) continue;
  const obj = {};
  for (let i = 0; i < Math.min(header.length, 12); i++) obj[header[i]] = row[i];
  console.log('SEQ=' + target);
  console.log(JSON.stringify(obj, null, 2));
}
