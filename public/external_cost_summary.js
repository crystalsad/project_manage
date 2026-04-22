const API_URL = '/api';

function projectDetailUrl(project) {
  return `project_detail.html?id=${project.id}`;
}

function renderProjectSeqLink(project) {
  const seq = String(project && project.projectSeq || '').trim() || '-';
  const id = Number(project && project.id || 0);
  if (!Number.isFinite(id) || id <= 0) {
    return seq;
  }
  return `<a href="project_detail.html?id=${id}" onclick="event.stopPropagation()">${seq}</a>`;
}

function parseMoney(value) {
  const text = String(value == null ? '' : value).trim();
  if (!text) return 0;
  const normalized = text.replace(/,/g, '');
  const match = normalized.match(/-?\d+(?:\.\d+)?/);
  if (!match) return 0;
  const num = Number(match[0]);
  return Number.isFinite(num) ? num : 0;
}

function formatMoney(value) {
  const num = Number(value || 0);
  if (!Number.isFinite(num)) return '-';
  return num.toLocaleString('zh-CN', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2
  });
}

function resolveExternalCostSummary(project) {
  const current = project && typeof project.externalCostSummary === 'object'
    ? project.externalCostSummary
    : null;
  const legacy = project && project.projectCost && typeof project.projectCost.externalCostSummary === 'object'
    ? project.projectCost.externalCostSummary
    : null;
  const src = current || legacy || {};

  return {
    materialCost: parseMoney(src.materialCost),
    indirectCost: parseMoney(src.indirectCost),
    directCost: parseMoney(src.directCost),
    total: parseMoney(src.total)
  };
}

function resolveExternalCostSummaryRaw(project) {
  const current = project && typeof project.externalCostSummary === 'object'
    ? project.externalCostSummary
    : null;
  const legacy = project && project.projectCost && typeof project.projectCost.externalCostSummary === 'object'
    ? project.projectCost.externalCostSummary
    : null;
  return current || legacy || {};
}

function resolveExternalCostProvided(project) {
  const explicit = String(project && project.externalCostProvided || '').trim().toUpperCase();
  const raw = resolveExternalCostSummaryRaw(project);
  const hasBaselineValue = ['materialCost', 'indirectCost', 'directCost', 'total']
    .some(key => String(raw[key] == null ? '' : raw[key]).trim() !== '');
  const externalCostText = String(
    (project && project.externalCost) ||
    (project && project.projectCost && project.projectCost.externalCost) ||
    ''
  ).trim();

  if (hasBaselineValue || externalCostText) return true;
  return explicit === 'Y';
}

function normalizeBreakdownRow(row) {
  const src = row && typeof row === 'object' ? row : {};
  return {
    materialCost: parseMoney(src.materialCost),
    indirectFee: parseMoney(src.indirectFee),
    carryoverDirectFee: parseMoney(src.carryoverDirectFee),
    advancePayment: parseMoney(src.advancePayment),
    total: parseMoney(src.total)
  };
}

function resolveExternalCostBreakdownRows(project) {
  const currentRows = Array.isArray(project && project.externalCostBreakdownRows)
    ? project.externalCostBreakdownRows
    : null;
  const legacyRows = Array.isArray(project && project.projectCost && project.projectCost.externalCostBreakdownRows)
    ? project.projectCost.externalCostBreakdownRows
    : null;
  const list = currentRows || legacyRows || [];
  return list.map(normalizeBreakdownRow);
}

function calcUsedCostByBreakdown(rows) {
  const list = Array.isArray(rows) ? rows : [];
  return list.reduce((acc, row) => {
    const material = parseMoney(row.materialCost);
    const indirect = parseMoney(row.indirectFee);
    const direct = parseMoney(row.carryoverDirectFee) + parseMoney(row.advancePayment);
    const total = parseMoney(row.total) || (material + indirect + direct);

    acc.materialCost += material;
    acc.indirectCost += indirect;
    acc.directCost += direct;
    acc.total += total;
    return acc;
  }, {
    materialCost: 0,
    indirectCost: 0,
    directCost: 0,
    total: 0
  });
}

