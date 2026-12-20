// safetyinspect.js - 安全檢查頁面邏輯（整合 DWSS 權限控制 + 項目隔離 + 流程圖對齊）
document.addEventListener("DOMContentLoaded", function() {
    // ---------- 權限檢查 ----------
    DWSS_Auth.updateHeaderUser();

    // ==================== ★ 安全取值 Helper（參考 sitediary.js） ====================
    function safe(v, fallback) {
        if (v === undefined || v === null || v === '' || v === 'undefined' || v === 'null') return fallback;
        return v;
    }

    function currentUserName() {
        try {
            var u = (DWSS_Auth && DWSS_Auth.getCurrentUser) ? DWSS_Auth.getCurrentUser() : null;
            if (!u) return 'Unknown';
            return safe(u.userName, safe(u.username, safe(u.name, safe(u.user_name, 'Unknown'))));
        } catch (e) { return 'Unknown'; }
    }

    function currentRoleName() {
        try {
            var r = (DWSS_Auth && DWSS_Auth.getRoleName) ? DWSS_Auth.getRoleName() : null;
            return safe(r, 'N/A');
        } catch (e) { return 'N/A'; }
    }

    function canChangeStatusSafe() {
        try {
            return !!(DWSS_Auth && DWSS_Auth.canChangeStatus && DWSS_Auth.canChangeStatus());
        } catch (e) { return false; }
    }

    // ---------- 數據管理 ----------
    const STORAGE_KEY = 'inspectionData';

    let inspectionData = [];

    // 安全檢查狀態映射（對齊流程圖：沒有 submit to WSG）
    // ★ 補上 'submitted'，避免 getStatusText 回傳原始字串
    const SAFETY_STATUS_MAP = {
        'draft': 'Draft',
        'submitted': 'Inspector Submitted',
        'submitted-ig': 'Submit to IG',
        'closed': 'IG Endorsed',
        'reopen': 'Reopened',
        'cancelled': 'Cancelled'
    };

    // ★ 每個項目的預設記錄
    const DEFAULT_PROJECT_DATA = {
        'DE/2026/05': [
            { id: "SSR/WSI/DE-2026-05/000001A", status: "draft",         site: "Treatment Plant", date: "2025-08-15", inspector: "John Doe",        project: "DE/2026/05", pdfData: null, annotations: [] },
            { id: "SSR/WSI/DE-2026-05/000002A", status: "submitted",     site: "Pipeline",        date: "2025-08-14", inspector: "Jane Smith",      project: "DE/2026/05", pdfData: null, annotations: [] },
            { id: "SSR/WSI/DE-2026-05/000003A", status: "closed",        site: "Reservoir",       date: "2025-08-13", inspector: "Robert Johnson",  project: "DE/2026/05", pdfData: null, annotations: [] }
        ],
        'DE/2025/02': [
            { id: "SSR/WSI/DE-2025-02/000001A", status: "reopen",     site: "Pump Station",    date: "2025-05-10", inspector: "Michael Brown",   project: "DE/2025/02", pdfData: null, annotations: [] },
            { id: "SSR/WSI/DE-2025-02/000002A", status: "closed",     site: "Pipeline",        date: "2025-05-09", inspector: "Emma Davis",      project: "DE/2025/02", pdfData: null, annotations: [] }
        ],
        'DE/2025/09': [
            { id: "SSR/WSI/DE-2025-09/000001A", status: "submitted",     site: "Distribution", date: "2025-09-07", inspector: "Olivia Garcia",  project: "DE/2025/09", pdfData: null, annotations: [] },
            { id: "SSR/WSI/DE-2025-09/000002A", status: "closed",        site: "Reservoir",    date: "2025-09-06", inspector: "David Wilson",   project: "DE/2025/09", pdfData: null, annotations: [] }
        ]
    };

    function getAllDefaultRecords() {
        const all = [];
        Object.keys(DEFAULT_PROJECT_DATA).forEach(function (projectId) {
            DEFAULT_PROJECT_DATA[projectId].forEach(function (rec) {
                all.push(Object.assign({}, rec));
            });
        });
        return all;
    }

    // ★★★ 統一取得當前項目 ID ★★★
    function getCurrentProjectId() {
        if (typeof DWSS_Auth !== 'undefined' && DWSS_Auth.getProjectId) {
            var pid = DWSS_Auth.getProjectId();
            if (pid) return pid;
        }
        return sessionStorage.getItem('currentProjectId') || null;
    }

    // ==================== ★ 記錄正規化（參考 sitediary.js） ====================
    function normalizeRecord(item) {
        if (!item || typeof item !== 'object') return null;

        // 欄位別名修復，避免渲染出 undefined
        if (!item.inspector) {
            item.inspector = safe(
                item.inspectedBy,
                safe(item.inspected_by, safe(item.inspectorName, safe(item.submittedBy, '')))
            );
        }
        if (!item.site) {
            item.site = safe(item.site_name, safe(item.siteName, ''));
        }
        if (!item.date) {
            item.date = safe(item.inspectionDate, safe(item.inspection_date, safe(item.createdAt, '')));
        }

        if (!item.status) item.status = 'draft';
        // 舊資料自動修復：submitted-wsg → submitted
        if (item.status === 'submitted-wsg') item.status = 'submitted';

        if (item.status === 'reopen') item.approvalStatus = 'pending';
        else if (item.status === 'cancelled') item.approvalStatus = 'cancelled';
        else if (!item.approvalStatus) item.approvalStatus = 'pending';

        if (!Array.isArray(item.annotations)) item.annotations = [];
        if (!Array.isArray(item.statusHistory)) item.statusHistory = [];
        if (!item.hasOwnProperty('pdfData')) item.pdfData = null;

        if (!item.project) {
            if (item.id && item.id.indexOf('SSR/WSI/DE-2025-02') === 0) item.project = 'DE/2025/02';
            else if (item.id && item.id.indexOf('SSR/WSI/DE-2025-09') === 0) item.project = 'DE/2025/09';
            else if (item.id && item.id.indexOf('SSR/WSI/DE-2026-05') === 0) item.project = 'DE/2026/05';
            else item.project = getCurrentProjectId() || 'DE/2026/05';
        }

        return item;
    }

    // ---------- 載入 / 儲存 ----------
    function loadData() {
        const stored = localStorage.getItem(STORAGE_KEY);
        if (stored) {
            try {
                var raw = JSON.parse(stored);
                if (!Array.isArray(raw)) raw = [];
                raw.forEach(normalizeRecord);
                inspectionData = raw.filter(Boolean);
                saveData();
            } catch(e) {
                console.error('[SafetyInspect] 資料解析失敗，使用預設', e);
                inspectionData = getAllDefaultRecords();
                saveData();
            }
        } else {
            var cloud = window.DWSS_Storage && window.DWSS_Storage.isCloud && window.DWSS_Storage.isCloud();
            if (cloud) {
                console.log('[SafetyInspect] Cloud mode, no records yet');
                inspectionData = [];
            } else {
                console.log('[SafetyInspect] ✓ 首次載入，建立 3 個項目的預設資料');
                inspectionData = getAllDefaultRecords();
                saveData();
            }
        }
    }

    function saveData() {
        localStorage.setItem(STORAGE_KEY, JSON.stringify(inspectionData));
        if (window.DWSS_Storage && typeof window.DWSS_Storage.flush === 'function') {
            window.DWSS_Storage.flush(STORAGE_KEY);
        }
    }

    // ★ 項目過濾輔助函數
    function getProjectData() {
        const projectId = getCurrentProjectId();
        if (!projectId) {
            return inspectionData.filter(function (item) { return !item.project; });
        }
        return inspectionData.filter(function (item) { return item.project === projectId; });
    }

    function canAccessRecord(recordId) {
        const record = inspectionData.find(r => String(r.id) === String(recordId));
        if (!record) return false;
        const currentProject = getCurrentProjectId();
        if (!currentProject || !record.project) return true;
        return record.project === currentProject;
    }

    // ---------- 輔助函數 ----------
    function formatDate(dateString) {
        if (!dateString) return '';
        if (/^\d{2}-[A-Za-z]{3}-\d{4}$/.test(dateString)) {
            const parts = dateString.split('-');
            const monthMap = { 'Jan':'01','Feb':'02','Mar':'03','Apr':'04','May':'05','Jun':'06',
                               'Jul':'07','Aug':'08','Sep':'09','Oct':'10','Nov':'11','Dec':'12' };
            const month = monthMap[parts[1]] || '01';
            return `${parts[2]}-${month}-${parts[0]}`;
        }
        const date = new Date(dateString);
        if (isNaN(date)) return dateString;
        const d = String(date.getDate()).padStart(2,'0');
        const m = String(date.getMonth() + 1).padStart(2,'0');
        const y = date.getFullYear();
        return `${y}-${m}-${d}`;
    }

    function getStatusText(status) {
        if (!status) return '—';
        return SAFETY_STATUS_MAP[status] || status;
    }

    function getSiteType(siteName) {
        const lower = String(siteName || '').toLowerCase();
        if (lower.includes('treatment')) return 'treatment';
        if (lower.includes('pipeline')) return 'pipeline';
        if (lower.includes('reservoir')) return 'reservoir';
        if (lower.includes('distribution')) return 'distribution';
        if (lower.includes('pump')) return 'pump';
        return 'other';
    }

    function formatDisplayDate(dateString) {
        if (!dateString) return '';
        const iso = formatDate(dateString);
        const parts = iso.split('-');
        if (parts.length !== 3) return dateString;
        const monthNames = ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'];
        const month = monthNames[parseInt(parts[1]) - 1] || parts[1];
        return `${parts[2]}-${month}-${parts[0]}`;
    }

    function readFileAsBase64(file) {
        return new Promise((resolve, reject) => {
            const reader = new FileReader();
            reader.onload = () => resolve(reader.result.split(',')[1]);
            reader.onerror = reject;
            reader.readAsDataURL(file);
        });
    }

    // ★ 自動生成 Safety Inspection ID
    function generateNextSafetyId() {
        var contractCode = getContractCode();
        var prefix = 'SSR/WSI/' + contractCode + '/';
        var ID_SUFFIX = 'A';
        var ID_PAD    = 6;
        var escaped = prefix.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        var re = new RegExp('^' + escaped + '(\\d+)[A-Za-z]?$');
        var projectData = getProjectData();
        var maxNum = 0;
        projectData.forEach(function (item) {
            if (!item || item.id == null) return;
            var m = String(item.id).match(re);
            if (m) {
                var n = parseInt(m[1], 10);
                if (!isNaN(n) && n > maxNum) maxNum = n;
            }
        });
        return prefix + String(maxNum + 1).padStart(ID_PAD, '0') + ID_SUFFIX;
    }

    // ---------- 生成狀態更改下拉選單 ----------
    function generateSafetyStatusSelect(recordId) {
        if (canChangeStatusSafe()) {
            return `
                <select class="status-change-select" data-id="${safe(recordId, '')}" title="Change Status">
                    <option value="">📝 Change Status</option>
                    <option value="draft">Draft</option>
                    <option value="submitted-ig">Submitted to IG</option>
                    <option value="closed">IG Endorsed</option>
                    <option value="reopen">Reopened</option>
                    <option value="cancelled">Cancelled</option>
                </select>
            `;
        }
        return '';
    }

    // ==================== ★ 分類：Open / Pending / Overdue / Closed ====================
    const OVERDUE_DAYS = 14;

    function parseInspectionDate(item) {
        if (!item) return null;
        var isoStr = formatDate(item.date);
        if (isoStr) {
            var parts = isoStr.split('-');
            if (parts.length === 3) {
                var d = new Date(parseInt(parts[0], 10), parseInt(parts[1], 10) - 1, parseInt(parts[2], 10));
                if (!isNaN(d.getTime())) return d;
            }
        }
        if (item.createdAt) {
            var d2 = new Date(item.createdAt);
            if (!isNaN(d2.getTime())) return d2;
        }
        return null;
    }

    function isOverdue(item) {
        if (!item) return false;
        var s = item.status || 'draft';
        if (s !== 'submitted-ig' && s !== 'submitted') return false;
        var submittedAt = null;
        if (Array.isArray(item.statusHistory)) {
            for (var i = item.statusHistory.length - 1; i >= 0; i--) {
                var h = item.statusHistory[i];
                if (h && (h.to === 'submitted-ig' || h.to === 'submitted') && h.changedAt) {
                    submittedAt = new Date(h.changedAt);
                    break;
                }
            }
        }
        if (!submittedAt || isNaN(submittedAt.getTime())) {
            submittedAt = item.submittedAt ? new Date(item.submittedAt) : (item.createdAt ? new Date(item.createdAt) : null);
        }
        if (!submittedAt || isNaN(submittedAt.getTime())) return false;
        var now = new Date();
        var diffDays = (now.getTime() - submittedAt.getTime()) / (1000 * 60 * 60 * 24);
        return diffDays > 14;
    }

    function categorize(item) {
        var s = (item && item.status) || 'draft';
        if (s === 'draft' || s === 'reopen') return 'other';
        if (s === 'submitted-ig' || s === 'submitted') return isOverdue(item) ? 'overdue' : 'pending';
        if (s === 'closed' || s === 'cancelled') return 'closed';
        return 'other';
    }

    // ---------- 渲染和統計 ----------
    let currentFilters = { site: "all", status: "all" };

    function updateStats(dataToUse) {
        const totalEl = document.getElementById('total-inspections-count');
        const monthEl = document.getElementById('month-count');
        const data = dataToUse || getProjectData();

        if (totalEl) totalEl.textContent = data.length;
        if (monthEl) {
            const now = new Date();
            const monthCount = data.filter(function (item) {
                var d = null;
                if (item.date) d = new Date(formatDate(item.date));
                if ((!d || isNaN(d.getTime())) && item.createdAt) d = new Date(item.createdAt);
                if (!d || isNaN(d.getTime())) return false;
                return d.getFullYear() === now.getFullYear() && d.getMonth() === now.getMonth();
            }).length;
            monthEl.textContent = monthCount;
        }
    }

    // ★ 行渲染（所有欄位都用 safe 包裹，避免 undefined）
    function buildRow(item, userCanChangeStatus) {
        const row = document.createElement('tr');
        var displayStatus = safe(item.status, 'draft');
        var safeId = safe(item.id, '');

        var displayApproval = safe(item.approvalStatus, 'pending');
        if (item.status === 'reopen') displayApproval = 'pending';
        if (item.status === 'cancelled') displayApproval = 'cancelled';

        let actionButtons = `
            <td>
                <button class="action-btn view-btn" data-id="${safeId}" title="View"><i class="fas fa-eye"></i></button>
                ${ (function() {
                    var u = (window.DWSS_Auth && DWSS_Auth.getCurrentUser) ? DWSS_Auth.getCurrentUser() : null;
                    var s = item.status || 'draft';
                    if (u && u.role === 'eg') return '';
                    if (s === 'closed' || s === 'cancelled') return '';
                    return `<button class="action-btn edit-btn" data-id="${safeId}" title="Edit"><i class="fas fa-edit"></i></button>`;
                })() }
                ${item.approvalStatus === 'rejected' ? `<button class="action-btn view-comment-btn" data-id="${safeId}" title="View Rejection Comment" style="background: linear-gradient(135deg, #f39c12, #d35400); color: white;"><i class="fas fa-comment-dots"></i></button>` : ''}
                ${generateSafetyStatusSelect(safeId)}
                ${ (function() {
                    var s = item.status || 'draft';
                    var u = (window.DWSS_Auth && DWSS_Auth.getCurrentUser) ? DWSS_Auth.getCurrentUser() : null;
                    if (s === 'closed' || s === 'cancelled') return '';
                    if (u && u.role === 'eg') return '';
                    if (s === 'submitted-ig' || s === 'submitted') {
                        return `<button class="action-btn withdraw-btn" data-id="${safeId}" title="Withdraw" style="background: linear-gradient(135deg, #f39c12, #d35400); color: white;"><i class="fas fa-undo"></i></button>`;
                    }
                    return `<button class="action-btn delete-btn" data-id="${safeId}" title="Delete"><i class="fas fa-trash"></i></button>`;
                })() }
        `;

        if (!userCanChangeStatus) {
            actionButtons += `<span class="permission-lock-hint"><i class="fas fa-lock"></i> Status change requires higher permission</span>`;
        }
        actionButtons += `</td>`;

        var approvalDisplay = '';
        if (displayApproval === 'approved') {
            approvalDisplay = '<span class="status-badge status-approved">✅ Approved</span>';
        } else if (displayApproval === 'rejected') {
            approvalDisplay = '<span class="status-badge status-rejected">❌ Rejected</span>';
        } else if (displayApproval === 'cancelled') {
            approvalDisplay = '<span class="status-badge status-cancelled">🚫 Cancelled</span>';
        } else {
            approvalDisplay = '<span class="status-badge status-pending">⏳ Pending</span>';
        }

        row.innerHTML = `
            <td>${safe(item.id, '—')}</td>
            <td><span class="status-badge status-${safe(displayStatus, 'draft')}">${getStatusText(displayStatus)}</span></td>
            <td>${approvalDisplay}</td>
            <td>${safe(item.site, '—')}</td>
            <td>${safe(formatDisplayDate(item.date), '—')}</td>
            <td>${safe(item.actionedBy || item.inspector || item.submittedBy, '—')}</td>
            ${actionButtons}
        `;
        return row;
    }

    // ★ 渲染表格（四分類）
    function renderInspectionTable() {
        const CATEGORIES = ['other', 'pending', 'overdue', 'closed'];
        const TBODY_IDS = {
            other:   'other-table-body',
            pending: 'pending-table-body',
            overdue: 'overdue-table-body',
            closed:  'closed-table-body'
        };

        CATEGORIES.forEach(function (key) {
            const el = document.getElementById(TBODY_IDS[key]);
            if (el) el.innerHTML = '';
        });

        const projectFilteredData = getProjectData();

        const filtered = projectFilteredData.filter(item => {
            if (currentFilters.site !== "all") {
                const siteType = getSiteType(item.site);
                if (siteType !== currentFilters.site) return false;
            }
            if (currentFilters.status !== "all" && item.status !== currentFilters.status) return false;
            return true;
        });

        const buckets = { other: [], pending: [], overdue: [], closed: [] };
        filtered.forEach(function (item) {
            const key = categorize(item);
            (buckets[key] || (buckets[key] = [])).push(item);
        });

        const userCanChangeStatus = canChangeStatusSafe();

        CATEGORIES.forEach(function (key) {
            const tbody = document.getElementById(TBODY_IDS[key]);
            if (!tbody) return;

            const items = buckets[key] || [];
            items.forEach(function (item) {
                tbody.appendChild(buildRow(item, userCanChangeStatus));
            });

            const noRes = document.getElementById(key + '-no-results');
            if (noRes) noRes.style.display = items.length === 0 ? 'block' : 'none';

            const countBadge = document.getElementById(key + '-count');
            if (countBadge) countBadge.textContent = items.length;
        });

        updateStats(projectFilteredData);

        if (userCanChangeStatus) {
            bindSafetyStatusChangeEvents();
        }

        document.querySelectorAll('.category-search').forEach(function(input) {
            if (input.value.trim() !== '') {
                input.dispatchEvent(new Event('input', { bubbles: true }));
            }
        });
    }

    // ---------- 狀態更改事件 ----------
    function bindSafetyStatusChangeEvents() {
        document.querySelectorAll('.status-change-select').forEach(select => {
            select.removeEventListener('change', handleSafetyStatusChange);
            select.addEventListener('change', handleSafetyStatusChange);
        });
    }

    function handleSafetyStatusChange(e) {
        const recordId = e.target.getAttribute('data-id');
        const newStatus = e.target.value;

        if (!newStatus) return;

        const record = inspectionData.find(r => String(r.id) === String(recordId));
        if (!record) return;

        if (!canAccessRecord(recordId)) {
            alert('❌ This record does not belong to your current project.');
            e.target.value = '';
            return;
        }

        const oldStatus = record.status || 'draft';
        const oldStatusText = getStatusText(oldStatus);
        const newStatusText = getStatusText(newStatus);

        let oldApproval = record.approvalStatus || 'pending';
        let newApproval = 'pending';
        if (newStatus === 'cancelled') {
            newApproval = 'cancelled';
        } else if (newStatus === 'reopen') {
            newApproval = 'pending';
        } else if (newStatus === 'closed') {
            newApproval = 'approved';
        }

        // ★ 使用 currentUserName / currentRoleName，避免寫入 Unknown
        const userName = currentUserName();
        const roleName = currentRoleName();

        if (confirm(
            '⚠️ Change Status Confirmation\n\n' +
            'Inspection ID: ' + recordId + '\n' +
            'From: ' + oldStatusText + '\n' +
            'To: ' + newStatusText + '\n' +
            'Changed by: ' + userName + ' (' + roleName + ')\n\n' +
            'Are you sure you want to change the status?'
        )) {
            const now = new Date().toISOString();

            if (!Array.isArray(record.statusHistory)) {
                record.statusHistory = [];
            }
            record.statusHistory.push({
                changedAt: now,
                from: oldStatus,
                to: newStatus,
                fromApproval: oldApproval,
                toApproval: newApproval,
                changedBy: userName,
                role: roleName
            });

            record.status = newStatus;
            record.approvalStatus = newApproval;
            record.statusChangedBy = userName;
            record.statusChangedAt = now;
            record.statusChangedRole = roleName;
            record.actionedBy = userName;

            saveData();
            renderInspectionTable();

            alert('✅ Status changed successfully!\n\n' + oldStatusText + ' → ' + newStatusText);
        } else {
            e.target.value = '';
        }
    }

    // ---------- 操作處理 ----------
    document.addEventListener('click', function (e) {
        const viewBtn = e.target.closest('.view-btn');
        const editBtn = e.target.closest('.edit-btn');
        const deleteBtn = e.target.closest('.delete-btn');
        const withdrawBtn = e.target.closest('.withdraw-btn');
        const viewCommentBtn = e.target.closest('.view-comment-btn');

        // ★ 處理查看 Reject Comment
        if (viewCommentBtn) {
            const id = viewCommentBtn.dataset.id;
            fetch('/api/record?collection=inspection&id=' + encodeURIComponent(id), { cache: 'no-store' })
                .then(res => res.ok ? res.json() : null)
                .then(record => {
                    if (!record) {
                        alert('Could not load document details.');
                        return;
                    }
                    let comment = '';
                    if (Array.isArray(record.statusHistory)) {
                        for (let i = record.statusHistory.length - 1; i >= 0; i--) {
                            if (record.statusHistory[i].action === 'reject') {
                                comment = record.statusHistory[i].comment;
                                break;
                            }
                        }
                    }
                    if (!comment) comment = "No specific comment provided.";

                    const textEl = document.getElementById('reject-comment-view-text');
                    if (textEl) textEl.textContent = comment;
                    const modal = document.getElementById('reject-comment-view-modal');
                    if (modal) modal.style.display = 'flex';
                })
                .catch(() => alert('Failed to load rejection comment.'));
            return;
        }

        if (viewBtn) {
            const id = viewBtn.getAttribute('data-id');
            const doc = inspectionData.find(d => String(d.id) === String(id));
            if (!doc) { alert('Document not found'); return; }
            if (!canAccessRecord(id)) {
                alert('❌ This record does not belong to your current project.');
                return;
            }

            window.location.href = 'safetyinspectdocument.html?id=' + encodeURIComponent(doc.id);
        }

        if (editBtn) {
            const id = editBtn.getAttribute('data-id');
            const doc = inspectionData.find(d => String(d.id) === String(id));
            if (!doc) { alert('Document not found'); return; }
            if (!canAccessRecord(id)) {
                alert('❌ This record does not belong to your current project.');
                return;
            }

            window.location.href = 'editsafetypdf.html?id=' + encodeURIComponent(doc.id);
        }

        if (withdrawBtn) {
            const id = withdrawBtn.getAttribute('data-id');
            if (!canAccessRecord(id)) { alert('❌ This record does not belong to your current project.'); return; }
            if (confirm('Withdraw this document back to Draft?')) {
                const doc = inspectionData.find(d => String(d.id) === String(id));
                if (doc) {
                    var oldStatus = doc.status || 'draft';
                    var oldApproval = doc.approvalStatus || 'pending';
                    doc.status = 'draft';
                    doc.approvalStatus = 'pending';
                    doc.actionedBy = currentUserName();
                    if (!Array.isArray(doc.statusHistory)) doc.statusHistory = [];
                    doc.statusHistory.push({
                        changedAt: new Date().toISOString(),
                        from: oldStatus,
                        fromApproval: oldApproval,
                        to: 'draft',
                        toApproval: 'pending',
                        changedBy: currentUserName(),
                        role: currentRoleName(),
                        action: 'withdraw'
                    });
                    saveData();
                    renderInspectionTable();
                }
            }
            return;
        }

        if (deleteBtn) {
            const id = deleteBtn.getAttribute('data-id');
            if (!canAccessRecord(id)) {
                alert('❌ This record does not belong to your current project.');
                return;
            }
            if (confirm(`Are you sure you want to delete inspection ${id}?`)) {
                inspectionData = inspectionData.filter(d => String(d.id) !== String(id));
                saveData();
                renderInspectionTable();
                updateStats();
            }
        }
    });

    // ---------- 篩選器事件 ----------
    function setupFilterEvents() {
        document.querySelectorAll('.filter-group').forEach(group => {
            const toggle = group.querySelector('.filter-toggle');
            const options = group.querySelector('.filter-options');
            if (!toggle || !options) return;

            toggle.addEventListener('click', function(e) {
                e.stopPropagation();
                document.querySelectorAll('.filter-options').forEach(opt => {
                    if (opt !== options) opt.classList.remove('open');
                });
                options.classList.toggle('open');
            });

            group.querySelectorAll('.filter-option').forEach(opt => {
                opt.addEventListener('click', function(e) {
                    e.stopPropagation();
                    group.querySelectorAll('.filter-option').forEach(o => o.classList.remove('active'));
                    opt.classList.add('active');
                    toggle.querySelector('span').textContent = opt.textContent;

                    const filterType = opt.dataset.filter;
                    const filterValue = opt.dataset.value;
                    currentFilters[filterType] = filterValue;
                    renderInspectionTable();
                    options.classList.remove('open');
                });
            });
        });

        document.addEventListener('click', function() {
            document.querySelectorAll('.filter-options').forEach(opt => opt.classList.remove('open'));
        });
    }

    // ---------- 新增檢查模態框 ----------
    function setupAddInspectionModal() {
        const addBtn = document.getElementById('add-inspection-btn');
        const modal = document.getElementById('add-inspect-modal');
        const cancelBtn = document.getElementById('cancel-add-inspect');
        const form = document.getElementById('add-inspect-form');
        const fileInput = document.getElementById('input-inspect-pdf');

        if (addBtn && modal) {
            addBtn.addEventListener('click', () => {
                modal.style.display = 'flex';
                form.reset();

                const idInput = document.getElementById('input-inspect-id');
                if (idInput) idInput.value = generateNextSafetyId();

                const statusSelect = document.getElementById('input-inspect-status');
                if (statusSelect && window.DWSS_Auth && typeof DWSS_Auth.adjustFormStatusOptions === 'function') {
                    DWSS_Auth.adjustFormStatusOptions('input-inspect-status');
                }

                // ★ 使用 currentUserName，避免 undefined
                const uname = currentUserName();
                const inspectorInput = document.getElementById('input-inspect-by');
                if (uname && uname !== 'Unknown' && inspectorInput) inspectorInput.value = uname;
            });
        }
        if (cancelBtn && modal) {
            cancelBtn.addEventListener('click', () => {
                modal.style.display = 'none';
                form?.reset();
                const hint = document.getElementById('submit-only-hint');
                if (hint) hint.remove();
            });
        }
        if (modal) {
            modal.addEventListener('click', (e) => {
                if (e.target === modal) {
                    modal.style.display = 'none';
                    const hint = document.getElementById('submit-only-hint');
                    if (hint) hint.remove();
                }
            });
        }
        if (form) {
            form.addEventListener('submit', async (e) => {
                e.preventDefault();

                let id = document.getElementById('input-inspect-id').value.trim();
                if (inspectionData.some(function (r) { return String(r.id) === String(id); })) {
                    id = generateNextSafetyId();
                    var idBox = document.getElementById('input-inspect-id');
                    if (idBox) idBox.value = id;
                }
                const status = document.getElementById('input-inspect-status').value;
                const site = document.getElementById('input-inspect-site').value.trim();
                const date = document.getElementById('input-inspect-date').value;
                const inspector = document.getElementById('input-inspect-by').value.trim();
                const contractNameInput = document.getElementById('input-inspect-contract-name');
                const contractName = contractNameInput ? contractNameInput.value.trim() : '';

                let pdfData = null;
                const file = fileInput.files[0];
                if (file) {
                    try {
                        pdfData = await readFileAsBase64(file);
                    } catch (err) {
                        alert('Failed to read PDF file.');
                        return;
                    }
                }

                let initialApproval = 'pending';
                if (status === 'cancelled') {
                    initialApproval = 'cancelled';
                } else if (status === 'closed') {
                    initialApproval = 'approved';
                }

                const newInspection = normalizeRecord({
                    id: id,
                    status: status,
                    approvalStatus: initialApproval,
                    site: site,
                    date: date,
                    inspector: inspector, actionedBy: inspector,
                    project: getCurrentProjectId(),
                    contractName: contractName,
                    pdfData: pdfData,
                    useUploadedFile: !!pdfData,
                    annotations: [],
                    statusHistory: []
                });

                inspectionData.unshift(newInspection);
                saveData();

                var saved = false;
                try {
                    var res = await fetch('/api/record?collection=inspection&id=' + encodeURIComponent(id), {
                        method: 'PUT',
                        headers: { 'Content-Type': 'application/json' },
                        body: JSON.stringify(newInspection)
                    });
                    saved = res.ok;
                } catch (err) {
                    saved = false;
                }
                if (!saved && window.DWSS_Storage && typeof window.DWSS_Storage.flush === 'function') {
                    saved = await window.DWSS_Storage.flush(STORAGE_KEY);
                }
                renderInspectionTable();
                updateStats();
                modal.style.display = 'none';
                form.reset();
                const hint = document.getElementById('submit-only-hint');
                if (hint) hint.remove();
                if (!saved) {
                    alert('Inspection was not saved to the database. Please try again.');
                    return;
                }

                // ★ 把含 pdfData 的完整記錄暫存，讓編輯頁即使 API 沒回傳也能用
                try {
                    sessionStorage.setItem('editDocument', JSON.stringify(newInspection));
                    sessionStorage.setItem('currentInspectionRecord', JSON.stringify(newInspection));
                    sessionStorage.setItem('currentRecord', JSON.stringify(newInspection));
                } catch (e) { console.warn('[Safety] sessionStorage save failed', e); }
                window.location.href = 'editsafetypdf.html?id=' + encodeURIComponent(id);
            });
        }
    }

    // ---------- 日期同步 ----------
    function syncGlobalDate() {
        const storedDate = sessionStorage.getItem('globalDate');
        const dateSpan = document.querySelector('.date-display span');
        if (storedDate && dateSpan) {
            dateSpan.textContent = storedDate;
        } else if (dateSpan) {
            const now = new Date();
            dateSpan.textContent = now.toLocaleDateString('en-US', { year: 'numeric', month: 'long', day: 'numeric' });
        }
    }

    // ---------- 初始化 ----------
    async function loadFromDatabase() {
        try {
            const res = await fetch('/api/records/inspection/list', { cache: 'no-store' });
            if (!res.ok) return;
            const list = await res.json();
            if (Array.isArray(list)) {
                // ★ 保留 localStorage 已有的欄位，避免資料庫 list 缺欄位時把本地資料覆蓋掉
                //   （例如 withdraw 後 project name preset 消失）
                var localById = {};
                try {
                    var localRaw = JSON.parse(localStorage.getItem(STORAGE_KEY) || '[]');
                    if (Array.isArray(localRaw)) {
                        localRaw.forEach(function (r) {
                            if (r && r.id != null) localById[String(r.id)] = r;
                        });
                    }
                } catch (e) {}

                var PRESERVE_KEYS = ['contractName', 'projectName', 'safetyFormData', 'annotations', 'statusHistory', 'pdfData', 'pdfUrl', 'actionedBy'];

                inspectionData = list.map(function (item) {
                    var rec = normalizeRecord(item);
                    if (!rec) return null;
                    var local = localById[String(rec.id)];
                    if (local) {
                        PRESERVE_KEYS.forEach(function (k) {
                            var empty = (rec[k] === undefined || rec[k] === null || rec[k] === '');
                            var has = (local[k] !== undefined && local[k] !== null && local[k] !== '');
                            if (empty && has) rec[k] = local[k];
                        });
                    }
                    return rec;
                }).filter(Boolean);

                window.__dwssSafetyRecords = inspectionData;
                try {
                    var snap = JSON.parse(sessionStorage.getItem('dwss_page_counts') || '{}');
                    snap.safety = String(getProjectData().length);
                    snap.safetyFiltered = true;
                    sessionStorage.setItem('dwss_page_counts', JSON.stringify(snap));
                } catch (e) {}
            }
        } catch (e) {
            console.warn('[SafetyInspect] Could not load from database', e);
        }
    }

    async function init() {
        await loadFromDatabase();
        if (!inspectionData.length) loadData();
        window.__dwssSafetyRecords = inspectionData;
        renderInspectionTable();
        setupFilterEvents();
        setupAddInspectionModal();
        syncGlobalDate();
    }

    init();
});