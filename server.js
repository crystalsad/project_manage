const express = require('express');
const cors = require('cors');
const multer = require('multer');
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
const XLSX = require('xlsx');
const path = require('path');
const fs = require('fs');
const Datastore = require('nedb');

const app = express();

const dataDir = path.join(__dirname, 'data');
const uploadsDir = path.join(__dirname, 'uploads');
fs.mkdirSync(dataDir, { recursive: true });
fs.mkdirSync(uploadsDir, { recursive: true });

function isNeDbIndexMetaDoc(doc) {
  return !!(doc && typeof doc === 'object' && (doc.$$indexCreated || doc.$$indexRemoved));
}

function rebuildNeDbDataFile(filePath) {
  if (!fs.existsSync(filePath)) return { rewritten: false, removedMeta: 0, removedInvalid: 0, dedupedById: 0 };

  const raw = fs.readFileSync(filePath, 'utf8');
  if (!raw) return { rewritten: false, removedMeta: 0, removedInvalid: 0, dedupedById: 0 };

  const lines = raw.split(/\r?\n/);
  let removedMeta = 0;
  let removedInvalid = 0;
  let dedupedById = 0;

  const docsWithoutId = [];
  const docsById = new Map();

  lines.forEach(line => {
    const text = String(line || '').trim();
    if (!text) return;

    let parsed;
    try {
      parsed = JSON.parse(text);
    } catch (_) {
      removedInvalid += 1;
      return;
    }

    if (!parsed || typeof parsed !== 'object') {
      removedInvalid += 1;
      return;
    }

    if (isNeDbIndexMetaDoc(parsed)) {
      removedMeta += 1;
      return;
    }

    const id = typeof parsed._id === 'string' ? parsed._id : '';
    if (!id) {
      docsWithoutId.push(parsed);
      return;
    }

    if (docsById.has(id)) {
      dedupedById += 1;
    }
    docsById.set(id, parsed);
  });

  const finalDocs = [...docsWithoutId, ...docsById.values()];
  const content = finalDocs.map(item => JSON.stringify(item)).join('\n');
  fs.writeFileSync(filePath, content ? `${content}\n` : '', 'utf8');

  return {
    rewritten: true,
    removedMeta,
    removedInvalid,
    dedupedById
  };
}

function stripPersistedIndexMarkers(filePath) {
  try {
    if (!fs.existsSync(filePath)) return;
    const raw = fs.readFileSync(filePath, 'utf8');
    if (!raw) return;

    const lines = raw.split(/\r?\n/);
    let removed = 0;
    const filtered = lines.filter(line => {
      const text = String(line || '').trim();
      if (!text) return true;
      try {
        const parsed = JSON.parse(text);
        if (parsed && typeof parsed === 'object' && (parsed.$$indexCreated || parsed.$$indexRemoved)) {
          removed += 1;
          return false;
        }
      } catch (_) {
        return true;
      }
      return true;
    });

    if (removed === 0) return;

    const normalized = filtered.join('\n').replace(/\n+$/g, '\n');
    fs.writeFileSync(filePath, normalized, 'utf8');
    console.log(`[db-preflight] stripped persisted index markers: ${path.basename(filePath)}, removed=${removed}`);
  } catch (err) {
    console.warn(`[db-preflight] failed to strip index markers for ${filePath}: ${err.message || err}`);
  }
}

[
  path.join(dataDir, 'projects_2024_import.db'),
  path.join(dataDir, 'quality_reports.db'),
  path.join(dataDir, 'quality_metrics.db'),
  path.join(dataDir, 'project_basic.db'),
  path.join(dataDir, 'project_progress.db'),
  path.join(dataDir, 'project_cost.db'),
  path.join(dataDir, 'tasks.db'),
  path.join(dataDir, 'frontend_config.db')
].forEach(stripPersistedIndexMarkers);

const allowedExcelExt = new Set(['.xlsx', '.xls', '.xlsm', '.xlsb']);

