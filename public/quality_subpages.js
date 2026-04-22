const API_URL = '/api';
const RECENT_TOP_IDS_KEY = 'recentTopProjectIds';

function escapeHtml(text) {
  const div = document.createElement('div');
  div.textContent = text == null ? '' : String(text);
  return div.innerHTML;
}

function normalizeCellValue(value) {
  return value == null ? '' : String(value);
}

function formatProcessComplianceDisplay(value) {
  const text = normalizeCellValue(value).trim();
  if (!text) return '';

  const match = text.replace(/,/g, '').match(/-?\d+(?:\.\d+)?/);
  if (!match) return text;

  const num = Number(match[0]);
  if (!Number.isFinite(num)) return text;
  return `${num.toFixed(2)}%`;
}

function formatCellValue(column, value) {
  if (normalizeQualityLabelText(column) === normalizeQualityLabelText('过程符合度')) {
    return formatProcessComplianceDisplay(value);
  }
  return normalizeCellValue(value);
}

function normalizeQualityLabelText(text) {
  return String(text || '')
    .replace(/\s+/g, '')
    .replace(/[\[\]【】《》()（）\-_/、，,.。:：]/g, '')
    .toLowerCase();
}

function getRecentTopProjectIds() {
  try {
    const raw = localStorage.getItem(RECENT_TOP_IDS_KEY);
    const ids = JSON.parse(raw || '[]');
    if (!Array.isArray(ids)) return [];
    return ids
      .map(v => Number(v))
      .filter(v => Number.isFinite(v) && v > 0);
  } catch (_) {
    return [];
  }
}

function parseProjectSeqForSort(projectSeq) {
  const text = String(projectSeq || '').trim();
  if (!text) return { year: 0, serial: 0 };

  const dashed = text.match(/^(\d{4})--?(\d+)$/);
  if (dashed) {
    return { year: Number(dashed[1]) || 0, serial: Number(dashed[2]) || 0 };
  }

  const plain = text.match(/^(\d{4})(\d{2,})$/);
  if (plain) {
    return { year: Number(plain[1]) || 0, serial: Number(plain[2]) || 0 };
  }

  return { year: 0, serial: 0 };
}

function compareProjectsBySeqThenIdDesc(a, b) {
  const pa = parseProjectSeqForSort(a && a.projectSeq);
  const pb = parseProjectSeqForSort(b && b.projectSeq);
  if (pb.year !== pa.year) return pb.year - pa.year;
  if (pb.serial !== pa.serial) return pb.serial - pa.serial;
  return Number(b && b.id || 0) - Number(a && a.id || 0);
}

function sortProjectsKeepOriginalOrderWithRecentTop(projects) {
  const list = Array.isArray(projects) ? projects : [];
  if (list.length <= 1) return list;

  const baseOrdered = [...list].sort(compareProjectsBySeqThenIdDesc);
  const recentIds = getRecentTopProjectIds();
  if (!recentIds.length) return baseOrdered;

  const topSet = new Set(recentIds.map(v => Number(v)).filter(v => Number.isFinite(v) && v > 0));
  const top = baseOrdered.filter(item => topSet.has(Number(item && item.id)));
  const rest = baseOrdered.filter(item => !topSet.has(Number(item && item.id)));
  return [...top, ...rest];
}

