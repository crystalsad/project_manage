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

function resolveWorkloadEstimate(project) {
  const legacy = project && project.projectCost && typeof project.projectCost.workloadEstimate === 'object'
    ? project.projectCost.workloadEstimate
    : null;
  const current = project && typeof project.workloadEstimate === 'object'
    ? project.workloadEstimate
    : null;
  const src = current || legacy || {};

  return {
    devTest: parseMoney(src.devTest),
    mgmtImpl: parseMoney(src.mgmtImpl),
    total: parseMoney(src.total)
  };
}

function resolveActualWorkloadRows(project) {
  const currentRows = Array.isArray(project && project.actualWorkloadRows)
    ? project.actualWorkloadRows
    : null;
  const legacyRows = Array.isArray(project && project.projectCost && project.projectCost.actualWorkloadRows)
    ? project.projectCost.actualWorkloadRows
    : null;
  return currentRows || legacyRows || [];
}

function calcUsedWorkload(rows) {
  return (Array.isArray(rows) ? rows : []).reduce((acc, row) => {
    const dev = parseMoney(row && row.devTest);
    const mgmt = parseMoney(row && row.mgmtImpl);
    const total = parseMoney(row && row.total) || (dev + mgmt);
    acc.devTest += dev;
    acc.mgmtImpl += mgmt;
    acc.total += total;
    return acc;
  }, {
    devTest: 0,
    mgmtImpl: 0,
    total: 0
  });
}

function calcRemainWorkload(baseline, used) {
  const remain = {
    devTest: baseline.devTest - used.devTest,
    mgmtImpl: baseline.mgmtImpl - used.mgmtImpl,
    total: baseline.total - used.total
  };

  const fallbackTotal = remain.devTest + remain.mgmtImpl;
  if (Math.abs(remain.total) < 1e-8 && Math.abs(fallbackTotal) > 1e-8) {
    remain.total = fallbackTotal;
  }

  return remain;
}

function resolveInternalCostProvided(project) {
  const baseline = resolveWorkloadEstimate(project);
  const used = calcUsedWorkload(resolveActualWorkloadRows(project));
  const hasWorkloadValue = [
    baseline.devTest,
    baseline.mgmtImpl,
    baseline.total,
    used.devTest,
    used.mgmtImpl,
    used.total
  ].some(v => Math.abs(Number(v || 0)) > 1e-8);

  if (hasWorkloadValue) return true;
  return String(project && project.internalCostBaseline || '').trim() !== '';
}

function baselineFilledCount(projects) {
  return projects.filter(resolveInternalCostProvided).length;
}

function renderStats(projects) {
  const total = projects.length;
  const filled = baselineFilledCount(projects);
  const ratio = total ? ((filled / total) * 100).toFixed(1) : '0.0';

  const totalEl = document.getElementById('internalCostProjectCount');
  const filledEl = document.getElementById('internalCostBaselineFilledCount');
  const ratioEl = document.getElementById('internalCostBaselineCoverage');

  if (totalEl) totalEl.textContent = String(total);
  if (filledEl) filledEl.textContent = String(filled);
  if (ratioEl) ratioEl.textContent = `${ratio}%`;
}

function renderTable(projects) {
  const body = document.getElementById('internalCostSummaryBody');
  if (!body) return;

  if (!Array.isArray(projects) || projects.length === 0) {
    body.innerHTML = '<tr><td colspan="11" class="text-center text-muted py-3">暂无项目</td></tr>';
    return;
  }

  const rowsHtml = projects.map(project => {
    const baseline = resolveWorkloadEstimate(project);
    const used = calcUsedWorkload(resolveActualWorkloadRows(project));
    const remain = calcRemainWorkload(baseline, used);
    const detailUrl = projectDetailUrl(project);

    return `
      <tr class="summary-clickable-row" onclick="window.location.href='${detailUrl}'">
        <td>${renderProjectSeqLink(project)}</td>
        <td>${project.name || '-'}</td>

        <td class="cell-baseline">${formatMoney(baseline.devTest)}</td>
        <td class="cell-baseline">${formatMoney(baseline.mgmtImpl)}</td>
        <td class="cell-baseline">${formatMoney(baseline.total)}</td>

        <td class="cell-used">${formatMoney(used.devTest)}</td>
        <td class="cell-used">${formatMoney(used.mgmtImpl)}</td>
        <td class="cell-used">${formatMoney(used.total)}</td>

        <td class="cell-remain">${formatMoney(remain.devTest)}</td>
        <td class="cell-remain">${formatMoney(remain.mgmtImpl)}</td>
        <td class="cell-remain">${formatMoney(remain.total)}</td>
      </tr>
    `;
  }).join('');

  body.innerHTML = rowsHtml;
}

async function initInternalCostBaselineSummary() {
  try {
    const res = await fetch(`${API_URL}/projects`);
    if (!res.ok) throw new Error(`加载失败: ${res.status}`);

    const projects = await res.json();
    const list = Array.isArray(projects) ? projects : [];
    const providedProjects = list.filter(resolveInternalCostProvided);
    renderStats(list);
    renderTable(providedProjects);
  } catch (err) {
    const body = document.getElementById('internalCostSummaryBody');
    if (body) {
      body.innerHTML = `<tr><td colspan="11" class="text-center text-danger py-3">${String(err.message || err)}</td></tr>`;
    }
  }
}

document.addEventListener('DOMContentLoaded', initInternalCostBaselineSummary);