function calcRemainCost(baseline, used) {
  const remain = {
    materialCost: baseline.materialCost - used.materialCost,
    indirectCost: baseline.indirectCost - used.indirectCost,
    directCost: baseline.directCost - used.directCost,
    total: baseline.total - used.total
  };

  const fallbackTotal = remain.materialCost + remain.indirectCost + remain.directCost;
  if (Math.abs(remain.total) < 1e-8 && Math.abs(fallbackTotal) > 1e-8) {
    remain.total = fallbackTotal;
  }

  return remain;
}

function baselineFilledCount(projects) {
  return projects.filter(resolveExternalCostProvided).length;
}

function renderStats(projects) {
  const total = projects.length;
  const filled = baselineFilledCount(projects);
  const ratio = total ? ((filled / total) * 100).toFixed(1) : '0.0';

  const totalEl = document.getElementById('externalCostProjectCount');
  const filledEl = document.getElementById('externalCostBaselineFilledCount');
  const ratioEl = document.getElementById('externalCostBaselineCoverage');

  if (totalEl) totalEl.textContent = String(total);
  if (filledEl) filledEl.textContent = String(filled);
  if (ratioEl) ratioEl.textContent = `${ratio}%`;
}

function renderTable(projects) {
  const body = document.getElementById('externalCostSummaryBody');
  if (!body) return;

  if (!Array.isArray(projects) || projects.length === 0) {
    body.innerHTML = '<tr><td colspan="14" class="text-center text-muted py-3">暂无项目</td></tr>';
    return;
  }

  const rowsHtml = projects.map(project => {
    const baseline = resolveExternalCostSummary(project);
    const used = calcUsedCostByBreakdown(resolveExternalCostBreakdownRows(project));
    const remain = calcRemainCost(baseline, used);
    const detailUrl = projectDetailUrl(project);

    return `
      <tr class="summary-clickable-row" onclick="window.location.href='${detailUrl}'">
        <td>${renderProjectSeqLink(project)}</td>
        <td>${project.name || '-'}</td>

        <td class="cell-baseline">${formatMoney(baseline.materialCost)}</td>
        <td class="cell-baseline">${formatMoney(baseline.indirectCost)}</td>
        <td class="cell-baseline">${formatMoney(baseline.directCost)}</td>
        <td class="cell-baseline">${formatMoney(baseline.total)}</td>

        <td class="cell-used">${formatMoney(used.materialCost)}</td>
        <td class="cell-used">${formatMoney(used.indirectCost)}</td>
        <td class="cell-used">${formatMoney(used.directCost)}</td>
        <td class="cell-used">${formatMoney(used.total)}</td>

        <td class="cell-remain">${formatMoney(remain.materialCost)}</td>
        <td class="cell-remain">${formatMoney(remain.indirectCost)}</td>
        <td class="cell-remain">${formatMoney(remain.directCost)}</td>
        <td class="cell-remain">${formatMoney(remain.total)}</td>
      </tr>
    `;
  }).join('');

  body.innerHTML = rowsHtml;
}

async function initExternalCostSummary() {
  try {
    const res = await fetch(`${API_URL}/projects`);
    if (!res.ok) throw new Error(`加载失败: ${res.status}`);

    const projects = await res.json();
    const providedProjects = (Array.isArray(projects) ? projects : []).filter(resolveExternalCostProvided);
    renderStats(projects);
    renderTable(providedProjects);
  } catch (err) {
    const body = document.getElementById('externalCostSummaryBody');
    if (body) {
      body.innerHTML = `<tr><td colspan="14" class="text-center text-danger py-3">${String(err.message || err)}</td></tr>`;
    }
  }
}

document.addEventListener('DOMContentLoaded', initExternalCostSummary);