const QUALITY_CONFIG_DEFAULTS = {
  qaAllowedLabels: [
  '项目交底技术部件售前预算',
  '项目启动开工会及PPT材料',
  '采购BOM评审部件测试',
  '对外支出审核及定制攻关会签表',
  '对内工时预算',
  '软件进度计划及评审',
  '软件进度更新评审',
  '软件需求规格说明书及评审',
  '需求变更记录jira',
  '总体设计说明书及评审',
  '概要设计说明书及评审',
  '数据库设计说明书及评审',
  '接口设计说明书及评审',
  '项目功能点估算',
  '代码评审',
  '奇安信安全测检盒',
  '奇安信安全漏洞检查',
  'SonarQube源代码检查',
  '源鉴SCA扫描检查',
  '部署指南',
  '测试方案及评审',
  '每个版本的测试报告',
  'JIRA系统集成清单包含版本号',
  '测试总结报告及导入',
  '国际化词条校验及导入',
  '需求验证输出检查单及问题记录',
  '项目公演',
  '部署手册及评审',
  '用户手册及评审',
  '维护手册及评审',
  '培训PPT及评审',
  '模拟生产环境搭建及验证',
  '电气设计原理3D图及BOM',
  '机械设计原理3D图及BOM',
  '手册安装维护指导书操作维护',
  '厂检站方案报告',
  '安调周月报',
  '安调信息收集',
  '客户验收报告',
  '申请及审批单',
  '过程符合度',
  '备注'
  ],
  qaLabelAliasGroups: [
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
  ],
  metricAllowedLabels: [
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
    '奇安信平台安全漏洞',
    '奇安信安全漏洞检查',
    'SonarQube源代码漏洞',
    'SonarQube源代码检查',
    '源鉴SCA扫描',
    '后端核心代码评审',
    'Web前端代码评审',
    '后端代码注释率',
    'Web前端代码注释率',
    '缺陷迁移率',
    '缺陷重开率',
    '设计文件评审率',
    'bug解决率',
    '测试用例密度',
    '测试缺陷密度',
    '测试用例执行率',
    '现场缺陷逃逸率'
  ],
  metricTargetFallback: {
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
  },
  metricLowerBoundRedLabels: [
    '后端代码注释率',
    'Web前端代码注释率',
    'bug解决率',
    '测试用例密度',
    '测试用例执行率'
  ]
};

let QA_ALLOWED_LABELS = [...QUALITY_CONFIG_DEFAULTS.qaAllowedLabels];
let QA_LABEL_ALIAS_GROUPS = [...QUALITY_CONFIG_DEFAULTS.qaLabelAliasGroups];
let METRIC_ALLOWED_LABELS = [...QUALITY_CONFIG_DEFAULTS.metricAllowedLabels];
let METRIC_TARGET_FALLBACK = { ...QUALITY_CONFIG_DEFAULTS.metricTargetFallback };
let METRIC_LOWER_BOUND_RED_LABELS = new Set(
  (QUALITY_CONFIG_DEFAULTS.metricLowerBoundRedLabels || []).map(item => normalizeQualityLabelText(item))
);
let qualityConfigReadyPromise = null;

function normalizeStringArray(value, fallback) {
  if (!Array.isArray(value)) return [...(fallback || [])];
  return value.map(item => String(item || '').trim()).filter(Boolean);
}

function normalizeAliasGroups(value, fallback) {
  const groups = Array.isArray(value) ? value : (fallback || []);
  return groups
    .filter(group => Array.isArray(group) && group.length > 0)
    .map(group => group.map(item => String(item || '').trim()).filter(Boolean).filter(Boolean));
}

function normalizeStringMap(value, fallback) {
  const out = {};
  const src = value && typeof value === 'object' ? value : (fallback || {});
  Object.entries(src).forEach(([key, item]) => {
    const k = String(key || '').trim();
    if (!k) return;
    out[k] = String(item == null ? '' : item).trim();
  });
  return out;
}

