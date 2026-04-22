// 自动计算实际总工作量
function bindActualWorkloadAutoSum() {
  const tbody = document.getElementById('actualWorkloadBody');
  const addBtn = document.getElementById('addActualWorkloadRowBtn');
  const devTestSum = document.getElementById('actualWorkloadDevTestSum');
  const mgmtImplSum = document.getElementById('actualWorkloadMgmtImplSum');
  const totalSum = document.getElementById('actualWorkloadTotalSum');
  const devTestDiffRate = document.getElementById('workloadDevTestDiffRate');
  const mgmtImplDiffRate = document.getElementById('workloadMgmtImplDiffRate');
  const totalDiffRate = document.getElementById('workloadTotalDiffRate');
  const estDevTestInput = document.getElementById('workloadDevTestInput');
  const estMgmtImplInput = document.getElementById('workloadMgmtImplInput');
  const estTotalInput = document.getElementById('workloadTotalInput');
  if (!tbody || !addBtn) return;
  if (tbody.dataset.boundActualWorkload === '1') return;
  tbody.dataset.boundActualWorkload = '1';

  function createRow(rowData = {}) {
    const row = normalizeActualWorkloadRow(rowData);
    const tr = document.createElement('tr');
    tr.innerHTML = `
      <td style="width:20%;"><input type="text" class="form-control form-control-sm"></td>
      <td style="width:20%;"><input type="number" class="form-control form-control-sm" min="0" step="0.1" value=""></td>
      <td style="width:20%;"><input type="number" class="form-control form-control-sm" min="0" step="0.1" value=""></td>
      <td style="width:20%;"><input type="number" class="form-control form-control-sm" readonly></td>
      <td style="width:20%;"><button type="button" class="btn btn-outline-danger btn-sm">删除</button></td>
    `;
    const [deadline, devTest, mgmtImpl, total, delBtn] = tr.querySelectorAll('input,button');
    deadline.value = row.deadline;
    devTest.value = row.devTest;
    mgmtImpl.value = row.mgmtImpl;
    total.value = row.total;

    function updateTotal() {
      const v1 = parseFloat(devTest.value) || 0;
      const v2 = parseFloat(mgmtImpl.value) || 0;
      total.value = (v1 + v2).toFixed(2);
      updateAll();
    }
    devTest.addEventListener('input', updateTotal);
    mgmtImpl.addEventListener('input', updateTotal);
    delBtn.addEventListener('click', () => {
      tr.remove();
      updateAll();
    });
    updateTotal();
    return tr;
  }

  function updateAll() {
    const rows = Array.from(tbody.querySelectorAll('tr'));
    let sumDevTest = 0;
    let sumMgmtImpl = 0;
    let sumTotal = 0;

    rows.forEach(tr => {
      const tds = tr.querySelectorAll('td');
      const devTest = parseFloat(tds[1]?.querySelector('input')?.value) || 0;
      const mgmtImpl = parseFloat(tds[2]?.querySelector('input')?.value) || 0;
      const total = parseFloat(tds[3]?.querySelector('input')?.value) || 0;
      sumDevTest += devTest;
      sumMgmtImpl += mgmtImpl;
      sumTotal += total;
    });

    if (devTestSum) devTestSum.value = sumDevTest.toFixed(2);
    if (mgmtImplSum) mgmtImplSum.value = sumMgmtImpl.toFixed(2);
    if (totalSum) totalSum.value = sumTotal.toFixed(2);

    function calcDiff(actual, est) {
      if (!est) return '';
      return (((actual - est) / est) * 100).toFixed(2) + '%';
    }

    const est1 = parseFloat(estDevTestInput?.value) || 0;
    const est2 = parseFloat(estMgmtImplInput?.value) || 0;
    const estTotal = parseFloat(estTotalInput?.value) || 0;
    if (devTestDiffRate) devTestDiffRate.value = calcDiff(sumDevTest, est1);
    if (mgmtImplDiffRate) mgmtImplDiffRate.value = calcDiff(sumMgmtImpl, est2);
    if (totalDiffRate) totalDiffRate.value = calcDiff(sumTotal, estTotal);
  }

  addBtn.addEventListener('click', () => {
    const tr = createRow({});
    tbody.appendChild(tr);
    tr.querySelector('input')?.focus();
  });

  const estimate = resolveWorkloadEstimate(currentProject || {});
  if (estDevTestInput) estDevTestInput.value = estimate.devTest;
  if (estMgmtImplInput) estMgmtImplInput.value = estimate.mgmtImpl;
  if (estTotalInput) estTotalInput.value = estimate.total;

  const storedRows = resolveActualWorkloadRows(currentProject || {});
  tbody.innerHTML = '';
  if (storedRows.length) {
    storedRows.forEach(row => tbody.appendChild(createRow(row)));
  } else {
    tbody.appendChild(createRow({}));
  }

  if (estDevTestInput) estDevTestInput.addEventListener('input', updateAll);
  if (estMgmtImplInput) estMgmtImplInput.addEventListener('input', updateAll);
  if (estTotalInput) estTotalInput.addEventListener('input', updateAll);
  updateAll();
}
// 自动计算总工作量
function bindInternalWorkloadAutoSum() {
  const devTestInput = document.getElementById('workloadDevTestInput');
  const mgmtImplInput = document.getElementById('workloadMgmtImplInput');
  const totalInput = document.getElementById('workloadTotalInput');
  if (!devTestInput || !mgmtImplInput || !totalInput) return;
  function updateTotal() {
    const v1 = parseFloat(devTestInput.value) || 0;
    const v2 = parseFloat(mgmtImplInput.value) || 0;
    totalInput.value = (v1 + v2).toFixed(2);
  }
  devTestInput.addEventListener('input', updateTotal);
  mgmtImplInput.addEventListener('input', updateTotal);
  // 初始化
  updateTotal();
}
const API_URL = '/api';
let currentProject = null;
let preSalesUploadAvailable = null;
let externalUploadAvailable = null;
let preSalesPreviewCollapsed = true;
let externalPreviewCollapsed = true;
let autoSaveTimer = null;
let autoSaveInFlight = false;
let autoSaveQueued = false;
let suppressAutoSave = true;

function getProjectIdFromQuery() {
  const params = new URLSearchParams(window.location.search);
  return Number(params.get('id')) || null;
}

function escapeHtml(text) {
  const div = document.createElement('div');
  div.textContent = text == null ? '' : String(text);
  return div.innerHTML;
}

function normalizeDisplayFileName(name) {
  const raw = String(name || '');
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

  const looksMojibake = /Ã.|Â.|æ|ç|é|è|å|ä|ö|ø|ù|û/.test(raw);
  if (!looksMojibake) return raw;

  try {
    const bytes = new Uint8Array(Array.from(raw, ch => ch.charCodeAt(0) & 0xff));
    const decoded = new TextDecoder('utf-8', { fatal: false }).decode(bytes);
    if (decoded && !decoded.includes('�')) return fixKnownGarbledTerms(decoded);
    return fixKnownGarbledTerms(raw);
  } catch (_) {
    return fixKnownGarbledTerms(raw);
  }
}

function normalizeDisplayText(text) {
  const raw = String(text == null ? '' : text);
  if (!raw) return raw;

  const noHtml = raw.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim();
  return normalizeDisplayFileName(noHtml || raw);
}

const BASIC_INFO_FIELDS = [
  { key: 'projectSeq', label: '项目序号' },
  { key: 'contractNo', label: '合同号' },
  { key: 'name', label: '项目名称/合同名称' },
  { key: 'status', label: '项目状态', type: 'select', options: ['执行中', '质保期', '有偿维护期', '已过有偿维护期'] },
  { key: 'projectCostNo', label: '项目成本号' },
  { key: 'regionalMarketManager', label: '区域中心市场经理' },
  { key: 'preSalesSupport', label: '交付中心售前支持' },
  { key: 'regionalPM', label: '区域中心项目经理' },
  { key: 'deliveryPM', label: '交付中心项目经理' },
  { key: 'techManager', label: '技术经理' },
  { key: 'projectType', label: '项目类型' },
  { key: 'contractTotalAmount', label: '合同总金额' },
  { key: 'systemIntegrationAmount', label: '系统集成部分合同金额' },
  { key: 'agreedSharedCost', label: '跟中心确认的分摊成本' },
  { key: 'estimatedManMonths', label: '项目预估工时（人月）' },
  { key: 'affiliatedRegion', label: '归属区域中心' },
  { key: 'country', label: '国家' },
  { key: 'contractProductModel', label: '合同产品型号' },
  { key: 'productLine', label: '所属产品线' },
  { key: 'buyer', label: '购买方' },
  { key: 'endUser', label: '最终用户' },
  { key: 'industry', label: '行业（海关，安全）' },
  { key: 'salesMethod', label: '销售方式' },
  { key: 'contractSignDate', label: '合同签订日期' },
  { key: 'deliveryDate', label: '项目交付时间' },
  { key: 'handoverAfterSaleDate', label: '移交售后时间' },
  { key: 'aftersaleContact', label: '售后接口人' },
  { key: 'warrantyStartDate', label: '质保开始时间' },
  { key: 'warrantyEndDate', label: '质保截止时间' },
  { key: 'warrantyPeriod', label: '质保期（天）' },
  { key: 'paidMaintenanceStart', label: '有偿维护开始时间' },
  { key: 'paidMaintenanceEnd', label: '有偿维护截止时间' },
  { key: 'paidMaintenancePeriod', label: '有偿维护期（天）' },
  { key: 'paidMaintenanceAmount', label: '有偿维护期金额' },
  { key: 'projectSummary', label: '项目简介（含项目范围）', type: 'textarea', rows: 3 },
  { key: 'relatedEquipment', label: '关联大设备名称及数量' },
  { key: 'installAddress', label: '安装地址' },
  { key: 'upgradeNotes', label: '升级关联说明', type: 'textarea', rows: 2 },
  { key: 'remarks', label: '备注', type: 'textarea', rows: 2 },
  { key: 'svnGreen', label: 'SVN地址-绿区' },
  { key: 'svnRed', label: 'SVN地址-红区' },
  { key: 'nasPath', label: 'Nas路径（现场版本发布）' },
  { key: 'jiraProjectName', label: 'JIRA项目名称' },
  { key: 'manhourProjectName', label: '工时项目名称' }
];

