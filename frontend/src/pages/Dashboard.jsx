import React, { useState, useEffect, useMemo } from 'react';
import { API_BASE, fetchPdfBlob, prewarmPdfBlob } from '../utils/api';
import { useNavigate } from 'react-router-dom';
import Navbar from '../components/Navbar';
import { usePermissions } from '../utils/permissionHelper';
import BlobLoader from '../components/BlobLoader';

const CURRENCY_SYMBOLS = {
  LKR: 'Rs.',
  USD: '$',
  EUR: '€',
  GBP: '£',
  AED: 'AED',
  SAR: 'SAR',
  INR: '₹',
  AUD: 'A$',
  CAD: 'C$',
  SGD: 'S$'
};

const formatMoney = (amount, currency = 'LKR') => {
  const sym = CURRENCY_SYMBOLS[currency] || 'Rs.';
  const val = Number(amount || 0);
  return `${sym} ${val.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
};

// Helper to parse long or multi-point scopes into clean bullet lists
const parseScopePoints = (scopeText) => {
  if (!scopeText) return ['Standard Service Scope'];
  const points = String(scopeText)
    .split(/\r?\n|•|●|▪|\b(?=\d+\.\s+)/)
    .map((line) => line.replace(/^[-*•●▪\d.\s]+/, '').trim())
    .filter(Boolean)
    .map((line) => line.charAt(0).toUpperCase() + line.slice(1));

  return points.length > 0 ? points : ['Standard Service Scope'];
};

export default function Dashboard() {
  const navigate = useNavigate();
  const { hasPermission } = usePermissions();
  const token = localStorage.getItem('token');
  const userStr = localStorage.getItem('user');
  const user = userStr && userStr !== 'undefined' ? JSON.parse(userStr) : {};

  const canViewLoes = hasPermission(user, 'VIEW_LOES');
  const canViewInvoices = hasPermission(user, 'VIEW_INVOICES');
  const isAdmin = user.role === 'ADMIN';
  const isManager = user.role === 'MANAGER';
  const userDeptId = user.department_id || 1;
  const hasExecutiveAccess = isAdmin || isManager || canViewLoes || canViewInvoices;

  const [activeTab, setActiveTab] = useState(
    user?.role === 'EMPLOYEE' && !canViewLoes ? 'tasks' : hasExecutiveAccess ? 'master' : 'tasks'
  );
  const [tasks, setTasks] = useState([]);
  const [loes, setLoes] = useState([]);
  const [jobs, setJobs] = useState([]);
  const [invoices, setInvoices] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  // Stores expanded/collapsed state for each task's scope list
  const [expandedTasks, setExpandedTasks] = useState({});
  const [alertsExpanded, setAlertsExpanded] = useState(true);
  const [downloadingLoeId, setDownloadingLoeId] = useState(null);

  // Master View Filters
  const [masterSearch, setMasterSearch] = useState('');
  const [masterClientFilter, setMasterClientFilter] = useState('ALL');
  const [masterPartnerFilter, setMasterPartnerFilter] = useState('ALL');
  const [masterManagerFilter, setMasterManagerFilter] = useState('ALL');
  const [masterDeptFilter, setMasterDeptFilter] = useState('ALL');
  const [masterInvoicingFilter, setMasterInvoicingFilter] = useState('ALL');
  const [masterDispatchFilter, setMasterDispatchFilter] = useState('ALL');
  const [masterPaymentFilter, setMasterPaymentFilter] = useState('ALL');

  // Financial Reports Sub-tab & Filters
  const [reportSubTab, setReportSubTab] = useState('clients'); // 'clients' | 'partners' | 'departments' | 'managers' | 'aging'
  const [reportSearch, setReportSearch] = useState('');
  const [reportDeptFilter, setReportDeptFilter] = useState('ALL');
  const [agingBucketFilter, setAgingBucketFilter] = useState('ALL');

  useEffect(() => {
    if (!token) {
      navigate('/login', { replace: true });
      return;
    }
    fetchDashboardData();
  }, []);

  const fetchDashboardData = async () => {
    if (!token) {
      navigate('/login', { replace: true });
      setLoading(false);
      return;
    }

    try {
      setLoading(true);
      setError('');

      const loeUrl = isAdmin
        ? `${API_BASE}/api/loes?role=ADMIN`
        : `${API_BASE}/api/loes?department_id=${userDeptId}&emp_id=${user.emp_id || ''}&role=${user.role || 'EMPLOYEE'}`;

      const taskUrl = isAdmin
        ? `${API_BASE}/api/tasks?role=ADMIN`
        : isManager
          ? `${API_BASE}/api/tasks?role=MANAGER&department_id=${userDeptId}&emp_id=${user.emp_id || ''}`
          : `${API_BASE}/api/tasks?emp_id=${user.emp_id}`;

      const jobUrl = isAdmin
        ? `${API_BASE}/api/jobs?role=ADMIN`
        : `${API_BASE}/api/jobs?role=${user.role || 'EMPLOYEE'}&department_id=${userDeptId}&emp_id=${user.emp_id || ''}`;

      const invUrl = isAdmin
        ? `${API_BASE}/api/invoices?role=ADMIN`
        : `${API_BASE}/api/invoices?role=${user.role || 'EMPLOYEE'}&department_id=${userDeptId}`;

      const headers = { Authorization: `Bearer ${token}` };

      const [loeRes, taskRes, jobRes, invRes] = await Promise.all([
        fetch(loeUrl, { headers }),
        fetch(taskUrl, { headers }),
        hasExecutiveAccess ? fetch(jobUrl, { headers }) : Promise.resolve(null),
        hasExecutiveAccess ? fetch(invUrl, { headers }) : Promise.resolve(null)
      ]);

      const loeData = await loeRes.json();
      const taskData = await taskRes.json();
      const jobData = jobRes ? await jobRes.json() : [];
      const invData = invRes ? await invRes.json() : [];

      if (loeRes.ok) {
        setLoes(Array.isArray(loeData) ? loeData : loeData.loes || []);
      }
      if (taskRes.ok) {
        setTasks(Array.isArray(taskData) ? taskData : taskData.tasks || []);
      }
      if (jobRes && jobRes.ok) {
        setJobs(Array.isArray(jobData) ? jobData : jobData.jobs || []);
      }
      if (invRes && invRes.ok) {
        setInvoices(Array.isArray(invData) ? invData : invData.invoices || []);
      }
    } catch (err) {
      console.error('Error fetching dashboard insights:', err);
      setError('Failed to load dashboard insights.');
    } finally {
      setLoading(false);
    }
  };

  const toggleTaskScope = (taskId) => {
    setExpandedTasks((prev) => ({
      ...prev,
      [taskId]: !prev[taskId]
    }));
  };

  const handleDownloadLoePdf = async (loeId, loeCode, e) => {
    if (e) e.stopPropagation();
    try {
      setDownloadingLoeId(loeId);
      setError('');
      const blob = await fetchPdfBlob(`/api/loes/${loeId}/pdf`, {
        token,
        versionKey: `dash_loe_${loeId}`
      });
      const downloadUrl = window.URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = downloadUrl;
      link.setAttribute('download', `${String(loeCode || `LOE-${loeId}`).replace(/\s+/g, '_')}.pdf`);
      document.body.appendChild(link);
      link.click();
      link.parentNode.removeChild(link);
      window.URL.revokeObjectURL(downloadUrl);
    } catch (err) {
      setError(err.message || 'Failed to download LOE PDF');
    } finally {
      setDownloadingLoeId(null);
    }
  };

  // ==========================================
  // TASK INSIGHTS CALCULATIONS (PRESERVED)
  // ==========================================
  const totalTasks = tasks.length;
  const pendingTasks = tasks.filter((t) => t.status === 'Pending').length;
  const ongoingTasks = tasks.filter((t) => t.status === 'In-Progress' || t.status === 'Ongoing').length;
  const completedTasks = tasks.filter((t) => t.status === 'Completed').length;

  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const overdueTasks = tasks.filter(
    (t) => t.status !== 'Completed' && t.status !== 'Discontinued' && t.deadline && new Date(t.deadline) < today
  ).length;

  const taskCompletionRate = totalTasks > 0 ? Math.round((completedTasks / totalTasks) * 100) : 0;

  // ==========================================
  // LOE INSIGHTS CALCULATIONS (PRESERVED)
  // ==========================================
  const displayedLoes = loes.filter((loe) => {
    if (isAdmin) return true;
    const isPartnerOrCreator =
      loe.created_by === user?.emp_id ||
      loe.partner_id === user?.emp_id ||
      loe.job?.partner_id === user?.emp_id ||
      loe.job?.manager_id === user?.emp_id;
    return isPartnerOrCreator || (loe.loe_items || []).some((item) => item.service?.department_id === userDeptId);
  });

  const totalLoes = displayedLoes.length;
  const pendingLoes = displayedLoes.filter((l) => l.status === 'Approval Pending' || l.status === 'Pending').length;
  const approvedLoes = displayedLoes.filter((l) => l.status === 'Approved').length;
  const rejectedLoes = displayedLoes.filter((l) => l.status === 'Rejected').length;
  const adhocLoes = displayedLoes.filter((l) => l.type !== 'Retainer').length;
  const retainerLoes = displayedLoes.filter((l) => l.type === 'Retainer').length;
  const loeApprovalRate = totalLoes > 0 ? Math.round((approvedLoes / totalLoes) * 100) : 0;

  // ==========================================
  // MASTER ENGAGEMENT ROWS & ACTION ALERTS
  // ==========================================
  const masterRows = useMemo(() => {
    const now = new Date();
    return jobs.map((job) => {
      const loe = job.loe || {};
      const company = loe.company || {};
      const loeItems = loe.loe_items || [];
      const jobTasks = job.tasks || [];
      const jobInvoices = job.invoices || [];
      const currency = loe.currency || 'LKR';

      const agreedAmount = loeItems.reduce((sum, item) => sum + Number(item.amount || 0), 0);
      const invoicedAmount = jobInvoices.reduce((sum, inv) => sum + Number(inv.total_amount || 0), 0);
      const paidAmount = jobInvoices.reduce((sum, inv) => sum + Number(inv.paid_amount || 0), 0);
      const outstandingAmount = Math.max(0, invoicedAmount - paidAmount);

      const departmentsList = Array.from(
        new Set(loeItems.map((i) => i.service?.department?.name).filter(Boolean))
      );

      const latestInvoice = jobInvoices[0] || null;
      const anyUnsentInvoice = jobInvoices.find((inv) => !inv.is_sent_to_client) || null;
      const dispatchStatus =
        jobInvoices.length === 0
          ? 'NO_INVOICE'
          : anyUnsentInvoice
            ? 'NOT_SENT'
            : 'SENT';

      let paymentStatus = 'Not Invoiced';
      if (jobInvoices.length > 0) {
        const hasOverdue = jobInvoices.some(
          (inv) => inv.status !== 'Paid' && inv.due_date && new Date(inv.due_date) < now
        );
        const allPaid = jobInvoices.every((inv) => inv.status === 'Paid');
        if (allPaid) paymentStatus = 'Paid';
        else if (hasOverdue) paymentStatus = 'Overdue';
        else if (paidAmount > 0) paymentStatus = 'Partially Paid';
        else paymentStatus = 'Not Paid';
      }

      const partnerName = job.partner?.name || loe.partner?.name || 'Unassigned';
      const partnerId = job.partner_id || loe.partner_id || null;
      const managerName = job.manager?.name || 'Unassigned';
      const managerId = job.manager_id || null;
      const unassignedTasksCount = jobTasks.filter(
        (t) => t.status !== 'Completed' && t.status !== 'Discontinued' && (!t.assignees || t.assignees.length === 0)
      ).length;

      return {
        job,
        job_id: job.job_id,
        job_code: String(job.job_code || `JOB-#${job.job_id}`).toUpperCase(),
        loe_id: loe.loe_id,
        loe_code: loe.loe_code || `LOE #${loe.loe_id}`,
        company_id: company.company_id || 0,
        company_name: company.name || 'N/A',
        client_type: company.client_type || 'Corporate',
        billing_frequency: loe.billing_frequency || 'One-Time',
        currency,
        partnerId,
        partnerName,
        managerId,
        managerName,
        departments: departmentsList.length > 0 ? departmentsList : ['Advisory'],
        tasks: jobTasks,
        unassignedTasksCount,
        invoices: jobInvoices,
        latestInvoice,
        anyUnsentInvoice,
        agreedAmount,
        invoicedAmount,
        paidAmount,
        outstandingAmount,
        invoicing_status: job.invoicing_status || (invoicedAmount > 0 ? 'Invoiced' : 'Not Invoiced'),
        not_invoiced_reason: job.not_invoiced_reason || '',
        dispatchStatus,
        paymentStatus
      };
    });
  }, [jobs]);

  // Dashboard-First Action Alerts (No Email Spam)
  const alertsUnallocatedJobs = useMemo(
    () => masterRows.filter((r) => r.job.status !== 'Discontinued' && r.unassignedTasksCount > 0),
    [masterRows]
  );

  const alertsUnsentInvoices = useMemo(
    () =>
      invoices.filter((inv) => {
        if (inv.is_sent_to_client) return false;
        const loeSt = String(inv.job?.loe?.status || 'Approved').toLowerCase();
        return loeSt === 'approved';
      }),
    [invoices]
  );

  const alertsMissingReasons = useMemo(
    () =>
      masterRows.filter(
        (r) =>
          r.job.status !== 'Discontinued' &&
          r.invoicing_status === 'Not Invoiced' &&
          !String(r.not_invoiced_reason || '').trim()
      ),
    [masterRows]
  );

  const totalActionAlerts =
    alertsUnallocatedJobs.length + alertsUnsentInvoices.length + alertsMissingReasons.length;

  // Unique dropdown options for Master View filters
  const filterOptions = useMemo(() => {
    const clients = Array.from(new Set(masterRows.map((r) => r.company_name))).sort();
    const partners = Array.from(new Set(masterRows.map((r) => r.partnerName))).sort();
    const managers = Array.from(new Set(masterRows.map((r) => r.managerName))).sort();
    const depts = Array.from(new Set(masterRows.flatMap((r) => r.departments))).sort();
    return { clients, partners, managers, depts };
  }, [masterRows]);

  const filteredMasterRows = useMemo(() => {
    const q = masterSearch.trim().toLowerCase();
    return masterRows.filter((row) => {
      if (q) {
        const taskCodesMatch = row.tasks.some((t) =>
          String(t.task_code || '').toLowerCase().includes(q)
        );
        const match =
          row.job_code.toLowerCase().includes(q) ||
          row.company_name.toLowerCase().includes(q) ||
          row.loe_code.toLowerCase().includes(q) ||
          row.partnerName.toLowerCase().includes(q) ||
          row.managerName.toLowerCase().includes(q) ||
          taskCodesMatch;
        if (!match) return false;
      }
      if (masterClientFilter !== 'ALL' && row.company_name !== masterClientFilter) return false;
      if (masterPartnerFilter !== 'ALL' && row.partnerName !== masterPartnerFilter) return false;
      if (masterManagerFilter !== 'ALL' && row.managerName !== masterManagerFilter) return false;
      if (masterDeptFilter !== 'ALL' && !row.departments.includes(masterDeptFilter)) return false;
      if (masterInvoicingFilter !== 'ALL' && row.invoicing_status !== masterInvoicingFilter) return false;
      if (masterDispatchFilter !== 'ALL' && row.dispatchStatus !== masterDispatchFilter) return false;
      if (masterPaymentFilter !== 'ALL' && row.paymentStatus !== masterPaymentFilter) return false;
      return true;
    });
  }, [
    masterRows,
    masterSearch,
    masterClientFilter,
    masterPartnerFilter,
    masterManagerFilter,
    masterDeptFilter,
    masterInvoicingFilter,
    masterDispatchFilter,
    masterPaymentFilter
  ]);

  const resetMasterFilters = () => {
    setMasterSearch('');
    setMasterClientFilter('ALL');
    setMasterPartnerFilter('ALL');
    setMasterManagerFilter('ALL');
    setMasterDeptFilter('ALL');
    setMasterInvoicingFilter('ALL');
    setMasterDispatchFilter('ALL');
    setMasterPaymentFilter('ALL');
  };

  // ==========================================
  // MULTI-DIMENSIONAL FINANCIAL REPORTS DATA
  // ==========================================
  const reportsData = useMemo(() => {
    const q = reportSearch.trim().toLowerCase();
    const now = new Date();

    // 1. Client Financial Summary (groups multiple LOEs under the same client)
    const clientMap = new Map();
    displayedLoes.forEach((loe) => {
      if (loe.status === 'Rejected') return;
      const comp = loe.company || {};
      const key = comp.company_id || comp.name || loe.company_id;
      const depts = Array.from(
        new Set((loe.loe_items || []).map((i) => i.service?.department?.name).filter(Boolean))
      );
      if (reportDeptFilter !== 'ALL' && !depts.includes(reportDeptFilter)) return;

      if (!clientMap.has(key)) {
        clientMap.set(key, {
          company_id: comp.company_id || key,
          company_name: comp.name || `Company #${loe.company_id}`,
          currency: loe.currency || 'LKR',
          loe_count: 0,
          active_jobs: 0,
          total_loe_value: 0,
          total_invoiced: 0,
          total_paid: 0,
          outstanding: 0
        });
      }
      const stat = clientMap.get(key);
      stat.loe_count += 1;
      const loeVal = (loe.loe_items || []).reduce((s, i) => s + Number(i.amount || 0), 0);
      stat.total_loe_value += loeVal;
      if (loe.job) {
        stat.active_jobs += 1;
        const jobInvs = loe.job.invoices || [];
        const invSum = jobInvs.reduce((s, inv) => s + Number(inv.total_amount || 0), 0);
        const paidSum = jobInvs.reduce((s, inv) => s + Number(inv.paid_amount || 0), 0);
        stat.total_invoiced += invSum;
        stat.total_paid += paidSum;
        stat.outstanding += Math.max(0, invSum - paidSum);
      }
    });

    // 2. Partner, Department, and Manager breakdowns from masterRows
    const partnerMap = new Map();
    const deptMap = new Map();
    const managerMap = new Map();

    masterRows.forEach((row) => {
      if (reportDeptFilter !== 'ALL' && !row.departments.includes(reportDeptFilter)) return;

      // Partner aggregation
      const pKey = row.partnerId || row.partnerName;
      if (!partnerMap.has(pKey)) {
        partnerMap.set(pKey, {
          name: row.partnerName,
          active_jobs: 0,
          total_loe_value: 0,
          total_invoiced: 0,
          total_paid: 0,
          pending_collections: 0
        });
      }
      const pStat = partnerMap.get(pKey);
      pStat.active_jobs += 1;
      pStat.total_loe_value += row.agreedAmount;
      pStat.total_invoiced += row.invoicedAmount;
      pStat.total_paid += row.paidAmount;
      pStat.pending_collections += row.outstandingAmount;

      // Manager aggregation
      const mKey = row.managerId || row.managerName;
      if (!managerMap.has(mKey)) {
        managerMap.set(mKey, {
          name: row.managerName,
          active_jobs: 0,
          total_loe_value: 0,
          total_invoiced: 0,
          total_paid: 0,
          pending_collections: 0
        });
      }
      const mStat = managerMap.get(mKey);
      mStat.active_jobs += 1;
      mStat.total_loe_value += row.agreedAmount;
      mStat.total_invoiced += row.invoicedAmount;
      mStat.total_paid += row.paidAmount;
      mStat.pending_collections += row.outstandingAmount;

      // Department aggregation
      row.departments.forEach((dName) => {
        if (!deptMap.has(dName)) {
          deptMap.set(dName, {
            name: dName,
            active_jobs: 0,
            total_loe_value: 0,
            total_invoiced: 0,
            total_paid: 0,
            pending_collections: 0
          });
        }
        const dStat = deptMap.get(dName);
        dStat.active_jobs += 1;
        dStat.total_loe_value += row.agreedAmount;
        dStat.total_invoiced += row.invoicedAmount;
        dStat.total_paid += row.paidAmount;
        dStat.pending_collections += row.outstandingAmount;
      });
    });

    // 3. Accounts Receivable (AR) Aging Report
    const aging = {
      current: { label: 'Current (0–30 Days)', count: 0, balance: 0, invoices: [] },
      days_31_60: { label: '31–60 Days', count: 0, balance: 0, invoices: [] },
      days_61_90: { label: '61–90 Days', count: 0, balance: 0, invoices: [] },
      days_90_plus: { label: '90+ Days Overdue', count: 0, balance: 0, invoices: [] }
    };

    invoices.forEach((inv) => {
      if (inv.status === 'Paid') return;
      const totalAmt = Number(inv.total_amount || 0);
      const paidAmt = Number(inv.paid_amount || 0);
      const balance = Math.max(0, totalAmt - paidAmt);
      if (balance <= 0) return;

      const compName = inv.job?.loe?.company?.name || 'Unknown Client';
      const partnerName = inv.job?.partner?.name || inv.job?.loe?.partner?.name || 'Unassigned';
      const depts = Array.from(
        new Set((inv.job?.loe?.loe_items || []).map((i) => i.service?.department?.name).filter(Boolean))
      );
      if (reportDeptFilter !== 'ALL' && !depts.includes(reportDeptFilter)) return;
      if (
        q &&
        !compName.toLowerCase().includes(q) &&
        !partnerName.toLowerCase().includes(q) &&
        !`inv-${String(inv.invoice_id).padStart(5, '0')}`.includes(q)
      ) {
        return;
      }

      const refDate = new Date(inv.due_date || inv.issued_date || now);
      const diffDays = Math.floor((now - refDate) / (1000 * 60 * 60 * 24));

      let bucketKey = 'current';
      if (diffDays > 90) bucketKey = 'days_90_plus';
      else if (diffDays > 60) bucketKey = 'days_61_90';
      else if (diffDays > 30) bucketKey = 'days_31_60';

      aging[bucketKey].count += 1;
      aging[bucketKey].balance += balance;
      aging[bucketKey].invoices.push({
        invoice_id: inv.invoice_id,
        job_code: String(inv.job?.job_code || `JOB-#${inv.job_id}`).toUpperCase(),
        company_name: compName,
        partner_name: partnerName,
        currency: inv.job?.loe?.currency || 'LKR',
        due_date: inv.due_date,
        diff_days: diffDays,
        total_amount: totalAmt,
        paid_amount: paidAmt,
        balance,
        is_sent_to_client: Boolean(inv.is_sent_to_client),
        bucketKey
      });
    });

    const filterBySearch = (arr, field) =>
      q ? arr.filter((item) => String(item[field] || '').toLowerCase().includes(q)) : arr;

    return {
      clients: filterBySearch(
        Array.from(clientMap.values()).sort((a, b) => b.outstanding - a.outstanding || b.total_loe_value - a.total_loe_value),
        'company_name'
      ),
      partners: filterBySearch(
        Array.from(partnerMap.values()).sort((a, b) => b.total_invoiced - a.total_invoiced),
        'name'
      ),
      departments: filterBySearch(
        Array.from(deptMap.values()).sort((a, b) => b.total_invoiced - a.total_invoiced),
        'name'
      ),
      managers: filterBySearch(
        Array.from(managerMap.values()).sort((a, b) => b.total_invoiced - a.total_invoiced),
        'name'
      ),
      aging
    };
  }, [displayedLoes, masterRows, invoices, reportSearch, reportDeptFilter]);

  // Badge helpers
  const getTaskStatusBadge = (status) => {
    if (status === 'Discontinued') return { background: '#f1f5f9', color: '#64748b', border: '1px solid #cbd5e1' };
    if (status === 'Completed') return { background: '#ecfdf5', color: '#059669', border: '1px solid #a7f3d0' };
    if (status === 'In-Progress' || status === 'Ongoing') return { background: '#f0f9ff', color: '#0284c7', border: '1px solid #bae6fd' };
    return { background: '#fffbeb', color: '#d97706', border: '1px solid #fde68a' };
  };

  const getLoeStatusBadge = (status) => {
    if (status === 'Approved') return { background: '#ecfdf5', color: '#059669', border: '1px solid #a7f3d0' };
    if (status === 'Rejected') return { background: '#fff1f2', color: '#e11d48', border: '1px solid #fecdd3' };
    if (status === 'Discontinued') return { background: '#f1f5f9', color: '#64748b', border: '1px solid #cbd5e1' };
    return { background: '#fffbeb', color: '#d97706', border: '1px solid #fde68a' };
  };

  const getInvoicingBadge = (status) => {
    if (status === 'Invoiced') return { background: '#ecfdf5', color: '#059669', border: '1px solid #a7f3d0' };
    if (status === 'Partially Invoiced') return { background: '#fffbeb', color: '#d97706', border: '1px solid #fde68a' };
    return { background: '#fff1f2', color: '#e11d48', border: '1px solid #fecdd3' };
  };

  const getPaymentBadge = (status) => {
    if (status === 'Paid') return { background: '#ecfdf5', color: '#059669', border: '1px solid #a7f3d0' };
    if (status === 'Partially Paid') return { background: '#fffbeb', color: '#d97706', border: '1px solid #fde68a' };
    if (status === 'Overdue') return { background: '#fef2f2', color: '#b91c1c', border: '1px solid #fca5a5' };
    if (status === 'Not Invoiced') return { background: '#f1f5f9', color: '#64748b', border: '1px solid #cbd5e1' };
    return { background: '#fff1f2', color: '#e11d48', border: '1px solid #fecdd3' };
  };

  const COLLAPSED_LIMIT = 3;

  return (
    <div style={styles.pageContainer}>
      <Navbar />

      <div style={styles.container} className="responsive-container">
        {/* Top Row: Title on Left, Tab Switcher Buttons on Right */}
        <div style={styles.topHeaderRow} className="responsive-header-bar">
          <div>
            <h1 style={styles.pageTitle}>Dashboard Overview</h1>
            <p style={styles.subTitle}>
              Welcome back, <strong>{user.name || 'User'}</strong> ({user.role || 'Staff'})
            </p>
          </div>

          <div style={styles.tabGroup}>
            {hasExecutiveAccess && (
              <button
                type="button"
                onClick={() => setActiveTab('master')}
                style={{
                  ...styles.tabBtn,
                  ...(activeTab === 'master' ? styles.activeTabBtn : {})
                }}
              >
                Master View
              </button>
            )}
            {hasExecutiveAccess && (
              <button
                type="button"
                onClick={() => setActiveTab('reports')}
                style={{
                  ...styles.tabBtn,
                  ...(activeTab === 'reports' ? styles.activeTabBtn : {})
                }}
              >
                Financial Reports
              </button>
            )}
            <button
              type="button"
              onClick={() => setActiveTab('tasks')}
              style={{
                ...styles.tabBtn,
                ...(activeTab === 'tasks' ? styles.activeTabBtn : {})
              }}
            >
              Tasks
            </button>
            {canViewLoes && (
              <button
                type="button"
                onClick={() => setActiveTab('loe')}
                style={{
                  ...styles.tabBtn,
                  ...(activeTab === 'loe' ? styles.activeTabBtn : {})
                }}
              >
                LOE
              </button>
            )}
          </div>
        </div>

        {error && <div style={styles.errorBanner}>{error}</div>}

        {/* ============================================================
            DASHBOARD-FIRST ACTION ALERTS PANEL (READ-ONLY REDIRECTS)
           ============================================================ */}
        {!loading && hasExecutiveAccess && totalActionAlerts > 0 && (
          <div style={styles.alertsPanel}>
            <div style={styles.alertsHeader}>
              <div style={{ display: 'flex', alignItems: 'center', gap: '10px', flexWrap: 'wrap' }}>
                <span style={styles.alertPulseDot} />
                <strong style={{ fontSize: '14.5px', color: '#0f172a' }}>
                  Action Alerts ({totalActionAlerts})
                </strong>
                <span style={{ fontSize: '12px', color: '#64748b' }}>
                  Click any insight item to open its dedicated management page
                </span>
              </div>
              <button
                type="button"
                onClick={() => setAlertsExpanded((prev) => !prev)}
                style={styles.alertsToggleBtn}
              >
                {alertsExpanded ? 'Hide Alerts ▲' : 'Show Alerts ▼'}
              </button>
            </div>

            {alertsExpanded && (
              <div style={styles.alertsGrid}>
                {/* Alert Group 1: Newly created Jobs awaiting task allocation */}
                <div style={{ ...styles.alertCard, borderLeft: '4px solid #0284c7' }}>
                  <div
                    style={{ ...styles.alertCardHeader, cursor: 'pointer' }}
                    onClick={() => navigate('/tasks')}
                    title="Open Task Allocation"
                  >
                    <span style={{ fontWeight: '700', color: '#0369a1', fontSize: '13px' }}>
                      Jobs Awaiting Task Allocation
                    </span>
                    <span style={{ ...styles.alertCountPill, background: '#e0f2fe', color: '#0369a1' }}>
                      {alertsUnallocatedJobs.length}
                    </span>
                  </div>
                  {alertsUnallocatedJobs.length === 0 ? (
                    <div style={styles.alertEmptyText}>All active jobs have tasks allocated.</div>
                  ) : (
                    <div style={styles.alertList}>
                      {alertsUnallocatedJobs.slice(0, 4).map((r) => (
                        <div
                          key={r.job_id}
                          onClick={() => navigate('/tasks', { state: { filterCompany: r.company_name } })}
                          style={{ ...styles.alertRow, cursor: 'pointer' }}
                          title={`Open Task Allocation for ${r.company_name}`}
                        >
                          <div style={{ minWidth: 0 }}>
                            <div style={{ fontWeight: '700', fontSize: '12px', color: '#0f172a', fontFamily: 'monospace' }}>
                              {r.job_code}
                            </div>
                            <div style={{ fontSize: '11.5px', color: '#475569', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                              {r.company_name} · {r.unassignedTasksCount} unassigned task{r.unassignedTasksCount > 1 ? 's' : ''}
                            </div>
                          </div>
                          <span style={{ fontSize: '13px', fontWeight: '700', color: '#0284c7', flexShrink: 0 }}>→</span>
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                {/* Alert Group 2: Approved Invoices not yet sent to clients */}
                <div style={{ ...styles.alertCard, borderLeft: '4px solid #f59e0b' }}>
                  <div
                    style={{ ...styles.alertCardHeader, cursor: 'pointer' }}
                    onClick={() => navigate('/dispatch', { state: { tab: 'invoices' } })}
                    title="Open Client Dispatch Tracker"
                  >
                    <span style={{ fontWeight: '700', color: '#b45309', fontSize: '13px' }}>
                      Invoices Pending Client Dispatch
                    </span>
                    <span style={{ ...styles.alertCountPill, background: '#fef3c7', color: '#b45309' }}>
                      {alertsUnsentInvoices.length}
                    </span>
                  </div>
                  {alertsUnsentInvoices.length === 0 ? (
                    <div style={styles.alertEmptyText}>All approved invoices have been sent to clients.</div>
                  ) : (
                    <div style={styles.alertList}>
                      {alertsUnsentInvoices.slice(0, 4).map((inv) => (
                        <div
                          key={inv.invoice_id}
                          onClick={() => navigate('/dispatch', { state: { tab: 'invoices' } })}
                          style={{ ...styles.alertRow, cursor: 'pointer' }}
                          title="Open Client Dispatch Tracker"
                        >
                          <div style={{ minWidth: 0 }}>
                            <div style={{ fontWeight: '700', fontSize: '12px', color: '#0f172a' }}>
                              INV-{String(inv.invoice_id).padStart(5, '0')} · {formatMoney(inv.total_amount, inv.job?.loe?.currency)}
                            </div>
                            <div style={{ fontSize: '11.5px', color: '#475569', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                              {inv.job?.loe?.company?.name || 'Client'}
                            </div>
                          </div>
                          <span style={{ fontSize: '13px', fontWeight: '700', color: '#b45309', flexShrink: 0 }}>→</span>
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                {/* Alert Group 3: Jobs marked Not Invoiced without reason */}
                <div style={{ ...styles.alertCard, borderLeft: '4px solid #e11d48' }}>
                  <div
                    style={{ ...styles.alertCardHeader, cursor: 'pointer' }}
                    onClick={() => navigate('/invoices')}
                    title="Open Invoices Manager"
                  >
                    <span style={{ fontWeight: '700', color: '#be123c', fontSize: '13px' }}>
                      Not Invoiced — Missing Reason
                    </span>
                    <span style={{ ...styles.alertCountPill, background: '#ffe4e6', color: '#be123c' }}>
                      {alertsMissingReasons.length}
                    </span>
                  </div>
                  {alertsMissingReasons.length === 0 ? (
                    <div style={styles.alertEmptyText}>All uninvoiced jobs have documented explanations.</div>
                  ) : (
                    <div style={styles.alertList}>
                      {alertsMissingReasons.slice(0, 4).map((r) => (
                        <div
                          key={r.job_id}
                          onClick={() => navigate('/invoices')}
                          style={{ ...styles.alertRow, cursor: 'pointer' }}
                          title="Open Invoices Manager"
                        >
                          <div style={{ minWidth: 0 }}>
                            <div style={{ fontWeight: '700', fontSize: '12px', color: '#0f172a', fontFamily: 'monospace' }}>
                              {r.job_code}
                            </div>
                            <div style={{ fontSize: '11.5px', color: '#475569', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                              {r.company_name}
                            </div>
                          </div>
                          <span style={{ fontSize: '13px', fontWeight: '700', color: '#be123c', flexShrink: 0 }}>→</span>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            )}
          </div>
        )}

        {/* Main Insights Box */}
        <div style={styles.insightsContainer}>
          <div style={styles.insightsHeader}>
            <div>
              <h2 style={{ margin: 0, fontSize: '20px', color: '#0f172a' }}>
                {activeTab === 'master'
                  ? 'Master Engagement & Task Overview'
                  : activeTab === 'reports'
                    ? 'Financial & Multi-Dimensional Reports'
                    : activeTab === 'tasks'
                      ? 'Task Insights'
                      : 'LOE Insights'}
              </h2>
              {activeTab === 'master' && (
                <p style={{ margin: '3px 0 0', fontSize: '12.5px', color: '#64748b' }}>
                  Unified view of active Jobs, uppercase Task Codes, LOE PDFs, Partners, Invoicing, Client Dispatch, and Payment statuses
                </p>
              )}
            </div>
            <button
              onClick={() =>
                navigate(
                  activeTab === 'tasks'
                    ? '/tasks'
                    : activeTab === 'reports'
                      ? '/invoices'
                      : '/loes'
                )
              }
              style={styles.gotoBtn}
            >
              {activeTab === 'tasks'
                ? 'Open Task Allocation →'
                : activeTab === 'reports'
                  ? 'Open Invoices & Payments →'
                  : 'Open LOE Manager →'}
            </button>
          </div>

          {loading ? (
            <div style={{ background: '#ffffff', borderRadius: '8px', border: '1px solid #e2e8f0', boxShadow: '0 1px 3px rgba(15, 23, 42, 0.04)' }}>
              <BlobLoader message="Loading dashboard insights & performance..." />
            </div>
          ) : activeTab === 'master' ? (
            /* ============================================================
               TAB 1: UNIFIED MASTER ENGAGEMENT & TASK VIEW
               ============================================================ */
            <div>
              {/* Executive KPI Strip */}
              <div style={styles.statsGrid}>
                <div style={{ ...styles.statCard, borderTop: '4px solid #0284c7' }}>
                  <span style={styles.statLabel}>Active Jobs</span>
                  <span style={styles.statValue}>{masterRows.length}</span>
                  <span style={styles.statSubtext}>{totalTasks} total tasks across engagements</span>
                </div>
                <div style={{ ...styles.statCard, borderTop: '4px solid #6366f1' }}>
                  <span style={styles.statLabel}>Total Agreed LOE Value</span>
                  <span style={{ ...styles.statValue, fontSize: '22px', color: '#0f172a' }}>
                    {formatMoney(masterRows.reduce((s, r) => s + r.agreedAmount, 0), 'LKR')}
                  </span>
                  <span style={styles.statSubtext}>Across {masterRows.length} engagement{masterRows.length === 1 ? '' : 's'}</span>
                </div>
                <div style={{ ...styles.statCard, borderTop: '4px solid #10b981' }}>
                  <span style={styles.statLabel}>Collected / Paid</span>
                  <span style={{ ...styles.statValue, fontSize: '22px', color: '#059669' }}>
                    {formatMoney(masterRows.reduce((s, r) => s + r.paidAmount, 0), 'LKR')}
                  </span>
                  <span style={styles.statSubtext}>
                    Invoiced: {formatMoney(masterRows.reduce((s, r) => s + r.invoicedAmount, 0), 'LKR')}
                  </span>
                </div>
                <div style={{ ...styles.statCard, borderTop: '4px solid #ef4444' }}>
                  <span style={styles.statLabel}>Outstanding Receivables</span>
                  <span style={{ ...styles.statValue, fontSize: '22px', color: '#dc2626' }}>
                    {formatMoney(masterRows.reduce((s, r) => s + r.outstandingAmount, 0), 'LKR')}
                  </span>
                  <span style={styles.statSubtext}>
                    {alertsUnsentInvoices.length} internal invoice{alertsUnsentInvoices.length === 1 ? '' : 's'} pending send
                  </span>
                </div>
              </div>

              {/* Filter Toolbar */}
              <div style={styles.filterToolbar}>
                <input
                  type="text"
                  placeholder="Search Job Code, Task Code, Client, LOE Ref..."
                  value={masterSearch}
                  onChange={(e) => setMasterSearch(e.target.value)}
                  style={{ ...styles.filterInput, minWidth: '220px', flex: '1.4' }}
                />
                <select value={masterClientFilter} onChange={(e) => setMasterClientFilter(e.target.value)} style={styles.filterSelect}>
                  <option value="ALL">All Clients</option>
                  {filterOptions.clients.map((c) => <option key={c} value={c}>{c}</option>)}
                </select>
                <select value={masterPartnerFilter} onChange={(e) => setMasterPartnerFilter(e.target.value)} style={styles.filterSelect}>
                  <option value="ALL">All Partners</option>
                  {filterOptions.partners.map((p) => <option key={p} value={p}>{p}</option>)}
                </select>
                <select value={masterManagerFilter} onChange={(e) => setMasterManagerFilter(e.target.value)} style={styles.filterSelect}>
                  <option value="ALL">All Managers</option>
                  {filterOptions.managers.map((m) => <option key={m} value={m}>{m}</option>)}
                </select>
                <select value={masterDeptFilter} onChange={(e) => setMasterDeptFilter(e.target.value)} style={styles.filterSelect}>
                  <option value="ALL">All Departments</option>
                  {filterOptions.depts.map((d) => <option key={d} value={d}>{d}</option>)}
                </select>
                <select value={masterInvoicingFilter} onChange={(e) => setMasterInvoicingFilter(e.target.value)} style={styles.filterSelect}>
                  <option value="ALL">All Invoicing</option>
                  <option value="Invoiced">Invoiced</option>
                  <option value="Partially Invoiced">Partially Invoiced</option>
                  <option value="Not Invoiced">Not Invoiced</option>
                </select>
                <select value={masterDispatchFilter} onChange={(e) => setMasterDispatchFilter(e.target.value)} style={styles.filterSelect}>
                  <option value="ALL">All Dispatch</option>
                  <option value="SENT">Sent to Client</option>
                  <option value="NOT_SENT">Approved - Not Sent</option>
                  <option value="NO_INVOICE">No Invoice</option>
                </select>
                <select value={masterPaymentFilter} onChange={(e) => setMasterPaymentFilter(e.target.value)} style={styles.filterSelect}>
                  <option value="ALL">All Payments</option>
                  <option value="Paid">Paid</option>
                  <option value="Partially Paid">Partially Paid</option>
                  <option value="Not Paid">Not Paid</option>
                  <option value="Overdue">Overdue</option>
                </select>
                {(masterSearch || masterClientFilter !== 'ALL' || masterPartnerFilter !== 'ALL' || masterManagerFilter !== 'ALL' || masterDeptFilter !== 'ALL' || masterInvoicingFilter !== 'ALL' || masterDispatchFilter !== 'ALL' || masterPaymentFilter !== 'ALL') && (
                  <button type="button" onClick={resetMasterFilters} style={styles.resetFilterBtn}>
                    Reset
                  </button>
                )}
              </div>

              {/* Unified Master Table */}
              {filteredMasterRows.length === 0 ? (
                <p style={styles.emptyText}>No engagements match the selected filters.</p>
              ) : (
                <div style={styles.tableWrapper}>
                  <table style={styles.table}>
                    <thead>
                      <tr>
                        <th style={styles.th}>Job / Task Code</th>
                        <th style={styles.th}>Client Name</th>
                        <th style={styles.th}>LOE Ref &amp; PDF</th>
                        <th style={styles.th}>Partner &amp; Manager</th>
                        <th style={{ ...styles.th, textAlign: 'right' }}>Agreed / Invoiced</th>
                        <th style={{ ...styles.th, textAlign: 'center' }}>Invoicing Status</th>
                        <th style={{ ...styles.th, textAlign: 'center' }}>Invoice Dispatch</th>
                        <th style={{ ...styles.th, textAlign: 'center' }}>Payment Status</th>
                      </tr>
                    </thead>
                    <tbody>
                      {filteredMasterRows.map((row) => (
                        <tr
                          key={row.job_id}
                          onClick={() => navigate(`/loes/${row.loe_id}`)}
                          style={{ ...styles.tr, cursor: 'pointer' }}
                        >
                          {/* Job / Task Code */}
                          <td
                            style={{ ...styles.td, verticalAlign: 'top', minWidth: '175px' }}
                            onClick={(e) => {
                              e.stopPropagation();
                              navigate('/tasks', { state: { filterCompany: row.company_name } });
                            }}
                            title="Open in Task Allocation"
                          >
                            <div style={{ fontWeight: '800', color: '#0f172a', fontFamily: 'monospace', fontSize: '13px', letterSpacing: '0.4px' }}>
                              {row.job_code}
                            </div>
                            {row.billing_frequency !== 'One-Time' && (
                              <span style={{ ...styles.miniPill, background: '#f0f9ff', color: '#0369a1', border: '1px solid #bae6fd', marginTop: '4px' }}>
                                ↻ {row.billing_frequency}
                              </span>
                            )}
                            <div style={{ display: 'flex', flexWrap: 'wrap', gap: '4px', marginTop: '5px' }}>
                              {row.tasks.slice(0, 3).map((t) => (
                                <span
                                  key={t.task_id}
                                  style={{ ...styles.miniPill, background: '#f8fafc', color: '#334155', border: '1px solid #e2e8f0', fontFamily: 'monospace' }}
                                  title={`${t.service?.name || 'Task'} — ${t.status}`}
                                >
                                  {String(t.task_code || `TSK-${t.task_id}`).toUpperCase()}
                                </span>
                              ))}
                              {row.tasks.length > 3 && (
                                <span style={{ fontSize: '10.5px', color: '#0284c7', fontWeight: '700' }}>
                                  +{row.tasks.length - 3} more
                                </span>
                              )}
                            </div>
                          </td>

                          {/* Client Name */}
                          <td style={{ ...styles.td, verticalAlign: 'top', minWidth: '165px' }}>
                            <div style={{ fontWeight: '700', color: '#0f172a' }}>{row.company_name}</div>
                            <div style={{ fontSize: '11px', color: '#64748b', marginTop: '2px' }}>
                              {row.departments.join(', ')}
                            </div>
                          </td>

                          {/* LOE Reference + One-Click LOE PDF */}
                          <td style={{ ...styles.td, verticalAlign: 'top', minWidth: '175px' }}>
                            <div
                              onClick={(e) => {
                                e.stopPropagation();
                                navigate(`/loes/${row.loe_id}`);
                              }}
                              style={{ fontWeight: '700', color: '#0284c7', cursor: 'pointer', fontSize: '12.5px', marginBottom: '6px' }}
                              title="Open LOE Details"
                            >
                              {row.loe_code}
                            </div>
                            <button
                              type="button"
                              onMouseEnter={() => prewarmPdfBlob(`/api/loes/${row.loe_id}/pdf`, { token, versionKey: `dash_loe_${row.loe_id}` })}
                              onClick={(e) => handleDownloadLoePdf(row.loe_id, row.loe_code, e)}
                              disabled={downloadingLoeId === row.loe_id}
                              style={styles.pdfBtn}
                              title="One-Click Download Signed/Official LOE PDF"
                            >
                              {downloadingLoeId === row.loe_id ? 'Downloading...' : '📄 LOE PDF'}
                            </button>
                          </td>

                          {/* Partner & Manager */}
                          <td style={{ ...styles.td, verticalAlign: 'top', minWidth: '155px' }}>
                            <div style={{ fontSize: '12px', color: '#0f172a' }}>
                              <span style={{ color: '#64748b', fontSize: '11px' }}>Partner: </span>
                              <strong>{row.partnerName}</strong>
                            </div>
                            <div style={{ fontSize: '12px', color: '#334155', marginTop: '3px' }}>
                              <span style={{ color: '#64748b', fontSize: '11px' }}>Manager: </span>
                              {row.managerName}
                            </div>
                          </td>

                          {/* Agreed / Invoiced Amounts */}
                          <td
                            style={{ ...styles.td, textAlign: 'right', verticalAlign: 'top', whiteSpace: 'nowrap' }}
                            onClick={(e) => {
                              e.stopPropagation();
                              navigate('/invoices');
                            }}
                            title="Open Invoices Manager"
                          >
                            <div style={{ fontWeight: '700', color: '#0f172a' }}>
                              {formatMoney(row.agreedAmount, row.currency)}
                            </div>
                            <div style={{ fontSize: '11.5px', color: '#0369a1', marginTop: '2px' }}>
                              Inv: {formatMoney(row.invoicedAmount, row.currency)}
                            </div>
                            {row.outstandingAmount > 0 && (
                              <div style={{ fontSize: '11px', color: '#dc2626', fontWeight: '600' }}>
                                Due: {formatMoney(row.outstandingAmount, row.currency)}
                              </div>
                            )}
                          </td>

                          {/* Invoicing Status Badge (Read-Only, redirects to Invoices) */}
                          <td
                            style={{ ...styles.td, textAlign: 'center', verticalAlign: 'top', minWidth: '140px' }}
                            onClick={(e) => {
                              e.stopPropagation();
                              navigate('/invoices');
                            }}
                            title={row.not_invoiced_reason ? `Reason: ${row.not_invoiced_reason} (Click to manage in Invoices)` : 'Click to manage in Invoices'}
                          >
                            <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: '4px' }}>
                              <span style={{ ...styles.badge, ...getInvoicingBadge(row.invoicing_status) }}>
                                {row.invoicing_status}
                              </span>
                              {row.invoicing_status === 'Not Invoiced' && (
                                <div
                                  style={{
                                    fontSize: '10.5px',
                                    color: row.not_invoiced_reason ? '#9f1239' : '#d97706',
                                    maxWidth: '145px',
                                    overflow: 'hidden',
                                    textOverflow: 'ellipsis',
                                    whiteSpace: 'nowrap'
                                  }}
                                >
                                  {row.not_invoiced_reason || 'Missing reason'}
                                </div>
                              )}
                            </div>
                          </td>

                          {/* Invoice Dispatch Badge (Read-Only, redirects to Client Dispatch) */}
                          <td
                            style={{ ...styles.td, textAlign: 'center', verticalAlign: 'top', minWidth: '140px' }}
                            onClick={(e) => {
                              e.stopPropagation();
                              navigate('/dispatch', { state: { tab: 'invoices' } });
                            }}
                            title="Click to manage in Client Dispatch Tracker"
                          >
                            <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: '4px' }}>
                              {row.dispatchStatus === 'SENT' ? (
                                <span
                                  style={{ ...styles.badge, background: '#f0f9ff', color: '#0369a1', border: '1px solid #bae6fd' }}
                                >
                                  ✓ Sent to Client
                                </span>
                              ) : row.dispatchStatus === 'NOT_SENT' ? (
                                <span style={{ ...styles.badge, background: '#fffbeb', color: '#b45309', border: '1px solid #fde68a' }}>
                                  Approved - Not Sent
                                </span>
                              ) : (
                                <span style={{ ...styles.badge, background: '#f1f5f9', color: '#64748b', border: '1px solid #cbd5e1' }}>
                                  No Invoice
                                </span>
                              )}
                            </div>
                          </td>

                          {/* Payment Status Badge (Read-Only, redirects to Invoices) */}
                          <td
                            style={{ ...styles.td, textAlign: 'center', verticalAlign: 'top', whiteSpace: 'nowrap' }}
                            onClick={(e) => {
                              e.stopPropagation();
                              navigate('/invoices');
                            }}
                            title="Click to manage in Invoices"
                          >
                            <span style={{ ...styles.badge, ...getPaymentBadge(row.paymentStatus) }}>
                              {row.paymentStatus}
                            </span>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          ) : activeTab === 'reports' ? (
            /* ============================================================
               TAB 2: DRILL-DOWN & FINANCIAL REPORTS VIEW
               ============================================================ */
            <div>
              {/* Report Sub-Tab Switcher & Search */}
              <div style={styles.reportTopBar}>
                <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
                  {[
                    { id: 'clients', label: 'Client Financial Summary' },
                    { id: 'partners', label: 'By Relationship Partner' },
                    { id: 'departments', label: 'By Department' },
                    { id: 'managers', label: 'By Manager' },
                    { id: 'aging', label: 'AR Aging Report' }
                  ].map((tab) => (
                    <button
                      key={tab.id}
                      type="button"
                      onClick={() => setReportSubTab(tab.id)}
                      style={{
                        ...styles.subTabBtn,
                        ...(reportSubTab === tab.id ? styles.activeSubTabBtn : {})
                      }}
                    >
                      {tab.label}
                    </button>
                  ))}
                </div>

                <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap', alignItems: 'center' }}>
                  <input
                    type="text"
                    placeholder="Search reports..."
                    value={reportSearch}
                    onChange={(e) => setReportSearch(e.target.value)}
                    style={{ ...styles.filterInput, minWidth: '180px' }}
                  />
                  <select
                    value={reportDeptFilter}
                    onChange={(e) => setReportDeptFilter(e.target.value)}
                    style={styles.filterSelect}
                  >
                    <option value="ALL">All Departments</option>
                    {filterOptions.depts.map((d) => <option key={d} value={d}>{d}</option>)}
                  </select>
                </div>
              </div>

              {/* Sub-tab 1: Client Financial Summary */}
              {reportSubTab === 'clients' && (
                <div style={styles.tableWrapper}>
                  <table style={styles.table}>
                    <thead>
                      <tr>
                        <th style={styles.th}>Client / Company</th>
                        <th style={{ ...styles.th, textAlign: 'center' }}>LOEs</th>
                        <th style={{ ...styles.th, textAlign: 'center' }}>Active Jobs</th>
                        <th style={{ ...styles.th, textAlign: 'right' }}>Total LOE Value</th>
                        <th style={{ ...styles.th, textAlign: 'right' }}>Total Invoiced</th>
                        <th style={{ ...styles.th, textAlign: 'right' }}>Total Collected / Paid</th>
                        <th style={{ ...styles.th, textAlign: 'right' }}>Outstanding Balance</th>
                      </tr>
                    </thead>
                    <tbody>
                      {reportsData.clients.length === 0 ? (
                        <tr><td colSpan={7} style={{ ...styles.td, textAlign: 'center', color: '#64748b' }}>No client financial records found.</td></tr>
                      ) : (
                        reportsData.clients.map((c) => (
                          <tr
                            key={c.company_id}
                            onClick={() => navigate('/invoices')}
                            style={{ ...styles.tr, cursor: 'pointer' }}
                            title="Open in Invoices Manager"
                          >
                            <td style={{ ...styles.td, fontWeight: '700', color: '#0f172a' }}>{c.company_name}</td>
                            <td style={{ ...styles.td, textAlign: 'center', fontWeight: '600' }}>{c.loe_count}</td>
                            <td style={{ ...styles.td, textAlign: 'center' }}>{c.active_jobs}</td>
                            <td style={{ ...styles.td, textAlign: 'right', fontWeight: '600' }}>{formatMoney(c.total_loe_value, c.currency)}</td>
                            <td style={{ ...styles.td, textAlign: 'right', color: '#0369a1', fontWeight: '600' }}>{formatMoney(c.total_invoiced, c.currency)}</td>
                            <td style={{ ...styles.td, textAlign: 'right', color: '#059669', fontWeight: '600' }}>{formatMoney(c.total_paid, c.currency)}</td>
                            <td style={{ ...styles.td, textAlign: 'right', fontWeight: '700', color: c.outstanding > 0 ? '#dc2626' : '#059669' }}>
                              {formatMoney(c.outstanding, c.currency)}
                            </td>
                          </tr>
                        ))
                      )}
                    </tbody>
                  </table>
                </div>
              )}

              {/* Sub-tabs 2, 3, 4: Partner / Department / Manager Breakdowns */}
              {(reportSubTab === 'partners' || reportSubTab === 'departments' || reportSubTab === 'managers') && (() => {
                const rows =
                  reportSubTab === 'partners'
                    ? reportsData.partners
                    : reportSubTab === 'departments'
                      ? reportsData.departments
                      : reportsData.managers;
                const colTitle =
                  reportSubTab === 'partners'
                    ? 'Relationship Partner / Person in Charge'
                    : reportSubTab === 'departments'
                      ? 'Department'
                      : 'Assigned Manager';

                return (
                  <div style={styles.tableWrapper}>
                    <table style={styles.table}>
                      <thead>
                        <tr>
                          <th style={styles.th}>{colTitle}</th>
                          <th style={{ ...styles.th, textAlign: 'center' }}>Active Jobs</th>
                          <th style={{ ...styles.th, textAlign: 'right' }}>Total LOE Value</th>
                          <th style={{ ...styles.th, textAlign: 'right' }}>Total Invoiced</th>
                          <th style={{ ...styles.th, textAlign: 'right' }}>Collected / Paid</th>
                          <th style={{ ...styles.th, textAlign: 'right' }}>Pending Collections</th>
                        </tr>
                      </thead>
                      <tbody>
                        {rows.length === 0 ? (
                          <tr><td colSpan={6} style={{ ...styles.td, textAlign: 'center', color: '#64748b' }}>No breakdown records found.</td></tr>
                        ) : (
                          rows.map((item) => (
                            <tr
                              key={item.name}
                              onClick={() => navigate('/invoices')}
                              style={{ ...styles.tr, cursor: 'pointer' }}
                              title="Open in Invoices Manager"
                            >
                              <td style={{ ...styles.td, fontWeight: '700', color: '#0f172a' }}>{item.name}</td>
                              <td style={{ ...styles.td, textAlign: 'center', fontWeight: '600' }}>{item.active_jobs}</td>
                              <td style={{ ...styles.td, textAlign: 'right', fontWeight: '600' }}>{formatMoney(item.total_loe_value)}</td>
                              <td style={{ ...styles.td, textAlign: 'right', color: '#0369a1', fontWeight: '600' }}>{formatMoney(item.total_invoiced)}</td>
                              <td style={{ ...styles.td, textAlign: 'right', color: '#059669', fontWeight: '600' }}>{formatMoney(item.total_paid)}</td>
                              <td style={{ ...styles.td, textAlign: 'right', fontWeight: '700', color: item.pending_collections > 0 ? '#dc2626' : '#059669' }}>
                                {formatMoney(item.pending_collections)}
                              </td>
                            </tr>
                          ))
                        )}
                      </tbody>
                    </table>
                  </div>
                );
              })()}

              {/* Sub-tab 5: Accounts Receivable (AR) Aging Report */}
              {reportSubTab === 'aging' && (() => {
                const buckets = [
                  { key: 'current', color: '#0284c7', ...reportsData.aging.current },
                  { key: 'days_31_60', color: '#f59e0b', ...reportsData.aging.days_31_60 },
                  { key: 'days_61_90', color: '#ea580c', ...reportsData.aging.days_61_90 },
                  { key: 'days_90_plus', color: '#dc2626', ...reportsData.aging.days_90_plus }
                ];
                const visibleAgingInvoices =
                  agingBucketFilter === 'ALL'
                    ? buckets.flatMap((b) => b.invoices)
                    : (reportsData.aging[agingBucketFilter]?.invoices || []);

                return (
                  <div>
                    <div style={styles.statsGrid}>
                      {buckets.map((b) => {
                        const isSelected = agingBucketFilter === b.key;
                        return (
                          <div
                            key={b.key}
                            onClick={() => setAgingBucketFilter(isSelected ? 'ALL' : b.key)}
                            style={{
                              ...styles.statCard,
                              borderTop: `4px solid ${b.color}`,
                              cursor: 'pointer',
                              background: isSelected ? '#f0f9ff' : '#ffffff',
                              borderColor: isSelected ? '#0284c7' : '#e2e8f0'
                            }}
                          >
                            <span style={styles.statLabel}>{b.label}</span>
                            <span style={{ ...styles.statValue, fontSize: '21px', color: b.color }}>
                              {formatMoney(b.balance)}
                            </span>
                            <span style={styles.statSubtext}>
                              {b.count} unpaid invoice{b.count === 1 ? '' : 's'} {isSelected ? '(Filtered)' : '(Click to filter)'}
                            </span>
                          </div>
                        );
                      })}
                    </div>

                    <div style={styles.tableWrapper}>
                      <table style={styles.table}>
                        <thead>
                          <tr>
                            <th style={styles.th}>Invoice #</th>
                            <th style={styles.th}>Job Code</th>
                            <th style={styles.th}>Client</th>
                            <th style={styles.th}>Partner</th>
                            <th style={styles.th}>Due Date</th>
                            <th style={{ ...styles.th, textAlign: 'center' }}>Days Past Due</th>
                            <th style={{ ...styles.th, textAlign: 'center' }}>Dispatch</th>
                            <th style={{ ...styles.th, textAlign: 'right' }}>Balance Due</th>
                          </tr>
                        </thead>
                        <tbody>
                          {visibleAgingInvoices.length === 0 ? (
                            <tr><td colSpan={8} style={{ ...styles.td, textAlign: 'center', color: '#64748b' }}>No outstanding receivables in this bucket.</td></tr>
                          ) : (
                            visibleAgingInvoices.map((inv) => (
                              <tr
                                key={inv.invoice_id}
                                onClick={() => navigate('/invoices')}
                                style={{ ...styles.tr, cursor: 'pointer' }}
                                title="Open in Invoices Manager"
                              >
                                <td style={{ ...styles.td, fontWeight: '700', color: '#0284c7' }}>
                                  INV-{String(inv.invoice_id).padStart(5, '0')}
                                </td>
                                <td style={{ ...styles.td, fontFamily: 'monospace', fontWeight: '700' }}>{inv.job_code}</td>
                                <td style={{ ...styles.td, fontWeight: '600', color: '#0f172a' }}>{inv.company_name}</td>
                                <td style={styles.td}>{inv.partner_name}</td>
                                <td style={{ ...styles.td, whiteSpace: 'nowrap' }}>
                                  {inv.due_date ? new Date(inv.due_date).toLocaleDateString() : 'N/A'}
                                </td>
                                <td style={{ ...styles.td, textAlign: 'center', fontWeight: '700', color: inv.diff_days > 30 ? '#dc2626' : '#475569' }}>
                                  {inv.diff_days > 0 ? `${inv.diff_days}d` : 'Current'}
                                </td>
                                <td style={{ ...styles.td, textAlign: 'center' }}>
                                  <span style={{
                                    ...styles.badge,
                                    background: inv.is_sent_to_client ? '#f0f9ff' : '#fffbeb',
                                    color: inv.is_sent_to_client ? '#0369a1' : '#b45309',
                                    border: `1px solid ${inv.is_sent_to_client ? '#bae6fd' : '#fde68a'}`
                                  }}>
                                    {inv.is_sent_to_client ? 'Sent' : 'Not Sent'}
                                  </span>
                                </td>
                                <td style={{ ...styles.td, textAlign: 'right', fontWeight: '700', color: '#dc2626', whiteSpace: 'nowrap' }}>
                                  {formatMoney(inv.balance, inv.currency)}
                                </td>
                              </tr>
                            ))
                          )}
                        </tbody>
                      </table>
                    </div>
                  </div>
                );
              })()}
            </div>
          ) : activeTab === 'tasks' ? (
            /* ==========================================
               TAB 3: EXISTING TASKS INSIGHTS VIEW
               ========================================== */
            <div>
              {/* KPI Stat Cards */}
              <div style={styles.statsGrid}>
                <div style={{ ...styles.statCard, borderTop: '4px solid #3b82f6' }}>
                  <span style={styles.statLabel}>Total Tasks Created</span>
                  <span style={styles.statValue}>{totalTasks}</span>
                  <span style={styles.statSubtext}>Assigned in system</span>
                </div>

                <div style={{ ...styles.statCard, borderTop: '4px solid #f59e0b' }}>
                  <span style={styles.statLabel}>Pending Tasks</span>
                  <span style={{ ...styles.statValue, color: '#d97706' }}>{pendingTasks}</span>
                  <span style={styles.statSubtext}>Awaiting start</span>
                </div>

                <div style={{ ...styles.statCard, borderTop: '4px solid #0284c7' }}>
                  <span style={styles.statLabel}>Ongoing Tasks</span>
                  <span style={{ ...styles.statValue, color: '#0284c7' }}>{ongoingTasks}</span>
                  <span style={styles.statSubtext}>Currently in progress</span>
                </div>

                <div style={{ ...styles.statCard, borderTop: '4px solid #10b981' }}>
                  <span style={styles.statLabel}>Completed Tasks</span>
                  <span style={{ ...styles.statValue, color: '#059669' }}>{completedTasks}</span>
                  <span style={styles.statSubtext}>{taskCompletionRate}% completion rate</span>
                </div>

                <div style={{ ...styles.statCard, borderTop: '4px solid #ef4444' }}>
                  <span style={styles.statLabel}>Overdue Tasks</span>
                  <span style={{ ...styles.statValue, color: '#dc2626' }}>{overdueTasks}</span>
                  <span style={styles.statSubtext}>Past deadline</span>
                </div>
              </div>

              {/* Visual Progress Distribution Bar */}
              <div style={styles.progressSection}>
                <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: '8px', fontSize: '13px', fontWeight: 'bold', color: '#475569' }}>
                  <span>Task Status Distribution</span>
                  <span>{taskCompletionRate}% Completed</span>
                </div>
                <div style={styles.progressBarTrack}>
                  {totalTasks > 0 ? (
                    <>
                      <div
                        style={{
                          width: `${(completedTasks / totalTasks) * 100}%`,
                          background: '#10b981',
                          height: '100%'
                        }}
                        title={`Completed: ${completedTasks}`}
                      />
                      <div
                        style={{
                          width: `${(ongoingTasks / totalTasks) * 100}%`,
                          background: '#0284c7',
                          height: '100%'
                        }}
                        title={`Ongoing: ${ongoingTasks}`}
                      />
                      <div
                        style={{
                          width: `${(pendingTasks / totalTasks) * 100}%`,
                          background: '#f59e0b',
                          height: '100%'
                        }}
                        title={`Pending: ${pendingTasks}`}
                      />
                    </>
                  ) : (
                    <div style={{ width: '100%', background: '#e2e8f0', height: '100%' }} />
                  )}
                </div>
                <div style={styles.legendRow}>
                  <span style={styles.legendItem}><span style={{ ...styles.dot, background: '#10b981' }} /> Completed ({completedTasks})</span>
                  <span style={styles.legendItem}><span style={{ ...styles.dot, background: '#0284c7' }} /> Ongoing ({ongoingTasks})</span>
                  <span style={styles.legendItem}><span style={{ ...styles.dot, background: '#f59e0b' }} /> Pending ({pendingTasks})</span>
                </div>
              </div>

              {/* Recent Tasks Breakdown Table */}
              <h3 style={styles.tableHeading}>Recent Tasks Breakdown</h3>
              {tasks.length === 0 ? (
                <p style={styles.emptyText}>No tasks created yet.</p>
              ) : (
                <div style={styles.tableWrapper}>
                  <table style={styles.table}>
                    <thead>
                      <tr>
                        <th style={styles.th}>Task Code</th>
                        <th style={styles.th}>Company</th>
                        <th style={styles.th}>Service / Scope</th>
                        <th style={styles.th}>Assignees</th>
                        <th style={styles.th}>Deadline</th>
                        <th style={styles.th}>Status</th>
                      </tr>
                    </thead>
                    <tbody>
                      {tasks.slice(0, 8).map((t) => {
                        const scopePoints = parseScopePoints(t.scope);
                        const isExpanded = Boolean(expandedTasks[t.task_id]);
                        const hasMore = scopePoints.length > COLLAPSED_LIMIT;
                        const visiblePoints = isExpanded ? scopePoints : scopePoints.slice(0, COLLAPSED_LIMIT);

                        return (
                          <tr
                            key={t.task_id}
                            onClick={() => navigate('/tasks', { state: { filterCompany: t.job?.loe?.company?.name || '' } })}
                            style={{ ...styles.tr, cursor: 'pointer' }}
                            title="Open in Task Allocation"
                          >
                            <td style={{ ...styles.td, fontWeight: 'bold', color: '#1e293b', verticalAlign: 'top', letterSpacing: '0.5px', fontFamily: 'monospace' }}>
                              {t.task_code ? String(t.task_code).toUpperCase() : `TSK-${t.task_id}`}
                            </td>
                            <td style={{ ...styles.td, verticalAlign: 'top' }}>
                              {t.job?.loe?.company?.name || 'N/A'}
                            </td>
                            <td style={{ ...styles.td, verticalAlign: 'top', minWidth: '340px' }}>
                              <strong style={{ display: 'block', marginBottom: '4px', color: '#0f172a' }}>
                                {t.service?.name || 'Service'}
                              </strong>
                              <ul style={styles.scopeBulletList}>
                                {visiblePoints.map((pt, idx) => (
                                  <li key={idx} style={styles.scopeBulletItem}>
                                    {pt}
                                  </li>
                                ))}
                              </ul>

                              {hasMore && (
                                <button
                                  type="button"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    toggleTaskScope(t.task_id);
                                  }}
                                  style={styles.toggleMoreBtn}
                                >
                                  {isExpanded
                                    ? '▲ View Less'
                                    : `▼ View More (${scopePoints.length - COLLAPSED_LIMIT} more items)`}
                                </button>
                              )}
                            </td>
                            <td style={{ ...styles.td, verticalAlign: 'top' }}>
                              {t.assignees && t.assignees.length > 0
                                ? t.assignees.map((a) => a.name).join(', ')
                                : <span style={{ color: '#94a3b8', fontStyle: 'italic' }}>Unassigned</span>}
                            </td>
                            <td style={{ ...styles.td, verticalAlign: 'top' }}>
                              {t.deadline ? new Date(t.deadline).toLocaleDateString() : 'Not set'}
                            </td>
                            <td style={{ ...styles.td, verticalAlign: 'top' }}>
                              <span style={{ ...styles.badge, ...getTaskStatusBadge(t.status) }}>
                                {t.status === 'In-Progress' ? 'Ongoing' : t.status}
                              </span>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          ) : (
            /* ==========================================
               TAB 4: EXISTING LOE INSIGHTS VIEW
               ========================================== */
            <div>
              {/* KPI Stat Cards */}
              <div style={styles.statsGrid}>
                <div style={{ ...styles.statCard, borderTop: '4px solid #6366f1' }}>
                  <span style={styles.statLabel}>Total LOEs Created</span>
                  <span style={styles.statValue}>{totalLoes}</span>
                  <span style={styles.statSubtext}>Adhoc: {adhocLoes} | Retainer: {retainerLoes}</span>
                </div>

                <div style={{ ...styles.statCard, borderTop: '4px solid #f59e0b' }}>
                  <span style={styles.statLabel}>Pending Approval</span>
                  <span style={{ ...styles.statValue, color: '#d97706' }}>{pendingLoes}</span>
                  <span style={styles.statSubtext}>Awaiting manager sign-off</span>
                </div>

                <div style={{ ...styles.statCard, borderTop: '4px solid #10b981' }}>
                  <span style={styles.statLabel}>Approved LOEs</span>
                  <span style={{ ...styles.statValue, color: '#059669' }}>{approvedLoes}</span>
                  <span style={styles.statSubtext}>{loeApprovalRate}% approval rate</span>
                </div>

                <div style={{ ...styles.statCard, borderTop: '4px solid #ef4444' }}>
                  <span style={styles.statLabel}>Rejected LOEs</span>
                  <span style={{ ...styles.statValue, color: '#dc2626' }}>{rejectedLoes}</span>
                  <span style={styles.statSubtext}>Requires scope revision</span>
                </div>
              </div>

              {/* Recent LOEs Breakdown Table */}
              <h3 style={styles.tableHeading}>Recent Letters of Engagement</h3>
              {displayedLoes.length === 0 ? (
                <p style={styles.emptyText}>No Letters of Engagement found.</p>
              ) : (
                <div style={styles.tableWrapper}>
                  <table style={styles.table}>
                    <thead>
                      <tr>
                        <th style={styles.th}>LOE Code</th>
                        <th style={styles.th}>Company</th>
                        <th style={styles.th}>Type &amp; Billing</th>
                        <th style={styles.th}>Start Date</th>
                        <th style={styles.th}>Status</th>
                      </tr>
                    </thead>
                    <tbody>
                      {displayedLoes.slice(0, 8).map((loe) => (
                        <tr
                          key={loe.loe_id}
                          onClick={() => navigate(`/loes/${loe.loe_id}`)}
                          style={{ ...styles.tr, cursor: 'pointer' }}
                        >
                          <td style={{ ...styles.td, fontWeight: 'bold', color: '#2563eb' }}>
                            {loe.loe_code || `LOE #${loe.loe_id}`}
                          </td>
                          <td style={styles.td}>{loe.company?.name || 'N/A'}</td>
                          <td style={styles.td}>
                            <strong>{loe.type || 'Adhoc'}</strong> ({loe.billing_frequency || 'One-Time'})
                          </td>
                          <td style={styles.td}>
                            {loe.start_date ? new Date(loe.start_date).toLocaleDateString() : 'N/A'}
                          </td>
                          <td style={styles.td}>
                            <span style={{ ...styles.badge, ...getLoeStatusBadge(loe.status) }}>
                              {loe.status}
                            </span>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

const styles = {
  pageContainer: {
    minHeight: '100vh',
    background: '#f8fafc',
    fontFamily: "'Poppins', system-ui, -apple-system, sans-serif",
    marginLeft: 'var(--sidebar-width, 260px)',
    transition: 'margin-left 300ms ease-in-out'
  },
  container: { maxWidth: '1320px', margin: '0 auto', padding: '35px 40px' },
  topHeaderRow: {
    display: 'flex',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: '22px',
    flexWrap: 'wrap',
    gap: '16px',
    paddingRight: '90px'
  },
  pageTitle: { margin: 0, fontSize: '26px', color: '#0f172a', fontWeight: '800', letterSpacing: '-0.3px' },
  subTitle: { margin: '4px 0 0', fontSize: '14px', color: '#475569' },
  tabGroup: {
    display: 'flex',
    gap: '8px',
    flexWrap: 'wrap'
  },
  tabBtn: {
    padding: '8px 18px',
    fontSize: '13.5px',
    fontWeight: 'bold',
    borderRadius: '6px',
    border: '1px solid #cbd5e1',
    background: '#ffffff',
    color: '#334155',
    cursor: 'pointer',
    transition: 'all 0.15s ease'
  },
  activeTabBtn: {
    background: '#0284c7',
    color: '#ffffff',
    borderColor: '#0284c7',
    boxShadow: '0 4px 12px rgba(2, 132, 199, 0.25)'
  },
  alertsPanel: {
    background: '#ffffff',
    border: '1px solid #e2e8f0',
    borderRadius: '10px',
    padding: '16px 20px',
    marginBottom: '20px',
    boxShadow: '0 1px 3px rgba(15, 23, 42, 0.04)'
  },
  alertsHeader: {
    display: 'flex',
    justifyContent: 'space-between',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: '10px'
  },
  alertPulseDot: {
    width: '10px',
    height: '10px',
    borderRadius: '50%',
    background: '#f59e0b',
    display: 'inline-block',
    boxShadow: '0 0 0 3px rgba(245, 158, 11, 0.2)'
  },
  alertsToggleBtn: {
    padding: '5px 11px',
    fontSize: '12px',
    fontWeight: '600',
    borderRadius: '6px',
    border: '1px solid #cbd5e1',
    background: '#f8fafc',
    color: '#334155',
    cursor: 'pointer'
  },
  alertsGrid: {
    display: 'grid',
    gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 300px), 1fr))',
    gap: '14px',
    marginTop: '14px'
  },
  alertCard: {
    background: '#f8fafc',
    border: '1px solid #e2e8f0',
    borderRadius: '8px',
    padding: '12px 14px',
    display: 'flex',
    flexDirection: 'column',
    gap: '8px'
  },
  alertCardHeader: {
    display: 'flex',
    justifyContent: 'space-between',
    alignItems: 'center'
  },
  alertCountPill: {
    padding: '2px 8px',
    borderRadius: '999px',
    fontSize: '11.5px',
    fontWeight: '700'
  },
  alertEmptyText: { fontSize: '12px', color: '#64748b', fontStyle: 'italic' },
  alertList: { display: 'flex', flexDirection: 'column', gap: '8px' },
  alertRow: {
    display: 'flex',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: '10px',
    background: '#ffffff',
    padding: '8px 10px',
    borderRadius: '6px',
    border: '1px solid #e2e8f0'
  },
  alertActionBtn: {
    padding: '4px 10px',
    borderRadius: '5px',
    border: '1px solid #bae6fd',
    background: '#f0f9ff',
    color: '#0369a1',
    fontSize: '11px',
    fontWeight: '700',
    cursor: 'pointer',
    whiteSpace: 'nowrap',
    flexShrink: 0
  },
  insightsContainer: {
    background: '#ffffff',
    borderRadius: '10px',
    border: '1px solid #e2e8f0',
    padding: '26px',
    boxShadow: '0 1px 3px rgba(15, 23, 42, 0.04)',
    minHeight: '420px'
  },
  insightsHeader: {
    display: 'flex',
    justifyContent: 'space-between',
    alignItems: 'center',
    borderBottom: '1px solid #e2e8f0',
    paddingBottom: '16px',
    marginBottom: '22px',
    flexWrap: 'wrap',
    gap: '12px'
  },
  gotoBtn: {
    padding: '8px 14px',
    background: '#f0f9ff',
    color: '#0369a1',
    border: '1px solid #bae6fd',
    borderRadius: '6px',
    fontWeight: 'bold',
    fontSize: '13px',
    cursor: 'pointer'
  },
  filterToolbar: {
    display: 'flex',
    flexWrap: 'wrap',
    gap: '8px',
    marginBottom: '18px',
    padding: '12px',
    background: '#f8fafc',
    borderRadius: '8px',
    border: '1px solid #e2e8f0'
  },
  filterInput: {
    padding: '7px 11px',
    borderRadius: '6px',
    border: '1px solid #cbd5e1',
    fontSize: '12.5px',
    background: '#ffffff',
    color: '#0f172a'
  },
  filterSelect: {
    padding: '7px 10px',
    borderRadius: '6px',
    border: '1px solid #cbd5e1',
    fontSize: '12.5px',
    background: '#ffffff',
    color: '#334155'
  },
  resetFilterBtn: {
    padding: '7px 12px',
    borderRadius: '6px',
    border: '1px solid #fecdd3',
    background: '#fff1f2',
    color: '#e11d48',
    fontSize: '12px',
    fontWeight: '700',
    cursor: 'pointer'
  },
  reportTopBar: {
    display: 'flex',
    justifyContent: 'space-between',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: '12px',
    marginBottom: '20px'
  },
  subTabBtn: {
    padding: '7px 14px',
    borderRadius: '6px',
    border: '1px solid #cbd5e1',
    background: '#ffffff',
    color: '#475569',
    fontSize: '12.5px',
    fontWeight: '600',
    cursor: 'pointer'
  },
  activeSubTabBtn: {
    background: '#0f172a',
    color: '#ffffff',
    borderColor: '#0f172a'
  },
  pdfBtn: {
    padding: '4px 9px',
    borderRadius: '5px',
    border: '1px solid #bae6fd',
    background: '#f0f9ff',
    color: '#0369a1',
    fontSize: '11px',
    fontWeight: '700',
    cursor: 'pointer',
    whiteSpace: 'nowrap'
  },
  miniPill: {
    display: 'inline-block',
    padding: '2px 6px',
    borderRadius: '4px',
    fontSize: '10.5px',
    fontWeight: '700'
  },
  inlineLinkBtn: {
    background: 'none',
    border: 'none',
    color: '#0284c7',
    fontSize: '11px',
    fontWeight: '700',
    cursor: 'pointer',
    textDecoration: 'underline',
    padding: 0
  },
  markSentMiniBtn: {
    padding: '3px 9px',
    borderRadius: '5px',
    border: 'none',
    background: '#0f172a',
    color: '#ffffff',
    fontSize: '10.5px',
    fontWeight: '700',
    cursor: 'pointer'
  },
  statsGrid: {
    display: 'grid',
    gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 200px), 1fr))',
    gap: '16px',
    marginBottom: '24px'
  },
  statCard: {
    background: '#ffffff',
    border: '1px solid #e2e8f0',
    borderRadius: '8px',
    padding: '16px 18px',
    display: 'flex',
    flexDirection: 'column',
    gap: '5px',
    boxShadow: '0 1px 3px rgba(15, 23, 42, 0.03)'
  },
  statLabel: { fontSize: '12.5px', fontWeight: 'bold', color: '#64748b' },
  statValue: { fontSize: '28px', fontWeight: '800', color: '#0f172a' },
  statSubtext: { fontSize: '12px', color: '#94a3b8' },
  progressSection: {
    background: '#f8fafc',
    border: '1px solid #e2e8f0',
    borderRadius: '8px',
    padding: '18px',
    marginBottom: '28px'
  },
  progressBarTrack: {
    width: '100%',
    height: '12px',
    background: '#e2e8f0',
    borderRadius: '6px',
    overflow: 'hidden',
    display: 'flex'
  },
  legendRow: {
    display: 'flex',
    gap: '20px',
    marginTop: '10px',
    fontSize: '12px',
    color: '#475569',
    fontWeight: '600',
    flexWrap: 'wrap'
  },
  legendItem: { display: 'flex', alignItems: 'center', gap: '6px' },
  dot: { width: '10px', height: '10px', borderRadius: '50%', display: 'inline-block' },
  tableHeading: { fontSize: '16px', color: '#0f172a', margin: '0 0 14px', fontWeight: '700' },
  tableWrapper: { overflowX: 'auto' },
  table: { width: '100%', borderCollapse: 'collapse', fontSize: '13px' },
  th: {
    textAlign: 'left',
    padding: '11px 12px',
    background: '#f8fafc',
    color: '#475569',
    fontWeight: 'bold',
    borderBottom: '1px solid #e2e8f0',
    whiteSpace: 'nowrap'
  },
  tr: { borderBottom: '1px solid #e2e8f0' },
  td: { padding: '11px 12px', color: '#334155' },
  scopeBulletList: {
    margin: '4px 0 0 0',
    paddingLeft: '16px',
    color: '#334155',
    fontSize: '12.5px',
    lineHeight: '1.5'
  },
  scopeBulletItem: {
    marginBottom: '3px'
  },
  toggleMoreBtn: {
    marginTop: '6px',
    marginLeft: '16px',
    background: '#f0f9ff',
    border: '1px solid #bae6fd',
    color: '#0284c7',
    borderRadius: '4px',
    padding: '3px 9px',
    fontSize: '11.5px',
    fontWeight: 'bold',
    cursor: 'pointer',
    display: 'inline-block'
  },
  badge: { padding: '4px 10px', borderRadius: '12px', fontSize: '11px', fontWeight: 'bold', display: 'inline-block', whiteSpace: 'nowrap' },
  loadingState: { padding: '60px', textAlign: 'center', color: '#64748b', fontSize: '15px' },
  emptyText: { color: '#64748b', fontStyle: 'italic', fontSize: '14px' },
  errorBanner: {
    background: '#fff1f2',
    color: '#e11d48',
    padding: '12px 16px',
    borderRadius: '6px',
    marginBottom: '16px',
    border: '1px solid #fecdd3',
    fontSize: '13px'
  },
  successBanner: {
    background: '#ecfdf5',
    color: '#059669',
    padding: '12px 16px',
    borderRadius: '6px',
    marginBottom: '16px',
    border: '1px solid #a7f3d0',
    fontSize: '13px',
    fontWeight: '600'
  },
  modalOverlay: {
    position: 'fixed',
    inset: 0,
    background: 'rgba(15, 23, 42, 0.55)',
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    zIndex: 1200,
    padding: '16px'
  },
  modalBox: {
    background: '#ffffff',
    borderRadius: '10px',
    width: '100%',
    maxWidth: '460px',
    boxShadow: '0 20px 45px rgba(15, 23, 42, 0.25)',
    overflow: 'hidden'
  },
  modalHeader: {
    padding: '16px 20px',
    borderBottom: '1px solid #e2e8f0',
    display: 'flex',
    justifyContent: 'space-between',
    alignItems: 'center',
    background: '#f8fafc'
  },
  closeModalBtn: {
    background: 'none',
    border: 'none',
    fontSize: '16px',
    color: '#64748b',
    cursor: 'pointer'
  }
};