async function ensureQualityConfigLoaded() {
  if (qualityConfigReadyPromise) return qualityConfigReadyPromise;

  qualityConfigReadyPromise = (async () => {
    try {
      const keys = [
        'qaAllowedLabels',
        'qaLabelAliasGroups',
        'metricAllowedLabels',
        'metricTargetFallback',
        'metricLowerBoundRedLabels'
      ].join(',');
      const data = await fetchJson(`${API_URL}/frontend-configs?keys=${encodeURIComponent(keys)}`);
      const cfg = data && data.configs && typeof data.configs === 'object' ? data.configs : {};

      QA_ALLOWED_LABELS = normalizeStringArray(cfg.qaAllowedLabels, QUALITY_CONFIG_DEFAULTS.qaAllowedLabels);
      QA_LABEL_ALIAS_GROUPS = normalizeAliasGroups(cfg.qaLabelAliasGroups, QUALITY_CONFIG_DEFAULTS.qaLabelAliasGroups);
      METRIC_ALLOWED_LABELS = normalizeStringArray(cfg.metricAllowedLabels, QUALITY_CONFIG_DEFAULTS.metricAllowedLabels);
      METRIC_TARGET_FALLBACK = normalizeStringMap(cfg.metricTargetFallback, QUALITY_CONFIG_DEFAULTS.metricTargetFallback);
      const lowerBoundLabels = normalizeStringArray(cfg.metricLowerBoundRedLabels, QUALITY_CONFIG_DEFAULTS.metricLowerBoundRedLabels);
      METRIC_LOWER_BOUND_RED_LABELS = new Set(lowerBoundLabels.map(item => normalizeQualityLabelText(item)));
    } catch (_) {
      QA_ALLOWED_LABELS = [...QUALITY_CONFIG_DEFAULTS.qaAllowedLabels];
      QA_LABEL_ALIAS_GROUPS = [...QUALITY_CONFIG_DEFAULTS.qaLabelAliasGroups];
      METRIC_ALLOWED_LABELS = [...QUALITY_CONFIG_DEFAULTS.metricAllowedLabels];
      METRIC_TARGET_FALLBACK = { ...QUALITY_CONFIG_DEFAULTS.metricTargetFallback };
      METRIC_LOWER_BOUND_RED_LABELS = new Set(
        (QUALITY_CONFIG_DEFAULTS.metricLowerBoundRedLabels || []).map(item => normalizeQualityLabelText(item))
      );
    }
  })();

  return qualityConfigReadyPromise;
}

function getQualityLabelAliases(label) {
  const target = normalizeQualityLabelText(label);
  for (const group of QA_LABEL_ALIAS_GROUPS) {
    const normalizedGroup = group.map(item => normalizeQualityLabelText(item));
    if (normalizedGroup.includes(target)) {
      return group;
    }
  }
  return [label];
}

function buildMetricFallbackTargetMap() {
  const map = new Map();
  Object.entries(METRIC_TARGET_FALLBACK).forEach(([label, value]) => {
    const key = normalizeQualityLabelText(label);
    if (!key) return;
    map.set(key, String(value == null ? '' : value).trim());
  });
  return map;
}

function buildTableHtml(rows, columns, options = {}) {
  const dataRows = Array.isArray(rows) ? rows : [];
  const cols = Array.isArray(columns) ? columns : [];
  if (cols.length === 0) {
    return '<div class="text-muted">暂无数据</div>';
  }

  const headerRows = Array.isArray(options.headerRows) ? options.headerRows : [];
  const getDataCellClass = typeof options.getDataCellClass === 'function' ? options.getDataCellClass : null;
  const formatDataCellValue = typeof options.formatDataCellValue === 'function' ? options.formatDataCellValue : null;

  const renderDataRow = (row) => `
    <tr>
      ${columns.map(col => {
        const className = getDataCellClass ? String(getDataCellClass(row, col, row[col]) || '').trim() : '';
        const classAttr = className ? ` class="${escapeHtml(className)}"` : '';
        const displayValue = formatDataCellValue
          ? formatDataCellValue(row, col, row[col])
          : formatCellValue(col, row[col]);
        if (col === 'projectSeq') {
          const seqText = escapeHtml(normalizeCellValue(displayValue));
          const rowId = Number(row && row.id || 0);
          if (Number.isFinite(rowId) && rowId > 0) {
            return `<td${classAttr}><a href="project_detail.html?id=${rowId}">${seqText}</a></td>`;
          }
          return `<td${classAttr}>${seqText}</td>`;
        }
        return `<td${classAttr}>${escapeHtml(normalizeCellValue(displayValue))}</td>`;
      }).join('')}
    </tr>
  `;

  const renderHeaderRow = (row) => {
    const classAttr = row && row.className ? ` class="${escapeHtml(row.className)}"` : '';
    const values = row && row.values && typeof row.values === 'object' ? row.values : {};
    return `
      <tr${classAttr}>
        ${columns.map(col => `<th>${escapeHtml(normalizeCellValue(values[col]))}</th>`).join('')}
      </tr>
    `;
  };

  return `
    <table class="table table-sm table-bordered align-middle mb-0 quality-sticky-table">
      <thead class="table-light">
        <tr>
          ${cols.map(col => `<th>${escapeHtml(col)}</th>`).join('')}
        </tr>
        ${headerRows.map(renderHeaderRow).join('')}
      </thead>
      <tbody>
        ${dataRows.length
          ? dataRows.map(renderDataRow).join('')
          : `<tr><td colspan="${cols.length}" class="text-muted text-center">暂无数据</td></tr>`}
      </tbody>
    </table>
  `;
}

