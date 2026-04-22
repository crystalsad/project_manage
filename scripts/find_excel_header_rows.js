const XLSX = require('xlsx');
const path = require('path');
const file = path.join(process.cwd(),'data','2024年度国际行业交付中心合同项目信息汇总表.xlsx');
const wb = XLSX.readFile(file, { cellDates: true });
for (const name of wb.SheetNames.slice(0,8)) {
  const ws = wb.Sheets[name];
  const rows = XLSX.utils.sheet_to_json(ws, { header: 1, defval: '', raw: false });
  let found = [];
  for (let i = 0; i < Math.min(rows.length, 80); i++) {
    const text = JSON.stringify(rows[i]);
    if (/项目序号|项目名称|合同号|项目成本号|区域中心项目经理/.test(text)) {
      found.push({ row: i + 1, text });
    }
  }
  console.log('SHEET=' + name);
  console.log(found.slice(0,6).map(x => `  row ${x.row}: ${x.text}`).join('\n') || '  no header hits in first 80 rows');
}
