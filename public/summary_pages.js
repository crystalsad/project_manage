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

function isFilled(text) {
  return String(text || '').trim().length > 0;
}

function qualityFilledCount(project) {
  const qualityData = (project && (project.qualityData || project.projectQuality)) || {};
  const metricRows = Array.isArray(qualityData.metricReportRows) ? qualityData.metricReportRows : [];
  const checkRows = Array.isArray(qualityData.qualityCheckRows) ? qualityData.qualityCheckRows : [];
  const metricCount = metricRows.filter(r => isFilled(r && r.value)).length;
  const checkCount = checkRows.filter(r => isFilled(r && r.value)).length;
  return metricCount + checkCount;
}

function progressFilled(project) {
  return isFilled(project && project.projectProgress);
}

function healthLevel(project) {
  const qCount = qualityFilledCount(project);
  const pFilled = progressFilled(project);
  if (qCount >= 8 && pFilled) {
    return { level: '健康', className: 'success', reason: '质量与进度信息较完整' };
  }
  if (qCount >= 3 || pFilled) {
    return { level: '关注', className: 'warning', reason: '已有部分关键信息，建议继续补全' };
  }
  return { level: '风险', className: 'danger', reason: '质量与进度信息缺失较多' };
}

function renderQuality(projects) {
  const total = projects.length;
  const filledProjects = projects.filter(p => qualityFilledCount(p) > 0).length;
  const rate = total ? ((filledProjects / total) * 100).toFixed(1) : '0.0';

  document.getElementById('qualityTotalProjects').textContent = String(total);
  document.getElementById('qualityFilledProjects').textContent = String(filledProjects);
  document.getElementById('qualityCoverageRate').textContent = `${rate}%`;

  const body = document.getElementById('qualitySummaryBody');
  body.innerHTML = projects.map(project => {
    const filled = qualityFilledCount(project);
    const detailUrl = projectDetailUrl(project);
    return `
      <tr class="summary-clickable-row" onclick="window.location.href='${detailUrl}'">
        <td>${renderProjectSeqLink(project)}</td>
        <td>${project.name || '-'}</td>
        <td>${filled}</td>
        <td>
          ${filled > 0 ? '<span class="badge bg-success">已填写</span>' : '<span class="badge bg-secondary">未填写</span>'}
          <a class="btn btn-link btn-sm ms-2 p-0" href="${detailUrl}" onclick="event.stopPropagation()">查看详情</a>
        </td>
      </tr>
    `;
  }).join('') || '<tr><td colspan="4" class="text-muted">暂无项目</td></tr>';
}

function renderProgress(projects) {
  const total = projects.length;
  const planned = projects.filter(p => (p.status || '规划中') === '规划中').length;
  const active = projects.filter(p => p.status === '进行中').length;
  const done = projects.filter(p => p.status === '已完成').length;

  document.getElementById('progressTotalProjects').textContent = String(total);
  document.getElementById('progressPlanned').textContent = String(planned);
  document.getElementById('progressActive').textContent = String(active);
  document.getElementById('progressDone').textContent = String(done);

  const body = document.getElementById('progressSummaryBody');
  body.innerHTML = projects.map(project => {
    const filled = progressFilled(project);
    const detailUrl = projectDetailUrl(project);
    return `
      <tr class="summary-clickable-row" onclick="window.location.href='${detailUrl}'">
        <td>${renderProjectSeqLink(project)}</td>
        <td>${project.name || '-'}</td>
        <td>${project.status || '规划中'}</td>
        <td>
          ${filled ? '<span class="badge bg-success">已填写</span>' : '<span class="badge bg-secondary">未填写</span>'}
          <a class="btn btn-link btn-sm ms-2 p-0" href="${detailUrl}" onclick="event.stopPropagation()">查看详情</a>
        </td>
      </tr>
    `;
  }).join('') || '<tr><td colspan="4" class="text-muted">暂无项目</td></tr>';
}

function renderHealth(projects) {
  let good = 0;
  let warn = 0;
  let risk = 0;

  const rows = projects.map(project => {
    const h = healthLevel(project);
    const detailUrl = projectDetailUrl(project);
    if (h.level === '健康') good += 1;
    if (h.level === '关注') warn += 1;
    if (h.level === '风险') risk += 1;
    return `
      <tr class="summary-clickable-row" onclick="window.location.href='${detailUrl}'">
        <td>${renderProjectSeqLink(project)}</td>
        <td>${project.name || '-'}</td>
        <td><span class="badge bg-${h.className}">${h.level}</span></td>
        <td>${h.reason} <a class="btn btn-link btn-sm ms-2 p-0" href="${detailUrl}" onclick="event.stopPropagation()">查看详情</a></td>
      </tr>
    `;
  }).join('');

  document.getElementById('healthGood').textContent = String(good);
  document.getElementById('healthWarn').textContent = String(warn);
  document.getElementById('healthRisk').textContent = String(risk);
  document.getElementById('healthTotal').textContent = String(projects.length);

  const body = document.getElementById('healthSummaryBody');
  body.innerHTML = rows || '<tr><td colspan="4" class="text-muted">暂无项目</td></tr>';
}

async function initSummaryPage() {
  const page = document.body.getAttribute('data-summary-page');
  if (!page) return;

  try {
    const res = await fetch(`${API_URL}/projects`);
    const projects = await res.json();

    if (page === 'quality') {
      renderQuality(projects);
      return;
    }
    if (page === 'progress') {
      renderProgress(projects);
      return;
    }
    if (page === 'health') {
      renderHealth(projects);
    }
  } catch (err) {
    console.error('加载汇总数据失败:', err);
  }
}

document.addEventListener('DOMContentLoaded', initSummaryPage);