function applyQualityStickyHeaderOffset(wrapId) {
  const wrap = document.getElementById(wrapId);
  if (!wrap) return;

  const table = wrap.querySelector('table.quality-sticky-table');
  const firstHeaderRow = table ? table.querySelector('thead tr:first-child') : null;
  if (!table || !firstHeaderRow) return;

  const rowHeight = Math.ceil(firstHeaderRow.getBoundingClientRect().height || 0);
  if (rowHeight > 0) {
    table.style.setProperty('--quality-sticky-second-top', `${rowHeight}px`);
  }
}

function collectMetricTargetValuesFromProjects(projects) {
  const result = new Map();
  const fallbackMap = buildMetricFallbackTargetMap();

  fallbackMap.forEach((value, key) => {
    if (!key || !value) return;
    result.set(key, value);
  });

  const list = Array.isArray(projects) ? projects : [];

  list.forEach(project => {
    const meta = project && project.qualityReportColumnMeta && typeof project.qualityReportColumnMeta === 'object'
      ? project.qualityReportColumnMeta
      : null;
    if (!meta) return;

    Object.entries(meta).forEach(([label, detail]) => {
      const normalizedLabel = normalizeQualityLabelText(label);
      if (!normalizedLabel) return;

      const value = detail && typeof detail === 'object'
        ? String(detail.targetValue == null ? '' : detail.targetValue).trim()
        : '';
      if (!value) return;
      result.set(normalizedLabel, value);
    });
  });

  return result;
}

function buildMetricTargetHeaderRow(columns, targetValueMap) {
  const values = {};
  const map = targetValueMap instanceof Map ? targetValueMap : new Map();
  let hasAnyTarget = false;

  columns.forEach(col => {
    const key = normalizeQualityLabelText(col);
    const value = map.get(key) || '';
    values[col] = value;
    if (value) hasAnyTarget = true;
  });

  if (!hasAnyTarget) return null;

  const markerColumn = ['projectSeq', '项目名称', 'id']
    .find(col => columns.includes(col)) || columns[0];
  values[markerColumn] = '目标值';

  return {
    className: 'table-meta-row',
    values
  };
}

function normalizeMetricRows(rows) {
  const list = Array.isArray(rows) ? rows : [];
  return list.map(row => row && typeof row === 'object' ? { ...row } : {});
}

function dedupeMetricColumns(columns) {
  const list = Array.isArray(columns) ? [...columns] : [];
  return list.filter(col => col !== 'projectName');
}

function parseMetricNumber(text) {
  const raw = String(text == null ? '' : text).trim();
  if (!raw) return null;
  const normalized = raw.replace(/,/g, '').replace(/％/g, '%');
  const match = normalized.match(/-?\d+(?:\.\d+)?/);
  if (!match) return null;
  const value = Number(match[0]);
  return Number.isFinite(value) ? value : null;
}

function isPercentLikeTarget(targetText) {
  const text = String(targetText == null ? '' : targetText);
  return /%|％|百分比|率/i.test(text);
}

function normalizeMetricValueForTarget(valueText, targetText) {
  const valueNum = parseMetricNumber(valueText);
  if (valueNum == null) return null;

  if (!isPercentLikeTarget(targetText)) return valueNum;

  const rawValue = String(valueText == null ? '' : valueText);
  const valueHasPercent = /%|％/.test(rawValue);
  if (valueHasPercent) return valueNum;

  // 百分比目标下，若原值是小数（如 0.12），按 12% 处理
  if (Math.abs(valueNum) <= 1) return valueNum * 100;
  return valueNum;
}