function resolveBasicFieldValue(project, field) {
  if (!project || !field) return '';

  const directValue = project[field.key];
  if (directValue !== undefined && directValue !== null) {
    return typeof directValue === 'object' ? JSON.stringify(directValue) : String(directValue);
  }

  const raw = project.rawData && typeof project.rawData === 'object' ? project.rawData : {};
  const rawValue = raw[field.label];
  if (rawValue !== undefined && rawValue !== null) {
    return typeof rawValue === 'object' ? JSON.stringify(rawValue) : String(rawValue);
  }

  return '';
}

function renderBasicFieldInput(field, value) {
  const escapedKey = escapeHtml(field.key);
  const escapedValue = escapeHtml(value);

  if (field.type === 'textarea') {
    const rows = Number(field.rows) > 0 ? Number(field.rows) : 2;
    return `<textarea class="form-control form-control-sm" rows="${rows}" data-basic-field="${escapedKey}">${escapedValue}</textarea>`;
  }

  if (field.type === 'select') {
    const options = Array.isArray(field.options) ? field.options : [];
    const normalizedValue = String(value || '');
    const hasCurrentValue = options.includes(normalizedValue);
    const mergedOptions = hasCurrentValue || !normalizedValue
      ? options
      : [normalizedValue, ...options];

    return `<select class="form-select form-select-sm" data-basic-field="${escapedKey}">${mergedOptions
      .map(option => {
        const selected = String(option) === normalizedValue ? ' selected' : '';
        return `<option value="${escapeHtml(option)}"${selected}>${escapeHtml(option)}</option>`;
      })
      .join('')}</select>`;
  }

  return `<input type="text" class="form-control form-control-sm" data-basic-field="${escapedKey}" value="${escapedValue}">`;
}

function renderBasicFields(project) {
  const body = document.getElementById('basicFieldsBody');
  if (!body) return;

  body.innerHTML = BASIC_INFO_FIELDS.length
    ? BASIC_INFO_FIELDS
      .map(field => {
        const value = resolveBasicFieldValue(project, field);
        return `<tr><td>${escapeHtml(field.label)}</td><td>${renderBasicFieldInput(field, value)}</td></tr>`;
      })
      .join('')
    : '<tr><td colspan="2" class="text-muted">无可展示字段</td></tr>';
}

function collectBasicFieldValuesFromForm() {
  const values = {};
  BASIC_INFO_FIELDS.forEach(field => {
    const input = document.querySelector(`[data-basic-field="${field.key}"]`);
    values[field.key] = input ? String(input.value || '').trim() : '';
  });
  return values;
}

function buildRawDataFromBasicFields(project, basicValues) {
  const raw = project && project.rawData && typeof project.rawData === 'object'
    ? { ...project.rawData }
    : {};

  BASIC_INFO_FIELDS.forEach(field => {
    raw[field.label] = basicValues[field.key] || '';
  });

  return raw;
}

function buildExcelColumnsFromBasicFields(rawData, previousColumns) {
  const orderedLabels = BASIC_INFO_FIELDS.map(field => field.label);
  const existingColumns = Array.isArray(previousColumns) ? previousColumns : Object.keys(rawData || {});
  const extras = existingColumns.filter(key => !orderedLabels.includes(key));
  return [...orderedLabels, ...extras];
}

function refreshDetailHeader() {
  const titleEl = document.getElementById('detailTitle');
  const seqEl = document.getElementById('detailSeq');
  if (titleEl) titleEl.textContent = currentProject?.name || '项目详情';
  if (seqEl) seqEl.textContent = currentProject?.projectSeq || '-';
}

function buildSettlementSummaryFromTable(preSalesCostTable) {
  const s = preSalesCostTable && typeof preSalesCostTable === 'object' ? preSalesCostTable.internalSettlement : null;
  if (!s || typeof s !== 'object') return '';

  const beforeCny = normalizeDisplayText(s?.before?.CNY || '-');
  const beforeUsd = normalizeDisplayText(s?.before?.USD || '-');
  const afterCny = normalizeDisplayText(s?.after?.CNY || '-');
  const afterUsd = normalizeDisplayText(s?.after?.USD || '-');

  return [
    '内部结算成本（Excel解析）',
    `折扣前：人民币 ${beforeCny}；美元 ${beforeUsd}`,
    `折扣后：人民币 ${afterCny}；美元 ${afterUsd}`
  ].join('\n');
}

