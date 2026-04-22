const API_URL = '/api';
let currentProjectId = null; // 当前选中的项目ID
let allProjects = [];
let columnFilters = {};
const RECENT_TOP_IDS_KEY = 'recentTopProjectIds';
const QA_OWNER_OPTIONS_DEFAULT = ['', '杜娜', '单晴'];
let qaOwnerOptions = [...QA_OWNER_OPTIONS_DEFAULT];
let appConfigReadyPromise = null;

async function fetchJson(url) {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`请求失败: ${res.status}`);
  return res.json();
}

function normalizeStringArray(value, fallback) {
  if (!Array.isArray(value)) return [...(fallback || [])];
  return value.map(item => String(item || '').trim());
}

async function ensureAppConfigLoaded() {
  if (appConfigReadyPromise) return appConfigReadyPromise;

  appConfigReadyPromise = (async () => {
    try {
      const data = await fetchJson(`${API_URL}/frontend-configs?keys=${encodeURIComponent('qaOwnerOptions')}`);
      const cfg = data && data.configs && typeof data.configs === 'object' ? data.configs : {};
      qaOwnerOptions = normalizeStringArray(cfg.qaOwnerOptions, QA_OWNER_OPTIONS_DEFAULT);
      if (!qaOwnerOptions.some(item => item === '')) {
        qaOwnerOptions.unshift('');
      }
    } catch (_) {
      qaOwnerOptions = [...QA_OWNER_OPTIONS_DEFAULT];
    }
  })();

  return appConfigReadyPromise;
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

function saveRecentTopProjectIds(ids) {
  const normalized = Array.from(new Set((ids || [])
    .map(v => Number(v))
    .filter(v => Number.isFinite(v) && v > 0)))
    .slice(0, 30);
  localStorage.setItem(RECENT_TOP_IDS_KEY, JSON.stringify(normalized));
}

function markProjectAsRecentTop(projectId) {
  const id = Number(projectId);
  if (!Number.isFinite(id) || id <= 0) return;
  const ids = getRecentTopProjectIds();
  const next = [id, ...ids.filter(v => v !== id)];
  saveRecentTopProjectIds(next);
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

  // 在基础排序上，将“最近新建”项目进一步置顶
  const recentIds = getRecentTopProjectIds();
  if (!recentIds.length) return baseOrdered;

  const topSet = new Set(recentIds.map(v => Number(v)).filter(v => Number.isFinite(v) && v > 0));
  const top = baseOrdered.filter(item => topSet.has(Number(item.id)));
  const rest = baseOrdered.filter(item => !topSet.has(Number(item.id)));
  return [...top, ...rest];
}

// 页面加载时获取项目列表
document.addEventListener('DOMContentLoaded', () => {
  loadProjects();
  updateClock();
  setInterval(updateClock, 1000);

  const importBtn = document.getElementById('importExcelBtn');
  const fileInput = document.getElementById('excelFileInput');

  if (importBtn && fileInput) {
    importBtn.addEventListener('click', () => fileInput.click());
    fileInput.addEventListener('change', importProjectsFromExcel);
  }
});

function updateClock() {
  const now = new Date();
  document.getElementById('currentTime').textContent = now.toLocaleString();
}

// 加载所有项目
async function loadProjects() {
  try {
    await ensureAppConfigLoaded();
    const res = await fetch(`${API_URL}/projects`);
    const projects = await res.json();
    const orderedProjects = sortProjectsKeepOriginalOrderWithRecentTop(projects);
    allProjects = orderedProjects;
    displayProjects(orderedProjects);
    updateStats(orderedProjects);
  } catch (err) {
    console.error('加载项目失败:', err);
  }
}

function escapeHtml(text) {
  const div = document.createElement('div');
  div.textContent = text == null ? '' : String(text);
  return div.innerHTML;
}

function getProjectLead(project) {
  return project.deliveryPM || project.regionalPM || project.techManager || '-';
}

function getProjectTableColumns(projects) {
  const fixedColumns = [
    { key: 'projectSeq', label: '项目序号' },
    { key: 'contractNo', label: '合同号' },
    { key: 'name', label: '项目名称/合同名称' },
    { key: 'status', label: '项目状态' },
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
    { key: 'projectSummary', label: '项目简介（含项目范围）' },
    { key: 'relatedEquipment', label: '关联大设备名称及数量' },
    { key: 'installAddress', label: '安装地址' },
    { key: 'upgradeNotes', label: '升级关联说明' },
    { key: 'remarks', label: '备注' },
    { key: 'svnGreen', label: 'SVN地址-绿区' },
    { key: 'svnRed', label: 'SVN地址-红区' },
    { key: 'nasPath', label: 'Nas路径（现场版本发布）' },
    { key: 'jiraProjectName', label: 'JIRA项目名称' },
    { key: 'manhourProjectName', label: '工时项目名称' },
    { key: 'qa', label: 'QA' }
  ];

  return [...fixedColumns, { key: '__actions', label: '操作' }];
}

function getProjectColumnValue(project, column) {
  if (column.key === '__actions') return '';
  if (column.key === 'projectSeq') return project.projectSeq || project.id || '-';
  if (column.key === 'name') return project.name || '-';
  if (column.key === 'status') return project.status || '执行中';
  if (column.key === 'createdAt') return project.createdAt || '-';

  if (column.isRaw) {
    if (project.rawData && Object.prototype.hasOwnProperty.call(project.rawData, column.key)) {
      return project.rawData[column.key] == null || project.rawData[column.key] === '' ? '-' : project.rawData[column.key];
    }
    if (Object.prototype.hasOwnProperty.call(project, column.key)) {
      return project[column.key] == null || project[column.key] === '' ? '-' : project[column.key];
    }
    return '-';
  }

  return project[column.key] == null || project[column.key] === '' ? '-' : project[column.key];
}

function getEditableProjectColumnValue(project, column) {
  if (column.key === '__actions') return '';
  if (column.key === 'projectSeq') return project.projectSeq || '';
  if (column.key === 'name') return project.name || '';
  if (column.key === 'status') return project.status || '';

  if (column.isRaw) {
    if (project.rawData && Object.prototype.hasOwnProperty.call(project.rawData, column.key)) {
      return project.rawData[column.key] == null ? '' : String(project.rawData[column.key]);
    }
    if (Object.prototype.hasOwnProperty.call(project, column.key)) {
      return project[column.key] == null ? '' : String(project[column.key]);
    }
    return '';
  }

  return project[column.key] == null ? '' : String(project[column.key]);
}

function renderEditableCellControl(project, column, cellClass, editableValue) {
  const rowId = Number(project && project.id || 0);
  const safeValue = escapeHtml(editableValue);
  const safeKey = escapeHtml(column.key);

  if (column.key === 'qa') {
    const options = Array.isArray(qaOwnerOptions) && qaOwnerOptions.length > 0
      ? qaOwnerOptions
      : QA_OWNER_OPTIONS_DEFAULT;
    const optionsHtml = options.map(option => {
      const label = option || '请选择';
      const selected = editableValue === option ? ' selected' : '';
      return `<option value="${escapeHtml(option)}"${selected}>${escapeHtml(label)}</option>`;
    }).join('');

    return `<td class="${cellClass}"><select class="form-select form-select-sm" data-row-id="${rowId}" data-col-key="${safeKey}" onclick="event.stopPropagation()">${optionsHtml}</select></td>`;
  }

  return `<td class="${cellClass}"><input type="text" class="form-control form-control-sm" value="${safeValue}" data-row-id="${rowId}" data-col-key="${safeKey}" onclick="event.stopPropagation()"></td>`;
}

function normalizeFilterValue(value) {
  return String(value == null ? '' : value).trim().toLowerCase();
}

function getFilteredProjects(projects, columns) {
  const activeFilters = Object.entries(columnFilters)
    .map(([key, value]) => [key, normalizeFilterValue(value)])
    .filter(([, value]) => value !== '');

  if (activeFilters.length === 0) return projects;

  return projects.filter(project => activeFilters.every(([key, keyword]) => {
    const column = columns.find(col => col.key === key);
    if (!column) return true;
    const cellText = normalizeFilterValue(getProjectColumnValue(project, column));
    return cellText.includes(keyword);
  }));
}

function getFilterListId(columnKey) {
  return `column-filter-options-${String(columnKey || '').replace(/[^a-zA-Z0-9_-]/g, '-')}`;
}

function buildColumnFilterOptions(projects, columns) {
  const optionsByColumn = {};

  columns.forEach(column => {
    if (column.key === '__actions') return;

    const seen = new Set();
    const options = [];

    projects.forEach(project => {
      const raw = String(getProjectColumnValue(project, column) || '').trim();
      if (!raw || raw === '-') return;
      if (seen.has(raw)) return;
      seen.add(raw);
      options.push(raw);
    });

    options.sort((a, b) => a.localeCompare(b, 'zh-CN'));
    optionsByColumn[column.key] = options;
  });

  return optionsByColumn;
}

function rerenderWithFilterInputState(filterKey, caretPos = null) {
  const pageScrollY = window.scrollY;
  const tableWrapper = document.getElementById('projectsTableWrapper');
  const tableScrollLeft = tableWrapper ? tableWrapper.scrollLeft : 0;
  const tableScrollTop = tableWrapper ? tableWrapper.scrollTop : 0;

  displayProjects(allProjects);

  const escapedKey = String(filterKey || '').replace(/"/g, '\\"');
  const input = document.querySelector(`.column-filter-input[data-filter-key="${escapedKey}"]`);
  if (input) {
    input.focus();
    if (typeof caretPos === 'number') {
      const nextPos = Math.max(0, Math.min(caretPos, input.value.length));
      input.setSelectionRange(nextPos, nextPos);
    }
  }

  const nextWrapper = document.getElementById('projectsTableWrapper');
  if (nextWrapper) {
    nextWrapper.scrollLeft = tableScrollLeft;
    nextWrapper.scrollTop = tableScrollTop;
  }
  window.scrollTo(0, pageScrollY);
}

function bindColumnFilterInputs() {
  const inputs = document.querySelectorAll('.column-filter-input');
  inputs.forEach(input => {
    input.addEventListener('click', event => event.stopPropagation());
    input.addEventListener('keydown', event => event.stopPropagation());

    // 再次筛选时可直接覆盖原值，避免手动删除全部文本
    input.addEventListener('focus', () => {
      input.select();
    });

    input.addEventListener('input', event => {
      const key = event.target.getAttribute('data-filter-key');
      if (!key) return;
      columnFilters[key] = event.target.value || '';
      const caretPos = typeof event.target.selectionStart === 'number'
        ? event.target.selectionStart
        : null;
      rerenderWithFilterInputState(key, caretPos);
    });
  });
}

function setupTableScrollbar() {
  const tableWrapper = document.getElementById('projectsTableWrapper');
  const horizontalScrollbar = document.getElementById('projectsTableScrollbar');
  const horizontalScrollbarInner = document.getElementById('projectsTableScrollbarInner');
  const verticalScrollbar = document.getElementById('projectsTableVerticalScrollbar');
  const verticalScrollbarInner = document.getElementById('projectsTableVerticalScrollbarInner');

  if (!tableWrapper || !horizontalScrollbar || !horizontalScrollbarInner || !verticalScrollbar || !verticalScrollbarInner) {
    return;
  }

  const syncSize = () => {
    const table = tableWrapper.querySelector('table');
    const scrollWidth = table ? table.scrollWidth : tableWrapper.scrollWidth;
    const scrollHeight = table ? table.scrollHeight : tableWrapper.scrollHeight;
    horizontalScrollbarInner.style.width = `${scrollWidth}px`;
    verticalScrollbarInner.style.height = `${scrollHeight}px`;

    const needsHorizontalScrollbar = scrollWidth > tableWrapper.clientWidth;
    const needsVerticalScrollbar = scrollHeight > tableWrapper.clientHeight;
    horizontalScrollbar.style.display = needsHorizontalScrollbar ? 'block' : 'none';
    verticalScrollbar.style.display = needsVerticalScrollbar ? 'block' : 'none';
  };

  let syncingHorizontalFromTable = false;
  let syncingHorizontalFromBar = false;
  let syncingVerticalFromTable = false;
  let syncingVerticalFromBar = false;

  tableWrapper.onscroll = () => {
    if (syncingHorizontalFromBar) {
      syncingHorizontalFromBar = false;
    } else {
      syncingHorizontalFromTable = true;
      horizontalScrollbar.scrollLeft = tableWrapper.scrollLeft;
    }

    if (syncingVerticalFromBar) {
      syncingVerticalFromBar = false;
    } else {
      syncingVerticalFromTable = true;
      verticalScrollbar.scrollTop = tableWrapper.scrollTop;
    }
  };

  horizontalScrollbar.onscroll = () => {
    if (syncingHorizontalFromTable) {
      syncingHorizontalFromTable = false;
      return;
    }
    syncingHorizontalFromBar = true;
    tableWrapper.scrollLeft = horizontalScrollbar.scrollLeft;
  };

  verticalScrollbar.onscroll = () => {
    if (syncingVerticalFromTable) {
      syncingVerticalFromTable = false;
      return;
    }
    syncingVerticalFromBar = true;
    tableWrapper.scrollTop = verticalScrollbar.scrollTop;
  };

  syncSize();
  window.requestAnimationFrame(syncSize);
}

// 显示项目列表
function displayProjects(projects) {
  const container = document.getElementById('projectsContainer');
  if (projects.length === 0) {
    container.innerHTML = '<div class="col-12"><div class="alert alert-info">暂无项目，点击“新建项目”开始吧！</div></div>';
    return;
  }

  const columns = getProjectTableColumns(projects);
  const filteredProjects = getFilteredProjects(projects, columns);
  const filterOptions = buildColumnFilterOptions(filteredProjects, columns);

  container.className = '';

  const getHeaderClass = (column, index) => {
    const classes = [];
    if (index === 0) classes.push('sticky-col-1');
    if (index === 1) classes.push('sticky-col-2', 'contract-no-col');
    if (index === 2) classes.push('sticky-col-3', 'project-name-col');
    return classes.join(' ');
  };

  const getCellClass = (column, index) => {
    const classes = [];
    if (index === 0) classes.push('sticky-col-1');
    if (index === 1) classes.push('sticky-col-2', 'contract-no-col');
    if (index === 2) classes.push('sticky-col-3', 'project-name-col');
    if (column.key === 'name') {
      classes.push('project-name-cell', 'fw-semibold');
    } else {
      classes.push('project-desc-cell');
    }
    return classes.join(' ');
  };

  container.innerHTML = `
    <div class="project-table-shell">
      <div id="projectsTableWrapper" class="table-responsive project-table-wrapper">
        <table class="table table-hover table-bordered project-list-table align-middle">
          <thead class="table-light">
            <tr>
              ${columns.map((column, index) => {
                const headerClass = getHeaderClass(column, index);
                if (column.key === '__actions') {
                  return `<th class="${headerClass}">${escapeHtml(column.label)}</th>`;
                }
                const filterValue = escapeHtml(columnFilters[column.key] || '');
                const listId = getFilterListId(column.key);
                return `
                  <th class="${headerClass}">
                    <div class="table-head-wrap">
                      <div class="table-head-label">${escapeHtml(column.label)}</div>
                      <input
                        class="column-filter-input form-control form-control-sm"
                        type="text"
                        list="${listId}"
                        data-filter-key="${escapeHtml(column.key)}"
                        value="${filterValue}"
                        placeholder="筛选"
                        autocomplete="off"
                      />
                    </div>
                  </th>
                `;
              }).join('')}
            </tr>
          </thead>
          <tbody>
            ${filteredProjects.length === 0
              ? `<tr><td colspan="${columns.length}" class="text-center text-muted py-3">没有符合筛选条件的数据</td></tr>`
              : filteredProjects.map(project => `
              <tr class="${currentProjectId === project.id ? 'selected-row' : ''}">
                ${columns.map((column, index) => {
                  if (column.key === '__actions') {
                    return `
                      <td class="project-desc-cell">
                        <div class="action-buttons">
                          <button class="btn btn-sm btn-outline-primary" onclick="saveProjectRow(${project.id}, event)">保存</button>
                          <button class="btn btn-sm btn-outline-danger" onclick="deleteProject(${project.id}, event)">删除</button>
                        </div>
                      </td>
                    `;
                  }

                  const value = getProjectColumnValue(project, column);
                  const cellClass = getCellClass(column, index);
                  if (index === 0 || column.key === 'projectSeq' || column.key === '项目序号') {
                    return `<td class="${cellClass}"><a href="project_detail.html?id=${project.id}" onclick="event.stopPropagation()">${escapeHtml(value)}</a></td>`;
                  }

                  const editableValue = getEditableProjectColumnValue(project, column);
                  return renderEditableCellControl(project, column, cellClass, editableValue);
                }).join('')}
              </tr>
            `).join('')}
          </tbody>
        </table>
      </div>
      <div id="projectsTableVerticalScrollbar" class="project-table-vertical-scrollbar">
        <div id="projectsTableVerticalScrollbarInner"></div>
      </div>
    </div>
    <div id="projectsTableScrollbar" class="project-table-scrollbar">
      <div id="projectsTableScrollbarInner"></div>
    </div>
    ${columns
      .filter(column => column.key !== '__actions')
      .map(column => {
        const listId = getFilterListId(column.key);
        const options = filterOptions[column.key] || [];
        return `
          <datalist id="${listId}">
            ${options.map(option => `<option value="${escapeHtml(option)}"></option>`).join('')}
          </datalist>
        `;
      })
      .join('')}
  `;

  setupTableScrollbar();
  bindColumnFilterInputs();
}

function getStatusBadge(status) {
  const map = {
    '执行中': 'bg-primary',
    '质保期': 'bg-info',
    '有偿维护期': 'bg-warning text-dark',
    '已过有偿维护期': 'bg-success'
  };
  return map[status] || 'bg-secondary';
}

// 更新统计数字
async function updateStats(projects) {
  document.getElementById('totalProjects').textContent = projects.length;
  document.getElementById('executingProjects').textContent = projects.filter(p => p.status === '执行中').length;
  document.getElementById('warrantyProjects').textContent = projects.filter(p => p.status === '质保期').length;
  document.getElementById('paidMaintenanceProjects').textContent = projects.filter(p => p.status === '有偿维护期').length;
  document.getElementById('expiredPaidMaintenanceProjects').textContent = projects.filter(p => p.status === '已过有偿维护期').length;
}

// 选择项目（仅高亮）
function selectProject(projectId) {
  currentProjectId = projectId;
}

// 显示任务面板
// 任务相关功能已移除

// 创建项目
async function createProject() {
  const getVal = id => document.getElementById(id) ? document.getElementById(id).value.trim() : '';
  const data = {
    projectSeq: getVal('projectSeq'),
    contractNo: getVal('contractNo'),
    name: getVal('projectName'),
    contractName: getVal('contractName'),
    status: getVal('projectStatus'),
    projectCostNo: getVal('projectCostNo'),
    regionalMarketManager: getVal('regionalMarketManager'),
    preSalesSupport: getVal('preSalesSupport'),
    regionalPM: getVal('regionalPM'),
    deliveryPM: getVal('deliveryPM'),
    techManager: getVal('techManager'),
    projectType: getVal('projectType'),
    contractTotalAmount: getVal('contractTotalAmount'),
    systemIntegrationAmount: getVal('systemIntegrationAmount'),
    agreedSharedCost: getVal('agreedSharedCost'),
    estimatedManMonths: getVal('estimatedManMonths'),
    affiliatedRegion: getVal('affiliatedRegion'),
    country: getVal('country'),
    contractProductModel: getVal('contractProductModel'),
    productLine: getVal('productLine'),
    buyer: getVal('buyer'),
    endUser: getVal('endUser'),
    industry: getVal('industry'),
    salesMethod: getVal('salesMethod'),
    contractSignDate: getVal('contractSignDate'),
    deliveryDate: getVal('deliveryDate'),
    handoverAfterSaleDate: getVal('handoverAfterSaleDate'),
    aftersaleContact: getVal('aftersaleContact'),
    warrantyStartDate: getVal('warrantyStartDate'),
    warrantyEndDate: getVal('warrantyEndDate'),
    warrantyPeriod: getVal('warrantyPeriod'),
    paidMaintenanceStart: getVal('paidMaintenanceStart'),
    paidMaintenanceEnd: getVal('paidMaintenanceEnd'),
    paidMaintenancePeriod: getVal('paidMaintenancePeriod'),
    paidMaintenanceAmount: getVal('paidMaintenanceAmount'),
    projectSummary: getVal('projectSummary'),
    relatedEquipment: getVal('relatedEquipment'),
    installAddress: getVal('installAddress'),
    upgradeNotes: getVal('upgradeNotes'),
    remarks: getVal('remarks'),
    svnGreen: getVal('svnGreen'),
    svnRed: getVal('svnRed'),
    nasPath: getVal('nasPath'),
    jiraProjectName: getVal('jiraProjectName'),
    manhourProjectName: getVal('manhourProjectName')
  };

  if (!data.name) {
    alert('请输入项目名称');
    return;
  }

  try {
    const res = await fetch(`${API_URL}/projects`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(data)
    });

    if (res.ok) {
      const created = await res.json();
      if (created && created.id) {
        markProjectAsRecentTop(created.id);
      }
      bootstrap.Modal.getInstance(document.getElementById('addProjectModal')).hide();
      document.getElementById('projectForm').reset();
      loadProjects();
    } else {
      const text = await res.text();
      console.error('创建项目失败，服务器返回：', text);
      alert('创建项目失败');
    }
  } catch (err) {
    console.error('创建项目失败:', err);
    alert('创建项目失败（网络或服务器错误）');
  }
}

// 删除项目
async function deleteProject(id, event) {
  event.stopPropagation();
  if (!confirm('确定删除该项目吗？')) return;

  try {
    const res = await fetch(`${API_URL}/projects/${id}`, { method: 'DELETE' });
    if (res.ok) {
      if (currentProjectId === id) {
        currentProjectId = null;
      }
      loadProjects();
    }
  } catch (err) {
    console.error('删除失败:', err);
  }
}

// 编辑项目（简单起见，我们使用 prompt 快速实现）
async function editProject(id, event) {
  event.stopPropagation();
  const newName = prompt('输入新的项目名称');
  if (!newName) return;
  try {
    const res = await fetch(`${API_URL}/projects/${id}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: newName })
    });
    if (res.ok) {
      loadProjects();
    }
  } catch (err) {
    console.error('更新失败:', err);
  }
}

// 任务相关功能已移除

async function importProjectsFromExcel(event) {
  const file = event.target.files && event.target.files[0];
  if (!file) return;

  try {
    const previewForm = new FormData();
    previewForm.append('file', file);

    const previewRes = await fetch(`${API_URL}/projects/import/preview`, {
      method: 'POST',
      body: previewForm
    });

    const previewText = await previewRes.text();
    let previewResult = null;
    try {
      previewResult = JSON.parse(previewText);
    } catch (_) {
      throw new Error(`预览失败：服务返回非 JSON 响应。${previewText || ''}`);
    }

    if (!previewRes.ok) {
      throw new Error((previewResult && previewResult.error) || '导入预览失败');
    }

    const total = Number(previewResult.totalParsedCount || 0);
    const wouldImport = Number(previewResult.wouldImportCount || 0);
    const skipped = Number(previewResult.skippedDuplicateCount || 0);
    const previewMsg = [
      `预览结果：解析到 ${total} 条。`,
      `将新增 ${wouldImport} 条。`,
      `将跳过重复 ${skipped} 条（按项目序号去重）。`,
      '',
      '是否继续导入？'
    ].join('\n');

    if (!confirm(previewMsg)) {
      return;
    }

    const importForm = new FormData();
    importForm.append('file', file);

    const res = await fetch(`${API_URL}/projects/import`, {
      method: 'POST',
      body: importForm
    });

    const contentType = res.headers.get('content-type') || '';
    let result = null;
    if (contentType.includes('application/json')) {
      result = await res.json();
    } else {
      const text = await res.text();
      throw new Error(
        `服务返回了非 JSON 响应（可能是页面或错误页）。请确认服务已重启并包含 /api/projects/import 接口。${
          text && text.startsWith('<!DOCTYPE') ? '' : ` 详情：${text}`
        }`
      );
    }

    if (!res.ok) {
      throw new Error((result && result.error) || '导入失败');
    }

    const skippedCount = Number(result.skippedDuplicateCount || 0);
    alert(`导入完成：新增 ${result.importedCount} 条，跳过重复 ${skippedCount} 条。`);
    loadProjects();
  } catch (err) {
    console.error('Excel 导入失败:', err);
    alert(`Excel 导入失败：${err.message}`);
  } finally {
    event.target.value = '';
  }
}

function getProjectDisplayFields(project) {
  const raw = project && project.rawData ? project.rawData : null;
  const excelColumns = Array.isArray(project && project.excelColumns) ? project.excelColumns : [];

  if (project && project.source === 'excel' && raw && typeof raw === 'object') {
    const orderedColumns = excelColumns.length > 0 ? excelColumns : Object.keys(raw);
    return orderedColumns.map(col => [col, raw[col] == null ? '' : raw[col]]);
  }

  const excluded = new Set(['_id', 'rawData']);
  const fields = [];

  Object.entries(project || {}).forEach(([k, v]) => {
    if (excluded.has(k)) return;
    if (v === undefined || v === null || v === '') return;
    fields.push([k, v]);
  });

  if (raw && typeof raw === 'object') {
    Object.entries(raw).forEach(([k, v]) => {
      if (!fields.some(item => item[0] === k)) {
        fields.push([k, v == null ? '' : v]);
      }
    });
  }

  excelColumns.forEach(col => {
    if (!fields.some(item => item[0] === col)) {
      fields.push([col, '']);
    }
  });

  return fields;
}

function viewProjectDetails(id, event) {
  if (event) event.stopPropagation();
  const project = allProjects.find(p => Number(p.id) === Number(id));
  if (!project) {
    alert('未找到项目详情');
    return;
  }

  const title = document.getElementById('projectDetailTitle');
  const body = document.getElementById('projectDetailBody');
  if (!title || !body) return;

  title.textContent = `${project.name || '项目'} - 详情`;

  const fields = getProjectDisplayFields(project);
  body.innerHTML = fields.length
    ? fields
        .map(([k, v]) => {
          const value = typeof v === 'object' ? JSON.stringify(v) : String(v);
          return `<tr><td>${escapeHtml(k)}</td><td>${escapeHtml(value)}</td></tr>`;
        })
        .join('')
    : '<tr><td colspan="2" class="text-muted">无可展示字段</td></tr>';

  const modalEl = document.getElementById('projectDetailModal');
  const modal = new bootstrap.Modal(modalEl);
  modal.show();
}

async function saveProjectRow(id, event) {
  if (event) event.stopPropagation();

  const rowControls = Array.from(document.querySelectorAll(`[data-row-id="${id}"][data-col-key]`));
  if (!rowControls.length) return;

  const payload = {};
  rowControls.forEach(control => {
    const key = String(control.getAttribute('data-col-key') || '').trim();
    if (!key || key === 'projectSeq') return;
    payload[key] = control.value == null ? '' : String(control.value).trim();
  });

  try {
    const res = await fetch(`${API_URL}/projects/${id}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    });

    if (!res.ok) {
      const msg = await res.text();
      throw new Error(msg || '保存失败');
    }

    await loadProjects();
  } catch (err) {
    console.error('保存行失败:', err);
    alert(`保存失败：${err.message || err}`);
  }
}