function formatMetricValueByTarget(column, value, targetMap) {
  const raw = normalizeCellValue(value);
  const key = normalizeQualityLabelText(column);
  const target = targetMap instanceof Map ? (targetMap.get(key) || '') : '';

  if (!target || !isPercentLikeTarget(target)) {
    return formatCellValue(column, value);
  }

  const normalized = normalizeMetricValueForTarget(raw, target);
  if (normalized == null) {
    return formatCellValue(column, value);
  }

  return `${normalized.toFixed(2)}%`;
}

function parseRangeRule(targetText) {
  const t = String(targetText || '').trim().replace(/\s+/g, '');
  if (!t) return null;
  const m = t.match(/^([\[\(\（])([^,，]+)[,，]([^\]\)\）]+)([\]\)\）])$/);
  if (!m) return null;

  const leftRaw = String(m[2] || '').trim().toLowerCase();
  const rightRaw = String(m[3] || '').trim().toLowerCase();

  const leftInfinity = leftRaw.includes('∞') || leftRaw.includes('inf');
  const rightInfinity = rightRaw.includes('∞') || rightRaw.includes('inf');
  const min = leftInfinity ? Number.NEGATIVE_INFINITY : parseMetricNumber(leftRaw);
  const max = rightInfinity ? Number.POSITIVE_INFINITY : parseMetricNumber(rightRaw);

  if (!leftInfinity && min == null) return null;
  if (!rightInfinity && max == null) return null;

  return {
    type: 'range',
    min,
    max,
    leftInclusive: m[1] === '[' || m[1] === '【',
    rightInclusive: m[4] === ']' || m[4] === '】'
  };
}

function parseCompareRule(targetText) {
  const raw = String(targetText || '').trim().replace(/％/g, '%');
  if (!raw) return null;
  const compact = raw.replace(/\s+/g, '');

  const eq = compact.match(/(?:=|等于)(-?\d+(?:\.\d+)?)/);
  if (eq) {
    return { type: 'eq', value: Number(eq[1]) };
  }

  const gte = compact.match(/(?:>=|≥|大于等于)(-?\d+(?:\.\d+)?)/);
  if (gte) {
    return { type: 'gte', value: Number(gte[1]) };
  }

  const lte = compact.match(/(?:<=|≤|小于等于)(-?\d+(?:\.\d+)?)/);
  if (lte) {
    return { type: 'lte', value: Number(lte[1]) };
  }

  const gt = compact.match(/(?:>|大于)(-?\d+(?:\.\d+)?)/);
  if (gt) {
    return { type: 'gt', value: Number(gt[1]) };
  }

  const lt = compact.match(/(?:<|小于)(-?\d+(?:\.\d+)?)/);
  if (lt) {
    return { type: 'lt', value: Number(lt[1]) };
  }

  if (/评审率\d+%?/i.test(compact)) {
    const n = parseMetricNumber(compact);
    if (n != null) return { type: 'eq', value: n };
  }

  return null;
}

function isOutOfMetricTarget(column, valueText, targetText) {
  const target = String(targetText == null ? '' : targetText).trim();
  if (!target || target === '-' || target === '—') return false;

  const normalizedColumn = normalizeQualityLabelText(column);
  const value = normalizeMetricValueForTarget(valueText, target);
  if (value == null) return false;

  if (METRIC_LOWER_BOUND_RED_LABELS.has(normalizedColumn)) {
    const targetNum = parseMetricNumber(target);
    if (targetNum == null) return false;
    return value < targetNum;
  }

  const rangeRule = parseRangeRule(target);
  if (rangeRule) {
    const leftOk = rangeRule.leftInclusive ? value >= rangeRule.min : value > rangeRule.min;
    const rightOk = rangeRule.rightInclusive ? value <= rangeRule.max : value < rangeRule.max;
    return !(leftOk && rightOk);
  }

  const rule = parseCompareRule(target);
  if (!rule) return false;

  if (rule.type === 'eq') return value !== rule.value;
  if (rule.type === 'gte') return value < rule.value;
  if (rule.type === 'lte') return value > rule.value;
  if (rule.type === 'gt') return value <= rule.value;
  if (rule.type === 'lt') return value >= rule.value;
  return false;
}

