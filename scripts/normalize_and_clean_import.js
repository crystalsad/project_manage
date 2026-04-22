const path = require('path');
const fs = require('fs');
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

const dbPath = path.join(process.cwd(), 'data', 'projects_2024_import.db');
const db = new Datastore({ filename: dbPath, autoload: true });

const FIXED_KEYS = [
  'projectSeq','contractNo','name','status','projectCostNo','regionalMarketManager','preSalesSupport','regionalPM','deliveryPM','techManager','projectType','contractTotalAmount','systemIntegrationAmount','agreedSharedCost','estimatedManMonths','affiliatedRegion','country','contractProductModel','productLine','buyer','endUser','industry','salesMethod','contractSignDate','deliveryDate','handoverAfterSaleDate','aftersaleContact','warrantyStartDate','warrantyEndDate','warrantyPeriod','paidMaintenanceStart','paidMaintenanceEnd','paidMaintenancePeriod','paidMaintenanceAmount','projectSummary','relatedEquipment','installAddress','upgradeNotes','remarks','svnGreen','svnRed','nasPath','jiraProjectName','manhourProjectName'
];

const ALIAS_BY_CANONICAL = {
  name: ['项目名称','项目名','name','Name','项目','项目标题','项目代号'],
  status: ['项目状态','status','Status'],
  description: ['项目描述','项目简介','description','Description','备注'],
  createdAt: ['创建日期','createdAt','立项日期','签约日期','合同签订日期'],
  projectSeq: ['项目序号','序号'],
  contractNo: ['合同号','合同编号'],
  contractName: ['合同名称'],
  projectCostNo: ['项目成本号'],
  regionalMarketManager: ['区域中心市场经理'],
  preSalesSupport: ['交付中心售前支持'],
  regionalPM: ['区域中心项目经理'],
  deliveryPM: ['交付中心项目经理'],
  techManager: ['技术经理'],
  projectType: ['项目类型'],
  contractTotalAmount: ['合同总金额'],
  systemIntegrationAmount: ['系统集成部分合同金额'],
  agreedSharedCost: ['跟中心确认的分摊成本'],
  estimatedManMonths: ['项目预估工时（人月）','项目预估工时'],
  affiliatedRegion: ['归属区域中心'],
  country: ['国家'],
  contractProductModel: ['合同产品型号'],
  productLine: ['所属产品线'],
  buyer: ['购买方'],
  endUser: ['最终用户'],
  industry: ['行业（海关，安全）','行业'],
  salesMethod: ['销售方式'],
  contractSignDate: ['合同签订日期'],
  deliveryDate: ['项目交付时间'],
  handoverAfterSaleDate: ['移交售后时间'],
  aftersaleContact: ['售后接口人'],
  warrantyStartDate: ['质保开始时间'],
  warrantyEndDate: ['质保截止时间'],
  warrantyPeriod: ['质保期（天）','质保期'],
  paidMaintenanceStart: ['有偿维护开始时间'],
  paidMaintenanceEnd: ['有偿维护截止时间'],
  paidMaintenancePeriod: ['有偿维护期（天）','有偿维护期'],
  paidMaintenanceAmount: ['有偿维护期金额'],
  projectSummary: ['项目简介（含项目范围）','项目简介'],
  relatedEquipment: ['关联大设备名称及数量'],
  installAddress: ['安装地址'],
  upgradeNotes: ['升级关联说明'],
  remarks: ['备注'],
  svnGreen: ['SVN地址-绿区'],
  svnRed: ['SVN地址-红区'],
  nasPath: ['Nas路径（现场版本发布）','Nas路径'],
  jiraProjectName: ['JIRA项目名称'],
  manhourProjectName: ['工时项目名称']
};

const STANDARD_STATUS = new Set(['执行中','质保期','有偿维护期','已过有偿维护期']);

function normText(v){
  return String(v || '').replace(/[\s\u3000\n\r\t（）()]/g, '').toLowerCase();
}

function mapKeyToCanonical(key){
  const nk = normText(key);
  for (const [canonical, aliases] of Object.entries(ALIAS_BY_CANONICAL)) {
    if (aliases.some(alias => normText(alias) === nk)) return canonical;
  }
  return null;
}

function parseProjectSeqParts(projectSeq) {
  const text = String(projectSeq || '').trim();
  if (!text) return null;
  let m = text.match(/^(\d{4})--(\d+)$/);
  if (m) return { year: m[1], serial: Number(m[2]) };
  m = text.match(/^(\d{4})-(\d+)$/);
  if (m) return { year: m[1], serial: Number(m[2]) };
  m = text.match(/^(\d{4})(\d{3,})$/);
  if (m) return { year: m[1], serial: Number(m[2]) };
  return null;
}