function stripSettlementSummary(text) {
  const normalizedText = String(text || '')
    .split(/\r?\n/)
    .map(line => normalizeDisplayFileName(line))
    .join('\n');

  let cleaned = normalizedText
    .replace(/\n?内部结算成本（Excel解析）[\s\S]*$/m, '')
    .replace(/\n?折扣前：人民币\s*[^\n]*\n折扣后：人民币\s*[^\n]*$/m, '')
    // 历史乱码（字符被替换为 ?）的摘要块
    .replace(/\n?\?{4,}\(Excel\?{2,}\)[\s\S]*$/m, '')
    .replace(/\n?\?{2,}[:：]\?{2,}\s*[\d.,-]+;\?{2,}\s*[\d.,-]*\n\?{2,}[:：]\?{2,}\s*[\d.,-]+;\?{2,}\s*[\d.,-]*$/m, '')
    .trim();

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

function resolveCostSections(project) {
  const raw = project && project.rawData && typeof project.rawData === 'object' ? project.rawData : {};
  const legacy = project ? project.projectCost : null;
  let preSalesCost = '';
  let externalCost = '';
  let internalCostBaseline = '';

  if (legacy && typeof legacy === 'object') {
    preSalesCost = String(legacy.preSalesCost || project.preSalesCost || raw['售前成本'] || '');
    externalCost = String(legacy.externalCost || project.externalCost || raw['对外成本'] || '');
    internalCostBaseline = String(legacy.internalCostBaseline || project.internalCostBaseline || raw['对内成本基线'] || '');
  } else {
    preSalesCost = String(project?.preSalesCost || raw['售前成本'] || '');
    externalCost = String(project?.externalCost || raw['对外成本'] || '');
    internalCostBaseline = String(project?.internalCostBaseline || raw['对内成本基线'] || '');
  }

  const cleanedPreSales = stripSettlementSummary(preSalesCost);
  const cleanedInternal = stripSettlementSummary(internalCostBaseline);

  return {
    preSalesCost: cleanedPreSales,
    externalCost,
    internalCostBaseline: cleanedInternal
  };
}

function normalizeExternalBreakdownRow(row) {
  const src = row && typeof row === 'object' ? row : {};
  return {
    deadline: String(src.deadline || ''),
    materialCost: String(src.materialCost || ''),
    indirectFee: String(src.indirectFee || ''),
    carryoverDirectFee: String(src.carryoverDirectFee || ''),
    advancePayment: String(src.advancePayment || ''),
    advancePaymentRemark: String(src.advancePaymentRemark || ''),
    total: String(src.total || '')
  };
}

function normalizeActualWorkloadRow(row) {
  const src = row && typeof row === 'object' ? row : {};
  return {
    deadline: String(src.deadline || ''),
    devTest: String(src.devTest || ''),
    mgmtImpl: String(src.mgmtImpl || ''),
    total: String(src.total || '')
  };
}

function resolveWorkloadEstimate(project) {
  const legacy = project && project.projectCost && typeof project.projectCost === 'object'
    ? project.projectCost.workloadEstimate
    : null;
  const current = project && typeof project.workloadEstimate === 'object'
    ? project.workloadEstimate
    : null;
  const src = current || legacy || {};

  return {
    devTest: String(src.devTest || ''),
    mgmtImpl: String(src.mgmtImpl || ''),
    total: String(src.total || '')
  };
}

function resolveActualWorkloadRows(project) {
  const currentRows = Array.isArray(project?.actualWorkloadRows)
    ? project.actualWorkloadRows
    : null;
  const legacyRows = Array.isArray(project?.projectCost?.actualWorkloadRows)
    ? project.projectCost.actualWorkloadRows
    : null;

  if (currentRows && currentRows.length) return currentRows.map(normalizeActualWorkloadRow);
  if (legacyRows && legacyRows.length) return legacyRows.map(normalizeActualWorkloadRow);
  return [];
}

function collectQualityTableRows(tableEl) {
  if (!tableEl) return [];
  return Array.from(tableEl.querySelectorAll('tbody tr')).map((tr, index) => {
    const cells = tr.querySelectorAll('td');
    const label = (cells[0]?.textContent || '').trim();
    const fields = Array.from(tr.querySelectorAll('input, textarea, select'));
    const value = fields[0] ? String(fields[0].value || '').trim() : '';
    const remark = fields[1] ? String(fields[1].value || '').trim() : '';
    return { index, label, value, remark };
  });
}

function collectQualityInputs() {
  const tables = Array.from(document.querySelectorAll('#tab-quality .detail-quality-table-wrap table'));
  const metricTable = tables[0] || null;
  const checkTable = tables[1] || null;

  return {
    metricReportRows: collectQualityTableRows(metricTable),
    qualityCheckRows: collectQualityTableRows(checkTable)
  };
}

function applyQualityTableRows(tableEl, storedRows) {
  if (!tableEl || !Array.isArray(storedRows)) return;
  const rows = Array.from(tableEl.querySelectorAll('tbody tr'));
  if (!rows.length) return;

  const setQualityFieldValue = (fieldEl, rawValue) => {
    if (!fieldEl) return;
    const value = String(rawValue == null ? '' : rawValue);
    if (fieldEl.tagName === 'SELECT') {
      const hasOption = Array.from(fieldEl.options || []).some(opt => opt.value === value);
      if (!hasOption && value !== '') {
        const opt = document.createElement('option');
        opt.value = value;
        opt.textContent = value;
        fieldEl.appendChild(opt);
      }
      fieldEl.value = value;
      return;
    }
    fieldEl.value = value;
  };

  const byLabel = new Map(
    storedRows
      .filter(r => r && typeof r === 'object' && String(r.label || '').trim())
      .map(r => [String(r.label || '').trim(), String(r.value || '')])
  );

  rows.forEach((tr, index) => {
    const label = (tr.querySelector('td')?.textContent || '').trim();
    const fields = Array.from(tr.querySelectorAll('input, textarea, select'));
    const valueEl = fields[0] || null;
    const remarkEl = fields[1] || null;
    if (!valueEl) return;
    if (label && byLabel.has(label)) {
      const rowData = byLabel.get(label);
      if (rowData && typeof rowData === 'object') {
        setQualityFieldValue(valueEl, rowData.value || '');
        if (remarkEl) setQualityFieldValue(remarkEl, rowData.remark || '');
      } else {
        setQualityFieldValue(valueEl, rowData || '');
      }
      return;
    }
    const byIndex = storedRows[index];
    if (byIndex && typeof byIndex === 'object') {
      setQualityFieldValue(valueEl, String(byIndex.value || ''));
      if (remarkEl) setQualityFieldValue(remarkEl, String(byIndex.remark || ''));
    }
  });
}

function ensureQualityCheckRemarkColumn() {
  const tables = Array.from(document.querySelectorAll('#tab-quality .detail-quality-table-wrap table'));
  const checkTable = tables[1] || null;
  if (!checkTable) return;

  const headRow = checkTable.querySelector('thead tr');
  if (headRow) {
    const headCells = headRow.querySelectorAll('th');
    if (headCells.length < 3) {
      const th = document.createElement('th');
      th.style.width = '28%';
      th.textContent = '备注';
      headRow.appendChild(th);
    }
  }

  const bodyRows = Array.from(checkTable.querySelectorAll('tbody tr'));
  bodyRows.forEach(tr => {
    const tds = tr.querySelectorAll('td');
    if (tds.length >= 3) return;
    const td = document.createElement('td');
    td.innerHTML = '<input type="text" class="form-control form-control-sm" value="" placeholder="备注">';
    tr.appendChild(td);
  });
}

function convertQualityCheckInputsToSelects() {
  const tables = Array.from(document.querySelectorAll('#tab-quality .detail-quality-table-wrap table'));
  const checkTable = tables[1] || null;
  if (!checkTable) return;
  if (checkTable.dataset.selectModeReady === '1') return;

  const skipLabels = new Set([
    normalizeQualityLabelText('备注'),
    normalizeQualityLabelText('过程符合度')
  ]);

  const optionValues = ['', '√', '×', '乄', '—'];

  const rows = Array.from(checkTable.querySelectorAll('tbody tr'));
  rows.forEach(tr => {
    const label = (tr.querySelector('td')?.textContent || '').trim();
    const normalizedLabel = normalizeQualityLabelText(label);
    if (skipLabels.has(normalizedLabel)) return;

    const fieldEl = tr.querySelector('input, textarea, select');
    if (!fieldEl) return;
    if (fieldEl.tagName === 'SELECT') return;

    const currentValue = String(fieldEl.value || '').trim();
    const select = document.createElement('select');
    select.className = 'form-select form-select-sm';

    optionValues.forEach(v => {
      const opt = document.createElement('option');
      opt.value = v;
      opt.textContent = v;
      select.appendChild(opt);
    });

    if (!optionValues.includes(currentValue) && currentValue !== '') {
      const extra = document.createElement('option');
      extra.value = currentValue;
      extra.textContent = currentValue;
      select.appendChild(extra);
    }

    select.value = currentValue;
    fieldEl.replaceWith(select);
  });

  checkTable.dataset.selectModeReady = '1';
}

function applyQualityInputs(project) {
  const current = project && typeof project.qualityData === 'object' ? project.qualityData : null;
  const legacy = project && project.projectQuality && typeof project.projectQuality === 'object' ? project.projectQuality : null;
  const src = current || legacy || {};

  const tables = Array.from(document.querySelectorAll('#tab-quality .detail-quality-table-wrap table'));
  const metricTable = tables[0] || null;
  const checkTable = tables[1] || null;

  applyQualityTableRows(metricTable, Array.isArray(src.metricReportRows) ? src.metricReportRows : []);
  applyQualityTableRows(checkTable, Array.isArray(src.qualityCheckRows) ? src.qualityCheckRows : []);
}

function normalizeQualityLabelText(text) {
  return String(text || '')
    .replace(/\s+/g, '')
    .replace(/[\[\]【】《》()（）\-_/、，,.。:：]/g, '')
    .toLowerCase();
}

function buildImportedQualityValueMap(reportRow) {
  if (!reportRow || typeof reportRow !== 'object') return new Map();

  const aliasGroups = [
    ['项目交底技术部件售前预算', '项目交底技术附件售前预算'],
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
    ['备注', '备注']
  ];

  const importedMap = new Map();
  Object.entries(reportRow).forEach(([key, value]) => {
    const normalizedKey = normalizeQualityLabelText(key);
    if (!normalizedKey) return;
    importedMap.set(normalizedKey, String(value || '').trim());
  });

  const aliasMap = new Map();
  aliasGroups.forEach(group => {
    const normalizedGroup = group.map(item => normalizeQualityLabelText(item));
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

function applyImportedQualityCheckRow(reportRow) {
  const tables = Array.from(document.querySelectorAll('#tab-quality .detail-quality-table-wrap table'));
  const checkTable = tables[1] || null;
  if (!checkTable) return;

  const valueMap = buildImportedQualityValueMap(reportRow);
  const rows = Array.from(checkTable.querySelectorAll('tbody tr'));

  rows.forEach(tr => {
    const label = (tr.querySelector('td')?.textContent || '').trim();
    const inputEl = tr.querySelector('input, textarea, select');
    if (!inputEl) return;
    const key = normalizeQualityLabelText(label);
    if (!key) return;
    const value = valueMap.get(key);
    if (typeof value === 'string' && value !== '') {
      if (inputEl.tagName === 'SELECT') {
        const hasOption = Array.from(inputEl.options || []).some(opt => opt.value === value);
        if (!hasOption) {
          const opt = document.createElement('option');
          opt.value = value;
          opt.textContent = value;
          inputEl.appendChild(opt);
        }
      }
      inputEl.value = value;
    }
  });
}

async function fetchQualityReportByProjectSeq(projectSeq) {
  const seq = String(projectSeq || '').trim();
  if (!seq) return null;

  try {
    const params = new URLSearchParams();
    params.set('projectSeq', seq);
    const res = await fetch(`${API_URL}/quality-reports/by-project?${params.toString()}`);
    if (!res.ok) return null;
    const data = await res.json();
    return data && data.found ? data.row : null;
  } catch (_) {
    return null;
  }
}

function buildImportedMetricValueMap(metricRow) {
  if (!metricRow || typeof metricRow !== 'object') return new Map();

  const aliasGroups = [
    ['工作量偏差率', '工作量偏差率'],
    ['过程符合度', '过程符合度'],
    ['需求评审缺陷密度', '需求评审缺陷密度'],
    ['设计评审缺陷密度', '设计评审缺陷密度'],
    ['用例评审缺陷密度', '用例评审缺陷密度'],
    ['概要设计密度', '概要设计密度'],
    ['单位功能点概要设计速度', '单位功能点概要设计速度'],
    ['概要设计缺陷密度', '概要设计缺陷密度'],
    ['概要设计评审速度', '概要设计评审速度'],
    ['安全可信代码扫描', '奇安信平台安全漏洞', '奇安信安全漏洞检查'],
    ['sonarqube源代码漏洞', 'sonarqube源代码漏洞', 'sonarqube源代码检查'],
    ['源鉴sca扫描', '源鉴sca扫描'],
    ['后端核心代码评审', '后端核心代码评审'],
    ['web前端代码评审', 'web前端代码评审'],
    ['后端代码注释率', '后端代码注释率'],
    ['web前端代码注释率', 'web前端代码注释率'],
    ['缺陷迁移率', '缺陷重开率'],
    ['设计文件评审率', '设计文件评审率'],
    ['bug解决率', 'bug解决率'],
    ['测试用例密度', '测试用例密度'],
    ['测试缺陷密度', '测试缺陷密度'],
    ['测试用例执行率', '测试用例执行率'],
    ['现场缺陷逃逸率', '现场缺陷逃逸率']
  ];

  const importedMap = new Map();
  Object.entries(metricRow).forEach(([key, value]) => {
    const normalizedKey = normalizeQualityLabelText(key);
    if (!normalizedKey) return;
    importedMap.set(normalizedKey, String(value || '').trim());
  });

  const aliasMap = new Map();
  aliasGroups.forEach(group => {
    const normalizedGroup = group.map(item => normalizeQualityLabelText(item));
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

function applyImportedQualityMetricRow(metricRow) {
  const tables = Array.from(document.querySelectorAll('#tab-quality .detail-quality-table-wrap table'));
  const metricTable = tables[0] || null;
  if (!metricTable) return;

  const valueMap = buildImportedMetricValueMap(metricRow);
  const rows = Array.from(metricTable.querySelectorAll('tbody tr'));

  rows.forEach(tr => {
    const label = (tr.querySelector('td')?.textContent || '').trim();
    const inputEl = tr.querySelector('input, textarea, select');
    if (!inputEl) return;
    const key = normalizeQualityLabelText(label);
    if (!key) return;
    const value = valueMap.get(key);
    if (typeof value === 'string' && value !== '') {
      inputEl.value = value;
    }
  });
}

function findQualityInputByLabel(tableEl, labelText) {
  if (!tableEl) return null;
  const target = normalizeQualityLabelText(labelText);
  const rows = Array.from(tableEl.querySelectorAll('tbody tr'));
  for (const tr of rows) {
    const label = (tr.querySelector('td')?.textContent || '').trim();
    if (normalizeQualityLabelText(label) !== target) continue;
    const inputEl = tr.querySelector('input, textarea, select');
    if (inputEl) return inputEl;
  }
  return null;
}

function syncProcessComplianceFromCheckToMetric() {
  const tables = Array.from(document.querySelectorAll('#tab-quality .detail-quality-table-wrap table'));
  const metricTable = tables[0] || null;
  const checkTable = tables[1] || null;
  if (!metricTable || !checkTable) return;

  const checkInput = findQualityInputByLabel(checkTable, '过程符合度');
  const metricInput = findQualityInputByLabel(metricTable, '过程符合度');
  if (!checkInput || !metricInput) return;

  const checkValue = String(checkInput.value || '').trim();
  metricInput.value = checkValue;
}

function calculateProcessComplianceFromCheckTable(checkTable) {
  if (!checkTable) return '';

  const skipLabels = new Set([
    normalizeQualityLabelText('过程符合度'),
    normalizeQualityLabelText('备注')
  ]);

  const okTokens = new Set(['√', '✔', '✓', '✅']);
  const noTokens = new Set(['×', '✗', '✘', 'x', 'X']);
  const halfTokens = new Set(['乄', '△', '半对', '部分满足']);

  let okCount = 0;
  let noCount = 0;
  let halfCount = 0;

  const rows = Array.from(checkTable.querySelectorAll('tbody tr'));
  rows.forEach(tr => {
    const label = (tr.querySelector('td')?.textContent || '').trim();
    if (!label) return;
    if (skipLabels.has(normalizeQualityLabelText(label))) return;

    const fieldEl = tr.querySelector('input, textarea, select');
    if (!fieldEl) return;
    const value = String(fieldEl.value || '').trim();
    if (!value) return;

    if (okTokens.has(value)) {
      okCount += 1;
      return;
    }
    if (noTokens.has(value)) {
      noCount += 1;
      return;
    }
    if (halfTokens.has(value)) {
      halfCount += 1;
    }
  });

  const denominator = okCount + noCount + halfCount;
  if (denominator <= 0) return '';
  return `${((okCount / denominator) * 100).toFixed(2)}%`;
}

function updateProcessComplianceAndSync() {
  const tables = Array.from(document.querySelectorAll('#tab-quality .detail-quality-table-wrap table'));
  const checkTable = tables[1] || null;
  if (!checkTable) return;

  const checkInput = findQualityInputByLabel(checkTable, '过程符合度');
  if (!checkInput) return;

  checkInput.readOnly = true;
  checkInput.value = calculateProcessComplianceFromCheckTable(checkTable);
  syncProcessComplianceFromCheckToMetric();
}

function bindQualityProcessComplianceSync() {
  const tables = Array.from(document.querySelectorAll('#tab-quality .detail-quality-table-wrap table'));
  const checkTable = tables[1] || null;
  if (!checkTable) return;
  if (checkTable.dataset.boundProcessComplianceSync === '1') return;

  checkTable.addEventListener('input', () => {
    updateProcessComplianceAndSync();
  });
  checkTable.addEventListener('change', () => {
    updateProcessComplianceAndSync();
  });

  checkTable.dataset.boundProcessComplianceSync = '1';
}

async function fetchQualityMetricByProjectSeq(projectSeq) {
  const seq = String(projectSeq || '').trim();
  if (!seq) return null;

  try {
    const params = new URLSearchParams();
    params.set('projectSeq', seq);
    const res = await fetch(`${API_URL}/quality-metrics/by-project?${params.toString()}`);
    if (!res.ok) return null;
    const data = await res.json();
    return data && data.found ? data.row : null;
  } catch (_) {
    return null;
  }
}

function getActualWorkloadRowsFromDom() {
  const body = document.getElementById('actualWorkloadBody');
  if (!body) return [];

  const rows = Array.from(body.querySelectorAll('tr')).map(tr => {
    const inputs = tr.querySelectorAll('input');
    return normalizeActualWorkloadRow({
      deadline: inputs[0]?.value.trim() || '',
      devTest: inputs[1]?.value.trim() || '',
      mgmtImpl: inputs[2]?.value.trim() || '',
      total: inputs[3]?.value.trim() || ''
    });
  });

  return rows.filter(r => r.deadline || r.devTest || r.mgmtImpl || r.total);
}

function buildProjectDetailPayload() {
  updateExternalSummaryTotal();
  updateExternalCostTotalFromBreakdown();

  const basicInfoValues = collectBasicFieldValuesFromForm();
  const rawData = buildRawDataFromBasicFields(currentProject, basicInfoValues);
  const excelColumns = buildExcelColumnsFromBasicFields(rawData, currentProject?.excelColumns);

  const preSalesCost = document.getElementById('preSalesCostInput')?.value.trim() || '';
  const externalCost = document.getElementById('externalCostInput')?.value.trim() || '';
  const internalCostBaseline = document.getElementById('internalCostBaselineInput')?.value.trim() || '';

  const externalCostSummary = {
    materialCost: document.getElementById('externalSummaryMaterialInput')?.value.trim() || '',
    indirectCost: document.getElementById('externalSummaryIndirectInput')?.value.trim() || '',
    directCost: document.getElementById('externalSummaryDirectInput')?.value.trim() || '',
    total: document.getElementById('externalSummaryTotalInput')?.value.trim() || ''
  };
  const externalCostProvided = computeExternalCostProvidedFlag(externalCostSummary, externalCost);

  const externalCostBreakdownRows = getExternalBreakdownRowsFromDom();
  const externalCostBreakdown = externalCostBreakdownRows[0] || normalizeExternalBreakdownRow({});

  const workloadEstimate = {
    devTest: document.getElementById('workloadDevTestInput')?.value.trim() || '',
    mgmtImpl: document.getElementById('workloadMgmtImplInput')?.value.trim() || '',
    total: document.getElementById('workloadTotalInput')?.value.trim() || ''
  };

  const actualWorkloadRows = getActualWorkloadRowsFromDom();
  const qualityData = collectQualityInputs();
  const projectProgress = document.getElementById('progressInput')?.value.trim() || '';

  return {
    ...basicInfoValues,
    name: basicInfoValues.name || currentProject?.name || '',
    status: basicInfoValues.status || currentProject?.status || '执行中',
    rawData,
    excelColumns,
    projectProgress,
    qualityData,
    projectQuality: qualityData,
    preSalesCost,
    externalCost,
    internalCostBaseline,
    externalCostSummary,
    externalCostProvided,
    externalCostBreakdownRows,
    externalCostBreakdown,
    workloadEstimate,
    actualWorkloadRows,
    projectCost: {
      preSalesCost,
      externalCost,
      internalCostBaseline,
      externalCostSummary,
      externalCostProvided,
      externalCostBreakdownRows,
      externalCostBreakdown,
      workloadEstimate,
      actualWorkloadRows
    }
  };
}

function resolveExternalCostBreakdownRows(project) {
  const currentRows = Array.isArray(project?.externalCostBreakdownRows)
    ? project.externalCostBreakdownRows
    : null;
  const legacyRows = Array.isArray(project?.projectCost?.externalCostBreakdownRows)
    ? project.projectCost.externalCostBreakdownRows
    : null;

  if (currentRows && currentRows.length) return currentRows.map(normalizeExternalBreakdownRow);
  if (legacyRows && legacyRows.length) return legacyRows.map(normalizeExternalBreakdownRow);

  const currentOne = project && typeof project.externalCostBreakdown === 'object'
    ? project.externalCostBreakdown
    : null;
  const legacyOne = project && project.projectCost && typeof project.projectCost.externalCostBreakdown === 'object'
    ? project.projectCost.externalCostBreakdown
    : null;
  const one = currentOne || legacyOne;
  if (one) return [normalizeExternalBreakdownRow(one)];

  return [normalizeExternalBreakdownRow({})];
}

function resolveExternalCostSummary(project) {
  const legacy = project && project.projectCost && typeof project.projectCost === 'object'
    ? project.projectCost.externalCostSummary
    : null;
  const current = project && typeof project.externalCostSummary === 'object'
    ? project.externalCostSummary
    : null;
  const src = (current && typeof current === 'object') ? current : (legacy && typeof legacy === 'object' ? legacy : {});

  return {
    materialCost: String(src.materialCost || ''),
    indirectCost: String(src.indirectCost || ''),
    directCost: String(src.directCost || ''),
    total: String(src.total || '')
  };
}

function parseCostNumber(text) {
  const raw = String(text || '').trim();
  if (!raw) return 0;
  const cleaned = raw.replace(/[,，\s]/g, '').replace(/[¥￥$]/g, '');
  const m = cleaned.match(/[-+]?\d+(?:\.\d+)?/);
  return m ? Number(m[0]) : 0;
}

function toCostCents(value) {
  const num = Number(value || 0);
  if (!Number.isFinite(num)) return 0;
  return Math.round(num * 100);
}

function fromCostCents(cents) {
  return (Number(cents || 0) / 100);
}

function formatCostValue(value) {
  const num = Number(value || 0);
  if (!Number.isFinite(num) || Math.abs(num) < 1e-9) return '';
  return num.toFixed(2);
}

function computeExternalCostProvidedFlag(summary, externalCostText = '') {
  const src = summary && typeof summary === 'object' ? summary : {};
  const hasSummaryValue = ['materialCost', 'indirectCost', 'directCost', 'total']
    .some(key => String(src[key] == null ? '' : src[key]).trim() !== '');
  const hasExternalCostValue = String(externalCostText == null ? '' : externalCostText).trim() !== '';
  return (hasSummaryValue || hasExternalCostValue) ? 'Y' : 'N';
}

function refreshExternalCostProvidedField(summary) {
  const input = document.getElementById('externalCostProvidedInput');
  if (!input) return;
  const externalCostText = document.getElementById('externalCostInput')?.value || '';
  input.value = computeExternalCostProvidedFlag(summary, externalCostText);
}

function updateExternalCostTotalFromBreakdown() {
  const externalCostInput = document.getElementById('externalCostInput');
  const body = document.getElementById('externalBreakdownBody');
  if (!body) return;

  const rows = Array.from(body.querySelectorAll('tr.external-breakdown-row'));
  let materialSumCents = 0;
  let indirectSumCents = 0;
  let carryoverSumCents = 0;
  let advanceSumCents = 0;
  let totalCents = 0;

  rows.forEach(tr => {
    const materialCents = toCostCents(parseCostNumber(tr.querySelector('[data-field="materialCost"]')?.value || ''));
    const indirectCents = toCostCents(parseCostNumber(tr.querySelector('[data-field="indirectFee"]')?.value || ''));
    const carryCents = toCostCents(parseCostNumber(tr.querySelector('[data-field="carryoverDirectFee"]')?.value || ''));
    const advanceCents = toCostCents(parseCostNumber(tr.querySelector('[data-field="advancePayment"]')?.value || ''));
    const rowTotalCents = materialCents + indirectCents + carryCents + advanceCents;

    materialSumCents += materialCents;
    indirectSumCents += indirectCents;
    carryoverSumCents += carryCents;
    advanceSumCents += advanceCents;
    totalCents += rowTotalCents;

    const totalInput = tr.querySelector('[data-field="total"]');
    if (totalInput) totalInput.value = formatCostValue(fromCostCents(rowTotalCents));
  });

  const totalText = formatCostValue(fromCostCents(totalCents));
  if (externalCostInput) externalCostInput.value = totalText;

  const setValue = (id, value) => {
    const el = document.getElementById(id);
    if (!el) return;
    el.value = formatCostValue(value);
  };

  // 合计行
  setValue('externalBreakdownSumMaterialInput', fromCostCents(materialSumCents));
  setValue('externalBreakdownSumIndirectInput', fromCostCents(indirectSumCents));
  setValue('externalBreakdownSumCarryoverInput', fromCostCents(carryoverSumCents));
  setValue('externalBreakdownSumAdvanceInput', fromCostCents(advanceSumCents));
  setValue('externalBreakdownSumTotalInput', fromCostCents(totalCents));

  // 剩余行 = 第一表对应列 - 合计
  const summaryMaterialCents = toCostCents(parseCostNumber(document.getElementById('externalSummaryMaterialInput')?.value || ''));
  const summaryIndirectCents = toCostCents(parseCostNumber(document.getElementById('externalSummaryIndirectInput')?.value || ''));
  const summaryDirectCents = toCostCents(parseCostNumber(document.getElementById('externalSummaryDirectInput')?.value || ''));
  const summaryTotalCents = toCostCents(parseCostNumber(document.getElementById('externalSummaryTotalInput')?.value || ''));

  setValue('externalBreakdownRemainMaterialInput', fromCostCents(summaryMaterialCents - materialSumCents));
  setValue('externalBreakdownRemainIndirectInput', fromCostCents(summaryIndirectCents - indirectSumCents));
  setValue('externalBreakdownRemainCarryoverInput', fromCostCents(summaryDirectCents - carryoverSumCents));
  setValue('externalBreakdownRemainAdvanceInput', '');
  setValue('externalBreakdownRemainTotalInput', fromCostCents(summaryTotalCents - totalCents));
}

function createExternalBreakdownRow(rowData = {}) {
  const row = normalizeExternalBreakdownRow(rowData);
  const tr = document.createElement('tr');
  tr.className = 'external-breakdown-row';
  tr.innerHTML = `
    <td><input type="text" class="form-control form-control-sm" placeholder="请输入截止时间" data-field="deadline"></td>
    <td><input type="text" class="form-control form-control-sm" placeholder="请输入数值" data-field="materialCost"></td>
    <td><input type="text" class="form-control form-control-sm" placeholder="请输入数值" data-field="indirectFee"></td>
    <td><input type="text" class="form-control form-control-sm" placeholder="请输入数值" data-field="carryoverDirectFee"></td>
    <td><input type="text" class="form-control form-control-sm" placeholder="请输入数值" data-field="advancePayment"></td>
    <td><input type="text" class="form-control form-control-sm" placeholder="请输入备注" data-field="advancePaymentRemark"></td>
    <td><input type="text" class="form-control form-control-sm" placeholder="自动汇总" data-field="total" readonly></td>
    <td><button type="button" class="btn btn-outline-danger btn-sm" data-action="remove-breakdown-row">删除行</button></td>
  `;

  tr.querySelector('[data-field="deadline"]').value = row.deadline;
  tr.querySelector('[data-field="materialCost"]').value = row.materialCost;
  tr.querySelector('[data-field="indirectFee"]').value = row.indirectFee;
  tr.querySelector('[data-field="carryoverDirectFee"]').value = row.carryoverDirectFee;
  tr.querySelector('[data-field="advancePayment"]').value = row.advancePayment;
  tr.querySelector('[data-field="advancePaymentRemark"]').value = row.advancePaymentRemark;
  tr.querySelector('[data-field="total"]').value = row.total;

  return tr;
}

function renderExternalBreakdownRows(rows) {
  const body = document.getElementById('externalBreakdownBody');
  if (!body) return;

  const list = Array.isArray(rows) && rows.length ? rows : [normalizeExternalBreakdownRow({})];
  body.innerHTML = '';
  list.forEach(row => {
    body.appendChild(createExternalBreakdownRow(row));
  });

  updateExternalCostTotalFromBreakdown();
}

function getExternalBreakdownRowsFromDom() {
  const body = document.getElementById('externalBreakdownBody');
  if (!body) return [];

  const rows = Array.from(body.querySelectorAll('tr.external-breakdown-row')).map(tr => {
    const row = {
      deadline: tr.querySelector('[data-field="deadline"]')?.value.trim() || '',
      materialCost: tr.querySelector('[data-field="materialCost"]')?.value.trim() || '',
      indirectFee: tr.querySelector('[data-field="indirectFee"]')?.value.trim() || '',
      carryoverDirectFee: tr.querySelector('[data-field="carryoverDirectFee"]')?.value.trim() || '',
      advancePayment: tr.querySelector('[data-field="advancePayment"]')?.value.trim() || '',
      advancePaymentRemark: tr.querySelector('[data-field="advancePaymentRemark"]')?.value.trim() || '',
      total: tr.querySelector('[data-field="total"]')?.value.trim() || ''
    };
    return normalizeExternalBreakdownRow(row);
  });

  return rows.length ? rows : [normalizeExternalBreakdownRow({})];
}

function updateExternalSummaryTotal() {
  const material = parseCostNumber(document.getElementById('externalSummaryMaterialInput')?.value || '');
  const indirect = parseCostNumber(document.getElementById('externalSummaryIndirectInput')?.value || '');
  const direct = parseCostNumber(document.getElementById('externalSummaryDirectInput')?.value || '');
  const total = fromCostCents(toCostCents(material) + toCostCents(indirect) + toCostCents(direct));
  const totalInput = document.getElementById('externalSummaryTotalInput');
  if (totalInput) totalInput.value = formatCostValue(total);

  refreshExternalCostProvidedField({
    materialCost: document.getElementById('externalSummaryMaterialInput')?.value || '',
    indirectCost: document.getElementById('externalSummaryIndirectInput')?.value || '',
    directCost: document.getElementById('externalSummaryDirectInput')?.value || '',
    total: totalInput?.value || ''
  });
}

function bindExternalSummaryAutoSum() {
  const ids = [
    'externalSummaryMaterialInput',
    'externalSummaryIndirectInput',
    'externalSummaryDirectInput'
  ];

  ids.forEach(id => {
    const el = document.getElementById(id);
    if (!el || el.dataset.boundSummarySum === '1') return;
    el.addEventListener('input', () => {
      updateExternalSummaryTotal();
      updateExternalCostTotalFromBreakdown();
    });
    el.dataset.boundSummarySum = '1';
  });
}

function bindExternalBreakdownAutoSum() {
  const body = document.getElementById('externalBreakdownBody');
  const addBtn = document.getElementById('addExternalBreakdownRowBtn');

  if (body && body.dataset.boundBreakdownEvents !== '1') {
    body.addEventListener('input', () => {
      updateExternalCostTotalFromBreakdown();
    });

    body.addEventListener('click', (e) => {
      const btn = e.target && e.target.closest ? e.target.closest('[data-action="remove-breakdown-row"]') : null;
      if (!btn) return;
      const row = btn.closest('tr.external-breakdown-row');
      if (!row) return;
      const rows = body.querySelectorAll('tr.external-breakdown-row');
      if (rows.length <= 1) {
        row.querySelectorAll('input[data-field]').forEach(input => {
          if (input.dataset.field === 'total') {
            input.value = '';
          } else {
            input.value = '';
          }
        });
      } else {
        row.remove();
      }
      updateExternalCostTotalFromBreakdown();
    });

    body.dataset.boundBreakdownEvents = '1';
  }

  if (addBtn && addBtn.dataset.boundBreakdownAdd !== '1') {
    addBtn.addEventListener('click', () => {
      const bodyEl = document.getElementById('externalBreakdownBody');
      if (!bodyEl) return;
      bodyEl.appendChild(createExternalBreakdownRow({}));
      updateExternalCostTotalFromBreakdown();
    });
    addBtn.dataset.boundBreakdownAdd = '1';
  }
}

function refreshCostInputs() {
  const costs = resolveCostSections(currentProject);
  const breakdownRows = resolveExternalCostBreakdownRows(currentProject);
  const summary = resolveExternalCostSummary(currentProject);
  const preSalesCostInput = document.getElementById('preSalesCostInput');
  const externalCostInput = document.getElementById('externalCostInput');
  const internalCostBaselineInput = document.getElementById('internalCostBaselineInput');
  const externalSummaryMaterialInput = document.getElementById('externalSummaryMaterialInput');
  const externalSummaryIndirectInput = document.getElementById('externalSummaryIndirectInput');
  const externalSummaryDirectInput = document.getElementById('externalSummaryDirectInput');
  const externalSummaryTotalInput = document.getElementById('externalSummaryTotalInput');
  if (preSalesCostInput) preSalesCostInput.value = costs.preSalesCost;
  if (externalCostInput) externalCostInput.value = costs.externalCost;
  if (internalCostBaselineInput) internalCostBaselineInput.value = costs.internalCostBaseline;
  if (externalSummaryMaterialInput) externalSummaryMaterialInput.value = summary.materialCost;
  if (externalSummaryIndirectInput) externalSummaryIndirectInput.value = summary.indirectCost;
  if (externalSummaryDirectInput) externalSummaryDirectInput.value = summary.directCost;
  if (externalSummaryTotalInput) externalSummaryTotalInput.value = summary.total;
  refreshExternalCostProvidedField(summary);
  renderExternalBreakdownRows(breakdownRows);
  updateExternalSummaryTotal();
  updateExternalCostTotalFromBreakdown();
}

function renderPreSalesExcelPreview(preSalesCostTable) {
  const metaEl = document.getElementById('preSalesExcelMeta');
  const previewEl = document.getElementById('preSalesExcelPreview');
  if (!metaEl || !previewEl) return;

  if (!preSalesCostTable || !Array.isArray(preSalesCostTable.headers)) {
    metaEl.textContent = '未上传售前成本Excel';
    previewEl.innerHTML = '';
    preSalesPreviewCollapsed = true;
    return;
  }

  const headers = preSalesCostTable.headers || [];
  const rows = Array.isArray(preSalesCostTable.rows) ? preSalesCostTable.rows : [];
  const showRows = rows.slice(0, 20);

  const uploadedAt = preSalesCostTable.uploadedAt
    ? new Date(preSalesCostTable.uploadedAt).toLocaleString()
    : '-';
  const fileNameText = escapeHtml(normalizeDisplayFileName(preSalesCostTable.fileName || '-'));
  const sheetNameText = escapeHtml(normalizeDisplayText(preSalesCostTable.sheetName || '-'));
  const fileUrl = preSalesCostTable.fileUrl || preSalesCostTable.downloadUrl || '';
  const openLink = fileUrl
    ? ` | <a href="${escapeHtml(fileUrl)}" target="_blank" rel="noopener">Open original Excel</a>`
    : '';
  const deleteLink = fileUrl
    ? ' | <a href="#" id="deletePreSalesExcelLink">Delete Excel</a>'
    : '';
  const toggleText = preSalesPreviewCollapsed ? 'Expand preview' : 'Collapse preview';
  const toggleLink = ` | <a href="#" id="togglePreSalesPreviewLink">${toggleText}</a>`;
  metaEl.innerHTML = `File: ${fileNameText} | Sheet: ${sheetNameText} | Uploaded: ${uploadedAt} | Rows: ${rows.length} (show first 20)${openLink}${deleteLink}${toggleLink}`;

  const deleteEl = document.getElementById('deletePreSalesExcelLink');
  if (deleteEl) {
    deleteEl.addEventListener('click', async (e) => {
      e.preventDefault();
      if (!confirm('确定删除当前售前成本Excel吗？')) return;
      try {
        await deletePreSalesExcel();
      } catch (err) {
        alert(`删除失败：${err.message}`);
      }
    });
  }

  const toggleEl = document.getElementById('togglePreSalesPreviewLink');
  if (toggleEl) {
    toggleEl.addEventListener('click', (e) => {
      e.preventDefault();
      preSalesPreviewCollapsed = !preSalesPreviewCollapsed;
      renderPreSalesExcelPreview(preSalesCostTable);
    });
  }

  const internalSettlement = preSalesCostTable.internalSettlement && typeof preSalesCostTable.internalSettlement === 'object'
    ? preSalesCostTable.internalSettlement
    : null;
  const beforeCny = internalSettlement?.before?.CNY || '-';
  const beforeUsd = internalSettlement?.before?.USD || '-';
  const afterCny = internalSettlement?.after?.CNY || '-';
  const afterUsd = internalSettlement?.after?.USD || '-';
  const settlementInfo = internalSettlement
    ? `<div class="small text-muted mt-1">内部结算成本（售前解析）：折扣前 人民币 ${escapeHtml(normalizeDisplayText(beforeCny))} / 美元 ${escapeHtml(normalizeDisplayText(beforeUsd))}；折扣后 人民币 ${escapeHtml(normalizeDisplayText(afterCny))} / 美元 ${escapeHtml(normalizeDisplayText(afterUsd))}</div>`
    : '';

  const thead = `<thead class="table-light"><tr>${headers.map(h => `<th>${escapeHtml(normalizeDisplayText(h))}</th>`).join('')}</tr></thead>`;
  const tbody = showRows.length
    ? `<tbody>${showRows.map(r => `<tr>${headers.map((_, i) => `<td>${escapeHtml(normalizeDisplayText(r[i] ?? ''))}</td>`).join('')}</tr>`).join('')}</tbody>`
    : '<tbody><tr><td class="text-muted">无数据</td></tr></tbody>';

  const tableHtml = `<div class="presales-preview-box"><table class="table table-sm table-bordered align-middle mb-0">${thead}${tbody}</table></div>`;
  const collapsedHint = `<div class="small text-secondary mt-2">Excel预览已折叠（仅保留解析结果与元信息）</div>`;
  previewEl.innerHTML = preSalesPreviewCollapsed
    ? `${settlementInfo}${collapsedHint}`
    : `${settlementInfo}<div class="mt-2">${tableHtml}</div>`;
}

function renderExternalExcelMeta(externalCostFile) {
  const metaEl = document.getElementById('externalExcelMeta');
  const previewEl = document.getElementById('externalExcelPreview');
  if (!metaEl) return;
  if (!previewEl) return;

  if (!externalCostFile || !externalCostFile.fileUrl) {
    metaEl.textContent = '未上传对外成本Excel';
    previewEl.innerHTML = '';
    externalPreviewCollapsed = true;
    return;
  }

  const uploadedAt = externalCostFile.uploadedAt
    ? new Date(externalCostFile.uploadedAt).toLocaleString()
    : '-';
  const fileNameText = escapeHtml(normalizeDisplayFileName(externalCostFile.fileName || '-'));
  const sheetNameText = escapeHtml(normalizeDisplayText(externalCostFile.sheetName || '-'));
  const fileUrl = escapeHtml(externalCostFile.fileUrl || '');
  const parsedHeaders = Array.isArray(externalCostFile?.parsedNumericTable?.headers)
    ? externalCostFile.parsedNumericTable.headers
    : [];
  const parsedRows = Array.isArray(externalCostFile?.parsedNumericTable?.rows)
    ? externalCostFile.parsedNumericTable.rows
    : [];

  const toggleText = externalPreviewCollapsed ? '展开Excel预览' : '收起Excel预览';
  const toggleLink = ` | <a href="#" id="toggleExternalPreviewLink">${toggleText}</a>`;
  metaEl.innerHTML = `File: ${fileNameText} | Sheet: ${sheetNameText} | Uploaded: ${uploadedAt} | Parsed numeric rows: ${parsedRows.length} | <a href="${fileUrl}" target="_blank" rel="noopener">Open original Excel</a> | <a href="#" id="deleteExternalExcelLink">Delete Excel</a>${toggleLink}`;

  const toggleEl = document.getElementById('toggleExternalPreviewLink');
  if (toggleEl) {
    toggleEl.addEventListener('click', (e) => {
      e.preventDefault();
      externalPreviewCollapsed = !externalPreviewCollapsed;
      renderExternalExcelMeta(externalCostFile);
    });
  }

  if (externalPreviewCollapsed) {
    previewEl.innerHTML = '<div class="small text-secondary mt-1">Excel预览已折叠</div>';
  } else if (!parsedHeaders.length || !parsedRows.length) {
    previewEl.innerHTML = '<div class="small text-secondary mt-1">未从对外成本Excel中提取到带数字的行</div>';
  } else {
    const showRows = parsedRows.slice(0, 20);
    const thead = `<thead class="table-light"><tr>${parsedHeaders.map(h => `<th>${escapeHtml(normalizeDisplayText(h))}</th>`).join('')}</tr></thead>`;
    const tbody = `<tbody>${showRows.map(r => `<tr>${parsedHeaders.map((_, i) => `<td>${escapeHtml(normalizeDisplayText(r[i] ?? ''))}</td>`).join('')}</tr>`).join('')}</tbody>`;
    previewEl.innerHTML = `<div class="presales-preview-box"><table class="table table-sm table-bordered align-middle mb-0">${thead}${tbody}</table></div>`;
  }

  const deleteEl = document.getElementById('deleteExternalExcelLink');
  if (deleteEl) {
    deleteEl.addEventListener('click', async (e) => {
      e.preventDefault();
      if (!confirm('确定删除当前对外成本Excel吗？')) return;
      try {
        await deleteExternalExcel();
      } catch (err) {
        alert(`删除失败：${err.message}`);
      }
    });
  }
}

function setPreSalesUploadHealth(ok, message) {
  const uploadBtn = document.getElementById('uploadPreSalesExcelBtn');
  const healthEls = Array.from(document.querySelectorAll('#preSalesExcelHealth'));
  const healthEl = healthEls[0] || null;
  healthEls.slice(1).forEach(el => el.remove());
  if (uploadBtn) {
    uploadBtn.disabled = !ok;
    uploadBtn.title = ok ? '' : (message || '上传接口不可用');
  }

  if (!healthEl) return;

  healthEl.className = `small mt-1 ${ok ? 'text-success' : 'text-danger'}`;
  const fallback = ok ? 'PRE API /api/projects/:id/cost/presales/upload => OK' : 'PRE API /api/projects/:id/cost/presales/upload => N/A';
  healthEl.textContent = (message && String(message).trim()) ? String(message).trim() : fallback;
}

function setExternalUploadHealth(ok, message) {
  const uploadBtn = document.getElementById('uploadExternalExcelBtn');
  const healthEls = Array.from(document.querySelectorAll('#externalExcelHealth'));
  const healthEl = healthEls[0] || null;
  healthEls.slice(1).forEach(el => el.remove());
  if (uploadBtn) {
    uploadBtn.disabled = !ok;
    uploadBtn.title = ok ? '' : (message || '上传接口不可用');
  }

  if (!healthEl) return;

  healthEl.className = `small mt-1 ${ok ? 'text-success' : 'text-danger'}`;
  const fallback = ok ? 'EXT API /api/projects/:id/cost/external/upload => OK' : 'EXT API /api/projects/:id/cost/external/upload => N/A';
  healthEl.textContent = (message && String(message).trim()) ? String(message).trim() : fallback;
}

async function checkPreSalesUploadAvailability() {
  if (!currentProject || !currentProject.id) return;

  const url = `${API_URL}/projects/${currentProject.id}/cost/presales/upload`;
  try {
    const res = await fetch(url, { method: 'OPTIONS' });
    const allow = String(res.headers.get('allow') || '').toUpperCase();
    const ok = res.ok || allow.includes('POST');

    preSalesUploadAvailable = ok;
    if (ok) {
      setPreSalesUploadHealth(true, 'PRE API /api/projects/:id/cost/presales/upload => OK');
      return;
    }

    setPreSalesUploadHealth(false, 'PRE API /api/projects/:id/cost/presales/upload => N/A');
  } catch (_) {
    preSalesUploadAvailable = false;
    setPreSalesUploadHealth(false, 'PRE API /api/projects/:id/cost/presales/upload => ERR');
  }
}

async function checkExternalUploadAvailability() {
  if (!currentProject || !currentProject.id) return;

  const url = `${API_URL}/projects/${currentProject.id}/cost/external/upload`;
  try {
    const res = await fetch(url, { method: 'OPTIONS' });
    const allow = String(res.headers.get('allow') || '').toUpperCase();
    const ok = res.ok || allow.includes('POST');

    externalUploadAvailable = ok;
    if (ok) {
      setExternalUploadHealth(true, 'EXT API /api/projects/:id/cost/external/upload => OK');
      return;
    }

    setExternalUploadHealth(false, 'EXT API /api/projects/:id/cost/external/upload => N/A');
  } catch (_) {
    externalUploadAvailable = false;
    setExternalUploadHealth(false, 'EXT API /api/projects/:id/cost/external/upload => ERR');
  }
}

async function uploadPreSalesExcel() {
  if (!currentProject) return;

  const fileInput = document.getElementById('preSalesExcelFileInput');
  if (!fileInput || !fileInput.files || !fileInput.files.length) {
    if (fileInput) {
      fileInput.click();
    }
    return;
  }

  if (preSalesUploadAvailable === false) {
    throw new Error('上传接口不可用（后端未加载最新路由），请重启后端服务。');
  }

  if (preSalesUploadAvailable == null) {
    await checkPreSalesUploadAvailability();
    if (preSalesUploadAvailable === false) {
      throw new Error('上传接口不可用（后端未加载最新路由），请重启后端服务。');
    }
  }

  const fd = new FormData();
  fd.append('file', fileInput.files[0]);

  const res = await fetch(`${API_URL}/projects/${currentProject.id}/cost/presales/upload`, {
    method: 'POST',
    body: fd
  });

  if (!res.ok) {
    const raw = await res.text();
    let msg = raw || '上传失败';

    try {
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed.error === 'string' && parsed.error.trim()) {
        msg = parsed.error.trim();
      }
    } catch (_) {
      // 非 JSON（例如 HTML 错误页）保持原文处理
    }

    if (/Cannot\s+POST\s+\/api\/projects\/\d+\/cost\/presales\/upload/i.test(raw || '')) {
      msg = '上传接口不存在（当前后端不是最新代码）。请重启后端服务后重试。';
    }

    throw new Error(normalizeDisplayText(msg));
  }

  const data = await res.json();
  currentProject = data.project || currentProject;
  refreshCostInputs();
  renderPreSalesExcelPreview(currentProject.preSalesCostTable);
  alert('售前成本Excel上传成功');
}

async function reparsePreSalesExcel() {
  if (!currentProject || !currentProject.id) return;

  const res = await fetch(`${API_URL}/projects/${currentProject.id}/cost/presales/reparse`, {
    method: 'POST'
  });

  if (!res.ok) {
    const raw = await res.text();
    let msg = raw || '重解析失败';
    try {
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed.error === 'string' && parsed.error.trim()) {
        msg = parsed.error.trim();
      }
    } catch (_) {
      // noop
    }
    if (/Cannot\s+POST\s+\/api\/projects\/\d+\/cost\/presales\/reparse/i.test(raw || '')) {
      msg = '重解析接口不存在（当前后端不是最新代码）。请重启后端服务后重试。';
    }
    throw new Error(normalizeDisplayText(msg));
  }

  const data = await res.json();
  currentProject = data.project || currentProject;
  refreshCostInputs();
  renderPreSalesExcelPreview(currentProject.preSalesCostTable);
  alert('售前成本Excel重解析成功');
}

async function uploadExternalExcel() {
  if (!currentProject) return;

  const fileInput = document.getElementById('externalExcelFileInput');
  if (!fileInput || !fileInput.files || !fileInput.files.length) {
    if (fileInput) fileInput.click();
    return;
  }

  if (externalUploadAvailable === false) {
    throw new Error('上传接口不可用（后端未加载最新路由），请重启后端服务。');
  }

  if (externalUploadAvailable == null) {
    await checkExternalUploadAvailability();
    if (externalUploadAvailable === false) {
      throw new Error('上传接口不可用（后端未加载最新路由），请重启后端服务。');
    }
  }

  const fd = new FormData();
  fd.append('file', fileInput.files[0]);

  const res = await fetch(`${API_URL}/projects/${currentProject.id}/cost/external/upload`, {
    method: 'POST',
    body: fd
  });

  if (!res.ok) {
    const raw = await res.text();
    let msg = raw || '上传失败';

    try {
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed.error === 'string' && parsed.error.trim()) {
        msg = parsed.error.trim();
      }
    } catch (_) {
      // noop
    }

    if (/Cannot\s+POST\s+\/api\/projects\/\d+\/cost\/external\/upload/i.test(raw || '')) {
      msg = '上传接口不存在（当前后端不是最新代码）。请重启后端服务后重试。';
    }

    throw new Error(normalizeDisplayText(msg));
  }

  const data = await res.json();
  currentProject = data.project || currentProject;
  refreshCostInputs();
  renderExternalExcelMeta(currentProject.externalCostFile);
  alert('对外成本Excel上传成功');
}

async function deletePreSalesExcel() {
  if (!currentProject || !currentProject.id) return;

  const res = await fetch(`${API_URL}/projects/${currentProject.id}/cost/presales/file`, {
    method: 'DELETE'
  });

  if (!res.ok) {
    const raw = await res.text();
    let msg = raw || '删除失败';
    try {
      const parsed = JSON.parse(raw);
      if (parsed && parsed.error) msg = parsed.error;
    } catch (_) {
      // noop
    }
    if (/Cannot\s+DELETE\s+\/api\/projects\/\d+\/cost\/presales\/file/i.test(raw || '')) {
      msg = '删除接口不存在（当前后端不是最新代码）。请重启后端服务后重试。';
    }
    throw new Error(msg);
  }

  const data = await res.json();
  currentProject = data.project || currentProject;
  refreshCostInputs();
  renderPreSalesExcelPreview(currentProject.preSalesCostTable);
  alert('售前成本Excel已删除');
}

async function deleteExternalExcel() {
  if (!currentProject || !currentProject.id) return;

  const res = await fetch(`${API_URL}/projects/${currentProject.id}/cost/external/file`, {
    method: 'DELETE'
  });

  if (!res.ok) {
    const raw = await res.text();
    let msg = raw || '删除失败';
    try {
      const parsed = JSON.parse(raw);
      if (parsed && parsed.error) msg = parsed.error;
    } catch (_) {
      // noop
    }
    if (/Cannot\s+DELETE\s+\/api\/projects\/\d+\/cost\/external\/file/i.test(raw || '')) {
      msg = '删除接口不存在（当前后端不是最新代码）。请重启后端服务后重试。';
    }
    throw new Error(msg);
  }

  const data = await res.json();
  const returnedProject = data && data.project && typeof data.project === 'object' ? data.project : null;
  if (returnedProject) {
    const hasPreSalesField = Object.prototype.hasOwnProperty.call(returnedProject, 'preSalesCostTable');
    currentProject = {
      ...currentProject,
      ...returnedProject,
      preSalesCostTable: hasPreSalesField ? returnedProject.preSalesCostTable : currentProject?.preSalesCostTable
    };
  }
  refreshCostInputs();
  renderExternalExcelMeta(currentProject.externalCostFile);
  alert('对外成本Excel已删除');
}

async function fetchQualityColumns(projectId = '', projectSeq = '', sourceProjectSeq = '') {
  try {
    const params = new URLSearchParams();
    if (projectId) params.set('projectId', projectId);
    if (projectSeq) params.set('projectSeq', projectSeq);
    if (sourceProjectSeq) params.set('sourceProjectSeq', sourceProjectSeq);
    const qs = params.toString() ? `?${params.toString()}` : '';
    const res = await fetch(`${API_URL}/quality/columns${qs}`);
    if (!res.ok) return null;
    return await res.json();
  } catch (_) {
    return null;
  }
}


async function savePartial(payload, successText, options = {}) {
  const silent = Boolean(options && options.silent);
  if (!currentProject) return;
  const res = await fetch(`${API_URL}/projects/${currentProject.id}`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload)
  });
  if (!res.ok) {
    const msg = await res.text();
    throw new Error(msg || '保存失败');
  }
  currentProject = await res.json();
  refreshDetailHeader();
  if (!silent) {
    alert(successText);
  }
}

function scheduleAutoSave() {
  if (suppressAutoSave || !currentProject) return;
  if (autoSaveTimer) {
    clearTimeout(autoSaveTimer);
  }
  autoSaveTimer = setTimeout(() => {
    autoSaveTimer = null;
    runAutoSave();
  }, 1200);
}

async function runAutoSave() {
  if (suppressAutoSave || !currentProject) return;
  if (autoSaveInFlight) {
    autoSaveQueued = true;
    return;
  }

  autoSaveInFlight = true;
  try {
    await savePartial(buildProjectDetailPayload(), '自动保存成功', { silent: true });
  } catch (e) {
    console.error('自动保存失败:', e);
  } finally {
    autoSaveInFlight = false;
    if (autoSaveQueued) {
      autoSaveQueued = false;
      scheduleAutoSave();
    }
  }
}

function bindAutoSave() {
  const root = document.querySelector('.tab-content');
  if (!root) return;
  if (root.dataset.boundAutoSave === '1') return;
  root.dataset.boundAutoSave = '1';

  const onAnyChange = (e) => {
    const target = e && e.target;
    if (!target) return;
    if (target.tagName === 'BUTTON') return;
    if (target.type === 'file') return;
    if (target.readOnly) return;
    scheduleAutoSave();
  };

  root.addEventListener('input', onAnyChange, true);
  root.addEventListener('change', onAnyChange, true);
}

function bindSaveButtons() {
  const saveBasicBtn = document.getElementById('saveBasicBtn');
  if (saveBasicBtn && saveBasicBtn.dataset.boundBasicSave !== '1') {
    saveBasicBtn.addEventListener('click', async () => {
      try {
        await savePartial(buildProjectDetailPayload(), '项目信息已保存');
      } catch (e) {
        alert(`保存失败：${e.message}`);
      }
    });
    saveBasicBtn.dataset.boundBasicSave = '1';
  }

  document.getElementById('saveProgressBtn').addEventListener('click', async () => {
    try {
      await savePartial(buildProjectDetailPayload(), '项目进度已保存');
    } catch (e) {
      alert(`保存失败：${e.message}`);
    }
  });

  const saveQualityBtns = Array.from(document.querySelectorAll('[data-action="save-quality"]'));
  saveQualityBtns.forEach(btn => {
    if (btn.dataset.boundQualitySave === '1') return;
    btn.addEventListener('click', async () => {
      try {
        await savePartial(buildProjectDetailPayload(), '项目质量已保存');
      } catch (e) {
        alert(`保存失败：${e.message}`);
      }
    });
    btn.dataset.boundQualitySave = '1';
  });

  const saveQualityCheckBtns = Array.from(document.querySelectorAll('[data-action="save-quality-check"]'));
  saveQualityCheckBtns.forEach(btn => {
    if (btn.dataset.boundQualityCheckSave === '1') return;
    btn.addEventListener('click', async () => {
      try {
        await savePartial(buildProjectDetailPayload(), '质量检查报告已保存');
      } catch (e) {
        alert(`保存失败：${e.message}`);
      }
    });
    btn.dataset.boundQualityCheckSave = '1';
  });

  document.getElementById('saveCostBtn').addEventListener('click', async () => {
    try {
      await savePartial(buildProjectDetailPayload(), '项目成本已保存');
    } catch (e) {
      alert(`保存失败：${e.message}`);
    }
  });

  const uploadBtn = document.getElementById('uploadPreSalesExcelBtn');
  if (uploadBtn) {
    uploadBtn.addEventListener('click', async () => {
      try {
        await uploadPreSalesExcel();
      } catch (e) {
        alert(`上传失败：${e.message}`);
      }
    });
  }

  const reparseBtn = document.getElementById('reparsePreSalesExcelBtn');
  if (reparseBtn) {
    reparseBtn.addEventListener('click', async () => {
      try {
        await reparsePreSalesExcel();
      } catch (e) {
        alert(`重解析失败：${e.message}`);
      }
    });
  }

  const uploadExternalBtn = document.getElementById('uploadExternalExcelBtn');
  if (uploadExternalBtn) {
    uploadExternalBtn.addEventListener('click', async () => {
      try {
        await uploadExternalExcel();
      } catch (e) {
        alert(`上传失败：${e.message}`);
      }
    });
  }
}

function bindDetailTabsFallback() {
  const tabList = document.getElementById('detailTabs');
  if (!tabList) return;

  const buttons = Array.from(tabList.querySelectorAll('button[data-bs-target]'));
  const panes = Array.from(document.querySelectorAll('.tab-content .tab-pane'));
  if (!buttons.length || !panes.length) return;

  buttons.forEach(btn => {
    if (btn.dataset.boundTabFallback === '1') return;
    btn.addEventListener('click', (e) => {
      const target = btn.getAttribute('data-bs-target');
      if (!target || !target.startsWith('#')) return;

      const targetPane = document.querySelector(target);
      if (!targetPane) return;

      e.preventDefault();
      buttons.forEach(b => b.classList.remove('active'));
      panes.forEach(p => {
        p.classList.remove('show');
        p.classList.remove('active');
      });

      btn.classList.add('active');
      targetPane.classList.add('show');
      targetPane.classList.add('active');
    });
    btn.dataset.boundTabFallback = '1';
  });
}

async function init() {
  const id = getProjectIdFromQuery();
  if (!id) {
    alert('缺少项目ID');
    window.location.href = '/';
    return;
  }

  const res = await fetch(`${API_URL}/projects/${id}`);
  if (!res.ok) {
    alert('项目不存在或已删除');
    window.location.href = '/';
    return;
  }

  currentProject = await res.json();
  refreshDetailHeader();

  setPreSalesUploadHealth(false, 'PRE API /api/projects/:id/cost/presales/upload => CHECKING');
  setExternalUploadHealth(false, 'EXT API /api/projects/:id/cost/external/upload => CHECKING');

  renderBasicFields(currentProject);
  ensureQualityCheckRemarkColumn();
  convertQualityCheckInputsToSelects();
  document.getElementById('progressInput').value = currentProject.projectProgress || '';
  applyQualityInputs(currentProject);

  const importedMetricRow = await fetchQualityMetricByProjectSeq(currentProject.projectSeq);
  if (importedMetricRow) {
    applyImportedQualityMetricRow(importedMetricRow);
  }
  const importedQualityRow = await fetchQualityReportByProjectSeq(currentProject.projectSeq);
  if (importedQualityRow) {
    applyImportedQualityCheckRow(importedQualityRow);
  }

  bindQualityProcessComplianceSync();
  updateProcessComplianceAndSync();
  refreshCostInputs();
  renderPreSalesExcelPreview(currentProject.preSalesCostTable);
  renderExternalExcelMeta(currentProject.externalCostFile);
  await checkPreSalesUploadAvailability();
  await checkExternalUploadAvailability();

  bindDetailTabsFallback();
  bindSaveButtons();
  bindExternalSummaryAutoSum();
  bindExternalBreakdownAutoSum();
  bindInternalWorkloadAutoSum();
  bindActualWorkloadAutoSum();
  bindAutoSave();
  suppressAutoSave = false;
}

document.addEventListener('DOMContentLoaded', () => {
  init().catch(err => {
    alert(`加载失败：${err.message}`);
  });
});