function getMetricDataCellClass(column, value, targetMap) {
  const text = String(value == null ? '' : value).trim();
  if (!text) return '';

  const normalized = normalizeQualityLabelText(column);
  if (!normalized) return '';

  const ignored = new Set([
    normalizeQualityLabelText('id'),
    normalizeQualityLabelText('projectSeq'),
    normalizeQualityLabelText('项目名称'),
    normalizeQualityLabelText('是否统计')
  ]);
  if (ignored.has(normalized)) return '';

  const target = targetMap instanceof Map ? (targetMap.get(normalized) || '') : '';
  if (!target) return '';
  return isOutOfMetricTarget(column, text, target) ? 'table-cell-alert' : '';
}

function pickColumns(rows, preferredColumns, allowedLabels = []) {
  const first = rows && rows[0] ? rows[0] : {};
  const allKeys = Object.keys(first).filter(k => k !== '_id');
  const selected = preferredColumns.filter(k => allKeys.includes(k));
  const allowedSet = new Set((allowedLabels || []).map(normalizeQualityLabelText));

  allKeys.forEach(k => {
    if (selected.includes(k)) return;
    const nk = normalizeQualityLabelText(k);
    if (!nk) return;
    if (!allowedSet.size || allowedSet.has(nk)) {
      selected.push(k);
    }
  });

  return selected;
}

async function fetchJson(url) {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`请求失败: ${res.status}`);
  return res.json();
}

function getQualityCheckRowsFromProject(project) {
  const qualityData = project && typeof project.qualityData === 'object'
    ? project.qualityData
    : (project && project.projectQuality && typeof project.projectQuality === 'object' ? project.projectQuality : {});
  return Array.isArray(qualityData.qualityCheckRows) ? qualityData.qualityCheckRows : [];
}

function getProjectQaValue(project) {
  const raw = project && project.rawData && typeof project.rawData === 'object' ? project.rawData : {};
  return String(project && (project.qa || raw.QA || raw.qa) || '').trim();
}

function filterProjectsByQa(projects, qaValue) {
  const target = String(qaValue || '').trim();
  const list = Array.isArray(projects) ? projects : [];
  if (!target) return list;
  return list.filter(project => getProjectQaValue(project) === target);
}

function buildProjectQaMap(projects) {
  const map = new Map();
  (Array.isArray(projects) ? projects : []).forEach(project => {
    const seq = String(project && project.projectSeq || '').trim();
    if (!seq) return;
    const qa = getProjectQaValue(project);
    if (!qa) return;
    if (!map.has(seq)) {
      map.set(seq, qa);
    }
  });
  return map;
}

function normalizeMetricRowsWithQa(rows, projectQaMap) {
  const list = normalizeMetricRows(rows);
  const qaMap = projectQaMap instanceof Map ? projectQaMap : new Map();
  return list.map(row => {
    const next = row && typeof row === 'object' ? { ...row } : {};
    const seq = String(next.projectSeq || '').trim();
    const qa = String(next.QA || '').trim() || (seq ? String(qaMap.get(seq) || '').trim() : '');
    next.QA = qa;
    return next;
  });
}

function filterMetricRowsByQa(rows, qaValue) {
  const target = String(qaValue || '').trim();
  const list = Array.isArray(rows) ? rows : [];
  if (!target) return list;
  return list.filter(row => String(row && row.QA || '').trim() === target);
}

function getSelectedQaFilterValue() {
  const select = document.getElementById('qaFilterSelect');
  return String(select && select.value || '').trim();
}