function sanitizeFilename(name) {
  return String(name || '')
    .replace(/[\\/:*?"<>|]/g, '_')
    .replace(/\s+/g, '_')
    .slice(0, 120);
}

function countCjk(text) {
  const m = String(text || '').match(/[\u3400-\u9fff]/g);
  return m ? m.length : 0;
}

function maybeDecodeLatin1ToUtf8(text) {
  const raw = String(text || '');
  if (!raw) return raw;

  // 常见乱码特征：UTF-8 被按 latin1 读取后会出现 Ã/Â 等
  const looksMojibake = /Ã.|Â.|æ|ç|é|è|å|ä|ö|ø|ù|û/.test(raw);
  if (!looksMojibake) return raw;

  try {
    const decoded = Buffer.from(raw, 'latin1').toString('utf8');
    if (!decoded || decoded.includes('�')) return raw;
    return countCjk(decoded) >= countCjk(raw) ? decoded : raw;
  } catch (_) {
    return raw;
  }
}

function normalizeMojibakeText(text) {
  const raw = String(text == null ? '' : text);
  if (!raw) return raw;

  const fixKnownGarbledTerms = (input) => {
    let out = String(input || '');
    const rules = [
      ['鍐呴儴', '内部'],
      ['缁撶畻', '结算'],
      ['鎴愭湰', '成本'],
      ['鎶樻墸', '折扣'],
      ['鍓嶆垚鏈', '前成本'],
      ['鍓嶏紙', '前（'],
      ['鍚庯紙', '后（'],
      ['浜烘皯甯', '人民币'],
      ['缇庡厓', '美元'],
      ['锛�', '）'],
      ['锛', '（'],
      ['銆', '。']
    ];
    rules.forEach(([from, to]) => {
      out = out.split(from).join(to);
    });
    return out;
  };

  try {
    if (/%[0-9A-Fa-f]{2}/.test(raw)) {
      const pctDecoded = decodeURIComponent(raw);
      if (pctDecoded && !pctDecoded.includes('�')) return fixKnownGarbledTerms(pctDecoded);
    }
  } catch (_) {
    // noop
  }

  return fixKnownGarbledTerms(maybeDecodeLatin1ToUtf8(raw));
}

const projectsDb = new Datastore({
  filename: path.join(dataDir, 'projects_2024_import.db'),
  autoload: false
});

const qualityReportsDb = new Datastore({
  filename: path.join(dataDir, 'quality_reports.db'),
  autoload: false
});

const qualityMetricsDb = new Datastore({
  filename: path.join(dataDir, 'quality_metrics.db'),
  autoload: false
});

const projectBasicDb = new Datastore({
  filename: path.join(dataDir, 'project_basic.db'),
  autoload: false
});

const projectProgressDb = new Datastore({
  filename: path.join(dataDir, 'project_progress.db'),
  autoload: false
});

const projectCostDb = new Datastore({
  filename: path.join(dataDir, 'project_cost.db'),
  autoload: false
});

const tasksDb = new Datastore({
  filename: path.join(dataDir, 'tasks.db'),
  autoload: false
});

const frontendConfigDb = new Datastore({
  filename: path.join(dataDir, 'frontend_config.db'),
  autoload: false
});

function loadDatastore(db, tableName) {
  return new Promise((resolve, reject) => {
    db.loadDatabase(err => {
      if (err) return reject(err);
      console.log(`[db-load] ${tableName} loaded`);
      resolve();
    });
  });
}

async function loadDatastoreWithRecovery(db, tableName) {
  try {
    await loadDatastore(db, tableName);
    return;
  } catch (err) {
    const filePath = db && db.filename;
    const reason = String((err && err.message) || err || 'unknown');
    console.warn(`[db-load] ${tableName} initial load failed: ${reason}`);

    if (!filePath) throw err;

    const recovered = rebuildNeDbDataFile(filePath);
    console.warn(
      `[db-load] ${tableName} file rebuilt: removedMeta=${recovered.removedMeta}, removedInvalid=${recovered.removedInvalid}, dedupedById=${recovered.dedupedById}`
    );

    await loadDatastore(db, tableName);
  }
}

async function loadAllDatastoresWithRecovery() {
  await loadDatastoreWithRecovery(projectsDb, 'projects_2024_import');
  await loadDatastoreWithRecovery(qualityReportsDb, 'quality_reports');
  await loadDatastoreWithRecovery(qualityMetricsDb, 'quality_metrics');
  await loadDatastoreWithRecovery(projectBasicDb, 'project_basic');
  await loadDatastoreWithRecovery(projectProgressDb, 'project_progress');
  await loadDatastoreWithRecovery(projectCostDb, 'project_cost');
  await loadDatastoreWithRecovery(tasksDb, 'tasks');
  await loadDatastoreWithRecovery(frontendConfigDb, 'frontend_config');
}

const upload = multer({
  dest: uploadsDir,
  limits: { fileSize: 20 * 1024 * 1024 },
  fileFilter: (req, file, cb) => {
    const ext = path.extname(file.originalname || '').toLowerCase();
    const ok = allowedExcelExt.has(ext);

    if (!ok) {
      return cb(new Error('仅支持上传 Excel 文件（.xlsx/.xls/.xlsm/.xlsb）'));
    }
    cb(null, true);
  }
});

// 中间件
app.use(cors());
app.use(express.json());
app.use((req, res, next) => {
  const p = String(req.path || '').toLowerCase();
  if (p.endsWith('.html') || p.endsWith('.js') || p.endsWith('.css')) {
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
    res.setHeader('Pragma', 'no-cache');
    res.setHeader('Expires', '0');
  }
  next();
});
app.use(express.static('public')); // 托管静态文件

async function ensureTasksSeedData() {
  const existing = await new Promise((resolve, reject) => {
    tasksDb.count({}, (err, count) => {
      if (err) return reject(err);
      resolve(Number(count || 0));
    });
  });

  if (existing > 0) return;

  await new Promise((resolve, reject) => {
    tasksDb.insert([
      { id: 1, projectId: 1, title: '设计首页', assignee: '张三', status: '待处理' },
      { id: 2, projectId: 1, title: '后端API开发', assignee: '李四', status: '进行中' }
    ], err => {
      if (err) return reject(err);
      resolve();
    });
  });
}

function frontendConfigFind(query = {}, sort = {}) {
  return new Promise((resolve, reject) => {
    frontendConfigDb.find(query).sort(sort).exec((err, docs) => {
      if (err) return reject(err);
      resolve(docs || []);
    });
  });
}

function frontendConfigFindOne(query = {}) {
  return new Promise((resolve, reject) => {
    frontendConfigDb.findOne(query, (err, doc) => {
      if (err) return reject(err);
      resolve(doc || null);
    });
  });
}

function frontendConfigUpsertByKey(key, value) {
  return new Promise((resolve, reject) => {
    frontendConfigDb.update(
      { key },
      { key, value, updatedAt: new Date().toISOString() },
      { upsert: true },
      (err) => {
        if (err) return reject(err);
        resolve();
      }
    );
  });
}

async function ensureFrontendConfigSeedData() {
  const QA_ALLOWED_LABELS_DEFAULT = [
    '项目交底技术部件售前预算', '项目启动开工会及PPT材料', '采购BOM评审部件测试', '对外支出审核及定制攻关会签表',
    '对内工时预算', '软件进度计划及评审', '软件进度更新评审', '软件需求规格说明书及评审',
    '需求变更记录jira', '总体设计说明书及评审', '概要设计说明书及评审', '数据库设计说明书及评审',
    '接口设计说明书及评审', '项目功能点估算', '代码评审', '奇安信安全测检盒',
    '奇安信安全漏洞检查', 'SonarQube源代码检查', '源鉴SCA扫描检查', '部署指南',
    '测试方案及评审', '每个版本的测试报告', 'JIRA系统集成清单包含版本号', '测试总结报告及导入',
    '国际化词条校验及导入', '需求验证输出检查单及问题记录', '项目公演', '部署手册及评审',
    '用户手册及评审', '维护手册及评审', '培训PPT及评审', '模拟生产环境搭建及验证',
    '电气设计原理3D图及BOM', '机械设计原理3D图及BOM', '手册安装维护指导书操作维护', '厂检站方案报告',
    '安调周月报', '安调信息收集', '客户验收报告', '申请及审批单', '过程符合度', '备注'
  ];

  const QA_LABEL_ALIAS_GROUPS_DEFAULT = [
    ['项目交底技术部件售前预算', '项目交底技术附件售前预算'],
    ['采购BOM评审部件测试', '采购BOM评审加研发测试'],
    ['对外支出审核及定制攻关会签表', '对外支出预算表定制立项会签表'],
    ['软件进度更新评审', '进度计划及更新评审'],
    ['软件需求规格说明书及评审', '软件需求规格原型及评审'],
    ['JIRA系统集成清单包含版本号', 'JIRA系统集成申请包含版本号'],
    ['测试总结报告及导入', '测试总结报告'],
    ['模拟生产环境搭建及验证', '模拟生产环境搭建及版本验证'],
    ['电气设计原理3D图及BOM', '电气设计图纸及BOM'],
    ['机械设计原理3D图及BOM', '机械设计图纸3D图及BOM'],
    ['手册安装维护指导书操作维护', '手册安调作业指导书操作维护'],
    ['厂检站方案报告', '出厂检验方案报告']
  ];

  const METRIC_ALLOWED_LABELS_DEFAULT = [
    '工作量偏差率', '过程符合度', '需求评审缺陷密度', '设计评审缺陷密度', '用例评审缺陷密度',
    '概要设计密度', '单位功能点概要设计速度', '概要设计缺陷密度', '概要设计评审速度', '安全可信代码扫描',
    '奇安信平台安全漏洞', '奇安信安全漏洞检查', 'SonarQube源代码漏洞', 'SonarQube源代码检查', '源鉴SCA扫描',
    '后端核心代码评审', 'Web前端代码评审', '后端代码注释率', 'Web前端代码注释率', '缺陷迁移率',
    '缺陷重开率', '设计文件评审率', 'bug解决率', '测试用例密度', '测试缺陷密度', '测试用例执行率', '现场缺陷逃逸率'
  ];

  const METRIC_TARGET_FALLBACK_DEFAULT = {
    '工作量偏差率': '（∞，30%]',
    '过程符合度': '>85%',
    '需求评审缺陷密度': '[0.07,0.29]',
    '设计评审缺陷密度': '[0.04,0.24]',
    '用例评审缺陷密度': '[0.02,0.032]',
    '概要设计密度': '[0.1,2.0]',
    '单位功能点概要设计速度': '[0.04,0.33]',
    '概要设计缺陷密度': '[0.03,0.43]',
    '概要设计评审速度': '[3,30]',
    '安全可信代码扫描': '高危漏洞=0',
    '奇安信平台安全漏洞': '高危漏洞=0',
    '奇安信安全漏洞检查': '高危漏洞=0',
    'SonarQube源代码漏洞': '严重漏洞=0',
    'SonarQube源代码检查': '严重漏洞=0',
    '源鉴SCA扫描': '严重漏洞=0',
    '后端核心代码评审': '-',
    'Web前端代码评审': '-',
    '后端代码注释率': '大于等于45%',
    'Web前端代码注释率': '大于等于30%',
    '缺陷迁移率': '小于2%',
    '设计文件评审率': '评审率100%',
    'bug解决率': '最后一次全量测试大于等于95%',
    '测试用例密度': '[0.85,4.70]',
    '测试缺陷密度': '[0.05,1.68]',
    '测试用例执行率': '大于等于95%',
    '现场缺陷逃逸率': '[0,15%]'
  };

  const METRIC_LOWER_BOUND_RED_LABELS_DEFAULT = [
    '后端代码注释率', 'Web前端代码注释率', 'bug解决率', '测试用例密度', '测试用例执行率'
  ];

  const QA_OWNER_OPTIONS_DEFAULT = ['', '杜娜', '单晴'];

  const defaults = {
    qaAllowedLabels: QA_ALLOWED_LABELS_DEFAULT,
    qaLabelAliasGroups: QA_LABEL_ALIAS_GROUPS_DEFAULT,
    metricAllowedLabels: METRIC_ALLOWED_LABELS_DEFAULT,
    metricTargetFallback: METRIC_TARGET_FALLBACK_DEFAULT,
    metricLowerBoundRedLabels: METRIC_LOWER_BOUND_RED_LABELS_DEFAULT,
    qaOwnerOptions: QA_OWNER_OPTIONS_DEFAULT
  };

  const keys = Object.keys(defaults);
  for (const key of keys) {
    const exists = await frontendConfigFindOne({ key });
    if (!exists) {
      await frontendConfigUpsertByKey(key, defaults[key]);
    }
  }
}

function dbFind(query = {}, sort = {}) {
  return new Promise((resolve, reject) => {
    projectsDb.find(query).sort(sort).exec((err, docs) => {
      if (err) return reject(err);
      resolve(docs);
    });
  });
}

function dbFindOne(query = {}) {
  return new Promise((resolve, reject) => {
    projectsDb.findOne(query, (err, doc) => {
      if (err) return reject(err);
      resolve(doc);
    });
  });
}

function dbInsert(doc) {
  return new Promise((resolve, reject) => {
    projectsDb.insert(doc, (err, newDoc) => {
      if (err) return reject(err);
      resolve(newDoc);
    });
  });
}

function dbUpdate(query, update) {
  return new Promise((resolve, reject) => {
    projectsDb.update(query, update, {}, (err, numReplaced) => {
      if (err) return reject(err);
      resolve(numReplaced);
    });
  });
}

function dbRemove(query) {
  return new Promise((resolve, reject) => {
    projectsDb.remove(query, { multi: true }, (err, numRemoved) => {
      if (err) return reject(err);
      resolve(numRemoved);
    });
  });
}

function taskDbFind(query = {}, sort = {}) {
  return new Promise((resolve, reject) => {
    tasksDb.find(query).sort(sort).exec((err, docs) => {
      if (err) return reject(err);
      resolve(docs || []);
    });
  });
}

function taskDbFindOne(query = {}) {
  return new Promise((resolve, reject) => {
    tasksDb.findOne(query, (err, doc) => {
      if (err) return reject(err);
      resolve(doc || null);
    });
  });
}

function taskDbInsert(doc) {
  return new Promise((resolve, reject) => {
    tasksDb.insert(doc, (err, newDoc) => {
      if (err) return reject(err);
      resolve(newDoc);
    });
  });
}

function taskDbUpdate(query, update) {
  return new Promise((resolve, reject) => {
    tasksDb.update(query, update, {}, (err, numReplaced) => {
      if (err) return reject(err);
      resolve(numReplaced);
    });
  });
}

function taskDbRemove(query) {
  return new Promise((resolve, reject) => {
    tasksDb.remove(query, { multi: true }, (err, numRemoved) => {
      if (err) return reject(err);
      resolve(numRemoved);
    });
  });
}

async function getNextTaskId() {
  const docs = await taskDbFind({}, { id: -1 });
  const maxId = docs.length > 0 ? Number(docs[0].id || 0) : 0;
  return maxId + 1;
}

function qualityDbFind(query = {}, sort = {}) {
  return new Promise((resolve, reject) => {
    qualityReportsDb.find(query).sort(sort).exec((err, docs) => {
      if (err) return reject(err);
      resolve(docs);
    });
  });
}

function qualityDbInsert(doc) {
  return new Promise((resolve, reject) => {
    qualityReportsDb.insert(doc, (err, newDoc) => {
      if (err) return reject(err);
      resolve(newDoc);
    });
  });
}

function qualityDbRemove(query) {
  return new Promise((resolve, reject) => {
    qualityReportsDb.remove(query, { multi: true }, (err, numRemoved) => {
      if (err) return reject(err);
      resolve(numRemoved);
    });
  });
}

function metricDbFind(query = {}, sort = {}) {
  return new Promise((resolve, reject) => {
    qualityMetricsDb.find(query).sort(sort).exec((err, docs) => {
      if (err) return reject(err);
      resolve(docs);
    });
  });
}

function metricDbInsert(doc) {
  return new Promise((resolve, reject) => {
    qualityMetricsDb.insert(doc, (err, newDoc) => {
      if (err) return reject(err);
      resolve(newDoc);
    });
  });
}

function metricDbRemove(query) {
  return new Promise((resolve, reject) => {
    qualityMetricsDb.remove(query, { multi: true }, (err, numRemoved) => {
      if (err) return reject(err);
      resolve(numRemoved);
    });
  });
}

function datastoreFind(db, query = {}, sort = {}) {
  return new Promise((resolve, reject) => {
    db.find(query).sort(sort).exec((err, docs) => {
      if (err) return reject(err);
      resolve(docs);
    });
  });
}

function datastoreUpdate(db, query, update, options = {}) {
  return new Promise((resolve, reject) => {
    db.update(query, update, options, (err, affected) => {
      if (err) return reject(err);
      resolve(affected);
    });
  });
}

function datastoreRemove(db, query) {
  return new Promise((resolve, reject) => {
    db.remove(query, { multi: true }, (err, removed) => {
      if (err) return reject(err);
      resolve(removed);
    });
  });
}

async function cleanupQualityIdentityDuplicates(db, tableName) {
  const rows = await datastoreFind(db, {}, { id: 1 });
  let updatedCount = 0;

  for (const row of rows) {
    if (!row || typeof row !== 'object' || !row._id) continue;

    const normalized = sanitizeObjectKeysDeep(normalizeQualityIdentityFields({ ...row }));
    normalized._id = row._id;

    const hasDuplicateKeys = [
      'projectName',
      '项目序号',
      '项目编号',
      '序号',
      '项目名称/合同名称'
    ].some(key => Object.prototype.hasOwnProperty.call(row, key));

    const rowSeq = sanitizeProjectSeq(row.projectSeq || row['项目序号'] || row['项目编号'] || row['序号'] || '');
    const rowName = String(row['项目名称'] || row.projectName || row['项目名称/合同名称'] || row.name || '').trim();
    const normalizedSeq = sanitizeProjectSeq(normalized.projectSeq || '');
    const normalizedName = String(normalized['项目名称'] || '').trim();

    const identityChanged = rowSeq !== normalizedSeq || rowName !== normalizedName;
    if (!hasDuplicateKeys && !identityChanged) continue;

    await datastoreUpdate(db, { _id: row._id }, normalized, {});
    updatedCount += 1;
  }

  if (updatedCount > 0) {
    console.log(`[domain-cleanup] ${tableName} removed duplicate identity columns, updated=${updatedCount}`);
  }

  return updatedCount;
}

function ensureUniqueProjectSeqIndex(db, tableName) {
  return new Promise(resolve => {
    db.ensureIndex({ fieldName: 'projectSeq', unique: true, sparse: true }, (err) => {
      if (err) {
        console.warn(`[db-index] ${tableName} projectSeq unique index skipped: ${err.message || err}`);
      }
      resolve();
    });
  });
}

function sanitizeProjectSeq(projectSeq) {
  return String(projectSeq || '').trim();
}

function normalizeQualityIdentityFields(row) {
  const src = row && typeof row === 'object' ? { ...row } : {};

  const projectSeq = sanitizeProjectSeq(
    src.projectSeq || src['项目序号'] || src['项目编号'] || src['序号'] || ''
  );
  const projectName = String(
    src['项目名称'] || src.projectName || src['项目名称/合同名称'] || src.name || ''
  ).trim();

  if (projectSeq) {
    src.projectSeq = projectSeq;
  } else {
    delete src.projectSeq;
  }

  if (projectName) {
    src['项目名称'] = projectName;
  }

  // 仅保留 projectSeq + 项目名称，去掉重复标识列。
  delete src.projectName;
  delete src['项目序号'];
  delete src['项目编号'];
  delete src['序号'];
  delete src['项目名称/合同名称'];

  return src;
}

function getProjectQualityData(project) {
  if (project && project.qualityData && typeof project.qualityData === 'object') return project.qualityData;
  if (project && project.projectQuality && typeof project.projectQuality === 'object') return project.projectQuality;
  return {};
}

function getQualityRowsMap(rows) {
  const map = {};
  (Array.isArray(rows) ? rows : []).forEach(item => {
    if (!item || typeof item !== 'object') return;
    const label = String(item.label || '').trim();
    if (!label) return;
    map[label] = String(item.value == null ? '' : item.value).trim();
  });
  return map;
}

function hasAnyQualityValue(rows) {
  return (Array.isArray(rows) ? rows : []).some(item => String(item && item.value || '').trim() !== '');
}

function countQualityRowValues(rows, ignoredLabels = []) {
  const ignored = new Set((Array.isArray(ignoredLabels) ? ignoredLabels : []).map(item => String(item || '').trim()));
  return (Array.isArray(rows) ? rows : []).filter(item => {
    if (!item || typeof item !== 'object') return false;
    const label = String(item.label || '').trim();
    if (label && ignored.has(label)) return false;
    return String(item.value == null ? '' : item.value).trim() !== '';
  }).length;
}

function countFilledQualityDocFields(row, ignoredKeys = []) {
  const ignored = new Set([
    '_id',
    'id',
    'projectSeq',
    'projectName',
    '项目名称',
    'source',
    'sheetName',
    'rowNumber',
    'importedAt',
    'sourceFile',
    '是否统计',
    ...((Array.isArray(ignoredKeys) ? ignoredKeys : []).map(item => String(item || '').trim()))
  ]);

  return Object.entries(row || {}).filter(([key, value]) => {
    const name = String(key || '').trim();
    if (!name || ignored.has(name)) return false;
    if (/^第4行_/i.test(name)) return false;
    return String(value == null ? '' : value).trim() !== '';
  }).length;
}

function hasAtLeastTwoFilledQualityFields(row, ignoredKeys = []) {
  return countFilledQualityDocFields(row, ignoredKeys) >= 2;
}

function buildMetricDocFromProject(project) {
  const projectSeq = sanitizeProjectSeq(project && project.projectSeq);
  if (!projectSeq) return null;

  const qualityData = getProjectQualityData(project);
  const metricRows = Array.isArray(qualityData.metricReportRows) ? qualityData.metricReportRows : [];
  const values = getQualityRowsMap(metricRows);
  const filledValueCount = countQualityRowValues(metricRows, ['备注']);
  const doc = {
    id: Number(project && project.id || 0),
    projectSeq,
    项目名称: String(project && project.name || '').trim(),
    source: 'project-detail',
    ...values
  };
  doc['是否统计'] = filledValueCount >= 2 ? 'Y' : 'N';
  return normalizeQualityIdentityFields(doc);
}

function buildQualityReportDocFromProject(project) {
  const projectSeq = sanitizeProjectSeq(project && project.projectSeq);
  if (!projectSeq) return null;

  const qualityData = getProjectQualityData(project);
  const checkRows = Array.isArray(qualityData.qualityCheckRows) ? qualityData.qualityCheckRows : [];
  const values = getQualityRowsMap(checkRows);
  const doc = {
    id: Number(project && project.id || 0),
    projectSeq,
    项目名称: String(project && project.name || '').trim(),
    source: 'project-detail',
    ...values
  };
  doc['是否统计'] = countQualityRowValues(checkRows, ['过程符合度', '备注']) >= 2 ? 'Y' : 'N';
  return normalizeQualityIdentityFields(doc);
}

function buildProjectBasicDoc(project) {
  const projectSeq = sanitizeProjectSeq(project && project.projectSeq);
  if (!projectSeq) return null;

  const doc = {
    projectSeq,
    id: Number(project && project.id || 0)
  };

  CONTROLLED_IMPORT_FIELDS.forEach(key => {
    if (project && Object.prototype.hasOwnProperty.call(project, key)) {
      doc[key] = project[key];
    }
  });

  doc.name = String(doc.name || project?.name || '').trim();
  doc.status = String(doc.status || project?.status || '执行中').trim() || '执行中';
  doc.createdAt = String(doc.createdAt || project?.createdAt || '').trim();
  doc.updatedAt = new Date().toISOString();
  return doc;
}

function buildProjectProgressDoc(project) {
  const projectSeq = sanitizeProjectSeq(project && project.projectSeq);
  if (!projectSeq) return null;
  return {
    projectSeq,
    id: Number(project && project.id || 0),
    projectProgress: String(project && project.projectProgress || '').trim(),
    updatedAt: new Date().toISOString()
  };
}

function buildProjectCostDoc(project) {
  const projectSeq = sanitizeProjectSeq(project && project.projectSeq);
  if (!projectSeq) return null;

  return {
    projectSeq,
    id: Number(project && project.id || 0),
    preSalesCost: String(project && project.preSalesCost || '').trim(),
    externalCost: String(project && project.externalCost || '').trim(),
    internalCostBaseline: String(project && project.internalCostBaseline || '').trim(),
    externalCostSummary: project?.externalCostSummary && typeof project.externalCostSummary === 'object'
      ? { ...project.externalCostSummary }
      : (project?.projectCost?.externalCostSummary && typeof project.projectCost.externalCostSummary === 'object'
        ? { ...project.projectCost.externalCostSummary }
        : {}),
    externalCostBreakdownRows: Array.isArray(project?.externalCostBreakdownRows)
      ? project.externalCostBreakdownRows
      : (Array.isArray(project?.projectCost?.externalCostBreakdownRows) ? project.projectCost.externalCostBreakdownRows : []),
    workloadEstimate: project?.workloadEstimate && typeof project.workloadEstimate === 'object'
      ? { ...project.workloadEstimate }
      : (project?.projectCost?.workloadEstimate && typeof project.projectCost.workloadEstimate === 'object'
        ? { ...project.projectCost.workloadEstimate }
        : {}),
    actualWorkloadRows: Array.isArray(project?.actualWorkloadRows)
      ? project.actualWorkloadRows
      : (Array.isArray(project?.projectCost?.actualWorkloadRows) ? project.projectCost.actualWorkloadRows : []),
    updatedAt: new Date().toISOString()
  };
}

async function upsertByProjectSeq(db, doc) {
  if (!doc || typeof doc !== 'object') return;
  const projectSeq = sanitizeProjectSeq(doc.projectSeq);
  if (!projectSeq) return;
  const normalized = sanitizeProjectDocumentForStorage({ ...doc, projectSeq });
  await datastoreUpdate(db, { projectSeq }, normalized, { upsert: true });
}

async function removeByProjectSeq(db, projectSeq) {
  const seq = sanitizeProjectSeq(projectSeq);
  if (!seq) return;
  await datastoreRemove(db, { projectSeq: seq });
}

async function syncProjectToDomainTables(project) {
  const projectSeq = sanitizeProjectSeq(project && project.projectSeq);
  if (!projectSeq) return;

  const basicDoc = buildProjectBasicDoc(project);
  const progressDoc = buildProjectProgressDoc(project);
  const costDoc = buildProjectCostDoc(project);
  const metricDoc = buildMetricDocFromProject(project);
  const qualityDoc = buildQualityReportDocFromProject(project);

  if (basicDoc) await upsertByProjectSeq(projectBasicDb, basicDoc);
  if (progressDoc) await upsertByProjectSeq(projectProgressDb, progressDoc);
  if (costDoc) await upsertByProjectSeq(projectCostDb, costDoc);

  // 质量两表保持与主项目表 projectSeq 对齐：无质量值时也保留占位记录。
  if (metricDoc) await upsertByProjectSeq(qualityMetricsDb, metricDoc);
  if (qualityDoc) await upsertByProjectSeq(qualityReportsDb, qualityDoc);
}

async function removeProjectFromDomainTables(projectSeq) {
  const seq = sanitizeProjectSeq(projectSeq);
  if (!seq) return;

  await Promise.all([
    removeByProjectSeq(projectBasicDb, seq),
    removeByProjectSeq(projectProgressDb, seq),
    removeByProjectSeq(projectCostDb, seq),
    removeByProjectSeq(qualityReportsDb, seq),
    removeByProjectSeq(qualityMetricsDb, seq)
  ]);
}

async function rebuildDomainTablesFromProjects() {
  const projects = await dbFind({}, { id: 1 });

  await Promise.all([
    datastoreRemove(projectBasicDb, {}),
    datastoreRemove(projectProgressDb, {}),
    datastoreRemove(projectCostDb, {}),
    qualityDbRemove({}),
    metricDbRemove({})
  ]);

  for (const project of projects) {
    await syncProjectToDomainTables(project);
  }

  return {
    projectCount: projects.length
  };
}

async function getNextProjectId() {
  const docs = await dbFind({}, { id: -1 });
  const maxId = docs.length > 0 ? Number(docs[0].id || 0) : 0;
  return maxId + 1;
}

function getProjectSeqYear(value) {
  const normalizedDate = formatDate(value);
  const year = String(normalizedDate).slice(0, 4);
  return /^\d{4}$/.test(year) ? year : String(new Date().getFullYear());
}

function parseProjectSeqParts(projectSeq) {
  const text = String(projectSeq || '').trim();
  if (!text) return null;

  const dashed = text.match(/^(\d{4})--(\d+)$/);
  if (dashed) {
    return { year: dashed[1], serial: Number(dashed[2]) };
  }

  const singleDashed = text.match(/^(\d{4})-(\d+)$/);
  if (singleDashed) {
    return { year: singleDashed[1], serial: Number(singleDashed[2]) };
  }

  const plain = text.match(/^(\d{4})(\d{3,})$/);
  if (plain) {
    return { year: plain[1], serial: Number(plain[2]) };
  }

  return null;
}

async function buildProjectSeqCounters() {
  const projects = await dbFind({}, { id: 1 });
  const counters = new Map();

  projects.forEach(project => {
    const parts = parseProjectSeqParts(project.projectSeq);
    if (parts) {
      const current = counters.get(parts.year) || 0;
      counters.set(parts.year, Math.max(current, parts.serial));
    }
  });

  return counters;
}

function generateProjectSeqFromCounters(counters, dateValue) {
  const year = getProjectSeqYear(dateValue);
  const current = counters.get(year) || 0;
  const next = current + 1;
  counters.set(year, next);

  return `${year}--${String(next).padStart(2, '0')}`;
}

async function generateProjectSeq(dateValue) {
  const counters = await buildProjectSeqCounters();
  return generateProjectSeqFromCounters(counters, dateValue);
}

function formatDate(value) {
  if (!value) return new Date().toISOString().split('T')[0];
  if (value instanceof Date) {
    return value.toISOString().split('T')[0];
  }
  if (typeof value === 'number') {
    const parsed = XLSX.SSF.parse_date_code(value);
    if (parsed) {
      const dt = new Date(Date.UTC(parsed.y, parsed.m - 1, parsed.d));
      return dt.toISOString().split('T')[0];
    }
  }
  const tryDate = new Date(value);
  if (!Number.isNaN(tryDate.getTime())) {
    return tryDate.toISOString().split('T')[0];
  }
  return new Date().toISOString().split('T')[0];
}

function sanitizeFieldName(key) {
  return String(key || '')
    .replace(/\./g, '．')
    .replace(/^\$/g, '＄');
}

function sanitizeObjectKeysDeep(value) {
  if (Array.isArray(value)) {
    return value.map(item => sanitizeObjectKeysDeep(item));
  }
  if (!value || typeof value !== 'object' || value instanceof Date) {
    return value;
  }

  const out = {};
  Object.entries(value).forEach(([key, nestedValue]) => {
    out[sanitizeFieldName(key)] = sanitizeObjectKeysDeep(nestedValue);
  });
  return out;
}

function sanitizeProjectDocumentForStorage(project) {
  return sanitizeObjectKeysDeep(project);
}

function pickFirst(row, keys, fallback = '') {
  for (const key of keys) {
    if (row[key] !== undefined && row[key] !== null && String(row[key]).trim() !== '') {
      return String(row[key]).trim();
    }
  }
  return fallback;
}

function normalizeExcelRow(row, fallbackName) {
  const reservedKeys = new Set(['id', '_id', 'name', 'status', 'description', 'createdAt', 'source', 'rawData']);
  const extraFields = {};
  Object.entries(row || {}).forEach(([key, value]) => {
    const k = String(key || '').trim();
    if (!k) return;
    if (reservedKeys.has(k)) {
      extraFields[`excel_${k}`] = value;
    } else {
      extraFields[k] = value;
    }
  });

  const name = pickFirst(row, ['项目名称/合同名称', '项目名称', '项目名', 'name', 'Name', '项目', '项目标题', '项目代号']);
  const status = pickFirst(row, ['项目状态', 'status', 'Status'], '执行中');
  const description = pickFirst(row, ['项目描述', '项目简介', 'description', 'Description'], '');
  const createdAtRaw = pickFirst(row, ['创建日期', 'createdAt', '立项日期', '签约日期', '合同签订日期'], '');

  const fallbackFromFirstCell = !name
    ? Object.values(row).map(v => String(v || '').trim()).find(v => v)
    : '';

  return {
    ...extraFields,
    name: name || fallbackFromFirstCell || fallbackName,
    status,
    description,
    createdAt: formatDate(createdAtRaw),
    source: 'excel',
    rawData: row
  };
}

const FIELD_ALIASES = {
  name: ['项目名称/合同名称', '项目名称', '项目名', 'name', 'Name', '项目', '项目标题', '项目代号'],
  status: ['项目状态', 'status', 'Status'],
  description: ['项目描述', '项目简介', 'description', 'Description', '备注'],
  createdAt: ['创建日期', 'createdAt', '立项日期', '签约日期', '合同签订日期'],
  projectSeq: ['项目序号', '序号'],
  contractNo: ['合同号', '合同编号'],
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
  estimatedManMonths: ['项目预估工时（人月）', '项目预估工时'],
  affiliatedRegion: ['归属区域中心'],
  country: ['国家'],
  contractProductModel: ['合同产品型号'],
  productLine: ['所属产品线'],
  buyer: ['购买方'],
  endUser: ['最终用户'],
  industry: ['行业（海关，安全）', '行业'],
  salesMethod: ['销售方式'],
  contractSignDate: ['合同签订日期'],
  deliveryDate: ['项目交付时间'],
  handoverAfterSaleDate: ['移交售后时间'],
  aftersaleContact: ['售后接口人'],
  warrantyStartDate: ['质保开始时间'],
  warrantyEndDate: ['质保截止时间'],
  warrantyPeriod: ['质保期（天）', '质保期'],
  paidMaintenanceStart: ['有偿维护开始时间'],
  paidMaintenanceEnd: ['有偿维护截止时间'],
  paidMaintenancePeriod: ['有偿维护期（天）', '有偿维护期'],
  paidMaintenanceAmount: ['有偿维护期金额'],
  projectSummary: ['项目简介（含项目范围）', '项目简介'],
  relatedEquipment: ['关联大设备名称及数量'],
  installAddress: ['安装地址'],
  upgradeNotes: ['升级关联说明'],
  remarks: ['备注'],
  svnGreen: ['SVN地址-绿区'],
  svnRed: ['SVN地址-红区'],
  nasPath: ['Nas路径（现场版本发布）', 'Nas路径'],
  jiraProjectName: ['JIRA项目名称'],
  manhourProjectName: ['工时项目名称']
};

const CONTROLLED_IMPORT_FIELDS = [
  'name',
  'status',
  'description',
  'createdAt',
  'projectSeq',
  'contractNo',
  'contractName',
  'projectCostNo',
  'regionalMarketManager',
  'preSalesSupport',
  'regionalPM',
  'deliveryPM',
  'techManager',
  'projectType',
  'contractTotalAmount',
  'systemIntegrationAmount',
  'agreedSharedCost',
  'estimatedManMonths',
  'affiliatedRegion',
  'country',
  'contractProductModel',
  'productLine',
  'buyer',
  'endUser',
  'industry',
  'salesMethod',
  'contractSignDate',
  'deliveryDate',
  'handoverAfterSaleDate',
  'aftersaleContact',
  'warrantyStartDate',
  'warrantyEndDate',
  'warrantyPeriod',
  'paidMaintenanceStart',
  'paidMaintenanceEnd',
  'paidMaintenancePeriod',
  'paidMaintenanceAmount',
  'projectSummary',
  'relatedEquipment',
  'installAddress',
  'upgradeNotes',
  'remarks',
  'svnGreen',
  'svnRed',
  'nasPath',
  'jiraProjectName',
  'manhourProjectName'
];

const GENERIC_CONTRACT_NO_VALUES = new Set([
  '预投',
  '合同项目',
  '公司合同项目',
  '公司预投项目',
  '研发项目',
  '无'
]);

const TEMPLATE_KEYS = new Set(['序号', '名称', '要求', '示例', '备注', '说明']);

function normText(value) {
  return String(value || '').replace(/[\s\u3000\n\r\t（）()]/g, '').toLowerCase();
}

function mapKeyToCanonical(key) {
  const nk = normText(key);
  for (const [canonical, aliases] of Object.entries(FIELD_ALIASES)) {
    if (aliases.some(alias => normText(alias) === nk)) {
      return canonical;
    }
  }
  return null;
}

function cleanImportedContractNo(contractNo, projectType) {
  const normalizedContractNo = String(contractNo || '').trim();
  if (!normalizedContractNo) return '';

  const normalizedProjectType = String(projectType || '').trim();
  if (GENERIC_CONTRACT_NO_VALUES.has(normalizedContractNo)) return '';
  if (normalizedProjectType && normalizedContractNo === normalizedProjectType) return '';
  return normalizedContractNo;
}

function keepControlledImportFields(project) {
  const filtered = {};
  CONTROLLED_IMPORT_FIELDS.forEach(key => {
    if (project[key] !== undefined) {
      filtered[key] = project[key];
    }
  });
  return filtered;
}

function buildControlledRawData(project, baseRawData = {}) {
  const filteredRawData = {};

  CONTROLLED_IMPORT_FIELDS.forEach(canonicalKey => {
    const value = project[canonicalKey];
    if (value === undefined || value === null || String(value).trim() === '') {
      return;
    }

    const rawKey = (FIELD_ALIASES[canonicalKey] && FIELD_ALIASES[canonicalKey][0]) || canonicalKey;
    filteredRawData[rawKey] = value;
  });

  Object.entries(baseRawData || {}).forEach(([key, value]) => {
    if (/^(度量报告|质量检查报告|质量检查|metric|check)-/i.test(String(key || '').trim())) {
      filteredRawData[key] = value;
    }
  });

  return filteredRawData;
}

function buildImportedProjectForStorage(record, normalized, projectSeq, createdAt, nextId) {
  const merged = {
    ...keepControlledImportFields(record || {}),
    ...keepControlledImportFields(normalized || {}),
    id: nextId,
    source: 'excel',
    projectSeq,
    createdAt
  };

  merged.contractNo = cleanImportedContractNo(merged.contractNo, merged.projectType);
  merged.status = String(merged.status || '').trim() || '执行中';
  merged.name = String(merged.name || '').trim() || `未命名项目-${nextId}`;
  merged.description = String(merged.description || '').trim();

  const metricReportColumns = Array.isArray(record?.metricReportColumns) ? [...record.metricReportColumns] : [];
  const qualityCheckColumns = Array.isArray(record?.qualityCheckColumns) ? [...record.qualityCheckColumns] : [];
  const qualityReportColumnMeta = record?.qualityReportColumnMeta && typeof record.qualityReportColumnMeta === 'object'
    ? { ...record.qualityReportColumnMeta }
    : undefined;

  const rawData = buildControlledRawData(merged, record?.rawData || normalized?.rawData || {});

  return sanitizeProjectDocumentForStorage({
    ...merged,
    rawData,
    excelColumns: Object.keys(rawData),
    metricReportColumns,
    qualityCheckColumns,
    qualityReportColumnMeta
  });
}

function isTemplateDefinitionRow(row) {
  const keys = Object.keys(row || {});
  if (keys.length === 0) return false;
  const onlyTemplateColumns = keys.every(k => TEMPLATE_KEYS.has(String(k).trim()));
  if (onlyTemplateColumns) return true;

  const nameCell = String((row && row['名称']) || '').trim();
  if (!nameCell) return false;

  const aliasPool = Object.values(FIELD_ALIASES).flat();
  const isFieldName = aliasPool.some(alias => normText(alias) === normText(nameCell));
  const hasRequirement = String((row && row['要求']) || '').trim() !== '';
  return isFieldName && hasRequirement;
}

function extractProjectFromObject(row, fallbackName) {
  if (!row || typeof row !== 'object') return null;
  if (isTemplateDefinitionRow(row)) return null;

  const project = { source: 'excel' };
  const rawData = {};

  Object.entries(row).forEach(([k, v]) => {
    const key = String(k || '').trim();
    if (!key) return;
    rawData[key] = v;

    const canonical = mapKeyToCanonical(key);
    if (canonical) {
      project[canonical] = String(v || '').trim();
    } else {
      project[key] = v;
    }
  });

  project.rawData = rawData;
  project.excelColumns = Object.keys(rawData);
  project.name = project.name || fallbackName;
  project.status = project.status || '执行中';
  project.description = project.description || '';
  project.createdAt = formatDate(project.createdAt);

  const nonEmptyCount = Object.values(rawData).filter(v => String(v || '').trim() !== '').length;
  // 仅过滤空行与模板定义行，避免误丢“项目名为空但其他列有效”的数据
  if (nonEmptyCount < 2) return null;

  return project;
}

function parseWorksheetRows(worksheet) {
  const aoa = XLSX.utils.sheet_to_json(worksheet, { header: 1, defval: '', raw: false });
  const nonEmptyRows = aoa.filter(
    row => Array.isArray(row) && row.some(cell => String(cell).trim() !== '')
  );

  if (nonEmptyRows.length === 0) {
    return [];
  }

  // 自动识别表头：优先“命中业务字段别名多 + 非空列多”的行
  const aliasPool = Object.values(FIELD_ALIASES).flat();
  let headerIndex = 0;
  let bestScore = -1;

  nonEmptyRows.forEach((row, idx) => {
    const cells = row.map(cell => String(cell || '').trim());
    const nonEmptyCount = cells.filter(cell => cell !== '').length;
    const aliasHit = cells.filter(cell => aliasPool.some(alias => normText(alias) === normText(cell))).length;
    const textHit = /项目|name|status|创建|日期|合同|经理|区域|产品|交付/i.test(cells.join('|')) ? 1 : 0;
    const score = aliasHit * 8 + nonEmptyCount + textHit * 3;
    if (score > bestScore) {
      bestScore = score;
      headerIndex = idx;
    }
  });

  if (headerIndex < 0) headerIndex = 0;

  const headerRow = nonEmptyRows[headerIndex];
  const headerMaxLen = Math.max(
    headerRow.length,
    ...nonEmptyRows.slice(headerIndex + 1).map(r => r.length)
  );

  const seen = new Map();
  const headers = Array.from({ length: headerMaxLen }).map((_, idx) => {
    const rawKey = String((headerRow[idx] ?? '')).trim();
    const baseKey = rawKey || `列${idx + 1}`;
    const used = seen.get(baseKey) || 0;
    seen.set(baseKey, used + 1);
    return used === 0 ? baseKey : `${baseKey}_${used + 1}`;
  });

  const dataRows = nonEmptyRows.slice(headerIndex + 1);
  return dataRows
    .map(row => {
      const obj = {};
      headers.forEach((key, idx) => {
        obj[key] = row[idx] !== undefined ? row[idx] : '';
      });
      return obj;
    })
    .filter(obj => Object.values(obj).some(v => String(v).trim() !== ''));
}

function parseTransposedProjects(worksheet) {
  const aoa = XLSX.utils.sheet_to_json(worksheet, { header: 1, defval: '', raw: false });
  const rows = aoa
    .map(r => (Array.isArray(r) ? r.map(c => String(c || '').trim()) : []))
    .filter(r => r.some(c => c !== ''));

  if (rows.length < 3) return [];

  const keySeen = new Map();
  const fieldRows = rows
    .map((r, idx) => {
      const rawKey = String(r[0] || '').trim() || `字段${idx + 1}`;
      const used = keySeen.get(rawKey) || 0;
      keySeen.set(rawKey, used + 1);
      const uniqueKey = used === 0 ? rawKey : `${rawKey}_${used + 1}`;
      return { idx, key: uniqueKey, canonical: mapKeyToCanonical(rawKey) };
    })
    .filter(item => item.key);

  if (fieldRows.length < 3) return [];

  const maxCols = Math.max(...rows.map(r => r.length));
  if (maxCols < 2) return [];

  const projects = [];
  for (let col = 1; col < maxCols; col += 1) {
    const doc = { source: 'excel', rawData: {} };
    for (const fr of fieldRows) {
      const value = rows[fr.idx][col] || '';
      if (String(value).trim() !== '') {
        doc.rawData[fr.key] = value;

        if (fr.canonical) {
          doc[fr.canonical] = value;
        }

        // 保留原始列（包含自定义列），避免“列丢失”
        if (!doc[fr.key]) {
          doc[fr.key] = value;
        }
      }
    }

    doc.name = String(doc.name || '').trim();
    if (!doc.name) {
      doc.name = String(doc.projectSeq || doc.contractNo || `未命名项目-col-${col}`).trim();
    }

    const nonEmptyCount = Object.values(doc.rawData).filter(v => String(v || '').trim() !== '').length;
    if (nonEmptyCount < 2) continue;

    doc.status = doc.status || '执行中';
    doc.description = doc.description || '';
    doc.createdAt = formatDate(doc.createdAt);
    doc.excelColumns = Object.keys(doc.rawData || {});
    projects.push(doc);
  }

  return projects;
}

function scoreProjectRecords(records) {
  if (!records || records.length === 0) return 0;
  let score = records.length;
  records.forEach(r => {
    if (r.name) score += 2;
    if (r.contractNo) score += 2;
    if (r.projectSeq) score += 1;
    if (r.deliveryPM || r.regionalPM) score += 1;
    if (r.productLine || r.contractProductModel) score += 1;

    // 列越完整，评分越高（避免选到“列被截断”的解析结果）
    const rawColumns = r.rawData && typeof r.rawData === 'object'
      ? Object.keys(r.rawData).filter(k => String((r.rawData[k] ?? '')).trim() !== '').length
      : 0;
    score += Math.min(rawColumns, 50) * 0.2;
  });
  return score;
}

function getRecordProjectKey(record) {
  if (!record || typeof record !== 'object') return '';
  const raw = record.rawData && typeof record.rawData === 'object' ? record.rawData : {};
  const key = record.projectSeq || raw['项目序号'] || raw['projectSeq'] || '';
  return String(key || '').trim();
}

function normalizeMatchKey(value) {
  return String(value || '')
    .trim()
    .toLowerCase()
    .replace(/\s+/g, '')
    .replace(/[\-_/\\.]/g, '')
    .replace(/[()（）【】\[\]]/g, '');
}

function buildProjectSeqMatchSet(projectSeq) {
  const src = String(projectSeq || '').trim();
  if (!src) return new Set();

  const set = new Set();
  const n = normalizeMatchKey(src);
  if (n) set.add(n);

  const digits = n.replace(/[^0-9]/g, '');
  if (digits) set.add(digits);

  const m1 = src.match(/^(\d{4})-(\d+)$/);
  const m2 = src.match(/^(\d{4})(\d{1,6})$/);
  const m = m1 || m2;
  if (m) {
    const year = m[1];
    const serialNum = Number(m[2]);
    if (!Number.isNaN(serialNum)) {
      set.add(normalizeMatchKey(`${year}-${serialNum}`));
      set.add(normalizeMatchKey(`${year}-${String(serialNum).padStart(4, '0')}`));
      set.add(`${year}${serialNum}`);
      set.add(`${year}${String(serialNum).padStart(4, '0')}`);
    }
  }

  return set;
}

function cellMatchesProjectSeq(cellValue, seqSet) {
  if (!seqSet || seqSet.size === 0) return false;
  const norm = normalizeMatchKey(cellValue);
  if (!norm) return false;
  if (seqSet.has(norm)) return true;

  const digits = norm.replace(/[^0-9]/g, '');
  if (digits && seqSet.has(digits)) return true;

  for (const candidate of seqSet) {
    if (candidate && (norm.includes(candidate) || candidate.includes(norm))) {
      return true;
    }
  }

  return false;
}

function classifyQualitySheet(sheetName) {
  const n = String(sheetName || '');
  if (/度量报告|度量|metric|measure/i.test(n)) return 'metric';
  if (/质量检查报告|质量检查|检查报告|quality/i.test(n)) return 'check';
  return '';
}

function isQualitySheetName(sheetName) {
  return classifyQualitySheet(sheetName) !== '';
}

function getRecordMatchKeys(record) {
  if (!record || typeof record !== 'object') return [];

  const out = [];
  const add = (value, prefix) => {
    const text = String(value || '').trim();
    if (!text) return;
    out.push(`${prefix}:${text.toLowerCase()}`);
  };

  add(record.projectSeq, 'seq');
  add(record.name, 'name');
  add(record.contractNo, 'contract');

  const raw = record.rawData && typeof record.rawData === 'object' ? record.rawData : {};
  add(raw['项目序号'] || raw['序号'], 'seq');
  add(raw['项目名称'] || raw['项目名'], 'name');
  add(raw['合同号'] || raw['合同编号'], 'contract');

  return Array.from(new Set(out));
}

function normalizeProjectSeqForCompare(value) {
  const text = String(value || '').trim().replace(/\s+/g, '').replace(/--+/g, '-');
  if (!text) return '';

  const parts = parseProjectSeqParts(text);
  if (parts) {
    return `${parts.year}-${String(parts.serial).padStart(4, '0')}`;
  }

  return text;
}

function buildFallbackImportKey(record, normalized) {
  const raw = record && record.rawData && typeof record.rawData === 'object' ? record.rawData : {};
  const contractNo = String(
    (record && record.contractNo)
    || (normalized && normalized.contractNo)
    || raw['合同号']
    || raw['合同编号']
    || ''
  ).trim().toLowerCase();
  const name = String(
    (record && record.name)
    || (normalized && normalized.name)
    || raw['项目名称']
    || raw['项目名']
    || raw['项目名称/合同名称']
    || ''
  ).trim().toLowerCase();
  const country = String(
    (record && record.country)
    || (normalized && normalized.country)
    || raw['国家']
    || ''
  ).trim().toLowerCase();

  if (!contractNo && !name) return '';
  return `${contractNo}|${name}|${country}`;
}

function resolveQualityWorkbookPath() {
  const candidates = [
    path.join(__dirname, 'data', '合同项目集质量报告-3月.xlsm'),
    path.join(__dirname, 'data', '合同项目集质量报告-3月.xlsx'),
    path.join(__dirname, 'data', '合同项目集质量报告-3月.xslm')
  ];
  return candidates.find(p => fs.existsSync(p)) || candidates[0];
}

function resolveQualityMetricWorkbookPath() {
  const candidates = [
    path.join(__dirname, 'data', '质量度量报告.xlsm'),
    path.join(__dirname, 'data', '质量度量报告.xlsx'),
    path.join(__dirname, 'data', '质量度量报告.xls')
  ];
  return candidates.find(p => fs.existsSync(p)) || candidates[0];
}

function uniqKeepOrder(arr) {
  const set = new Set();
  const out = [];
  for (const v of arr) {
    const k = String(v || '').trim();
    if (!k || set.has(k)) continue;
    set.add(k);
    out.push(k);
  }
  return out;
}

// 精确按“第4行”取列（Excel行号从1开始）
function getHeadersFromExactRow(sheet, rowNum = 4) {
  if (!sheet || !sheet['!ref']) return [];
  const aoa = XLSX.utils.sheet_to_json(sheet, { header: 1, defval: '', raw: false });
  const row = (aoa[rowNum - 1] || []).map(v => String(v ?? '').trim());
  return uniqKeepOrder(row);
}

// 第N行，读取到指定结束列；如果不传结束列，则读取到该sheet最后一列束列，则读取到该sheet最后一列
function getHeadersFromExactRowToAB(sheet, rowNum = 4, endColLetters = 'AB') {
  if (!sheet || !sheet['!ref']) return [];
  const r = rowNum - 1;
  const range = XLSX.utils.decode_range(sheet['!ref']);
  const endC = endColLetters ? colLettersToIndex(endColLetters) : range.e.c;

  const headers = [];
  const seen = new Map();

  for (let c = 0; c <= endC; c += 1) {
    const raw = readCellWithMerge(sheet, r, c);
    const colName = XLSX.utils.encode_col(c);
    let name = raw || `第${rowNum}行_${colName}`;

    const used = seen.get(name) || 0;
    seen.set(name, used + 1);
    if (used > 0) name = `${name}_${used + 1}`;

    headers.push(name);
  }
  return headers;
}

function findProjectSeqRowIndex(sheet, headerRowNum = 4, projectSeq = '') {
  if (!sheet || !sheet['!ref']) return -1;
  const seqSet = buildProjectSeqMatchSet(projectSeq);
  if (seqSet.size === 0) return -1;

  const headerR = headerRowNum - 1;
  const range = XLSX.utils.decode_range(sheet['!ref']);
  const endC = range.e.c;

  let seqCol = 0;
  for (let c = 0; c <= endC; c += 1) {
    const header = String(readCellWithMerge(sheet, headerR, c) || '').trim();
    if (/项目序号|序号|project\s*seq|projectseq/i.test(header)) {
      seqCol = c;
      break;
    }
  }

  for (let r = headerR + 1; r <= range.e.r; r += 1) {
    const v = readCellWithMerge(sheet, r, seqCol);
    if (cellMatchesProjectSeq(v, seqSet)) return r;
  }

  for (let r = headerR + 1; r <= range.e.r; r += 1) {
    for (let c = 0; c <= endC; c += 1) {
      const v = readCellWithMerge(sheet, r, c);
      if (cellMatchesProjectSeq(v, seqSet)) return r;
    }
  }

  return -1;
}

function getSheetRowValuesByColumns(sheet, rowIndex, headerRowNum = 4, endColLetters = null) {
  if (!sheet || !sheet['!ref'] || rowIndex < 0) return {};

  const headers = getHeadersFromExactRowToAB(sheet, headerRowNum, endColLetters);
  const values = {};
  headers.forEach((header, c) => {
    values[header] = String(readCellWithMerge(sheet, rowIndex, c) || '').trim();
  });
  return values;
}

function buildNormalizedValueMap(rawObj) {
  const out = {};
  Object.entries(rawObj || {}).forEach(([k, v]) => {
    const nk = normalizeMatchKey(k);
    if (nk && !Object.prototype.hasOwnProperty.call(out, nk)) {
      out[nk] = v;
    }
  });
  return out;
}

function getCheckValuesByProjectSeq(sheet, projectSeq, checkCols) {
  const empty = {};
  if (!sheet || !projectSeq || !Array.isArray(checkCols) || checkCols.length === 0) return empty;

  // 模式1：普通行表（项目在行）
  const rowIndex = findProjectSeqRowIndex(sheet, 4, projectSeq);
  if (rowIndex >= 0) {
    const fullRowValues = getSheetRowValuesByColumns(sheet, rowIndex, 4, null);
    return checkCols.reduce((acc, col) => {
      acc[col] = fullRowValues[col] == null ? '' : String(fullRowValues[col]);
      return acc;
    }, {});
  }

  // 模式2：转置表（项目在列）
  const rowModeRecords = parseWorksheetRows(sheet)
    .map((row, idx) => extractProjectFromObject(row, `未命名项目-row-${idx + 1}`))
    .filter(Boolean);
  const transposeRecords = parseTransposedProjects(sheet);
  const candidates = [...rowModeRecords, ...transposeRecords];

  const seqSet = buildProjectSeqMatchSet(projectSeq);
  const target = candidates.find(record => {
    const raw = record && record.rawData && typeof record.rawData === 'object' ? record.rawData : {};
    const maybeSeqs = [record.projectSeq, raw['项目序号'], raw['序号'], raw['projectSeq']];
    return maybeSeqs.some(v => cellMatchesProjectSeq(v, seqSet));
  });

  if (!target) return empty;

  const raw = target.rawData && typeof target.rawData === 'object' ? target.rawData : {};
  const normMap = buildNormalizedValueMap(raw);

  return checkCols.reduce((acc, col) => {
    if (Object.prototype.hasOwnProperty.call(raw, col)) {
      acc[col] = raw[col] == null ? '' : String(raw[col]);
      return acc;
    }
    const nk = normalizeMatchKey(col);
    acc[col] = nk && Object.prototype.hasOwnProperty.call(normMap, nk) ? String(normMap[nk] ?? '') : '';
    return acc;
  }, {});
}

function parseQualityCheckSheetRecords(sheet, sheetName) {
  if (!sheet || !sheet['!ref']) return [];

  const headerRowNum = 4;
  const headerR = headerRowNum - 1;
  const range = XLSX.utils.decode_range(sheet['!ref']);
  const headers = getHeadersFromExactRowToAB(sheet, headerRowNum, null);

  const seqIndex = headers.findIndex(h => /项目序号|序号|project\s*seq|projectseq/i.test(String(h || '')));
  const records = [];

  for (let r = headerR + 1; r <= range.e.r; r += 1) {
    const row = {
      source: 'quality-check-excel',
      sheetName,
      rowNumber: r + 1
    };

    let nonEmpty = 0;
    headers.forEach((header, c) => {
      const value = String(readCellWithMerge(sheet, r, c) || '').trim();
      row[header] = value;
      if (value) nonEmpty += 1;
    });

    if (nonEmpty < 2) continue;
    if (seqIndex >= 0) {
      const seqHeader = headers[seqIndex];
      row.projectSeq = String(row[seqHeader] || '').trim();
    } else {
      row.projectSeq = '';
    }

    records.push(row);
  }

  return records;
}

function shouldCountQualityReportRow(row) {
  const ignoreKeys = new Set([
    'source',
    'sheetName',
    'rowNumber',
    'projectSeq',
    '序号',
    '项目序号',
    '项目名称',
    '项目名称/合同名称',
    '项目\r\n经理',
    '项目经理'
  ]);

  return Object.entries(row || {}).some(([key, value]) => {
    const name = String(key || '').trim();
    if (!name) return false;
    if (ignoreKeys.has(name)) return false;
    if (/^第4行_/i.test(name)) return false;
    return String(value || '').trim() !== '';
  });
}

function calculateQualityProcessCompliance(row) {
  const ignoreKeys = new Set([
    'source',
    'sheetName',
    'rowNumber',
    'projectSeq',
    '序号',
    '项目序号',
    '项目名称',
    '项目名称/合同名称',
    '项目\r\n经理',
    '项目经理',
    'QA',
    '备注',
    '过程符合度'
  ]);

  const okTokens = new Set(['√', '✔', '✓', '✅']);
  const noTokens = new Set(['×', '✗', '✘', 'x', 'X']);
  const halfTokens = new Set(['乄', '△', '半对', '部分满足']);

  let okCount = 0;
  let noCount = 0;
  let halfCount = 0;

  Object.entries(row || {}).forEach(([key, value]) => {
    const name = String(key || '').trim();
    if (!name) return;
    if (ignoreKeys.has(name)) return;
    if (/^第4行_/i.test(name)) return;

    const text = String(value || '').trim();
    if (!text) return;

    if (okTokens.has(text)) {
      okCount += 1;
      return;
    }
    if (noTokens.has(text)) {
      noCount += 1;
      return;
    }
    if (halfTokens.has(text)) {
      halfCount += 1;
    }
  });

  const denominator = okCount + noCount + halfCount;
  if (denominator <= 0) return '';

  return `${((okCount / denominator) * 100).toFixed(2)}%`;
}

function loadQualityCheckRecordsFromWorkbook(filePath) {
  const workbook = XLSX.readFile(filePath, { cellDates: true });
  const records = [];

  workbook.SheetNames.forEach(sheetName => {
    if (classifyQualitySheet(sheetName) !== 'check') return;
    const sheet = workbook.Sheets[sheetName];
    records.push(...parseQualityCheckSheetRecords(sheet, sheetName));
  });

  return records;
}

function parseQualityMetricSheetRecords(sheet, sheetName) {
  if (!sheet || !sheet['!ref']) return [];

  const headerRowNum = 4;
  const headerR = headerRowNum - 1;
  const dataStartR = 6; // 第7行开始是数据，5/6行为说明与目标值
  const range = XLSX.utils.decode_range(sheet['!ref']);
  const headers = getHeadersFromExactRowToAB(sheet, headerRowNum, null);

  const seqIndex = headers.findIndex(h => /项目编号|项目序号|序号|project\s*seq|project\s*id/i.test(String(h || '')));
  const nameIndex = headers.findIndex(h => /项目名称|项目名|质量指标名称/i.test(String(h || '')));
  const records = [];

  for (let r = Math.max(dataStartR, headerR + 1); r <= range.e.r; r += 1) {
    const row = {
      source: 'quality-metric-excel',
      sheetName,
      rowNumber: r + 1
    };

    let nonEmpty = 0;
    headers.forEach((header, c) => {
      const value = String(readCellWithMerge(sheet, r, c) || '').trim();
      row[header] = value;
      if (value) nonEmpty += 1;
    });

    if (nonEmpty < 2) continue;

    const seqHeader = seqIndex >= 0 ? headers[seqIndex] : '';
    const nameHeader = nameIndex >= 0 ? headers[nameIndex] : '';
    const projectSeq = seqHeader ? String(row[seqHeader] || '').trim() : '';
    const projectName = nameHeader ? String(row[nameHeader] || '').trim() : '';

    // 度量报告里仅保留项目数据行，跳过无项目标识的说明/汇总行
    if (!projectSeq && !projectName) continue;

    row.projectSeq = projectSeq;
    row.projectName = projectName;
    records.push(row);
  }

  return records;
}

function shouldCountQualityMetricRow(row) {
  const ignoreKeys = new Set([
    'source',
    'sheetName',
    'rowNumber',
    'projectSeq',
    'projectName',
    '项目编号',
    '项目序号',
    '序号',
    '项目名称',
    '质量指标名称',
    '项目经理',
    '负责QA'
  ]);

  return Object.entries(row || {}).some(([key, value]) => {
    const name = String(key || '').trim();
    if (!name) return false;
    if (ignoreKeys.has(name)) return false;
    if (/^第4行_/i.test(name)) return false;
    return String(value || '').trim() !== '';
  });
}

function formatMetricNumericValue(value) {
  const text = String(value == null ? '' : value).trim();
  if (!text) return text;

  if (/^[+-]?\d+(?:\.\d+)?$/.test(text)) {
    const num = Number(text);
    return Number.isFinite(num) ? num.toFixed(2) : text;
  }

  const percentMatch = text.match(/^([+-]?\d+(?:\.\d+)?)%$/);
  if (percentMatch) {
    const num = Number(percentMatch[1]);
    return Number.isFinite(num) ? `${num.toFixed(2)}%` : text;
  }

  return text;
}

function formatMetricRowValues(row) {
  const out = {};
  Object.entries(row || {}).forEach(([key, value]) => {
    out[key] = formatMetricNumericValue(value);
  });
  return out;
}

function loadQualityMetricRecordsFromWorkbook(filePath) {
  const workbook = XLSX.readFile(filePath, { cellDates: true });
  const records = [];

  workbook.SheetNames.forEach(sheetName => {
    if (classifyQualitySheet(sheetName) !== 'metric') return;
    const sheet = workbook.Sheets[sheetName];
    records.push(...parseQualityMetricSheetRecords(sheet, sheetName));
  });

  return records;
}

async function rebuildQualityMetricsFromExcel() {
  const workbookPath = resolveQualityMetricWorkbookPath();
  if (!fs.existsSync(workbookPath)) {
    return { importedCount: 0, workbookPath, removedCount: 0 };
  }

  const sourceRows = loadQualityMetricRecordsFromWorkbook(workbookPath);
  const removedCount = await metricDbRemove({});

  // 通过项目序号回查主项目库，补齐度量表中的项目名称
  const projectNameBySeq = new Map();
  const allProjects = await dbFind({}, { id: 1 });
  allProjects.forEach(project => {
    const raw = project && project.rawData && typeof project.rawData === 'object' ? project.rawData : {};
    const name = String(
      project?.name
      || raw['项目名称']
      || raw['项目名']
      || raw['项目名称/合同名称']
      || ''
    ).trim();
    if (!name) return;

    const seqCandidates = [
      project?.projectSeq,
      raw['项目序号'],
      raw['序号']
    ];

    seqCandidates.forEach(seq => {
      const key = normalizeMatchKey(seq);
      if (key && !projectNameBySeq.has(key)) {
        projectNameBySeq.set(key, name);
      }
    });
  });

  let nextId = 1;
  for (const row of sourceRows) {
    const roundedRow = formatMetricRowValues(row);
    const countFlag = shouldCountQualityMetricRow(row) ? 'Y' : 'N';
    const seqKey = normalizeMatchKey(row.projectSeq || row['项目编号'] || row['项目序号'] || row['序号']);
    const resolvedProjectName = String(
      row.projectName
      || row['项目名称']
      || (seqKey ? projectNameBySeq.get(seqKey) : '')
      || ''
    ).trim();

    const doc = sanitizeObjectKeysDeep(normalizeQualityIdentityFields({
      id: nextId,
      importedAt: new Date().toISOString(),
      sourceFile: path.basename(workbookPath),
      是否统计: countFlag,
      ...roundedRow,
      项目名称: resolvedProjectName
    }));
    await metricDbInsert(doc);
    nextId += 1;
  }

  return {
    importedCount: sourceRows.length,
    removedCount,
    workbookPath,
    sourceFile: path.basename(workbookPath)
  };
}

async function rebuildQualityReportsFromExcel() {
  const workbookPath = resolveQualityWorkbookPath();
  if (!fs.existsSync(workbookPath)) {
    return { importedCount: 0, workbookPath, removedCount: 0 };
  }

  const sourceRows = loadQualityCheckRecordsFromWorkbook(workbookPath);
  const removedCount = await qualityDbRemove({});

  let nextId = 1;
  for (const row of sourceRows) {
    const countFlag = shouldCountQualityReportRow(row) ? 'Y' : 'N';
    const processCompliance = calculateQualityProcessCompliance(row);
    const doc = sanitizeObjectKeysDeep(normalizeQualityIdentityFields({
      id: nextId,
      importedAt: new Date().toISOString(),
      sourceFile: path.basename(workbookPath),
      是否统计: countFlag,
      ...row,
      过程符合度: processCompliance
    }));
    await qualityDbInsert(doc);
    nextId += 1;
  }

  return {
    importedCount: sourceRows.length,
    removedCount,
    workbookPath,
    sourceFile: path.basename(workbookPath)
  };
}

function normalizeQualityLabelTextForBackfill(text) {
  return String(text || '')
    .replace(/\s+/g, '')
    .replace(/[\[\]【】《》()（）\-_/、，,.。:：]/g, '')
    .toLowerCase();
}

const QUALITY_METRIC_CANONICAL_LABELS = [
  '工作量偏差率',
  '过程符合度',
  '需求评审缺陷密度',
  '设计评审缺陷密度',
  '用例评审缺陷密度',
  '概要设计密度',
  '单位功能点概要设计速度',
  '概要设计缺陷密度',
  '概要设计评审速度',
  '安全可信代码扫描',
  'SonarQube源代码漏洞',
  '源鉴SCA扫描',
  '后端核心代码评审',
  'Web前端代码评审',
  '后端代码注释率',
  'Web前端代码注释率',
  '缺陷迁移率',
  '设计文件评审率',
  'bug解决率',
  '测试用例密度',
  '测试缺陷密度',
  '测试用例执行率',
  '现场缺陷逃逸率'
];

function buildImportedMetricValueMapForBackfill(metricRow) {
  const valueMap = new Map();
  const importedMap = new Map();

  Object.entries(metricRow || {}).forEach(([key, value]) => {
    const normalizedKey = normalizeQualityLabelTextForBackfill(key);
    if (!normalizedKey) return;
    importedMap.set(normalizedKey, String(value == null ? '' : value).trim());
  });

  const aliasGroups = [
    ['安全可信代码扫描', '奇安信平台安全漏洞', '奇安信安全漏洞检查'],
    ['SonarQube源代码漏洞', 'SonarQube源代码检查'],
    ['缺陷迁移率', '缺陷重开率']
  ];

  aliasGroups.forEach(group => {
    const normalizedGroup = group.map(item => normalizeQualityLabelTextForBackfill(item));
    const hit = normalizedGroup.find(item => importedMap.has(item) && String(importedMap.get(item) || '').trim() !== '');
    if (!hit) return;
    normalizedGroup.forEach(key => {
      valueMap.set(key, importedMap.get(hit));
    });
  });

  importedMap.forEach((value, key) => {
    if (!valueMap.has(key)) {
      valueMap.set(key, value);
    }
  });

  return valueMap;
}

function countFilledMetricValues(valueMap) {
  return QUALITY_METRIC_CANONICAL_LABELS
    .map(label => normalizeQualityLabelTextForBackfill(label))
    .filter(normalized => String(valueMap.get(normalized) || '').trim() !== '')
    .length;
}

function buildMetricReportRowsForProject(metricRow, existingRows = []) {
  const valueMap = buildImportedMetricValueMapForBackfill(metricRow);
  return QUALITY_METRIC_CANONICAL_LABELS.map((label, index) => {
    const normalized = normalizeQualityLabelTextForBackfill(label);
    const existing = Array.isArray(existingRows)
      ? existingRows.find(item => normalizeQualityLabelTextForBackfill(item && item.label) === normalized)
      : null;

    return {
      index,
      label,
      value: String(valueMap.get(normalized) || (existing && existing.value) || '').trim(),
      remark: String((existing && existing.remark) || '').trim()
    };
  });
}

async function backfillQualityMetricsToProjects() {
  await rebuildQualityMetricsFromExcel();

  const projects = await dbFind({}, { id: 1 });
  const metricRows = await metricDbFind({}, { id: 1 });
  const metricBySeq = new Map();

  metricRows.forEach(row => {
    const seq = String(row.projectSeq || row['项目序号'] || row['序号'] || '').trim();
    const key = normalizeMatchKey(seq);
    const nextCount = countFilledMetricValues(buildImportedMetricValueMapForBackfill(row));

    if (key && key !== normalizeMatchKey('序号')) {
      const current = metricBySeq.get(key);
      const currentCount = current ? countFilledMetricValues(buildImportedMetricValueMapForBackfill(current)) : -1;
      if (!current || nextCount > currentCount) {
        metricBySeq.set(key, row);
      }
    }
  });

  let updatedCount = 0;
  for (const project of projects) {
    const seqKey = normalizeMatchKey(project.projectSeq || project?.rawData?.['项目序号'] || project?.rawData?.['序号'] || '');
    const metricRow = (seqKey && metricBySeq.has(seqKey)) ? metricBySeq.get(seqKey) : null;

    if (!metricRow) continue;

    const existingQualityData = project && typeof project.qualityData === 'object' ? project.qualityData : {};
    const existingProjectQuality = project && typeof project.projectQuality === 'object' ? project.projectQuality : {};
    const existingMetricRows = Array.isArray(existingQualityData.metricReportRows)
      ? existingQualityData.metricReportRows
      : (Array.isArray(existingProjectQuality.metricReportRows) ? existingProjectQuality.metricReportRows : []);
    const qualityCheckRows = Array.isArray(existingQualityData.qualityCheckRows)
      ? existingQualityData.qualityCheckRows
      : (Array.isArray(existingProjectQuality.qualityCheckRows) ? existingProjectQuality.qualityCheckRows : []);

    const metricReportRows = buildMetricReportRowsForProject(metricRow, existingMetricRows);
    const nextQualityData = {
      ...existingQualityData,
      metricReportRows,
      qualityCheckRows
    };

    const updated = sanitizeProjectDocumentForStorage({
      ...project,
      qualityData: nextQualityData,
      projectQuality: nextQualityData
    });

    await dbUpdate({ id: project.id }, updated);
    const reloaded = await dbFindOne({ id: project.id });
    await syncProjectToDomainTables(reloaded);
    updatedCount += 1;
  }

  return {
    projectCount: projects.length,
    matchedMetricCount: metricBySeq.size,
    updatedCount
  };
}

const QUALITY_CHECK_CANONICAL_LABELS = [
  '项目交底技术部件、售前预算',
  '项目启动/开工会及PPT材料',
  '采购BOM（评审部件、测试）',
  '[对外]支出审核及定制攻关会签表',
  '[对内]工时预算',
  '软件进度计划及评审',
  '软件进度更新、评审',
  '软件需求规格说明书及评审',
  '需求变更记录、jira',
  '总体设计说明书及评审',
  '概要设计说明书及评审',
  '数据库设计说明书及评审',
  '接口设计说明书及评审',
  '项目功能点估算',
  '代码评审',
  '奇安信安全测检盒',
  'SonarQube源代码检查',
  '源鉴SCA扫描检查',
  '部署指南',
  '测试方案及评审',
  '每个版本的测试报告',
  'JIRA-系统集成清单（包含版本号）',
  '测试总结报告及导入',
  '国际化词条校验及导入',
  '需求验证、输出检查单及问题记录',
  '项目公演',
  '部署手册及评审',
  '用户手册及评审',
  '维护手册及评审',
  '培训PPT及评审',
  '模拟生产环境搭建及验证',
  '电气设计(原理/3D图及BOM)',
  '机械设计(原理/3D图及BOM)',
  '手册(安装/维护指导书/操作/维护)',
  '厂检站（方案/报告）',
  '安调周/月报',
  '安调信息收集',
  '（客户验收报告）',
  '申请及审批单',
  '过程符合度',
  '备注'
];

function buildImportedQualityValueMapForBackfill(reportRow) {
  if (!reportRow || typeof reportRow !== 'object') return new Map();

  const aliasGroups = [
    ['项目交底技术部件售前预算', '项目交底技术附件售前预算', '项目交底技术附件售前预算', '项目交底技术部件售前预算'],
    ['项目启动开工会及ppt材料', '项目启动开工会及ppt材料'],
    ['采购bom评审部件测试', '采购bom评审加研发测试'],
    ['对外支出审核及定制攻关会签表', '对外支出预算表定制立项会签表'],
    ['对内工时预算', '对内工时预算'],
    ['软件进度计划及评审', '软件进度计划及评审'],
    ['软件进度更新评审', '进度计划及更新评审'],
    ['软件需求规格说明书及评审', '软件需求规格原型及评审'],
    ['需求变更记录jira', '需求变更记录jira'],
    ['总体设计说明书及评审', '总体设计说明书及评审'],
    ['概要设计说明书及评审', '概要设计说明书及评审'],
    ['数据库设计说明书及评审', '数据库设计说明书及评审'],
    ['接口设计说明书及评审', '接口设计说明书及评审'],
    ['项目功能点估算', '项目功能点估算'],
    ['代码评审', '代码评审'],
    ['奇安信安全测检盒', '奇安信安全漏洞检查'],
    ['sonarqube源代码检查', 'sonarqube源代码检查'],
    ['源鉴sca扫描检查', '源鉴sca扫描检查'],
    ['部署指南', '部署指南'],
    ['测试方案及评审', '测试方案及评审'],
    ['每个版本的测试报告', '每个版本的测试报告'],
    ['jira系统集成清单包含版本号', 'jira系统集成申请包含版本号'],
    ['测试总结报告及导入', '测试总结报告'],
    ['国际化词条校验及导入', '国际化词条校验及导入'],
    ['需求验证输出检查单及问题记录', '需求验证输出检查单及问题记录'],
    ['项目公演', '项目公演'],
    ['部署手册及评审', '部署手册及评审'],
    ['用户手册及评审', '用户手册及评审'],
    ['维护手册及评审', '维护手册及评审'],
    ['培训ppt及评审', '培训ppt及评审'],
    ['模拟生产环境搭建及验证', '模拟生产环境搭建及版本验证'],
    ['电气设计原理3d图及bom', '电气设计图纸及bom'],
    ['机械设计原理3d图及bom', '机械设计图纸3d图及bom'],
    ['手册安装维护指导书操作维护', '手册安调作业指导书操作维护'],
    ['厂检站方案报告', '出厂检验方案报告'],
    ['安调周月报', '安调周月报'],
    ['安调信息收集', '安调信息收集'],
    ['客户验收报告', '客户验收报告'],
    ['申请及审批单', '申请及审批单'],
    ['过程符合度', '过程符合度'],
    ['备注', '备注']
  ];

  const importedMap = new Map();
  Object.entries(reportRow).forEach(([key, value]) => {
    const normalizedKey = normalizeQualityLabelTextForBackfill(key);
    if (!normalizedKey) return;
    importedMap.set(normalizedKey, String(value == null ? '' : value).trim());
  });

  const aliasMap = new Map();
  aliasGroups.forEach(group => {
    const normalizedGroup = group.map(item => normalizeQualityLabelTextForBackfill(item));
    normalizedGroup.forEach(item => aliasMap.set(item, normalizedGroup));
  });

  const valueMap = new Map();
  aliasMap.forEach((group, key) => {
    const hit = group.find(item => importedMap.has(item) && String(importedMap.get(item) || '').trim() !== '');
    if (hit) {
      valueMap.set(key, importedMap.get(hit));
    }
  });

  importedMap.forEach((value, key) => {
    if (!valueMap.has(key)) valueMap.set(key, value);
  });

  return valueMap;
}

function countFilledQualityValues(valueMap) {
  return QUALITY_CHECK_CANONICAL_LABELS
    .filter(label => {
      const normalized = normalizeQualityLabelTextForBackfill(label);
      return normalized !== normalizeQualityLabelTextForBackfill('过程符合度')
        && normalized !== normalizeQualityLabelTextForBackfill('备注');
    })
    .filter(label => {
      const normalized = normalizeQualityLabelTextForBackfill(label);
      return String(valueMap.get(normalized) || '').trim() !== '';
    }).length;
}

function buildQualityCheckRowsForProject(reportRow, existingRows = []) {
  const valueMap = buildImportedQualityValueMapForBackfill(reportRow);
  const existingByLabel = new Map(
    (Array.isArray(existingRows) ? existingRows : [])
      .filter(item => item && typeof item === 'object')
      .map(item => [String(item.label || '').trim(), item])
  );

  return QUALITY_CHECK_CANONICAL_LABELS.map((label, index) => {
    const normalized = normalizeQualityLabelTextForBackfill(label);
    const existing = existingByLabel.get(label) || {};
    return {
      index,
      label,
      value: String(valueMap.get(normalized) || existing.value || '').trim(),
      remark: String(existing.remark || '').trim()
    };
  });
}

async function backfillQualityReportsToProjects() {
  const projects = await dbFind({}, { id: 1 });
  const reportRows = await qualityDbFind({}, { id: 1 });
  const reportBySeq = new Map();
  const reportByName = new Map();
  const explicitProjectSeqMapping = new Map([
    ['41', '2022--10'],
    ['42', '2022--19'],
    ['43', '2022--01'],
    ['44', '2021--15'],
    ['1', '2020--16'],
    ['3', '2020--16']
  ]);

  reportRows.forEach(row => {
    const seq = String(row.projectSeq || row['项目序号'] || row['序号'] || '').trim();
    const key = normalizeMatchKey(seq);
    const name = String(row.projectName || row['项目名称'] || row['项目名称/合同名称'] || '').trim();
    const nameKey = normalizeMatchKey(name);
    const nextCount = countFilledQualityValues(buildImportedQualityValueMapForBackfill(row));

    if (key && key !== normalizeMatchKey('序号')) {
      const current = reportBySeq.get(key);
      const currentCount = current ? countFilledQualityValues(buildImportedQualityValueMapForBackfill(current)) : -1;
      if (!current || nextCount > currentCount) {
        reportBySeq.set(key, row);
      }
    }

    if (nameKey && nameKey !== normalizeMatchKey('项目名称')) {
      const currentByName = reportByName.get(nameKey);
      const currentByNameCount = currentByName ? countFilledQualityValues(buildImportedQualityValueMapForBackfill(currentByName)) : -1;
      if (!currentByName || nextCount > currentByNameCount) {
        reportByName.set(nameKey, row);
      }
    }
  });

  let updatedCount = 0;
  for (const project of projects) {
    const seqKey = normalizeMatchKey(project.projectSeq || project?.rawData?.['项目序号'] || project?.rawData?.['序号'] || '');
    const nameKey = normalizeMatchKey(project.name || project?.rawData?.['项目名称'] || project?.rawData?.['项目名称/合同名称'] || '');
    const reportRow = (seqKey && reportBySeq.has(seqKey))
      ? reportBySeq.get(seqKey)
      : ((nameKey && reportByName.has(nameKey)) ? reportByName.get(nameKey) : null);

    let matchedReportRow = reportRow;
    if (!matchedReportRow && seqKey) {
      for (const [shortSeq, mappedProjectSeq] of explicitProjectSeqMapping.entries()) {
        if (normalizeMatchKey(mappedProjectSeq) !== seqKey) continue;
        const explicitRow = reportRows.find(row => normalizeMatchKey(String(row.projectSeq || row['项目序号'] || row['序号'] || '').trim()) === normalizeMatchKey(shortSeq));
        if (explicitRow) {
          matchedReportRow = explicitRow;
          break;
        }
      }
    }

    if (!matchedReportRow) continue;

    const existingQualityData = project && typeof project.qualityData === 'object' ? project.qualityData : {};
    const existingProjectQuality = project && typeof project.projectQuality === 'object' ? project.projectQuality : {};
    const existingRows = Array.isArray(existingQualityData.qualityCheckRows)
      ? existingQualityData.qualityCheckRows
      : (Array.isArray(existingProjectQuality.qualityCheckRows) ? existingProjectQuality.qualityCheckRows : []);

    const qualityCheckRows = buildQualityCheckRowsForProject(matchedReportRow, existingRows);
    const metricReportRows = Array.isArray(existingQualityData.metricReportRows)
      ? existingQualityData.metricReportRows
      : (Array.isArray(existingProjectQuality.metricReportRows) ? existingProjectQuality.metricReportRows : []);

    const nextQualityData = {
      ...existingQualityData,
      metricReportRows,
      qualityCheckRows
    };

    const updated = sanitizeProjectDocumentForStorage({
      ...project,
      qualityData: nextQualityData,
      projectQuality: nextQualityData
    });

    await dbUpdate({ id: project.id }, updated);
    updatedCount += 1;
  }

  return {
    projectCount: projects.length,
    matchedReportCount: reportBySeq.size,
    updatedCount
  };
}

function hasNonEmptyValues(mapObj) {
  return Object.values(mapObj || {}).some(v => String(v || '').trim() !== '');
}

async function findProjectForQuality(projectId, projectSeq, sourceProjectSeq) {
  const idNum = Number(projectId);
  if (!Number.isNaN(idNum) && idNum > 0) {
    const byId = await dbFindOne({ id: idNum });
    if (byId) return byId;
  }

  if (projectSeq) {
    const bySeq = await dbFindOne({ projectSeq: String(projectSeq).trim() });
    if (bySeq) return bySeq;
  }

  const targetSet = new Set([
    normalizeMatchKey(projectSeq),
    normalizeMatchKey(sourceProjectSeq)
  ].filter(Boolean));

  if (!targetSet.size) return null;

  const all = await dbFind({}, { id: 1 });
  return all.find(p => {
    const raw = p && p.rawData && typeof p.rawData === 'object' ? p.rawData : {};
    const keys = [
      p.projectSeq,
      raw['项目序号'],
      raw['projectSeq'],
      raw['序号']
    ].map(normalizeMatchKey).filter(Boolean);
    return keys.some(k => targetSet.has(k));
  }) || null;
}

function buildQualityPayloadFromProject(project) {
  const raw = project && project.rawData && typeof project.rawData === 'object' ? project.rawData : {};

  let reportCols = Array.isArray(project?.metricReportColumns) ? [...project.metricReportColumns] : [];
  let checkCols = Array.isArray(project?.qualityCheckColumns) ? [...project.qualityCheckColumns] : [];

  if (!reportCols.length) {
    reportCols = Object.keys(raw).filter(k => /度量|质量报告|缺陷|评审|测试|漏洞|代码|过程符合度|逃逸率|偏差率/i.test(String(k)));
  }
  if (!checkCols.length) {
    checkCols = Object.keys(raw).filter(k => /检查|检查报告|评审|测试|需求|设计|部署|验收|手册|JIRA|BOM|预算|培训/i.test(String(k)));
  }

  reportCols = reportCols
    .map(col => String(col).trim() === '第4行_E' ? '质量汇报汇总' : col)
    .filter(col => {
      const name = String(col).trim();
      return name && name !== '第4行_A' && name !== '质量指标名称';
    });

  checkCols = checkCols.filter(c => String(c || '').trim() !== '');

  const reportColumnMeta = (project && project.qualityReportColumnMeta && typeof project.qualityReportColumnMeta === 'object')
    ? project.qualityReportColumnMeta
    : {};

  const checkValuesByColumn = checkCols.reduce((acc, col) => {
    const v = raw[col];
    acc[col] = v == null ? '' : String(v);
    return acc;
  }, {});

  return {
    qualityReport: {
      tab: '度量报告',
      columns: reportCols,
      columnMeta: reportColumnMeta
    },
    qualityInspectionReport: {
      tab: '质量检查报告',
      columns: checkCols,
      valuesByColumn: checkValuesByColumn
    }
  };
}

// 质量报告附加信息：读取“说明行”和“目标值行”
function getReportColumnMetaFromRows(sheet, {
  headerRowNum = 4,
  descRowNum = 5,
  targetRowNum = 6,
  startColLetters = 'A',
  endColLetters = 'AB'
} = {}) {
  if (!sheet || !sheet['!ref']) return {};

  const headerR = headerRowNum - 1;
  const descR = descRowNum - 1;
  const targetR = targetRowNum - 1;
  const startC = colLettersToIndex(startColLetters);
  const endC = colLettersToIndex(endColLetters);

  const meta = {};
  const seen = new Map();

  for (let c = startC; c <= endC; c += 1) {
    const rawHeader = String(readCellWithMerge(sheet, headerR, c) || '').trim();
    const colName = XLSX.utils.encode_col(c);
    let field = rawHeader || `第${headerRowNum}行_${colName}`;

    const used = seen.get(field) || 0;
    seen.set(field, used + 1);
    if (used > 0) field = `${field}_${used + 1}`;

    if (field === '第4行_E') field = '质量汇报汇总';
    if (field === '第4行_A' || field === '质量指标名称') continue;

    meta[field] = {
      description: String(readCellWithMerge(sheet, descR, c) || '').trim(),
      targetValue: String(readCellWithMerge(sheet, targetR, c) || '').trim()
    };
  }

  return meta;
}

function colLettersToIndex(colLetters) {
  let n = 0;
  const s = String(colLetters || '').toUpperCase();
  for (let i = 0; i < s.length; i += 1) n = n * 26 + (s.charCodeAt(i) - 64);
  return Math.max(0, n - 1); // A->0
}

function readCellWithMerge(sheet, r, c) {
  const addr = XLSX.utils.encode_cell({ r, c });
  const cell = sheet[addr];
  if (cell && cell.v != null && String(cell.v).trim() !== '') return String(cell.v).trim();

  const merges = sheet['!merges'] || [];
  for (const m of merges) {
    if (r >= m.s.r && r <= m.e.r && c >= m.s.c && c <= m.e.c) {
      const tl = sheet[XLSX.utils.encode_cell({ r: m.s.r, c: m.s.c })];
      if (tl && tl.v != null) return String(tl.v).trim();
    }
  }
  return '';
}

function getHeadersFromRow4WithRow5NoteToAB(sheet, endColLetters = 'AB') {
  if (!sheet || !sheet['!ref']) return [];

  const row4 = 3;
  const row5 = 4;
  const endC = colLettersToIndex(endColLetters);

  const headers = [];
  const seen = new Map();

  for (let c = 0; c <= endC; c += 1) {
    const main = String(readCellWithMerge(sheet, row4, c) || '').trim();
    const note = String(readCellWithMerge(sheet, row5, c) || '').trim();

    if (!main) continue;

    let name = note ? `${main}（${note}）` : main;

    const used = seen.get(name) || 0;
    seen.set(name, used + 1);
    if (used > 0) name = `${name}_${used + 1}`;

    headers.push(name);
  }

  return headers;
}

function parseExcelSheetToTable(worksheet) {
  const aoa = XLSX.utils.sheet_to_json(worksheet, { header: 1, defval: '', raw: false }) || [];
  const rows = aoa
    .map(row => (Array.isArray(row) ? row.map(cell => normalizeMojibakeText(String(cell ?? '')).trim()) : []))
    .filter(row => row.some(cell => cell !== ''));

  if (!rows.length) {
    return { headers: [], rows: [] };
  }

  const headers = rows[0].map((h, idx) => h || `列${idx + 1}`);
  const dataRows = rows.slice(1).map(row => {
    const padded = headers.map((_, idx) => (row[idx] == null ? '' : String(row[idx])));
    return padded;
  });

  return { headers, rows: dataRows };
}

function parseExternalNumericTable(worksheet) {
  const aoa = XLSX.utils.sheet_to_json(worksheet, { header: 1, defval: '', raw: false }) || [];
  const rows = aoa
    .map(row => (Array.isArray(row) ? row.map(cell => normalizeMojibakeText(String(cell ?? '')).trim()) : []))
    .filter(row => row.some(cell => cell !== ''));

  if (!rows.length) {
    return { headers: ['项目', '数值1'], rows: [] };
  }

  const parsedRows = [];
  let maxValueCount = 1;

  rows.forEach(row => {
    const nonEmpty = row.filter(Boolean);
    if (!nonEmpty.length) return;

    const item = nonEmpty.find(c => !/\d/.test(c)) || nonEmpty[0];
    if (!item) return;

    const values = [];
    row.forEach(cell => {
      const t = String(cell || '').trim();
      if (!t) return;
      if (/\d/.test(t)) values.push(t);
    });

    if (!values.length) return;
    const sliced = values.slice(0, 4);
    maxValueCount = Math.max(maxValueCount, sliced.length);
    parsedRows.push([item, ...sliced]);
  });

  const limitedRows = parsedRows.slice(0, 40);
  const headers = ['项目'];
  for (let i = 1; i <= maxValueCount; i += 1) {
    headers.push(`数值${i}`);
  }

  const normalizedRows = limitedRows.map(r => headers.map((_, idx) => r[idx] || ''));
  return { headers, rows: normalizedRows };
}

function parseMoneyValue(text) {
  const t = String(text || '').trim();
  if (!t) return null;
  const cleaned = t.replace(/,/g, '');

  const usdMatch = cleaned.match(/(US\$|USD|\$|美元|美金)\s*([+-]?\d+(?:\.\d+)?)/i)
    || cleaned.match(/([+-]?\d+(?:\.\d+)?)\s*(US\$|USD|\$|美元|美金)/i);
  if (usdMatch) {
    const amount = usdMatch[2] || usdMatch[1];
    return { currency: 'USD', amount };
  }

  const cnyMatch = cleaned.match(/(¥|￥|RMB|CNY|人民币)\s*([+-]?\d+(?:\.\d+)?)/i)
    || cleaned.match(/([+-]?\d+(?:\.\d+)?)\s*(¥|￥|RMB|CNY|人民币)/i);
  if (cnyMatch) {
    const amount = cnyMatch[2] || cnyMatch[1];
    return { currency: 'CNY', amount };
  }

  // 只有数字时按人民币兜底（Excel此区域通常为人民币）
  const numOnly = cleaned.match(/^[+-]?\d+(?:\.\d+)?$/);
  if (numOnly) return { currency: 'CNY', amount: numOnly[0] };

  return null;
}

function parseInternalSettlementFromRows(rows) {
  const result = {
    before: { CNY: '', USD: '' },
    after: { CNY: '', USD: '' }
  };

  if (!Array.isArray(rows) || rows.length === 0) return result;

  const scanTagRange = (startR, startC, endC, tag) => {
    if (endC < startC) return;

    for (let r = startR; r <= Math.min(rows.length - 1, startR + 2); r += 1) {
      const row = Array.isArray(rows[r]) ? rows[r] : [];
      const rightBound = Math.min(endC, row.length - 1);
      for (let c = startC; c <= rightBound; c += 1) {
        const mv = parseMoneyValue(row[c]);
        if (!mv) continue;
        if (!result[tag][mv.currency]) {
          result[tag][mv.currency] = mv.amount;
        }
      }
    }
  };

  rows.forEach((row, rIdx) => {
    const cols = Array.isArray(row) ? row : [];
    if (!cols.length) return;

    const markers = [];
    cols.forEach((cell, cIdx) => {
      const text = String(cell || '').trim();
      if (!text) return;

      if (/内部结算成本（?折扣前）?/i.test(text)) {
        markers.push({ col: cIdx, tag: 'before' });
      }
      if (/内部结算成本（?折扣后）?/i.test(text)) {
        markers.push({ col: cIdx, tag: 'after' });
      }
    });

    if (!markers.length) return;
    markers.sort((a, b) => a.col - b.col);

    markers.forEach((marker, idx) => {
      const next = markers[idx + 1];
      const startC = marker.col + 1;
      const endC = next ? next.col - 1 : Math.min(cols.length - 1, marker.col + 6);
      scanTagRange(rIdx, startC, endC, marker.tag);
    });
  });

  return result;
}

function buildInternalSettlementSummary(internalSettlement) {
  const beforeCny = internalSettlement?.before?.CNY || '';
  const beforeUsd = internalSettlement?.before?.USD || '';
  const afterCny = internalSettlement?.after?.CNY || '';
  const afterUsd = internalSettlement?.after?.USD || '';

  return [
    '内部结算成本（Excel解析）',
    `折扣前：人民币 ${beforeCny || '-'}；美元 ${beforeUsd || '-'}`,
    `折扣后：人民币 ${afterCny || '-'}；美元 ${afterUsd || '-'}`
  ].join('\n');
}

function mergePreSalesCostText(existing, internalSummary) {
  const oldText = String(existing || '').trim();
  const summary = String(internalSummary || '').trim();
  if (!summary) return oldText;
  if (!oldText) return summary;

  // 避免重复叠加同一段上传解析结果
  const replaced = oldText.replace(/\n?内部结算成本（Excel解析）[\s\S]*$/m, '').trim();
  if (!replaced) return summary;
  return `${replaced}\n\n${summary}`;
}

function stripInternalSettlementSummary(text) {
  const normalizedText = String(text || '')
    .split(/\r?\n/)
    .map(line => normalizeMojibakeText(line))
    .join('\n');

  let cleaned = normalizedText
    .replace(/\n?内部结算成本（Excel解析）[\s\S]*$/m, '')
    .replace(/\n?折扣前：人民币\s*[^\n]*\n折扣后：人民币\s*[^\n]*$/m, '')
    // 历史乱码（字符被替换为 ?）的摘要块
    .replace(/\n?\?{4,}\(Excel\?{2,}\)[\s\S]*$/m, '')
    .replace(/\n?\?{2,}[:：]\?{2,}\s*[\d.,-]+;\?{2,}\s*[\d.,-]*\n\?{2,}[:：]\?{2,}\s*[\d.,-]+;\?{2,}\s*[\d.,-]*$/m, '')
    .trim();

  // 兼容历史乱码：移除尾部“内部结算摘要”样式的块
  const lines = cleaned.split(/\r?\n/);
  const tokenRe = /(内部结算|Excel解析|折扣前|折扣后|人民币|美元|CNY|USD|鍐呴儴|缁撶畻|鎶樻墸|浜烘皯甯|缇庡厓)/i;

  let end = lines.length - 1;
  while (end >= 0 && !String(lines[end] || '').trim()) end -= 1;

  let start = end;
  while (start >= 0) {
    const t = String(lines[start] || '').trim();
    if (!t) {
      start -= 1;
      continue;
    }
    if (!tokenRe.test(t)) break;
    start -= 1;
  }

  const block = lines.slice(start + 1, end + 1).filter(Boolean);
  if (block.length >= 2) {
    const hasBefore = block.some(l => /(折扣前|before|鍓)/i.test(l));
    const hasAfter = block.some(l => /(折扣后|after|鍚)/i.test(l));
    const hasCurrency = block.some(l => /(人民币|美元|CNY|USD|浜烘皯甯|缇庡厓)/i.test(l));
    if ((hasBefore && hasAfter) || (hasBefore && hasCurrency) || (hasAfter && hasCurrency)) {
      cleaned = lines.slice(0, start + 1).join('\n').trim();
    }
  }

  return cleaned;
}

function cleanupIncorrectInternalBaseline(existingText, internalSettlement) {
  const text = String(existingText || '').trim();
  if (!text) return '';

  const beforeCny = internalSettlement?.before?.CNY || '-';
  const beforeUsd = internalSettlement?.before?.USD || '-';
  const afterCny = internalSettlement?.after?.CNY || '-';
  const afterUsd = internalSettlement?.after?.USD || '-';

  const oldWrongSummary = [
    `折扣前：人民币 ${beforeCny}；美元 ${beforeUsd}`,
    `折扣后：人民币 ${afterCny}；美元 ${afterUsd}`
  ].join('\n').trim();
  const newSummary = buildInternalSettlementSummary(internalSettlement).trim();

  if (text === oldWrongSummary || text === newSummary) {
    return '';
  }

  return text;
}

function parseLooseDate(value) {
  const text = String(value || '').trim();
  if (!text) return null;

  if (/^\d{4}-\d{2}-\d{2}$/.test(text)) {
    const date = new Date(`${text}T00:00:00Z`);
    return Number.isNaN(date.getTime()) ? null : date;
  }

  const cn = text.match(/^(\d{4})年(\d{1,2})月(\d{1,2})日?$/);
  if (cn) {
    const y = Number(cn[1]);
    const m = Number(cn[2]);
    const d = Number(cn[3]);
    const date = new Date(Date.UTC(y, m - 1, d));
    return Number.isNaN(date.getTime()) ? null : date;
  }

  const slash = text.match(/^(\d{1,4})[\/-](\d{1,2})[\/-](\d{1,4})$/);
  if (slash) {
    const a = Number(slash[1]);
    const b = Number(slash[2]);
    const c = Number(slash[3]);
    const [y, m, d] = a > 31 ? [a, b, c] : [c, b, a];
    const date = new Date(Date.UTC(y, m - 1, d));
    return Number.isNaN(date.getTime()) ? null : date;
  }

  const date = new Date(text);
  return Number.isNaN(date.getTime()) ? null : date;
}

function evaluateImportQuality(projects) {
  const managerKeys = ['regionalPM', 'deliveryPM', 'techManager'];
  const dateKeys = [
    'createdAt',
    'contractSignDate',
    'deliveryDate',
    'handoverAfterSaleDate',
    'warrantyStartDate',
    'warrantyEndDate',
    'paidMaintenanceStart',
    'paidMaintenanceEnd'
  ];

  const result = {
    total: projects.length,
    contractNoMissingForContractProjects: [],
    keyManagersMissing: [],
    invalidDateFields: []
  };

  projects.forEach(project => {
    const projectType = String(project.projectType || '').trim();
    const contractNo = String(project.contractNo || '').trim();
    const name = String(project.name || '').trim();
    const base = {
      id: project.id,
      projectSeq: project.projectSeq || '',
      name: name || `未命名项目-${project.id || ''}`
    };

    if (projectType.includes('合同') && !contractNo) {
      result.contractNoMissingForContractProjects.push({
        ...base,
        projectType
      });
    }

    const missingManagers = managerKeys.filter(key => !String(project[key] || '').trim());
    if (missingManagers.length === managerKeys.length) {
      result.keyManagersMissing.push({
        ...base,
        missingFields: missingManagers
      });
    }

    dateKeys.forEach(field => {
      const raw = String(project[field] || '').trim();
      if (!raw) return;
      if (!parseLooseDate(raw)) {
        result.invalidDateFields.push({
          ...base,
          field,
          value: raw
        });
      }
    });
  });

  return {
    ...result,
    summary: {
      contractNoMissingForContractProjects: result.contractNoMissingForContractProjects.length,
      keyManagersMissing: result.keyManagersMissing.length,
      invalidDateFields: result.invalidDateFields.length
    }
  };
}

async function findQualityReportByProjectSeq(projectSeq) {
  const target = normalizeMatchKey(projectSeq);
  if (!target) return null;

  const rows = await qualityDbFind({}, { id: 1 });
  return rows.find(row => {
    const candidates = [
      row.projectSeq,
      row['项目序号'],
      row['序号']
    ].map(normalizeMatchKey).filter(Boolean);
    return candidates.includes(target);
  }) || null;
}

async function findQualityMetricByProjectSeq(projectSeq) {
  const target = normalizeMatchKey(projectSeq);
  if (!target) return null;

  const rows = await metricDbFind({}, { id: 1 });
  return rows.find(row => {
    const candidates = [
      row.projectSeq,
      row['项目编号'],
      row['项目序号'],
      row['序号']
    ].map(normalizeMatchKey).filter(Boolean);
    return candidates.includes(target);
  }) || null;
}

// ========== 项目相关 API ============== 项目相关 API ==========

// 获取所有项目项目
app.get('/api/projects', async (req, res) => {
  try {
    const projects = await dbFind({}, { id: 1 });
    res.json(projects);
  } catch (err) {
    res.status(500).json({ error: '读取项目失败' });
  }
});

app.get('/api/projects/import/quality-check', async (req, res) => {
  try {
    const projects = await dbFind({}, { id: 1 });
    const report = evaluateImportQuality(projects);
    res.json(report);
  } catch (err) {
    res.status(500).json({ error: `导入质量检查失败: ${err.message || err}` });
  }
});

app.get('/api/frontend-configs', async (req, res) => {
  try {
    const keysRaw = String(req.query.keys || '').trim();
    let docs = [];

    if (keysRaw) {
      const keys = keysRaw.split(',').map(item => String(item || '').trim()).filter(Boolean);
      docs = keys.length > 0
        ? await frontendConfigFind({ key: { $in: keys } }, { key: 1 })
        : [];
    } else {
      docs = await frontendConfigFind({}, { key: 1 });
    }

    const configs = {};
    docs.forEach(doc => {
      const key = String(doc && doc.key || '').trim();
      if (!key) return;
      configs[key] = doc.value;
    });

    res.json({
      count: docs.length,
      configs
    });
  } catch (err) {
    res.status(500).json({ error: `读取前端配置失败: ${err.message || err}` });
  }
});

app.get('/api/quality-reports', async (req, res) => {
  try {
    const limit = Math.max(1, Math.min(5000, Number(req.query.limit || 1000)));
    const all = await qualityDbFind({}, { id: 1 });
    const filtered = all.filter(row => hasAtLeastTwoFilledQualityFields(row, ['过程符合度', '备注']));
    const rows = filtered.slice(0, limit);
    res.json({
      total: filtered.length,
      returned: rows.length,
      rows
    });
  } catch (err) {
    res.status(500).json({ error: `读取质量报告失败: ${err.message || err}` });
  }
});

app.get('/api/quality-reports/by-project', async (req, res) => {
  try {
    const projectSeq = String(req.query.projectSeq || '').trim();
    if (!projectSeq) {
      return res.status(400).json({ error: '缺少 projectSeq' });
    }

    const row = await findQualityReportByProjectSeq(projectSeq);
    res.json({ found: Boolean(row), row: row || null });
  } catch (err) {
    res.status(500).json({ error: `读取项目质量报告失败: ${err.message || err}` });
  }
});

app.post('/api/quality-reports/rebuild', async (req, res) => {
  try {
    const result = await rebuildDomainTablesFromProjects();
    res.json({ message: '质量相关表已按项目数据重建完成', ...result });
  } catch (err) {
    res.status(500).json({ error: `重建质量报告表失败: ${err.message || err}` });
  }
});

app.post('/api/projects/quality-check/backfill', async (req, res) => {
  try {
    const result = await backfillQualityReportsToProjects();
    res.json({ message: 'QA检查报告已回填到项目基础信息', ...result });
  } catch (err) {
    res.status(500).json({ error: `回填QA检查报告失败: ${err.message || err}` });
  }
});

app.post('/api/projects/quality-metric/backfill', async (req, res) => {
  try {
    const result = await backfillQualityMetricsToProjects();
    res.json({ message: '度量报告已回填到项目基础信息', ...result });
  } catch (err) {
    res.status(500).json({ error: `回填度量报告失败: ${err.message || err}` });
  }
});

app.get('/api/quality-metrics', async (req, res) => {
  try {
    const limit = Math.max(1, Math.min(5000, Number(req.query.limit || 1000)));
    const all = await metricDbFind({}, { id: 1 });
    const filtered = all.filter(row => hasAtLeastTwoFilledQualityFields(row));
    const rows = filtered.slice(0, limit);
    res.json({
      total: filtered.length,
      returned: rows.length,
      rows
    });
  } catch (err) {
    res.status(500).json({ error: `读取质量度量失败: ${err.message || err}` });
  }
});

app.get('/api/quality-metrics/by-project', async (req, res) => {
  try {
    const projectSeq = String(req.query.projectSeq || '').trim();
    if (!projectSeq) {
      return res.status(400).json({ error: '缺少 projectSeq' });
    }

    const row = await findQualityMetricByProjectSeq(projectSeq);
    res.json({ found: Boolean(row), row: row || null });
  } catch (err) {
    res.status(500).json({ error: `读取项目质量度量失败: ${err.message || err}` });
  }
});

app.post('/api/quality-metrics/rebuild', async (req, res) => {
  try {
    const result = await rebuildDomainTablesFromProjects();
    res.json({ message: '质量度量表已按项目数据重建完成', ...result });
  } catch (err) {
    res.status(500).json({ error: `重建质量度量表失败: ${err.message || err}` });
  }
});

app.get('/api/projects/next-seq', async (req, res) => {
  try {
    const dateValue = String(req.query.date || '').trim() || undefined;
    const projectSeq = await generateProjectSeq(dateValue);
    res.json({ projectSeq });
  } catch (err) {
    res.status(500).json({ error: '获取项目序号失败' });
  }
});

// 获取单个项目详情
app.get('/api/projects/:id', async (req, res) => {
  const id = parseInt(req.params.id, 10);
  try {
    const project = await dbFindOne({ id });
    if (project) {
      res.json(project);
    } else {
      res.status(404).json({ error: '项目不存在' });
    }
  } catch (err) {
    res.status(500).json({ error: '读取项目失败' });
  }
});

// 创建新项目目
app.post('/api/projects', async (req, res) => {
  try {
    const nextId = await getNextProjectId();
    const createdAt = req.body.createdAt || new Date().toISOString().split('T')[0];
    const projectSeq = await generateProjectSeq(createdAt);
    const newProject = {
      ...req.body,
      id: nextId,
      projectSeq,
      name: req.body.name,
      description: req.body.description || '',
      status: req.body.status || '执行中',
      createdAt
    };
    const created = await dbInsert(newProject);
    await syncProjectToDomainTables(created);
    res.status(201).json(created);
  } catch (err) {
    res.status(500).json({ error: '创建项目失败' });
  }
});

// 更新项目信息
app.put('/api/projects/:id', async (req, res) => {
  const id = parseInt(req.params.id, 10);
  try {
    const project = await dbFindOne({ id });
    if (!project) {
      return res.status(404).json({ error: '项目不存在' });
    }

    const nextProjectSeq = String(req.body.projectSeq || '').trim() || project.projectSeq;

    const updated = {
      ...project,
      ...req.body,
      id: project.id,
      projectSeq: nextProjectSeq,
      _id: project._id
    };

    await dbUpdate({ id }, updated);
    const reloaded = await dbFindOne({ id });
    await syncProjectToDomainTables(reloaded);
    res.json(reloaded);
  } catch (err) {
    res.status(500).json({ error: '更新项目失败' });
  }
});

// 删除项目
app.delete('/api/projects/:id', async (req, res) => {
  const id = parseInt(req.params.id, 10);
  try {
    const existing = await dbFindOne({ $or: [{ id }, { id: String(id) }] });
    const removedCount = await dbRemove({ $or: [{ id }, { id: String(id) }] });
    if (removedCount === 0) {
      return res.status(404).json({ error: '项目不存在' });
    }
    if (existing && existing.projectSeq) {
      await removeProjectFromDomainTables(existing.projectSeq);
    }
    // 同时删除该项目下的任务
    await taskDbRemove({ $or: [{ projectId: id }, { projectId: String(id) }] });
    res.json({ message: '项目已删除' });
  } catch (err) {
    console.error('Delete project failed:', err);
    res.status(500).json({ error: `删除项目失败: ${err.message || '未知错误'}` });
  }
});

// Excel 导入预览（不入库）
app.post('/api/projects/import/preview', upload.single('file'), async (req, res) => {
  if (!req.file) {
    return res.status(400).json({ error: '请上传 Excel 文件' });
  }

  const filePath = req.file.path;

  try {
    const workbook = XLSX.readFile(filePath, { cellDates: true });
    const candidates = [];

    for (const sheetName of workbook.SheetNames) {
      const worksheet = workbook.Sheets[sheetName];
      const rowMode = parseWorksheetRows(worksheet)
        .map((row, idx) => extractProjectFromObject(row, `未命名项目-row-${idx + 1}`))
        .filter(Boolean);
      const transposeMode = parseTransposedProjects(worksheet);

      const bestOfSheet =
        scoreProjectRecords(rowMode) >= scoreProjectRecords(transposeMode)
          ? { sheetName, mode: 'row', records: rowMode }
          : { sheetName, mode: 'transpose', records: transposeMode };
      candidates.push(bestOfSheet);
    }

    const sortedCandidates = candidates
      .slice()
      .sort((a, b) => {
        const aIsQuality = isQualitySheetName(a.sheetName) ? 1 : 0;
        const bIsQuality = isQualitySheetName(b.sheetName) ? 1 : 0;
        if (aIsQuality !== bIsQuality) return aIsQuality - bIsQuality;
        return scoreProjectRecords(b.records) - scoreProjectRecords(a.records);
      });

    const best = sortedCandidates[0];
    const records = best && best.records ? best.records : [];

    if (records.length === 0) {
      return res.status(400).json({ error: 'Excel 中没有可导入的数据' });
    }

    const mergedRecords = records.map(record => ({
      ...record,
      rawData: { ...(record.rawData || {}) },
      excelColumns: Array.isArray(record.excelColumns)
        ? [...record.excelColumns]
        : Object.keys(record.rawData || {}),
      metricReportColumns: Array.isArray(record.metricReportColumns) ? [...record.metricReportColumns] : [],
      qualityCheckColumns: Array.isArray(record.qualityCheckColumns) ? [...record.qualityCheckColumns] : []
    }));

    const mergedMap = new Map();
    mergedRecords.forEach((r, idx) => {
      getRecordMatchKeys(r).forEach(k => {
        if (k && !mergedMap.has(k)) mergedMap.set(k, idx);
      });
    });

    sortedCandidates.slice(1).forEach(sheet => {
      const qualityType = classifyQualitySheet(sheet.sheetName);
      if (!qualityType) return;

      sheet.records.forEach(extra => {
        const hitKey = getRecordMatchKeys(extra).find(k => mergedMap.has(k));
        if (!hitKey) return;

        const target = mergedRecords[mergedMap.get(hitKey)];
        const extraRaw = extra.rawData && typeof extra.rawData === 'object' ? extra.rawData : {};

        Object.entries(extraRaw).forEach(([col, val]) => {
          const colName = String(col || '').trim();
          if (!colName) return;

          let writeKey = colName;
          if (Object.prototype.hasOwnProperty.call(target.rawData, writeKey)) {
            writeKey = `${sheet.sheetName}-${colName}`;
          }

          target.rawData[writeKey] = val;
          if (!target.excelColumns.includes(writeKey)) target.excelColumns.push(writeKey);

          if (qualityType === 'metric' && !target.metricReportColumns.includes(writeKey)) {
            target.metricReportColumns.push(writeKey);
          }
          if (qualityType === 'check' && !target.qualityCheckColumns.includes(writeKey)) {
            target.qualityCheckColumns.push(writeKey);
          }
        });
      });
    });

    const existingProjects = await dbFind({}, { id: 1 });
    const existingSeqSet = new Set(
      existingProjects
        .map(p => normalizeProjectSeqForCompare(p && p.projectSeq))
        .filter(Boolean)
    );
    const existingFallbackSet = new Set(
      existingProjects
        .map(p => buildFallbackImportKey(p, p))
        .filter(Boolean)
    );
    const batchSeqSet = new Set();
    const batchFallbackSet = new Set();
    const skippedDuplicateSeqs = [];
    let wouldImportCount = 0;

    for (let index = 0; index < mergedRecords.length; index += 1) {
      const record = mergedRecords[index];
      const normalized = normalizeExcelRow(record.rawData || record, `未命名项目-preview-${index + 1}`);
      const importedSeqRaw = String(
        record.projectSeq
        || normalized.projectSeq
        || (record.rawData && (record.rawData['项目序号'] || record.rawData['序号']))
        || ''
      ).trim();
      const importedSeqCompare = normalizeProjectSeqForCompare(importedSeqRaw);

      if (importedSeqCompare) {
        if (existingSeqSet.has(importedSeqCompare) || batchSeqSet.has(importedSeqCompare)) {
          skippedDuplicateSeqs.push(importedSeqRaw || importedSeqCompare);
          continue;
        }
        batchSeqSet.add(importedSeqCompare);
      } else {
        const fallbackKey = buildFallbackImportKey(record, normalized);
        if (fallbackKey && (existingFallbackSet.has(fallbackKey) || batchFallbackSet.has(fallbackKey))) {
          skippedDuplicateSeqs.push('NO_SEQ');
          continue;
        }
        if (fallbackKey) batchFallbackSet.add(fallbackKey);
      }

      wouldImportCount += 1;
    }

    return res.json({
      message: '预览成功',
      totalParsedCount: mergedRecords.length,
      wouldImportCount,
      skippedDuplicateCount: skippedDuplicateSeqs.length,
      skippedDuplicateProjectSeqs: Array.from(new Set(skippedDuplicateSeqs)).slice(0, 200),
      sheetName: best.sheetName,
      parseMode: best.mode,
      mergedSheets: sortedCandidates.map(s => s.sheetName)
    });
  } catch (err) {
    return res.status(500).json({
      error: `Excel 预览失败，请检查文件格式。${err && err.message ? err.message : ''}`
    });
  } finally {
    fs.unlink(filePath, () => {});
  }
});

// Excel 导入项目
app.post('/api/projects/import', upload.single('file'), async (req, res) => {
  if (!req.file) {
    return res.status(400).json({ error: '请上传 Excel 文件' });
  }

  const filePath = req.file.path;

  try {
    const workbook = XLSX.readFile(filePath, { cellDates: true });
    const candidates = [];

    for (const sheetName of workbook.SheetNames) {
      const worksheet = workbook.Sheets[sheetName];
      const rowMode = parseWorksheetRows(worksheet)
        .map((row, idx) => extractProjectFromObject(row, `未命名项目-row-${idx + 1}`))
        .filter(Boolean);
      const transposeMode = parseTransposedProjects(worksheet);

      const bestOfSheet =
        scoreProjectRecords(rowMode) >= scoreProjectRecords(transposeMode)
          ? { sheetName, mode: 'row', records: rowMode }
          : { sheetName, mode: 'transpose', records: transposeMode };
      candidates.push(bestOfSheet);
    }

    const sortedCandidates = candidates
      .slice()
      .sort((a, b) => {
        // 优先把“非质量sheet”作为主sheet
        const aIsQuality = isQualitySheetName(a.sheetName) ? 1 : 0;
        const bIsQuality = isQualitySheetName(b.sheetName) ? 1 : 0;
        if (aIsQuality !== bIsQuality) return aIsQuality - bIsQuality;
        return scoreProjectRecords(b.records) - scoreProjectRecords(a.records);
      });

    const best = sortedCandidates[0];
    const records = best && best.records ? best.records : [];

    if (records.length === 0) {
      return res.status(400).json({ error: 'Excel 中没有可导入的数据' });
    }

    // 以主sheet为基准，合并其它sheet列准，合并其它sheet列
    const mergedRecords = records.map(record => ({
      ...record,
      rawData: { ...(record.rawData || {}) },
      excelColumns: Array.isArray(record.excelColumns)
        ? [...record.excelColumns]
        : Object.keys(record.rawData || {}),
      metricReportColumns: Array.isArray(record.metricReportColumns) ? [...record.metricReportColumns] : [],
      qualityCheckColumns: Array.isArray(record.qualityCheckColumns) ? [...record.qualityCheckColumns] : []
    }));

    const mergedMap = new Map();
    mergedRecords.forEach((r, idx) => {
      getRecordMatchKeys(r).forEach(k => {
        if (k && !mergedMap.has(k)) mergedMap.set(k, idx);
      });
    });

    sortedCandidates.slice(1).forEach(sheet => {
      const qualityType = classifyQualitySheet(sheet.sheetName);
      if (!qualityType) return;

      sheet.records.forEach(extra => {
        const hitKey = getRecordMatchKeys(extra).find(k => mergedMap.has(k));
        if (!hitKey) return;

        const target = mergedRecords[mergedMap.get(hitKey)];
        const extraRaw = extra.rawData && typeof extra.rawData === 'object' ? extra.rawData : {};

        Object.entries(extraRaw).forEach(([col, val]) => {
          const colName = String(col || '').trim();
          if (!colName) return;

          let writeKey = colName;
          if (Object.prototype.hasOwnProperty.call(target.rawData, writeKey)) {
            writeKey = `${sheet.sheetName}-${colName}`;
          }

          target.rawData[writeKey] = val;
          if (!target.excelColumns.includes(writeKey)) target.excelColumns.push(writeKey);

          if (qualityType === 'metric' && !target.metricReportColumns.includes(writeKey)) {
            target.metricReportColumns.push(writeKey);
          }
          if (qualityType === 'check' && !target.qualityCheckColumns.includes(writeKey)) {
            target.qualityCheckColumns.push(writeKey);
          }
        });
      });
    });

    let nextId = await getNextProjectId();
    const projectSeqCounters = await buildProjectSeqCounters();
    const existingProjects = await dbFind({}, { id: 1 });
    const existingSeqSet = new Set(
      existingProjects
        .map(p => normalizeProjectSeqForCompare(p && p.projectSeq))
        .filter(Boolean)
    );
    const existingFallbackSet = new Set(
      existingProjects
        .map(p => buildFallbackImportKey(p, p))
        .filter(Boolean)
    );
    const batchSeqSet = new Set();
    const batchFallbackSet = new Set();
    const skippedDuplicateSeqs = [];
    const toInsert = [];

    for (let index = 0; index < mergedRecords.length; index += 1) {
      const record = mergedRecords[index];
      const normalized = normalizeExcelRow(record.rawData || record, `未命名项目-${nextId}`);
      const createdAt = record.createdAt || normalized.createdAt || new Date().toISOString().split('T')[0];

      const importedSeqRaw = String(
        record.projectSeq
        || normalized.projectSeq
        || (record.rawData && (record.rawData['项目序号'] || record.rawData['序号']))
        || ''
      ).trim();
      const importedSeqCompare = normalizeProjectSeqForCompare(importedSeqRaw);

      let projectSeq = importedSeqRaw;
      let projectSeqCompare = importedSeqCompare;

      if (projectSeqCompare) {
        if (existingSeqSet.has(projectSeqCompare) || batchSeqSet.has(projectSeqCompare)) {
          skippedDuplicateSeqs.push(projectSeq);
          continue;
        }

        const parts = parseProjectSeqParts(projectSeq);
        if (parts) {
          const currentMax = projectSeqCounters.get(parts.year) || 0;
          if (parts.serial > currentMax) projectSeqCounters.set(parts.year, parts.serial);
        }
      } else {
        const fallbackKey = buildFallbackImportKey(record, normalized);
        if (fallbackKey && (existingFallbackSet.has(fallbackKey) || batchFallbackSet.has(fallbackKey))) {
          skippedDuplicateSeqs.push('NO_SEQ');
          continue;
        }
        if (fallbackKey) {
          existingFallbackSet.add(fallbackKey);
          batchFallbackSet.add(fallbackKey);
        }

        do {
          projectSeq = generateProjectSeqFromCounters(projectSeqCounters, createdAt);
          projectSeqCompare = normalizeProjectSeqForCompare(projectSeq);
        } while (existingSeqSet.has(projectSeqCompare) || batchSeqSet.has(projectSeqCompare));
      }

      existingSeqSet.add(projectSeqCompare);
      batchSeqSet.add(projectSeqCompare);

      toInsert.push(buildImportedProjectForStorage(record, normalized, projectSeq, createdAt, nextId));
      nextId += 1;
    }

    if (toInsert.length > 0) {
      await Promise.all(toInsert.map(item => dbInsert(item)));
      await Promise.all(toInsert.map(item => syncProjectToDomainTables(item)));
    }

    res.json({
      message: toInsert.length > 0 ? '导入成功' : '导入完成（无新增项目）',
      importedCount: toInsert.length,
      skippedDuplicateCount: skippedDuplicateSeqs.length,
      skippedDuplicateProjectSeqs: Array.from(new Set(skippedDuplicateSeqs)),
      sheetName: best.sheetName,
      parseMode: best.mode,
      mergedSheets: sortedCandidates.map(s => s.sheetName)
    });
  } catch (err) {
    console.error('Excel import failed:', err);
    res.status(500).json({
      error: `Excel 导入失败，请检查文件格式。${err && err.message ? err.message : ''}`
    });
  } finally {
    fs.unlink(filePath, () => {});
  }
});

// 上传售前成本 Excel（入库并用于页面展示）
app.post('/api/projects/:id/cost/presales/upload', upload.single('file'), async (req, res) => {
  const id = parseInt(req.params.id, 10);
  if (!id) {
    return res.status(400).json({ error: '无效项目ID' });
  }
  if (!req.file) {
    return res.status(400).json({ error: '请上传 Excel 文件' });
  }

  const filePath = req.file.path;

  try {
    const project = await dbFindOne({ id });
    if (!project) {
      return res.status(404).json({ error: '项目不存在' });
    }

    const workbook = XLSX.readFile(filePath, { cellDates: true });
    const firstSheetNameRaw = workbook.SheetNames[0];
    const firstSheetName = normalizeMojibakeText(firstSheetNameRaw);
    if (!firstSheetNameRaw) {
      return res.status(400).json({ error: 'Excel 中没有可读取的工作表' });
    }

    const worksheet = workbook.Sheets[firstSheetNameRaw];
    if (!worksheet) {
      return res.status(400).json({ error: '读取工作表失败，请检查Excel内容' });
    }
    const table = parseExcelSheetToTable(worksheet);
    const internalSettlement = parseInternalSettlementFromRows(table.rows);

    const originalName = normalizeMojibakeText(maybeDecodeLatin1ToUtf8(req.file.originalname || 'presales.xlsx'));
    const ext = path.extname(originalName || '').toLowerCase() || '.xlsx';
    const safeBase = sanitizeFilename(path.basename(originalName, path.extname(originalName))) || 'presales';
    const storedFileName = `presales-p${id}-${Date.now()}-${safeBase}${ext}`;
    const storedFilePath = path.join(uploadsDir, storedFileName);
    fs.copyFileSync(filePath, storedFilePath);

    const oldStored = project?.preSalesCostTable?.storedFileName;
    if (oldStored && oldStored !== storedFileName) {
      const oldPath = path.join(uploadsDir, oldStored);
      fs.unlink(oldPath, () => {});
    }

    const preSalesCostTable = {
      fileName: originalName,
      storedFileName,
      fileUrl: `/api/projects/${id}/cost/presales/file`,
      sheetName: firstSheetName,
      uploadedAt: new Date().toISOString(),
      headers: table.headers,
      rows: table.rows,
      internalSettlement
    };

    const existingPreSalesCost =
      (project.projectCost && typeof project.projectCost === 'object' ? project.projectCost.preSalesCost : '')
      || project.preSalesCost
      || '';
    const preSalesCostText = stripInternalSettlementSummary(existingPreSalesCost);
    const cleanedInternalBaseline = cleanupIncorrectInternalBaseline(project.internalCostBaseline, internalSettlement);
    const cleanedLegacyInternalBaseline = cleanupIncorrectInternalBaseline(
      project?.projectCost?.internalCostBaseline,
      internalSettlement
    );

    const updated = {
      ...project,
      preSalesCostTable,
      preSalesCost: preSalesCostText,
      internalCostBaseline: cleanedInternalBaseline,
      projectCost: {
        ...(project.projectCost && typeof project.projectCost === 'object' ? project.projectCost : {}),
        preSalesCost: preSalesCostText,
        internalCostBaseline: cleanedLegacyInternalBaseline
      },
      _id: project._id,
      id: project.id,
      projectSeq: project.projectSeq
    };

    await dbUpdate({ id }, updated);
    const reloaded = await dbFindOne({ id });
    await syncProjectToDomainTables(reloaded);

    res.json({
      message: '售前成本Excel上传成功',
      preSalesCostTable: reloaded.preSalesCostTable,
      project: reloaded
    });
  } catch (err) {
    console.error('Presales Excel upload failed:', err);
    res.status(500).json({ error: `售前成本Excel上传失败: ${err.message || '未知错误'}` });
  } finally {
    fs.unlink(filePath, () => {});
  }
});

// 重解析已上传的售前成本 Excel（用于修复历史乱码/旧解析结果）
app.post('/api/projects/:id/cost/presales/reparse', async (req, res) => {
  try {
    const id = parseInt(req.params.id, 10);
    if (!id) return res.status(400).json({ error: '无效项目ID' });

    const project = await dbFindOne({ id });
    if (!project) return res.status(404).json({ error: '项目不存在' });

    const oldTable = project?.preSalesCostTable && typeof project.preSalesCostTable === 'object'
      ? project.preSalesCostTable
      : {};
    const storedFileName = oldTable.storedFileName;

    let parsedTable = null;
    let parsedSheetName = normalizeMojibakeText(oldTable.sheetName || '');

    if (storedFileName) {
      const absPath = path.join(uploadsDir, storedFileName);
      if (fs.existsSync(absPath)) {
        const workbook = XLSX.readFile(absPath, { cellDates: true });
        const firstSheetNameRaw = workbook.SheetNames[0];
        parsedSheetName = normalizeMojibakeText(firstSheetNameRaw || parsedSheetName);
        if (firstSheetNameRaw) {
          const worksheet = workbook.Sheets[firstSheetNameRaw];
          if (worksheet) {
            parsedTable = parseExcelSheetToTable(worksheet);
          }
        }
      }
    }

    // 兼容历史数据：若原文件缺失，则从已存表格数据做“重解析/归一化”
    if (!parsedTable || !Array.isArray(parsedTable.headers)) {
      const oldHeaders = Array.isArray(oldTable.headers) ? oldTable.headers : [];
      const oldRows = Array.isArray(oldTable.rows) ? oldTable.rows : [];
      parsedTable = {
        headers: oldHeaders.map(h => normalizeMojibakeText(String(h ?? '').trim())),
        rows: oldRows.map(r => (Array.isArray(r)
          ? r.map(cell => normalizeMojibakeText(String(cell ?? '').trim()))
          : []))
      };
    }

    if (!parsedTable.headers.length) {
      return res.status(404).json({ error: '没有可重解析的售前成本数据，请先上传Excel' });
    }

    const internalSettlement = parseInternalSettlementFromRows(parsedTable.rows);

    const preSalesCostTable = {
      ...oldTable,
      fileName: normalizeMojibakeText(oldTable.fileName || 'presales.xlsx'),
      storedFileName,
      fileUrl: `/api/projects/${id}/cost/presales/file`,
      sheetName: parsedSheetName || normalizeMojibakeText(oldTable.sheetName || '-'),
      uploadedAt: oldTable.uploadedAt || new Date().toISOString(),
      reparsedAt: new Date().toISOString(),
      headers: parsedTable.headers,
      rows: parsedTable.rows,
      internalSettlement
    };

    const existingPreSalesCost =
      (project.projectCost && typeof project.projectCost === 'object' ? project.projectCost.preSalesCost : '')
      || project.preSalesCost
      || '';
    const preSalesCostText = stripInternalSettlementSummary(existingPreSalesCost);
    const cleanedInternalBaseline = cleanupIncorrectInternalBaseline(project.internalCostBaseline, internalSettlement);
    const cleanedLegacyInternalBaseline = cleanupIncorrectInternalBaseline(
      project?.projectCost?.internalCostBaseline,
      internalSettlement
    );

    const updated = {
      ...project,
      preSalesCostTable,
      preSalesCost: preSalesCostText,
      internalCostBaseline: cleanedInternalBaseline,
      projectCost: {
        ...(project.projectCost && typeof project.projectCost === 'object' ? project.projectCost : {}),
        preSalesCost: preSalesCostText,
        internalCostBaseline: cleanedLegacyInternalBaseline
      },
      _id: project._id,
      id: project.id,
      projectSeq: project.projectSeq
    };

    await dbUpdate({ id }, updated);
    const reloaded = await dbFindOne({ id });
    await syncProjectToDomainTables(reloaded);
    return res.json({
      message: '售前成本Excel重解析成功',
      preSalesCostTable: reloaded.preSalesCostTable,
      project: reloaded
    });
  } catch (err) {
    return res.status(500).json({ error: `售前成本Excel重解析失败: ${err.message || err}` });
  }
});

// 打开/下载售前成本原始 Excel
app.get('/api/projects/:id/cost/presales/file', async (req, res) => {
  try {
    const id = parseInt(req.params.id, 10);
    if (!id) return res.status(400).json({ error: '无效项目ID' });

    const project = await dbFindOne({ id });
    if (!project) return res.status(404).json({ error: '项目不存在' });

    const storedFileName = project?.preSalesCostTable?.storedFileName;
    if (!storedFileName) {
      return res.status(404).json({ error: '未找到售前成本原始Excel文件' });
    }

    const absPath = path.join(uploadsDir, storedFileName);
    if (!fs.existsSync(absPath)) {
      return res.status(404).json({ error: '售前成本原始Excel文件不存在' });
    }

    const displayName = project?.preSalesCostTable?.fileName || path.basename(absPath);
    res.setHeader('Content-Disposition', `inline; filename*=UTF-8''${encodeURIComponent(displayName)}`);
    return res.sendFile(absPath);
  } catch (err) {
    return res.status(500).json({ error: `读取售前成本原始Excel失败: ${err.message || err}` });
  }
});

// 删除售前成本原始 Excel（并清理解析摘要）
app.delete('/api/projects/:id/cost/presales/file', async (req, res) => {
  try {
    const id = parseInt(req.params.id, 10);
    if (!id) return res.status(400).json({ error: '无效项目ID' });

    const project = await dbFindOne({ id });
    if (!project) return res.status(404).json({ error: '项目不存在' });

    const storedFileName = project?.preSalesCostTable?.storedFileName;
    if (storedFileName) {
      const absPath = path.join(uploadsDir, storedFileName);
      if (fs.existsSync(absPath)) {
        fs.unlinkSync(absPath);
      }
    }

    const existingPreSalesCost =
      (project.projectCost && typeof project.projectCost === 'object' ? project.projectCost.preSalesCost : '')
      || project.preSalesCost
      || '';
    const cleanedPreSalesCost = stripInternalSettlementSummary(existingPreSalesCost);

    const updated = {
      ...project,
      preSalesCostTable: null,
      preSalesCost: cleanedPreSalesCost,
      projectCost: {
        ...(project.projectCost && typeof project.projectCost === 'object' ? project.projectCost : {}),
        preSalesCost: cleanedPreSalesCost
      },
      _id: project._id,
      id: project.id,
      projectSeq: project.projectSeq
    };

    await dbUpdate({ id }, updated);
    const reloaded = await dbFindOne({ id });
    await syncProjectToDomainTables(reloaded);
    return res.json({ message: '售前成本Excel已删除', project: reloaded });
  } catch (err) {
    return res.status(500).json({ error: `删除售前成本Excel失败: ${err.message || err}` });
  }
});

// 上传对外成本 Excel（保存原文件并提取带数字项展示）
app.post('/api/projects/:id/cost/external/upload', upload.single('file'), async (req, res) => {
  const id = parseInt(req.params.id, 10);
  if (!id) {
    return res.status(400).json({ error: '无效项目ID' });
  }
  if (!req.file) {
    return res.status(400).json({ error: '请上传 Excel 文件' });
  }

  const filePath = req.file.path;

  try {
    const project = await dbFindOne({ id });
    if (!project) {
      return res.status(404).json({ error: '项目不存在' });
    }

    const workbook = XLSX.readFile(filePath, { cellDates: true });
    const firstSheetNameRaw = workbook.SheetNames[0];
    const firstSheetName = normalizeMojibakeText(firstSheetNameRaw);
    if (!firstSheetNameRaw) {
      return res.status(400).json({ error: 'Excel 中没有可读取的工作表' });
    }
    const worksheet = workbook.Sheets[firstSheetNameRaw];
    if (!worksheet) {
      return res.status(400).json({ error: '读取工作表失败，请检查Excel内容' });
    }
    const parsedNumericTable = parseExternalNumericTable(worksheet);

    const originalName = normalizeMojibakeText(maybeDecodeLatin1ToUtf8(req.file.originalname || 'external.xlsx'));
    const ext = path.extname(originalName || '').toLowerCase() || '.xlsx';
    const safeBase = sanitizeFilename(path.basename(originalName, path.extname(originalName))) || 'external';
    const storedFileName = `external-p${id}-${Date.now()}-${safeBase}${ext}`;
    const storedFilePath = path.join(uploadsDir, storedFileName);
    fs.copyFileSync(filePath, storedFilePath);

    const oldStored = project?.externalCostFile?.storedFileName;
    if (oldStored && oldStored !== storedFileName) {
      const oldPath = path.join(uploadsDir, oldStored);
      fs.unlink(oldPath, () => {});
    }

    const externalCostFile = {
      fileName: originalName,
      storedFileName,
      fileUrl: `/api/projects/${id}/cost/external/file`,
      sheetName: firstSheetName,
      uploadedAt: new Date().toISOString(),
      parsedNumericTable
    };

    const updated = {
      ...project,
      externalCostFile,
      _id: project._id,
      id: project.id,
      projectSeq: project.projectSeq
    };

    await dbUpdate({ id }, updated);
    const reloaded = await dbFindOne({ id });
    await syncProjectToDomainTables(reloaded);

    return res.json({
      message: '对外成本Excel上传成功',
      externalCostFile: reloaded.externalCostFile,
      project: reloaded
    });
  } catch (err) {
    console.error('External Excel upload failed:', err);
    return res.status(500).json({ error: `对外成本Excel上传失败: ${err.message || '未知错误'}` });
  } finally {
    fs.unlink(filePath, () => {});
  }
});

// 打开/下载对外成本原始 Excel
app.get('/api/projects/:id/cost/external/file', async (req, res) => {
  try {
    const id = parseInt(req.params.id, 10);
    if (!id) return res.status(400).json({ error: '无效项目ID' });

    const project = await dbFindOne({ id });
    if (!project) return res.status(404).json({ error: '项目不存在' });

    const storedFileName = project?.externalCostFile?.storedFileName;
    if (!storedFileName) {
      return res.status(404).json({ error: '未找到对外成本原始Excel文件' });
    }

    const absPath = path.join(uploadsDir, storedFileName);
    if (!fs.existsSync(absPath)) {
      return res.status(404).json({ error: '对外成本原始Excel文件不存在' });
    }

    const displayName = project?.externalCostFile?.fileName || path.basename(absPath);
    res.setHeader('Content-Disposition', `inline; filename*=UTF-8''${encodeURIComponent(displayName)}`);
    return res.sendFile(absPath);
  } catch (err) {
    return res.status(500).json({ error: `读取对外成本原始Excel失败: ${err.message || err}` });
  }
});

// 删除对外成本原始 Excel
app.delete('/api/projects/:id/cost/external/file', async (req, res) => {
  try {
    const id = parseInt(req.params.id, 10);
    if (!id) return res.status(400).json({ error: '无效项目ID' });

    const project = await dbFindOne({ id });
    if (!project) return res.status(404).json({ error: '项目不存在' });

    const storedFileName = project?.externalCostFile?.storedFileName;
    const preSalesStoredFileName = project?.preSalesCostTable?.storedFileName;
    if (storedFileName && storedFileName !== preSalesStoredFileName) {
      const absPath = path.join(uploadsDir, storedFileName);
      if (fs.existsSync(absPath)) {
        fs.unlinkSync(absPath);
      }
    }

    // 仅清理对外成本文件字段，避免误覆盖项目其余字段（如售前成本Excel）
    await dbUpdate({ id }, { $set: { externalCostFile: null } });
    const reloaded = await dbFindOne({ id });
    await syncProjectToDomainTables(reloaded);
    return res.json({ message: '对外成本Excel已删除', project: reloaded });
  } catch (err) {
    return res.status(500).json({ error: `删除对外成本Excel失败: ${err.message || err}` });
  }
});

// ========== 任务相关 API ==========

// 获取指定项目的所有任务
app.get('/api/projects/:projectId/tasks', async (req, res) => {
  const projectId = parseInt(req.params.projectId, 10);
  try {
    if (!projectId) {
      return res.status(400).json({ error: '无效项目ID' });
    }
    const projectTasks = await taskDbFind(
      { $or: [{ projectId }, { projectId: String(projectId) }] },
      { id: 1 }
    );
    res.json(projectTasks);
  } catch (err) {
    res.status(500).json({ error: `读取任务失败: ${err.message || err}` });
  }
});

// 创建任务
app.post('/api/tasks', async (req, res) => {
  try {
    const projectId = Number(req.body.projectId);
    const title = String(req.body.title || '').trim();
    if (!projectId || !title) {
      return res.status(400).json({ error: 'projectId 和 title 为必填项' });
    }

    const newTask = {
      id: await getNextTaskId(),
      projectId,
      title,
      assignee: String(req.body.assignee || '').trim(),
      status: String(req.body.status || '待处理').trim() || '待处理'
    };
    const created = await taskDbInsert(newTask);
    res.status(201).json(created);
  } catch (err) {
    res.status(500).json({ error: `创建任务失败: ${err.message || err}` });
  }
});

// 更新任务状态
app.put('/api/tasks/:id', async (req, res) => {
  const id = parseInt(req.params.id, 10);
  try {
    const task = await taskDbFindOne({ $or: [{ id }, { id: String(id) }] });
    if (!task) {
      return res.status(404).json({ error: '任务不存在' });
    }

    const updated = {
      ...task,
      title: String(req.body.title || task.title || '').trim(),
      assignee: String(req.body.assignee || task.assignee || '').trim(),
      status: String(req.body.status || task.status || '待处理').trim() || '待处理',
      _id: task._id,
      id: task.id
    };

    await taskDbUpdate({ _id: task._id }, updated);
    const reloaded = await taskDbFindOne({ _id: task._id });
    res.json(reloaded);
  } catch (err) {
    res.status(500).json({ error: `更新任务失败: ${err.message || err}` });
  }
});

// 删除任务
app.delete('/api/tasks/:id', async (req, res) => {
  const id = parseInt(req.params.id, 10);
  try {
    const removed = await taskDbRemove({ $or: [{ id }, { id: String(id) }] });
    if (removed === 0) {
      return res.status(404).json({ error: '任务不存在' });
    }
    res.json({ message: '任务已删除' });
  } catch (err) {
    res.status(500).json({ error: `删除任务失败: ${err.message || err}` });
  }
});

// ========== 质量列 API ==========
// 只保留这一份，且必须在 app.listen 之前
app.get('/api/quality/columns', async (req, res) => {
  try {
    const projectId = String(req.query.projectId || '').trim();
    const projectSeq = String(req.query.projectSeq || '').trim();
    const sourceProjectSeq = String(req.query.sourceProjectSeq || '').trim();
    const project = await findProjectForQuality(projectId, projectSeq, sourceProjectSeq);
    if (!project) {
      return res.json({
        qualityReport: { tab: '度量报告', columns: [], columnMeta: {} },
        qualityInspectionReport: { tab: '质量检查报告', columns: [], valuesByColumn: {} }
      });
    }

    res.json(buildQualityPayloadFromProject(project));
  } catch (err) {
    res.status(500).json({ error: `读取质量列失败: ${err.message || err}` });
  }
});

// 上传/请求错误统一处理
app.use((err, req, res, next) => {
  if (!err) return next();

  if (err instanceof multer.MulterError) {
    if (err.code === 'LIMIT_FILE_SIZE') {
      return res.status(400).json({ error: '文件过大，请上传 20MB 以内的 Excel 文件' });
    }
    return res.status(400).json({ error: `上传失败: ${err.message}` });
  }

  if (err.message) {
    return res.status(400).json({ error: err.message });
  }

  return next(err);
});

// 启动服务器（必须最后）
const PORT = process.env.PORT || 3000;

async function startupServer() {
  await loadAllDatastoresWithRecovery();
  await ensureTasksSeedData();
  await ensureFrontendConfigSeedData();

  const result = await rebuildDomainTablesFromProjects();
  console.log(`[domain-sync] rebuilt from projects.db, projectCount=${result.projectCount}`);

  await cleanupQualityIdentityDuplicates(qualityReportsDb, 'quality_reports');
  await cleanupQualityIdentityDuplicates(qualityMetricsDb, 'quality_metrics');

  await Promise.all([
    ensureUniqueProjectSeqIndex(projectBasicDb, 'project_basic'),
    ensureUniqueProjectSeqIndex(projectProgressDb, 'project_progress'),
    ensureUniqueProjectSeqIndex(projectCostDb, 'project_cost'),
    ensureUniqueProjectSeqIndex(qualityReportsDb, 'quality_reports'),
    ensureUniqueProjectSeqIndex(qualityMetricsDb, 'quality_metrics')
  ]);

  app.listen(PORT, () => {
    console.log(`Server running at http://localhost:${PORT}`);
    console.log(`API endpoint: http://localhost:${PORT}/api/projects`);
  });
}

startupServer().catch(err => {
  console.error('[startup] failed:', err);
  process.exit(1);
});