function normalizeSeq(v) {
  const parts = parseProjectSeqParts(v);
  if (!parts || Number.isNaN(parts.serial)) return String(v || '').trim();
  return `${parts.year}--${String(parts.serial).padStart(2, '0')}`;
}

function validDateYMD(v){
  const t = String(v || '').trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(t)) return false;
  const d = new Date(t + 'T00:00:00Z');
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0,10) === t;
}

function toText(v){
  if (v == null) return '';
  return String(v).trim();
}

db.find({}, async (err, docs) => {
  if (err) {
    console.error(err);
    process.exit(1);
  }

  const report = {
    total: docs.length,
    normalizedSeqCount: 0,
    statusDefaultedCount: 0,
    missingName: [],
    missingContractNo: [],
    invalidCreatedAt: [],
    invalidProjectSeq: [],
    nonStandardStatus: []
  };

  for (const d of docs) {
    const raw = d && d.rawData && typeof d.rawData === 'object' ? d.rawData : {};

    const next = {
      _id: d._id,
      id: d.id,
      source: d.source || 'excel',
      description: toText(d.description),
      createdAt: toText(d.createdAt),
      status: toText(d.status) || '执行中'
    };

    for (const key of FIXED_KEYS) {
      const topVal = toText(d[key]);
      if (topVal) {
        next[key] = topVal;
        continue;
      }
      const aliases = ALIAS_BY_CANONICAL[key] || [];
      let found = '';
      for (const a of aliases) {
        const rv = toText(raw[a]);
        if (rv) { found = rv; break; }
      }
      if (!found) {
        for (const [rk, rv] of Object.entries(raw)) {
          if (mapKeyToCanonical(rk) === key) {
            const tv = toText(rv);
            if (tv) { found = tv; break; }
          }
        }
      }
      if (found) next[key] = found;
    }

    if (!next.name) next.name = toText(d.name);
    if (!next.name) next.name = `未命名项目-${d.id}`;

    const oldSeq = toText(d.projectSeq);
    const newSeq = normalizeSeq(oldSeq || next.projectSeq);
    if (newSeq !== oldSeq) report.normalizedSeqCount += 1;
    next.projectSeq = newSeq || oldSeq;

    if (!STANDARD_STATUS.has(next.status)) {
      report.nonStandardStatus.push({ id: d.id, status: next.status || '' });
      next.status = '执行中';
      report.statusDefaultedCount += 1;
    }

    if (!next.contractNo) report.missingContractNo.push(d.id);
    if (!next.name || /^未命名项目-\d+$/.test(next.name)) report.missingName.push(d.id);
    if (!validDateYMD(next.createdAt)) report.invalidCreatedAt.push({ id: d.id, createdAt: next.createdAt || '' });
    if (!/^\d{4}--\d+$/.test(String(next.projectSeq || ''))) report.invalidProjectSeq.push({ id: d.id, projectSeq: next.projectSeq || '' });

    const cleanedRaw = {};
    for (const key of FIXED_KEYS) {
      if (!next[key]) continue;
      const aliases = ALIAS_BY_CANONICAL[key] || [];
      const label = aliases[0] || key;
      cleanedRaw[label] = next[key];
    }
    cleanedRaw['项目序号'] = next.projectSeq || '';
    cleanedRaw['项目状态'] = next.status || '';
    cleanedRaw['创建日期'] = next.createdAt || '';
    next.rawData = cleanedRaw;

    await new Promise((resolve, reject) => {
      db.update({ _id: d._id }, next, {}, (e) => e ? reject(e) : resolve());
    });
  }

  const ts = new Date().toISOString().replace(/[-:]/g,'').replace(/\..+/, '').replace('T','-');
  const reportPath = path.join(process.cwd(), 'data', `import_anomaly_report_${ts}.json`);
  fs.writeFileSync(reportPath, JSON.stringify(report, null, 2), 'utf8');

  console.log(`processed=${docs.length}`);
  console.log(`normalizedSeqCount=${report.normalizedSeqCount}`);
  console.log(`statusDefaultedCount=${report.statusDefaultedCount}`);
  console.log(`missingNameCount=${report.missingName.length}`);
  console.log(`missingContractNoCount=${report.missingContractNo.length}`);
  console.log(`invalidCreatedAtCount=${report.invalidCreatedAt.length}`);
  console.log(`invalidProjectSeqCount=${report.invalidProjectSeq.length}`);
  console.log(`reportFile=${reportPath}`);
});