function getQualityCheckValueByLabel(rows, label) {
  const aliases = getQualityLabelAliases(label).map(item => normalizeQualityLabelText(item));
  const matched = (rows || []).find(item => aliases.includes(normalizeQualityLabelText(item && item.label)));
  return matched ? String(matched.value == null ? '' : matched.value).trim() : '';
}

function buildQaRowsFromProjects(projects) {
  const list = sortProjectsKeepOriginalOrderWithRecentTop(projects);

  const dedup = new Map();
  list.forEach(project => {
    const projectSeq = String(project && project.projectSeq || '').trim();
    const key = projectSeq || `id:${String(project && project.id || '')}`;
    if (!key || dedup.has(key)) return;

    const rows = getQualityCheckRowsFromProject(project);
    const record = {
      id: Number(project && project.id || 0),
      projectSeq,
      项目名称: String(project && (project.name || project.projectName) || '').trim(),
      QA: getProjectQaValue(project)
    };

    QA_ALLOWED_LABELS.forEach(label => {
      record[label] = getQualityCheckValueByLabel(rows, label);
    });

    const processCompliance = getQualityCheckValueByLabel(rows, '过程符合度');
    record['过程符合度'] = processCompliance;

    const filledQaFieldCount = QA_ALLOWED_LABELS
      .filter(label => {
        const normalized = normalizeQualityLabelText(label);
        return normalized !== normalizeQualityLabelText('过程符合度')
          && normalized !== normalizeQualityLabelText('备注');
      })
      .filter(label => String(record[label] || '').trim() !== '').length;

    if (filledQaFieldCount < 2) {
      return;
    }

    record['是否统计'] = 'Y';

    dedup.set(key, record);
  });

  return Array.from(dedup.values());
}

async function loadQaTable() {
  const wrap = document.getElementById('qaTableWrap');
  if (!wrap) return;
  wrap.innerHTML = '<div class="text-muted">加载中...</div>';

  try {
    await ensureQualityConfigLoaded();
    const projects = await fetchJson(`${API_URL}/projects`);
    const selectedQa = getSelectedQaFilterValue();
    const filteredProjects = filterProjectsByQa(projects, selectedQa);
    const rows = buildQaRowsFromProjects(filteredProjects);
    const columns = pickColumns(rows, ['id', 'projectSeq', '项目名称', '过程符合度', 'QA'], QA_ALLOWED_LABELS);
    wrap.innerHTML = buildTableHtml(rows, columns);
    applyQualityStickyHeaderOffset('qaTableWrap');
  } catch (err) {
    wrap.innerHTML = `<div class="text-danger">加载失败: ${escapeHtml(err.message || err)}</div>`;
  }
}

async function loadMetricTable() {
  const wrap = document.getElementById('metricTableWrap');
  if (!wrap) return;
  wrap.innerHTML = '<div class="text-muted">加载中...</div>';

  try {
    await ensureQualityConfigLoaded();
    const [data, projects] = await Promise.all([
      fetchJson(`${API_URL}/quality-metrics?limit=5000`),
      fetchJson(`${API_URL}/projects`)
    ]);
    const qaMap = buildProjectQaMap(projects);
    const selectedQa = getSelectedQaFilterValue();
    const rows = filterMetricRowsByQa(
      normalizeMetricRowsWithQa(Array.isArray(data.rows) ? data.rows : [], qaMap),
      selectedQa
    );
    const columns = dedupeMetricColumns(
      pickColumns(rows, ['id', 'projectSeq', '项目名称', '过程符合度', 'QA'], METRIC_ALLOWED_LABELS)
    );
    const targetMap = collectMetricTargetValuesFromProjects(projects);
    const targetRow = buildMetricTargetHeaderRow(columns, targetMap);
    wrap.innerHTML = buildTableHtml(rows, columns, {
      headerRows: targetRow ? [targetRow] : [],
      getDataCellClass: (row, col, value) => getMetricDataCellClass(col, value, targetMap),
      formatDataCellValue: (row, col, value) => formatMetricValueByTarget(col, value, targetMap)
    });
    applyQualityStickyHeaderOffset('metricTableWrap');
  } catch (err) {
    wrap.innerHTML = `<div class="text-danger">加载失败: ${escapeHtml(err.message || err)}</div>`;
  }
}

