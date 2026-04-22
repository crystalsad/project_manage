const XLSX = require('xlsx');
const path = require('path');
const file = path.join(process.cwd(),'data','2024年度国际行业交付中心合同项目信息汇总表.xlsx');
const wb = XLSX.readFile(file, { cellDates: true });
const ws = wb.Sheets[wb.SheetNames[0]];
const rows = XLSX.utils.sheet_to_json(ws, { header: 1, defval: '', raw: false }).slice(0, 12);
for (const [i,row] of rows.entries()) {
  console.log('ROW ' + (i+1) + ': ' + JSON.stringify(row));
}