function renderPreview(wrapId, rows, preferredColumns) {
  const wrap = document.getElementById(wrapId);
  if (!wrap) return;
  const list = Array.isArray(rows) ? rows.slice(0, 10) : [];
  const allowed = wrapId === 'qaPreviewWrap' ? QA_ALLOWED_LABELS : METRIC_ALLOWED_LABELS;
  const columns = pickColumns(list, preferredColumns, allowed);
  wrap.innerHTML = buildTableHtml(list, columns);
  applyQualityStickyHeaderOffset(wrapId);
}

async function loadQualityOverview() {
  try {
    await ensureQualityConfigLoaded();
    const [projects, metricData] = await Promise.all([
      fetchJson(`${API_URL}/projects`),
      fetchJson(`${API_URL}/quality-metrics?limit=5000`)
    ]);

    const selectedQa = getSelectedQaFilterValue();

    const filteredProjects = filterProjectsByQa(projects, selectedQa);
    const qaRows = buildQaRowsFromProjects(filteredProjects);

    const qaMap = buildProjectQaMap(projects);
    const metricRowsWithQa = normalizeMetricRowsWithQa(Array.isArray(metricData.rows) ? metricData.rows : [], qaMap);
    const metricRows = filterMetricRowsByQa(metricRowsWithQa, selectedQa);

    const qaY = qaRows.filter(r => String(r['是否统计'] || '') === 'Y').length;
    const metricY = metricRows.filter(r => String(r['是否统计'] || '') === 'Y').length;

    const qaTotalEl = document.getElementById('qaTotalCount');
    const qaYEl = document.getElementById('qaStatYCount');
    const metricTotalEl = document.getElementById('metricTotalCount');
    const metricYEl = document.getElementById('metricStatYCount');

    if (qaTotalEl) qaTotalEl.textContent = String(qaRows.length);
    if (qaYEl) qaYEl.textContent = String(qaY);
    if (metricTotalEl) metricTotalEl.textContent = String(metricRows.length);
    if (metricYEl) metricYEl.textContent = String(metricY);

    renderPreview('qaPreviewWrap', qaRows, ['id', 'projectSeq', '项目名称', '过程符合度', 'QA']);
    renderPreview('metricPreviewWrap', metricRows, ['id', 'projectSeq', '项目名称', '过程符合度', 'QA']);
  } catch (err) {
    const qaWrap = document.getElementById('qaPreviewWrap');
    const metricWrap = document.getElementById('metricPreviewWrap');
    const msg = `<div class="text-danger">加载失败: ${escapeHtml(err.message || err)}</div>`;
    if (qaWrap) qaWrap.innerHTML = msg;
    if (metricWrap) metricWrap.innerHTML = msg;
  }
}

document.addEventListener('DOMContentLoaded', () => {
  const pageType = String(document.body?.dataset?.summaryPage || '').trim();

  if (pageType === 'quality') {
    const qaFilter = document.getElementById('qaFilterSelect');
    if (qaFilter) {
      qaFilter.addEventListener('change', () => {
        loadQualityOverview();
      });
    }
    loadQualityOverview();
    return;
  }

  if (pageType === 'quality-qa') {
    const qaFilter = document.getElementById('qaFilterSelect');
    if (qaFilter) {
      qaFilter.addEventListener('change', () => {
        loadQaTable();
      });
    }
    loadQaTable();
    const btn = document.getElementById('refreshQaBtn');
    if (btn) btn.addEventListener('click', loadQaTable);
    return;
  }

  if (pageType === 'quality-metric') {
    const qaFilter = document.getElementById('qaFilterSelect');
    if (qaFilter) {
      qaFilter.addEventListener('change', () => {
        loadMetricTable();
      });
    }
    loadMetricTable();
    const btn = document.getElementById('refreshMetricBtn');
    if (btn) btn.addEventListener('click', loadMetricTable);
  }
});
