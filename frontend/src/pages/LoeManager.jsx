import React, { useState, useEffect, useRef } from 'react';
import { API_BASE, fetchCachedJson, fetchPdfBlob, prewarmPdfBlob } from '../utils/api';
import BlobLoader from '../components/BlobLoader';
import ScopeRichEditor from '../components/ScopeRichEditor';
import OfficialLoeDocument, { printOfficialLoeDocument } from '../components/OfficialLoeDocument';
import { useNavigate, useLocation } from 'react-router-dom';
import Navbar from '../components/Navbar';
import { usePermissions } from '../utils/permissionHelper';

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

const formatOrdinalDate = (dateStr) => {
  const d = dateStr ? new Date(dateStr) : new Date();
  if (isNaN(d.getTime())) return 'N/A';
  const day = d.getDate();
  const month = d.toLocaleString('en-GB', { month: 'long' });
  const year = d.getFullYear();
  const getOrdinalSuffix = (n) => {
    if (n > 3 && n < 21) return 'th';
    switch (n % 10) {
      case 1: return 'st';
      case 2: return 'nd';
      case 3: return 'rd';
      default: return 'th';
    }
  };
  return `${day}${getOrdinalSuffix(day)} ${month} ${year}`;
};

export default function LoeManager() {
  const navigate = useNavigate();
  const location = useLocation();
  const { hasPermission } = usePermissions();

  const [loes, setLoes] = useState([]);
  const [departments, setDepartments] = useState([]);
  const [services, setServices] = useState([]);
  const [companies, setCompanies] = useState([]);
  const [employees, setEmployees] = useState([]);
  const [loading, setLoading] = useState(true);
  const [downloadingId, setDownloadingId] = useState(null);
  const [isModalOpen, setIsModalOpen] = useState(false);
  
  const [formData, setFormData] = useState({
    company_id: '',
    partner_id: '',
    type: 'Adhoc',
    billing_frequency: 'One-Time',
    currency: 'LKR',
    start_date: '',
    loe_services: [],
    signature_image: null,
    signature_name: ''
  });
  
  const [editingId, setEditingId] = useState(null);
  const [submitting, setSubmitting] = useState(false);
  const [deletingId, setDeletingId] = useState(null);
  const [draggedScope, setDraggedScope] = useState(null);
  const [dragOverScope, setDragOverScope] = useState(null);
  const [activeScopeEditor, setActiveScopeEditor] = useState(null); // { srvIdx, scIdx } | null
  const activeScopeRowRef = useRef(null);
  const [showDraftPreview, setShowDraftPreview] = useState(false);
  const [editingPreviousStatus, setEditingPreviousStatus] = useState(null);
  const [formError, setFormError] = useState('');
  const [actionError, setActionError] = useState('');

  // Filter States for LOE List
  const [filterCompany, setFilterCompany] = useState('');
  const [filterStatus, setFilterStatus] = useState('ALL');
  const [filterType, setFilterType] = useState('ALL');
  const [filterFrequency, setFilterFrequency] = useState('ALL');
  const [filterCurrency, setFilterCurrency] = useState('ALL');
  const [filterDepartment, setFilterDepartment] = useState('ALL');
  const [loeCategoryTab, setLoeCategoryTab] = useState('ALL'); // 'ALL' | 'REVISION_REJECTED' | 'MY_CREATED'

  const token = localStorage.getItem('token');
  const userStr = localStorage.getItem('user');
  const user = userStr && userStr !== 'undefined' ? JSON.parse(userStr) : {};
  
  const canEdit = hasPermission(user, 'CREATE_LOE');
  const canDelete = hasPermission(user, 'DELETE_LOE');
  const isAdmin = user.role === 'ADMIN';
  const userDeptId = user.department_id || 1;

  useEffect(() => {
    const init = async () => {
      setLoading(true);
      await Promise.all([
        fetchLoes(),
        fetchDepartments(),
        fetchServices(),
        fetchCompanies(),
        fetchEmployees()
      ]);
      setLoading(false);
    };
    init();
  }, []);

  useEffect(() => {
    if (location.state?.editLoeId && loes.length > 0 && services.length > 0) {
      const target = loes.find(l => l.loe_id === location.state.editLoeId);
      if (target) {
        handleEdit(target);
      }
    }
  }, [location.state, loes, services]);

  useEffect(() => {
    const handleKeyDown = (e) => {
      if (e.key === 'Escape') {
        if (showDraftPreview) {
          setShowDraftPreview(false);
        } else if (isModalOpen) {
          closeModal();
        }
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isModalOpen, showDraftPreview]);

  const parseScopes = (scopeData) => {
    if (!scopeData) return [];
    if (Array.isArray(scopeData)) return scopeData;
    try {
      const parsed = JSON.parse(scopeData);
      if (Array.isArray(parsed)) return parsed;
      return [parsed.toString()];
    } catch {
      if (/<[a-z][\s\S]*>/i.test(scopeData)) {
        const listItems = scopeData.match(/<li[^>]*>[\s\S]*?<\/li>/gi);
        if (listItems && listItems.length > 0) {
          return listItems.map((item) => item.trim());
        }
        const blockItems = scopeData.match(/<(p|h2|h3|pre)[^>]*>[\s\S]*?<\/\1>/gi);
        if (blockItems && blockItems.length > 0) {
          return blockItems.map((item) => item.trim());
        }
        return [scopeData.trim()];
      }
      return scopeData.split('\n').map((s) => s.trim()).filter(Boolean);
    }
  };

  const fetchLoes = async () => {
    try {
      if (!token) {
        navigate('/login', { replace: true });
        return;
      }
      
      const url = isAdmin 
        ? `${API_BASE}/api/loes?role=ADMIN`
        : `${API_BASE}/api/loes?department_id=${userDeptId}&role=${user.role || 'EMPLOYEE'}&emp_id=${user?.emp_id || ''}`;

      const response = await fetch(url, {
        headers: { 'Authorization': `Bearer ${token}` }
      });
      const data = await response.json();

      if (!response.ok) {
        throw new Error(data.error || 'Failed to fetch LOEs');
      }

      setLoes(Array.isArray(data) ? data : data.loes || []);
    } catch (err) {
      console.error(err);
      setActionError(err.message || 'Failed to load LOEs from server.');
    }
  };

  const fetchDepartments = async () => {
    try {
      const data = await fetchCachedJson('/api/auth/departments');
      if (Array.isArray(data)) setDepartments(data);
    } catch (err) {
      console.error('Failed to load departments', err);
    }
  };

  const fetchServices = async () => {
    try {
      if (!token) return;
      const data = await fetchCachedJson('/api/services');
      if (Array.isArray(data)) setServices(data);
    } catch (err) {
      console.error('Failed to load services', err);
    }
  };

  const fetchCompanies = async () => {
    try {
      if (!token) return;
      const data = await fetchCachedJson('/api/companies');
      if (data) {
        setCompanies(Array.isArray(data) ? data : data.companies || []);
      }
    } catch (err) {
      console.error('Failed to load companies', err);
    }
  };

  const fetchEmployees = async () => {
    try {
      if (!token) return;
      const data = await fetchCachedJson('/api/employees');
      if (Array.isArray(data)) {
        setEmployees(data);
      }
    } catch (err) {
      console.error('Failed to load employees', err);
    }
  };

  const handleChange = (e) => {
    const { name, value } = e.target;

    if (name === 'type') {
      if (value === 'Adhoc') {
        setFormData(prev => ({
          ...prev,
          type: value,
          billing_frequency: 'One-Time'
        }));
      } else if (value === 'Retainer') {
        setFormData(prev => ({
          ...prev,
          type: value,
          billing_frequency: prev.billing_frequency === 'One-Time' ? 'Monthly' : prev.billing_frequency
        }));
      } else {
        setFormData(prev => ({ ...prev, [name]: value }));
      }
    } else {
      setFormData(prev => ({ ...prev, [name]: value }));
    }
  };

  useEffect(() => {
    if (!activeScopeEditor) return;
    const handleOutsideClick = (e) => {
      if (activeScopeRowRef.current && !activeScopeRowRef.current.contains(e.target)) {
        setActiveScopeEditor(null);
      }
    };
    document.addEventListener('mousedown', handleOutsideClick);
    return () => document.removeEventListener('mousedown', handleOutsideClick);
  }, [activeScopeEditor]);

  const openCreateModal = () => {
    setEditingId(null);
    setEditingPreviousStatus(null);
    setActiveScopeEditor(null);
    setFormData({
      company_id: '',
      partner_id: '',
      type: 'Adhoc',
      billing_frequency: 'One-Time',
      currency: 'LKR',
      start_date: '',
      loe_services: [],
      signature_image: null,
      signature_name: ''
    });
    setFormError('');
    setIsModalOpen(true);
  };

  const closeModal = () => {
    setIsModalOpen(false);
    setShowDraftPreview(false);
    setActiveScopeEditor(null);
    setEditingId(null);
    setEditingPreviousStatus(null);
    setFormData({
      company_id: '',
      partner_id: '',
      type: 'Adhoc',
      billing_frequency: 'One-Time',
      currency: 'LKR',
      start_date: '',
      loe_services: [],
      signature_image: null,
      signature_name: ''
    });
    setFormError('');
  };

  const handleSignatureFileChange = (e) => {
    const file = e.target.files?.[0];
    if (!file) return;

    if (!file.type.startsWith('image/')) {
      setFormError('Please attach a valid image file (PNG, JPG, WEBP, or SVG) for the signature.');
      e.target.value = '';
      return;
    }

    if (file.size > 2 * 1024 * 1024) {
      setFormError('Signature image size must be under 2 MB.');
      e.target.value = '';
      return;
    }

    const reader = new FileReader();
    reader.onload = () => {
      setFormError('');
      setFormData((prev) => ({
        ...prev,
        signature_image: reader.result,
        signature_name: file.name
      }));
    };
    reader.onerror = () => {
      setFormError('Failed to read the selected signature image file.');
    };
    reader.readAsDataURL(file);
    e.target.value = '';
  };

  const handleRemoveSignature = () => {
    setFormData((prev) => ({
      ...prev,
      signature_image: null,
      signature_name: ''
    }));
  };

  const addServiceCard = () => {
    setFormData(prev => ({
      ...prev,
      loe_services: [
        ...prev.loe_services, 
        { 
          department_id: '', 
          service_id: '', 
          custom_service_name: '',
          is_custom: false,
          amount: '',
          status: 'Pending',
          rejection_reason: null,
          selectedScopeChoice: '', 
          scopes: [] 
        }
      ]
    }));
  };

  const removeServiceCard = (serviceIndex) => {
    setFormData(prev => {
      const updated = [...prev.loe_services];
      updated.splice(serviceIndex, 1);
      return { ...prev, loe_services: updated };
    });
  };

  const handleDepartmentChange = (serviceIndex, deptId) => {
    setFormData(prev => {
      const updated = [...prev.loe_services];
      updated[serviceIndex] = {
        ...updated[serviceIndex],
        department_id: deptId,
        service_id: '',
        amount: '',
        selectedScopeChoice: '',
        scopes: []
      };
      return { ...prev, loe_services: updated };
    });
  };


  const handleSwitchToCustom = (serviceIndex) => {
    setFormData(prev => {
      const updated = [...prev.loe_services];
      const current = updated[serviceIndex];
      updated[serviceIndex] = {
        ...current,
        is_custom: true,
        service_id: 'CUSTOM',
        custom_service_name: current.custom_service_name || '',
        scopes: current.scopes.length > 0 ? current.scopes : ['']
      };
      return { ...prev, loe_services: updated };
    });
  };

  const handleSwitchToStandard = (serviceIndex) => {
    setFormData(prev => {
      const updated = [...prev.loe_services];
      const current = updated[serviceIndex];
      updated[serviceIndex] = {
        ...current,
        is_custom: false,
        service_id: '',
        custom_service_name: '',
        scopes: []
      };
      return { ...prev, loe_services: updated };
    });
  };

  const handleCustomNameChange = (serviceIndex, name) => {
    setFormData(prev => {
      const updated = [...prev.loe_services];
      updated[serviceIndex] = {
        ...updated[serviceIndex],
        custom_service_name: name
      };
      return { ...prev, loe_services: updated };
    });
  };

  const handleServiceChange = (serviceIndex, serviceId) => {
    if (serviceId === '__CUSTOM__' || serviceId === 'CUSTOM') {
      handleSwitchToCustom(serviceIndex);
      return;
    }
    const selectedSrv = services.find(s => s.service_id === Number(serviceId));
    setFormData(prev => {
      const updated = [...prev.loe_services];
      updated[serviceIndex] = {
        ...updated[serviceIndex],
        service_id: serviceId,
        is_custom: false,
        custom_service_name: '',
        amount: selectedSrv?.price ? Number(selectedSrv.price) : 0,
        selectedScopeChoice: '',
        scopes: []
      };
      return { ...prev, loe_services: updated };
    });
  };

  const handleAmountChange = (serviceIndex, amount) => {
    setFormData(prev => {
      const updated = [...prev.loe_services];
      updated[serviceIndex] = {
        ...updated[serviceIndex],
        amount
      };
      return { ...prev, loe_services: updated };
    });
  };

  const addSelectedScope = (serviceIndex, templateScopes = []) => {
    const serviceBlock = formData.loe_services[serviceIndex];
    if (!serviceBlock.selectedScopeChoice) return;

    if (serviceBlock.selectedScopeChoice === '__ALL_SCOPES__') {
      addAllScopes(serviceIndex, templateScopes);
      return;
    }

    setFormData(prev => {
      const updated = [...prev.loe_services];
      updated[serviceIndex] = {
        ...serviceBlock,
        scopes: [...serviceBlock.scopes, serviceBlock.selectedScopeChoice],
        selectedScopeChoice: ''
      };
      return { ...prev, loe_services: updated };
    });
  };

  const addAllScopes = (serviceIndex, templateScopes = []) => {
    if (!templateScopes || templateScopes.length === 0) return;

    setFormData(prev => {
      const updated = [...prev.loe_services];
      const serviceBlock = updated[serviceIndex];
      const currentScopes = serviceBlock.scopes || [];
      const currentTrimmed = new Set(currentScopes.map(s => (s || '').trim()));

      const toAdd = templateScopes.filter(ts => !currentTrimmed.has((ts || '').trim()));
      const finalScopes = toAdd.length > 0 ? [...currentScopes, ...toAdd] : currentScopes.length === 0 ? [...templateScopes] : currentScopes;

      updated[serviceIndex] = {
        ...serviceBlock,
        scopes: finalScopes,
        selectedScopeChoice: ''
      };
      return { ...prev, loe_services: updated };
    });
  };

  const addCustomScope = (serviceIndex) => {
    const nextIdx = (formData.loe_services[serviceIndex]?.scopes || []).length;
    setFormData(prev => {
      const updated = [...prev.loe_services];
      const serviceBlock = updated[serviceIndex];
      updated[serviceIndex] = {
        ...serviceBlock,
        scopes: [...serviceBlock.scopes, '']
      };
      return { ...prev, loe_services: updated };
    });
    setActiveScopeEditor({ srvIdx: serviceIndex, scIdx: nextIdx });
  };

  const handleScopeTextChange = (serviceIndex, scopeIndex, text) => {
    setFormData(prev => {
      const updated = [...prev.loe_services];
      const serviceBlock = updated[serviceIndex];
      const updatedScopes = [...serviceBlock.scopes];
      updatedScopes[scopeIndex] = text;
      updated[serviceIndex] = { ...serviceBlock, scopes: updatedScopes };
      return { ...prev, loe_services: updated };
    });
  };

  const removeScopeItem = (serviceIndex, scopeIndex) => {
    setActiveScopeEditor(null);
    setFormData(prev => {
      const updated = [...prev.loe_services];
      const serviceBlock = updated[serviceIndex];
      const updatedScopes = [...serviceBlock.scopes];
      updatedScopes.splice(scopeIndex, 1);
      updated[serviceIndex] = { ...serviceBlock, scopes: updatedScopes };
      return { ...prev, loe_services: updated };
    });
  };

  const reorderScopes = (srvIdx, fromIdx, toIdx) => {
    if (fromIdx === toIdx) return;
    setActiveScopeEditor(null);
    setFormData(prev => {
      const updatedServices = [...prev.loe_services];
      const srv = { ...updatedServices[srvIdx] };
      const scopes = [...srv.scopes];
      if (toIdx < 0 || toIdx >= scopes.length) return prev;
      const [moved] = scopes.splice(fromIdx, 1);
      scopes.splice(toIdx, 0, moved);
      srv.scopes = scopes;
      updatedServices[srvIdx] = srv;
      return { ...prev, loe_services: updatedServices };
    });
  };

  const moveScope = (srvIdx, scIdx, direction) => {
    reorderScopes(srvIdx, scIdx, scIdx + direction);
  };

  const handleScopeDragStart = (srvIdx, scIdx, e) => {
    setDraggedScope({ srvIdx, scIdx });
    e.dataTransfer.effectAllowed = 'move';
    try {
      e.dataTransfer.setData('text/plain', JSON.stringify({ srvIdx, scIdx }));
    } catch {}
  };

  const handleScopeDragOver = (srvIdx, scIdx, e) => {
    e.preventDefault();
    e.dataTransfer.dropEffect = 'move';
    if (!dragOverScope || dragOverScope.srvIdx !== srvIdx || dragOverScope.scIdx !== scIdx) {
      setDragOverScope({ srvIdx, scIdx });
    }
  };

  const handleScopeDrop = (srvIdx, scIdx, e) => {
    e.preventDefault();
    setDragOverScope(null);
    let from = draggedScope;
    if (!from) {
      try {
        from = JSON.parse(e.dataTransfer.getData('text/plain'));
      } catch {}
    }
    if (!from || from.srvIdx !== srvIdx) {
      setDraggedScope(null);
      return;
    }
    reorderScopes(srvIdx, from.scIdx, scIdx);
    setDraggedScope(null);
  };

  const handleScopeDragEnd = () => {
    setDraggedScope(null);
    setDragOverScope(null);
  };

  const moveService = (srvIdx, direction) => {
    setFormData(prev => {
      const updated = [...prev.loe_services];
      const targetIdx = srvIdx + direction;
      if (targetIdx < 0 || targetIdx >= updated.length) return prev;
      const [moved] = updated.splice(srvIdx, 1);
      updated.splice(targetIdx, 0, moved);
      return { ...prev, loe_services: updated };
    });
  };

  const handleEdit = (loe) => {
    setEditingId(loe.loe_id);
    setEditingPreviousStatus(loe.status);
    setActiveScopeEditor(null);

    const grouped = [];
    const map = new Map();

    (loe.loe_items || []).forEach(item => {
      const sId = item.service_id;
      if (!map.has(sId)) {
        const matched = services.find(s => s.service_id === sId);
        const newBlock = {
          department_id: matched ? matched.department_id : (item.service?.department_id || ''),
          service_id: sId,
          custom_service_name: matched ? matched.name : (item.service?.name || ''),
          is_custom: !matched && Boolean(item.service?.name),
          amount: item.amount !== undefined && item.amount !== null ? Number(item.amount) : (matched?.price || 0),
          status: item.status,
          rejection_reason: item.rejection_reason,
          selectedScopeChoice: '',
          scopes: []
        };
        map.set(sId, newBlock);
        grouped.push(newBlock);
      }
      if (item.custom_scope) {
        map.get(sId).scopes.push(item.custom_scope);
      }
    });

    setFormData({
      company_id: loe.company_id,
      partner_id: loe.partner_id || loe.job?.partner_id || '',
      type: loe.type === 'Retainer' ? 'Retainer' : 'Adhoc',
      billing_frequency: loe.billing_frequency || (loe.type === 'Retainer' ? 'Monthly' : 'One-Time'),
      currency: loe.currency || 'LKR',
      start_date: loe.start_date ? loe.start_date.split('T')[0] : '',
      loe_services: grouped,
      signature_image: loe.signature_image || null,
      signature_name: loe.signature_name || ''
    });

    setFormError('');
    setIsModalOpen(true);
  };

  const handleDeleteLoe = async (e, loeId) => {
    e.stopPropagation();
    if (!window.confirm(`Are you sure you want to delete LOE #${loeId}?`)) return;

    try {
      setActionError('');
      const response = await fetch(`${API_BASE}/api/loes/${loeId}`, {
        method: 'DELETE',
        headers: { 'Authorization': `Bearer ${token}` }
      });

      if (!response.ok) {
        const errData = await response.json().catch(() => ({}));
        throw new Error(errData.error || 'Failed to delete LOE');
      }

      setLoes(prev => prev.filter(l => l.loe_id !== loeId));
    } catch (err) {
      setActionError(err.message);
    }
  };

  const handleSubmit = async (e) => {
    if (e && e.preventDefault) e.preventDefault();
    setFormError('');
    setActionError('');

    if (!formData.company_id) {
      setFormError('Please select a client company.');
      return;
    }

    const url = editingId 
      ? `${API_BASE}/api/loes/${editingId}`
      : `${API_BASE}/api/loes`;
      
    const method = editingId ? 'PUT' : 'POST';

    const flattenedItems = [];
    formData.loe_services.forEach(srvBlock => {
      if (!srvBlock.service_id && !srvBlock.is_custom) return;
      if (srvBlock.is_custom && !srvBlock.custom_service_name?.trim()) return;

      const validScopes = srvBlock.scopes.filter(
        (s) => String(s || '').replace(/<[^>]*>/g, '').trim().length > 0
      );
      const isApproved = srvBlock.status === 'Approved';
      const itemAmount = Number(srvBlock.amount || 0);

      const baseItem = {
        amount: itemAmount,
        status: isApproved ? 'Approved' : 'Pending',
        is_custom: Boolean(srvBlock.is_custom),
        custom_service_name: srvBlock.is_custom ? srvBlock.custom_service_name.trim() : undefined,
        department_id: srvBlock.department_id ? Number(srvBlock.department_id) : undefined,
        service_id: srvBlock.is_custom ? 'CUSTOM' : Number(srvBlock.service_id)
      };

      if (validScopes.length === 0) {
        flattenedItems.push({
          ...baseItem,
          custom_scope: srvBlock.is_custom ? `${srvBlock.custom_service_name.trim()} - Scope as agreed` : 'Standard Service Scope'
        });
      } else {
        validScopes.forEach(sc => {
          flattenedItems.push({
            ...baseItem,
            custom_scope: sc
          });
        });
      }
    });

    if (flattenedItems.length === 0) {
      setFormError('Please add at least one service with scope deliverables.');
      return;
    }

    try {
      setSubmitting(true);
      const response = await fetch(url, {
        method,
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${token}`
        },
        body: JSON.stringify({
          company_id: Number(formData.company_id),
          created_by: user.emp_id || 2, 
          partner_id: formData.partner_id ? Number(formData.partner_id) : null,
          type: formData.type,
          billing_frequency: formData.billing_frequency,
          currency: formData.currency,
          start_date: formData.start_date,
          loe_items: flattenedItems,
          signature_image: formData.signature_image,
          signature_name: formData.signature_name
        })
      });

      const data = await response.json();
      if (!response.ok) throw new Error(data.error || 'Failed to save LOE');

      await fetchLoes();
      closeModal();
    } catch (err) {
      setFormError(err.message);
    } finally {
      setSubmitting(false);
    }
  };

  const getLoePdfVersion = (loeObj) => {
    if (!loeObj) return '';
    const itemsKey = (loeObj.loe_items || [])
      .map((i) => `${i.service_id}:${i.amount}:${i.status}:${i.custom_scope || ''}`)
      .join('|');
    return `${loeObj.loe_id}_${loeObj.status}_${loeObj.is_client_accepted}_${loeObj.client_signatory_name || ''}_${loeObj.type}_${loeObj.billing_frequency}_${loeObj.currency}_${loeObj.company?.name || ''}_${loeObj.signature_image ? loeObj.signature_image.length : 0}_${itemsKey}`;
  };

  const prewarmLoePdf = (loeId) => {
    const loeObj = loes.find((l) => l.loe_id === loeId);
    prewarmPdfBlob(`/api/loes/${loeId}/pdf`, {
      token,
      versionKey: getLoePdfVersion(loeObj)
    });
  };

  const handleDownloadPdf = async (e, loeId) => {
    e.stopPropagation(); 
    try {
      setDownloadingId(loeId);
      setActionError('');

      const loeObj = loes.find((l) => l.loe_id === loeId);
      const blob = await fetchPdfBlob(`/api/loes/${loeId}/pdf`, {
        token,
        versionKey: getLoePdfVersion(loeObj)
      });

      const downloadUrl = window.URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = downloadUrl;
      link.setAttribute('download', `LOE-${loeId}.pdf`);
      document.body.appendChild(link);
      link.click();
      link.parentNode.removeChild(link);
      window.URL.revokeObjectURL(downloadUrl);
    } catch (err) {
      setActionError(err.message || 'Error generating PDF');
    } finally {
      setDownloadingId(null);
    }
  };

  const getCompanyName = (companyId) => {
    const found = companies.find(c => c.company_id === companyId);
    return found ? (found.name || found.company_name) : `Company ID: ${companyId}`;
  };

  const getStatusBadgeStyle = (status) => {
    if (status === 'Approved') return { background: '#ecfdf5', color: '#059669', border: '1px solid #a7f3d0' };
    if (status === 'Rejected') return { background: '#fff1f2', color: '#e11d48', border: '1px solid #fecdd3' };
    if (status === 'Discontinued') return { background: '#f1f5f9', color: '#64748b', border: '1px solid #cbd5e1' };
    if (status === 'Approval Pending') return { background: '#fffbeb', color: '#d97706', border: '1px solid #fde68a' };
    return { background: '#f1f5f9', color: '#475569', border: '1px solid #cbd5e1' };
  };

  const resetFilters = () => {
    setFilterCompany('');
    setFilterStatus('ALL');
    setFilterType('ALL');
    setFilterFrequency('ALL');
    setFilterCurrency('ALL');
    setFilterDepartment('ALL');
  };

  const displayedLoes = loes.filter(loe => {
    if (!isAdmin) {
      const isCreator = loe.created_by === user?.emp_id;
      const isPartner = loe.partner_id === user?.emp_id || loe.job?.partner_id === user?.emp_id || loe.job?.manager_id === user?.emp_id;
      const hasDept = (loe.loe_items || []).some(item => item.service?.department_id === userDeptId);
      if (!hasDept && !isCreator && !isPartner) return false;
    }

    if (filterCompany) {
      const compName = (getCompanyName(loe.company_id) || '').toLowerCase();
      if (!compName.includes(filterCompany.toLowerCase())) return false;
    }

    if (filterStatus !== 'ALL') {
      if (filterStatus === 'Approval Pending') {
        if (loe.status !== 'Approval Pending' && loe.status !== 'Pending') return false;
      } else if (loe.status !== filterStatus) {
        return false;
      }
    }

    if (filterType !== 'ALL') {
      const loeType = loe.type || 'Adhoc';
      if (loeType !== filterType) return false;
    }

    if (filterFrequency !== 'ALL') {
      const loeFreq = loe.billing_frequency || 'One-Time';
      if (loeFreq !== filterFrequency) return false;
    }

    if (filterCurrency !== 'ALL') {
      const loeCur = loe.currency || 'LKR';
      if (loeCur !== filterCurrency) return false;
    }

    if (isAdmin && filterDepartment !== 'ALL') {
      const hasSelectedDept = (loe.loe_items || []).some(
        item => Number(item.service?.department_id) === Number(filterDepartment)
      );
      if (!hasSelectedDept) return false;
    }

    return true;
  });

  // Priority Sorting: Revision Required & Rejected show FIRST
  const getLoePriorityScore = (l) => {
    const st = (l.status || '').toLowerCase();
    const hasRej = (l.loe_items || []).some(it => it.status === 'Rejected');
    if (st.includes('revision') || st === 'revision required') return 1;
    if (st.includes('reject') || hasRej) return 2;
    if (st.includes('pending') || st === 'approval pending') return 3;
    if (st.includes('approved')) return 4;
    return 5;
  };

  const prioritizedLoes = [...displayedLoes].sort((a, b) => {
    const scoreA = getLoePriorityScore(a);
    const scoreB = getLoePriorityScore(b);
    if (scoreA !== scoreB) {
      return scoreA - scoreB; // 1 and 2 (Revision Required and Rejected) come FIRST
    }
    return (b.loe_id || 0) - (a.loe_id || 0);
  });

  const pendingCount = displayedLoes.filter(l => {
    const st = (l.status || '').toLowerCase();
    const hasRej = (l.loe_items || []).some(it => it.status === 'Rejected');
    const hasRev = (l.loe_items || []).some(it => (it.rejection_reason || '').toLowerCase().includes('revision') || (it.status || '').toLowerCase().includes('revision'));
    return (st.includes('pending') || st === 'approval pending') && !st.includes('reject') && !st.includes('revision') && !hasRej && !hasRev;
  }).length;

  const approvedCount = displayedLoes.filter(l => {
    const st = (l.status || '').toLowerCase();
    return st.includes('approved') && !st.includes('pending');
  }).length;

  const revisionCount = displayedLoes.filter(l => {
    const st = (l.status || '').toLowerCase();
    const hasRev = (l.loe_items || []).some(it => (it.rejection_reason || '').toLowerCase().includes('revision') || (it.status || '').toLowerCase().includes('revision'));
    return st.includes('revision') || hasRev;
  }).length;

  const rejectedCount = displayedLoes.filter(l => {
    const st = (l.status || '').toLowerCase();
    const hasRej = (l.loe_items || []).some(it => it.status === 'Rejected');
    const hasRev = (l.loe_items || []).some(it => (it.rejection_reason || '').toLowerCase().includes('revision') || (it.status || '').toLowerCase().includes('revision'));
    return (st.includes('reject') || hasRej) && !st.includes('revision') && !hasRev;
  }).length;

  const myCreatedCount = displayedLoes.filter(l => l.created_by === user?.emp_id).length;

  const finalLoes = prioritizedLoes.filter(l => {
    const st = (l.status || '').toLowerCase();
    const hasRej = (l.loe_items || []).some(it => it.status === 'Rejected');
    const hasRev = (l.loe_items || []).some(it => (it.rejection_reason || '').toLowerCase().includes('revision') || (it.status || '').toLowerCase().includes('revision'));

    if (loeCategoryTab === 'PENDING') {
      return (st.includes('pending') || st === 'approval pending') && !st.includes('reject') && !st.includes('revision') && !hasRej && !hasRev;
    }
    if (loeCategoryTab === 'APPROVED') {
      return st.includes('approved') && !st.includes('pending');
    }
    if (loeCategoryTab === 'REVISION_REQUIRED') {
      return st.includes('revision') || hasRev;
    }
    if (loeCategoryTab === 'REJECTED') {
      return (st.includes('reject') || hasRej) && !st.includes('revision') && !hasRev;
    }
    if (loeCategoryTab === 'MY_CREATED') {
      return l.created_by === user?.emp_id;
    }
    return true; // 'ALL'
  });

  const hasActiveFilters =
    filterCompany !== '' ||
    filterStatus !== 'ALL' ||
    filterType !== 'ALL' ||
    filterFrequency !== 'ALL' ||
    filterCurrency !== 'ALL' ||
    (isAdmin && filterDepartment !== 'ALL') ||
    loeCategoryTab !== 'ALL';

  const activeSymbol = CURRENCY_SYMBOLS[formData.currency] || 'Rs.';
  const selectedCompany = companies.find(c => String(c.company_id) === String(formData.company_id));
  const getDepartmentName = (deptId) => {
    const dept = departments.find(d => String(d.department_id) === String(deptId));
    return dept ? dept.name : '';
  };
  const totalDraftFee = (formData.loe_services || []).reduce((sum, srv) => sum + (Number(srv.amount) || 0), 0);

  if (user?.role === 'EMPLOYEE' || !hasPermission(user, 'VIEW_LOES')) {
    return (
      <div style={styles.pageContainer}>
        <Navbar />
        <div style={{ padding: '40px', textAlign: 'center' }}>
          Access Denied. You do not have permission to view LOEs.
        </div>
      </div>
    );
  }

  return (
    <div style={styles.pageContainer}>
      <Navbar />
      <div style={styles.contentWrapper} className="responsive-container">
        
        {/* Top Header Row with Page Title, Stats, and Create Button */}
        <div style={styles.headerRow}>
          <div>
            <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
              <h1 style={styles.pageTitle}>Letters of Engagement [LOE]</h1>
              <span style={styles.countBadge}>
                {finalLoes.length} of {displayedLoes.length} Records
              </span>
            </div>
            <p style={styles.pageSubtitle}>
              Manage engagement proposals, multi-department services, pricing, and approvals.
            </p>
          </div>

          {canEdit && (
            <button onClick={openCreateModal} style={styles.primaryActionBtn}>
              + Create LOE
            </button>
          )}
        </div>

        {/* Full-width Filter Bar */}
        <div style={{ display: 'flex', gap: '8px', marginBottom: '16px', borderBottom: '1px solid #e2e8f0', paddingBottom: '12px', flexWrap: 'wrap', alignItems: 'center' }}>
          <button
            type="button"
            onClick={() => setLoeCategoryTab('ALL')}
            style={{
              padding: '7px 14px',
              borderRadius: '6px',
              border: loeCategoryTab === 'ALL' ? '1px solid #0284c7' : '1px solid #cbd5e1',
              background: loeCategoryTab === 'ALL' ? '#f0f9ff' : '#ffffff',
              color: loeCategoryTab === 'ALL' ? '#0284c7' : '#475569',
              fontWeight: loeCategoryTab === 'ALL' ? '700' : '500',
              fontSize: '13px',
              cursor: 'pointer',
              display: 'inline-flex',
              alignItems: 'center',
              gap: '6px',
              transition: 'all 0.15s ease'
            }}
          >
            All LOEs
            <span style={{ fontSize: '11px', background: loeCategoryTab === 'ALL' ? '#0284c7' : '#f1f5f9', color: loeCategoryTab === 'ALL' ? '#ffffff' : '#64748b', padding: '1px 7px', borderRadius: '10px' }}>
              {displayedLoes.length}
            </span>
          </button>

          <button
            type="button"
            onClick={() => setLoeCategoryTab('PENDING')}
            style={{
              padding: '7px 14px',
              borderRadius: '6px',
              border: loeCategoryTab === 'PENDING' ? '1px solid #d97706' : '1px solid #cbd5e1',
              background: loeCategoryTab === 'PENDING' ? '#fffbeb' : '#ffffff',
              color: loeCategoryTab === 'PENDING' ? '#b45309' : '#475569',
              fontWeight: loeCategoryTab === 'PENDING' ? '700' : '500',
              fontSize: '13px',
              cursor: 'pointer',
              display: 'inline-flex',
              alignItems: 'center',
              gap: '6px',
              transition: 'all 0.15s ease'
            }}
          >
            Pending Approval
            <span style={{ fontSize: '11px', background: loeCategoryTab === 'PENDING' ? '#d97706' : '#fef3c7', color: loeCategoryTab === 'PENDING' ? '#ffffff' : '#b45309', padding: '1px 7px', borderRadius: '10px' }}>
              {pendingCount}
            </span>
          </button>

          <button
            type="button"
            onClick={() => setLoeCategoryTab('APPROVED')}
            style={{
              padding: '7px 14px',
              borderRadius: '6px',
              border: loeCategoryTab === 'APPROVED' ? '1px solid #059669' : '1px solid #cbd5e1',
              background: loeCategoryTab === 'APPROVED' ? '#ecfdf5' : '#ffffff',
              color: loeCategoryTab === 'APPROVED' ? '#059669' : '#475569',
              fontWeight: loeCategoryTab === 'APPROVED' ? '700' : '500',
              fontSize: '13px',
              cursor: 'pointer',
              display: 'inline-flex',
              alignItems: 'center',
              gap: '6px',
              transition: 'all 0.15s ease'
            }}
          >
            Approved
            <span style={{ fontSize: '11px', background: loeCategoryTab === 'APPROVED' ? '#059669' : '#d1fae5', color: loeCategoryTab === 'APPROVED' ? '#ffffff' : '#065f46', padding: '1px 7px', borderRadius: '10px' }}>
              {approvedCount}
            </span>
          </button>

          <button
            type="button"
            onClick={() => setLoeCategoryTab('REVISION_REQUIRED')}
            style={{
              padding: '7px 14px',
              borderRadius: '6px',
              border: loeCategoryTab === 'REVISION_REQUIRED' ? '1px solid #e11d48' : '1px solid #cbd5e1',
              background: loeCategoryTab === 'REVISION_REQUIRED' ? '#fff1f2' : '#ffffff',
              color: loeCategoryTab === 'REVISION_REQUIRED' ? '#e11d48' : '#475569',
              fontWeight: loeCategoryTab === 'REVISION_REQUIRED' ? '700' : '500',
              fontSize: '13px',
              cursor: 'pointer',
              display: 'inline-flex',
              alignItems: 'center',
              gap: '6px',
              transition: 'all 0.15s ease'
            }}
          >
            Revision Required
            <span style={{ fontSize: '11px', background: loeCategoryTab === 'REVISION_REQUIRED' ? '#e11d48' : '#ffe4e6', color: loeCategoryTab === 'REVISION_REQUIRED' ? '#ffffff' : '#9f1239', padding: '1px 7px', borderRadius: '10px' }}>
              {revisionCount}
            </span>
          </button>

          <button
            type="button"
            onClick={() => setLoeCategoryTab('REJECTED')}
            style={{
              padding: '7px 14px',
              borderRadius: '6px',
              border: loeCategoryTab === 'REJECTED' ? '1px solid #be123c' : '1px solid #cbd5e1',
              background: loeCategoryTab === 'REJECTED' ? '#ffe4e6' : '#ffffff',
              color: loeCategoryTab === 'REJECTED' ? '#9f1239' : '#475569',
              fontWeight: loeCategoryTab === 'REJECTED' ? '700' : '500',
              fontSize: '13px',
              cursor: 'pointer',
              display: 'inline-flex',
              alignItems: 'center',
              gap: '6px',
              transition: 'all 0.15s ease'
            }}
          >
            Rejected
            <span style={{ fontSize: '11px', background: loeCategoryTab === 'REJECTED' ? '#be123c' : '#fecdd3', color: loeCategoryTab === 'REJECTED' ? '#ffffff' : '#881337', padding: '1px 7px', borderRadius: '10px' }}>
              {rejectedCount}
            </span>
          </button>

          <button
            type="button"
            onClick={() => setLoeCategoryTab('MY_CREATED')}
            style={{
              padding: '7px 14px',
              borderRadius: '6px',
              border: loeCategoryTab === 'MY_CREATED' ? '1px solid #2563eb' : '1px solid #cbd5e1',
              background: loeCategoryTab === 'MY_CREATED' ? '#eff6ff' : '#ffffff',
              color: loeCategoryTab === 'MY_CREATED' ? '#2563eb' : '#475569',
              fontWeight: loeCategoryTab === 'MY_CREATED' ? '700' : '500',
              fontSize: '13px',
              cursor: 'pointer',
              display: 'inline-flex',
              alignItems: 'center',
              gap: '6px',
              transition: 'all 0.15s ease'
            }}
          >
            My Created LOEs
            <span style={{ fontSize: '11px', background: loeCategoryTab === 'MY_CREATED' ? '#2563eb' : '#dbeafe', color: loeCategoryTab === 'MY_CREATED' ? '#ffffff' : '#1e40af', padding: '1px 7px', borderRadius: '10px' }}>
              {myCreatedCount}
            </span>
          </button>
        </div>
        <div style={styles.filterBar}>
          <div style={styles.filterField}>
            <label style={styles.filterLabel}>Company</label>
            <input
              type="text"
              list="loe-company-filter-list"
              placeholder="Search company..."
              value={filterCompany}
              onChange={(e) => setFilterCompany(e.target.value)}
              style={styles.filterInput}
            />
            <datalist id="loe-company-filter-list">
              {companies.map((c) => (
                <option key={c.company_id} value={c.name || c.company_name} />
              ))}
            </datalist>
          </div>

          <div style={styles.filterField}>
            <label style={styles.filterLabel}>Status</label>
            <select
              value={filterStatus}
              onChange={(e) => setFilterStatus(e.target.value)}
              style={styles.filterSelect}
            >
              <option value="ALL">All Statuses</option>
              <option value="Approval Pending">Approval Pending</option>
              <option value="Approved">Approved</option>
              <option value="Rejected">Rejected</option>
            </select>
          </div>

          <div style={styles.filterField}>
            <label style={styles.filterLabel}>Type</label>
            <select
              value={filterType}
              onChange={(e) => setFilterType(e.target.value)}
              style={styles.filterSelect}
            >
              <option value="ALL">All Types</option>
              <option value="Adhoc">Adhoc</option>
              <option value="Retainer">Retainer</option>
            </select>
          </div>

          <div style={styles.filterField}>
            <label style={styles.filterLabel}>Billing Cycle</label>
            <select
              value={filterFrequency}
              onChange={(e) => setFilterFrequency(e.target.value)}
              style={styles.filterSelect}
            >
              <option value="ALL">All Cycles</option>
              <option value="One-Time">One-Time</option>
              <option value="Monthly">Monthly</option>
              <option value="Quarterly">Quarterly</option>
              <option value="Annually">Annually</option>
            </select>
          </div>

          <div style={styles.filterField}>
            <label style={styles.filterLabel}>Currency</label>
            <select
              value={filterCurrency}
              onChange={(e) => setFilterCurrency(e.target.value)}
              style={styles.filterSelect}
            >
              <option value="ALL">All Currencies</option>
              <option value="LKR">LKR (Rs.)</option>
              <option value="USD">USD ($)</option>
              <option value="EUR">EUR (€)</option>
              <option value="GBP">GBP (£)</option>
              <option value="AED">AED</option>
              <option value="SAR">SAR</option>
              <option value="INR">INR (₹)</option>
              <option value="AUD">AUD (A$)</option>
              <option value="CAD">CAD (C$)</option>
              <option value="SGD">SGD (S$)</option>
            </select>
          </div>

          {isAdmin && (
            <div style={styles.filterField}>
              <label style={styles.filterLabel}>Department (Admin)</label>
              <select
                value={filterDepartment}
                onChange={(e) => setFilterDepartment(e.target.value)}
                style={styles.filterSelect}
              >
                <option value="ALL">All Departments</option>
                {departments.map((d) => (
                  <option key={d.department_id} value={d.department_id}>
                    {d.name}
                  </option>
                ))}
              </select>
            </div>
          )}

          {hasActiveFilters && (
            <button type="button" onClick={resetFilters} style={styles.clearFilterBtn}>
              Reset Filters
            </button>
          )}
        </div>

        {actionError && (
          <div style={styles.actionErrorBox}>
            {actionError}
          </div>
        )}

        {/* Existing LOEs Grid */}
        <div style={styles.listSection}>
          {loading ? (
            <div style={{ ...styles.emptyCard, background: '#ffffff', padding: '10px' }}>
              <BlobLoader message="Loading Letters of Engagement..." />
            </div>
          ) : finalLoes.length === 0 ? (
            <div style={styles.emptyCard}>No LOEs found matching your criteria.</div>
          ) : (
            <div style={styles.grid}>
              {finalLoes.map((loe) => {
                const badgeStyle = getStatusBadgeStyle(loe.status);
                const loeCurrency = loe.currency || 'LKR';
                const loeSymbol = CURRENCY_SYMBOLS[loeCurrency] || (loeCurrency + ' ');

                const relevantItems = isAdmin 
                  ? (loe.loe_items || [])
                  : (loe.loe_items || []).filter(item => item.service?.department_id === userDeptId);

                const totalFee = (loe.loe_items || []).reduce((acc, curr) => acc + Number(curr.amount || 0), 0);

                return (
                  <div 
                    key={loe.loe_id} 
                    onClick={() => navigate(`/loes/${loe.loe_id}`)}
                    style={styles.card}
                  >
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                      <h3 style={{ margin: 0, fontSize: '16px', color: '#0f172a' }}>
                        {loe.loe_code || `LOE #${loe.loe_id}`}
                      </h3>
                      <span style={{ ...styles.badge, ...badgeStyle }}>{loe.status}</span>
                    </div>

                    <p style={{ marginTop: '8px', marginBottom: '2px', fontSize: '13.5px', color: '#1e293b' }}>
                      <strong>Company:</strong> {getCompanyName(loe.company_id)}
                    </p>

                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: '12.5px', margin: '6px 0' }}>
                      <span style={{ color: '#0284c7', fontWeight: 'bold' }}>
                        Billing: {loe.billing_frequency || 'One-Time'}
                      </span>
                      <span style={{ background: '#f0f9ff', color: '#0369a1', border: '1px solid #bae6fd', padding: '2px 8px', borderRadius: '4px', fontWeight: 'bold', fontSize: '11px' }}>
                        {loeCurrency}
                      </span>
                    </div>

                    <p style={{ margin: '4px 0 10px', fontSize: '13.5px', color: '#0f172a', fontWeight: 'bold' }}>
                      Total Engagement: <span style={{ color: '#0284c7' }}>{loeSymbol} {totalFee.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</span>
                    </p>

                    <div style={styles.cardItemsList}>
                      <span style={{ fontSize: '11.5px', fontWeight: 'bold', color: '#64748b' }}>
                        Services &amp; Pricing ({relevantItems.length}):
                      </span>
                      <div style={{ display: 'flex', flexDirection: 'column', gap: '6px', marginTop: '6px' }}>
                        {relevantItems.slice(0, 3).map((item) => (
                          <div key={item.loe_item_id} style={styles.miniItemRow}>
                            <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', maxWidth: '140px', color: '#334155' }}>
                              {item.service?.name}
                            </span>
                            <span style={{ fontWeight: 'bold', color: '#0f172a', fontSize: '11.5px' }}>
                              {loeSymbol} {Number(item.amount || 0).toFixed(2)}
                            </span>
                            <span style={{
                              fontSize: '11px',
                              fontWeight: 'bold',
                              color: item.status === 'Approved' ? '#059669' : item.status === 'Rejected' ? '#e11d48' : '#d97706'
                            }}>
                              {item.status || 'Pending'}
                            </span>
                          </div>
                        ))}
                        {relevantItems.length > 3 && (
                          <span style={{ fontSize: '11.5px', color: '#0284c7', fontWeight: 'bold' }}>
                            + {(relevantItems.length - 3)} more (click to view all)
                          </span>
                        )}
                      </div>
                    </div>

                    <div style={styles.cardActions}>
                      {canEdit && (
                        <button 
                          onClick={(e) => {
                            e.stopPropagation();
                            handleEdit(loe);
                          }} 
                          style={styles.editButton}
                        >
                          {loe.status === 'Rejected' ? 'Edit & Resubmit' : 'Edit'}
                        </button>
                      )}

                      <button 
                        onMouseEnter={() => prewarmLoePdf(loe.loe_id)}
                        onClick={(e) => handleDownloadPdf(e, loe.loe_id)} 
                        disabled={downloadingId === loe.loe_id}
                        style={styles.downloadButton}
                      >
                        {downloadingId === loe.loe_id ? 'PDF...' : 'PDF'}
                      </button>

                      {canDelete && (
                        <button
                          onClick={(e) => handleDeleteLoe(e, loe.loe_id)}
                          style={styles.deleteButton}
                        >
                          Delete
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>

      </div>

      {/* LOE Builder / Editor Modal Dialog */}
      {isModalOpen && canEdit && (
        <div style={styles.modalOverlay} onClick={closeModal}>
          <div style={styles.builderModalContent} onClick={(e) => e.stopPropagation()}>
            <div style={styles.modalHeader}>
              <div>
                <h2 style={styles.modalTitle}>
                  {editingId ? `Edit LOE #${editingId}` : 'Create New Letter of Engagement'}
                </h2>
                <p style={styles.modalSubtitle}>
                  Configure client entity, engagement type, billing cycle, deliverables, and service scopes.
                </p>
              </div>
              <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                <button
                  type="button"
                  onClick={() => setShowDraftPreview(true)}
                  style={styles.headerDraftBtn}
                  title="Preview the complete Letter of Engagement draft"
                >
                  👁 View Draft
                </button>
                <button onClick={closeModal} style={styles.closeBtn} title="Close dialog">
                  ✕
                </button>
              </div>
            </div>

            {editingId && editingPreviousStatus === 'Rejected' && (
              <div style={styles.resubmitNotice}>
                This LOE contains rejected services. Only the rejected services will reset to <strong>Pending</strong> upon resubmission. Previously approved services will stay <strong>Approved</strong>.
              </div>
            )}

            {formError && <div style={styles.errorBox}>{formError}</div>}

            <form onSubmit={handleSubmit} style={styles.form}>
              <div style={{ display: 'flex', gap: '12px', flexWrap: 'wrap' }}>
                <div style={{ ...styles.fieldGroup, flex: 1, minWidth: '220px' }}>
                  <label style={styles.label}>Select Client Company *</label>
                  <select 
                    name="company_id" 
                    value={formData.company_id} 
                    onChange={handleChange} 
                    required 
                    style={styles.input}
                  >
                    <option value="" disabled>Select Company</option>
                    {companies.map((comp) => (
                      <option key={comp.company_id} value={comp.company_id}>
                        {comp.name || comp.company_name || `Company #${comp.company_id}`}
                      </option>
                    ))}
                  </select>
                </div>

                <div style={{ ...styles.fieldGroup, flex: 1, minWidth: '220px' }}>
                  <label style={styles.label}>Supervising Partner / Person in Charge</label>
                  <select
                    name="partner_id"
                    value={formData.partner_id}
                    onChange={handleChange}
                    style={styles.input}
                  >
                    <option value="">-- Select Partner / Person in Charge --</option>
                    {employees
                      .filter((emp) => emp.is_active !== false)
                      .map((emp) => (
                        <option key={emp.emp_id} value={emp.emp_id}>
                          {emp.name} ({emp.role}{emp.department?.name ? ` · ${emp.department.name}` : ''})
                        </option>
                      ))}
                  </select>
                </div>
              </div>

              <div style={{ display: 'flex', gap: '12px', flexWrap: 'wrap' }}>
                <div style={{ flex: 1, minWidth: '140px', display: 'flex', flexDirection: 'column', gap: '5px' }}>
                  <label style={styles.label}>Engagement Type *</label>
                  <select
                    name="type"
                    value={formData.type}
                    onChange={handleChange}
                    required
                    style={styles.input}
                    title="Engagement Type"
                  >
                    <option value="Adhoc">Adhoc</option>
                    <option value="Retainer">Retainer</option>
                  </select>
                </div>

                <div style={{ flex: 1.2, minWidth: '180px', display: 'flex', flexDirection: 'column', gap: '5px' }}>
                  <label style={styles.label}>Billing Frequency *</label>
                  <select
                    name="billing_frequency"
                    value={formData.billing_frequency}
                    onChange={handleChange}
                    required
                    style={styles.input}
                    title="Billing Frequency"
                  >
                    {formData.type === 'Adhoc' ? (
                      <option value="One-Time">One-Time Billing (Standard)</option>
                    ) : (
                      <>
                        <option value="Monthly">Monthly Recurring Retainer</option>
                        <option value="Quarterly">Quarterly Recurring</option>
                        <option value="Annually">Annually Recurring</option>
                      </>
                    )}
                  </select>
                </div>

                <div style={{ flex: 1, minWidth: '130px', display: 'flex', flexDirection: 'column', gap: '5px' }}>
                  <label style={styles.label}>Currency *</label>
                  <select
                    name="currency"
                    value={formData.currency}
                    onChange={handleChange}
                    required
                    style={{ ...styles.input, fontWeight: 'bold' }}
                    title="Payment Currency for Client"
                  >
                    <option value="LKR">LKR (Rs.)</option>
                    <option value="USD">USD ($)</option>
                    <option value="EUR">EUR (€)</option>
                    <option value="GBP">GBP (£)</option>
                    <option value="AED">AED</option>
                    <option value="SAR">SAR</option>
                    <option value="INR">INR (₹)</option>
                    <option value="AUD">AUD (A$)</option>
                    <option value="CAD">CAD (C$)</option>
                    <option value="SGD">SGD (S$)</option>
                  </select>
                </div>

                <div style={{ flex: 1, minWidth: '150px', display: 'flex', flexDirection: 'column', gap: '5px' }}>
                  <label style={styles.label}>Engagement Start Date *</label>
                  <input 
                    type="date" 
                    name="start_date" 
                    value={formData.start_date} 
                    onChange={handleChange} 
                    required 
                    style={styles.input} 
                  />
                </div>
              </div>

              {/* Multi-service Builder */}
              <div style={styles.itemsWrapper}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '12px' }}>
                  <h3 style={{ fontSize: '15px', margin: 0, color: '#0f172a', fontWeight: '700' }}>
                    Services, Pricing &amp; Scope Requirements
                  </h3>
                  <span style={{ fontSize: '12.5px', fontWeight: 'bold', color: '#0284c7' }}>
                    Billing in: {formData.currency} ({activeSymbol})
                  </span>
                </div>
                
                {formData.loe_services.map((srvBlock, srvIdx) => {
                  const departmentServices = services.filter(
                    srv => srv.department_id === Number(srvBlock.department_id)
                  );
                  const selectedService = services.find(
                    srv => srv.service_id === Number(srvBlock.service_id)
                  );
                  const templateScopes = selectedService ? parseScopes(selectedService.scope) : [];

                  const isApproved = srvBlock.status === 'Approved';
                  const isRejected = srvBlock.status === 'Rejected';

                  return (
                    <div 
                      key={srvIdx} 
                      style={{
                        ...styles.serviceCard,
                        border: isRejected ? '1.5px solid #e11d48' : isApproved ? '1.5px solid #059669' : '1px solid #e2e8f0'
                      }}
                    >
                      {isApproved && (
                        <div style={styles.approvedBanner}>
                          Approved by department manager (Will remain approved)
                        </div>
                      )}
                      {isRejected && (
                        <div style={styles.rejectedItemNotice}>
                          <strong>Rejected by Manager:</strong> {srvBlock.rejection_reason || 'Revision required'}
                          <div style={{ fontSize: '11px', marginTop: '2px' }}>
                            Adjust scopes below. On resubmit, only this service will be sent for re-approval.
                          </div>
                        </div>
                      )}

                      <div style={styles.topSelectRow} className="responsive-service-row">
                        <select 
                          value={srvBlock.department_id || ''} 
                          onChange={(e) => handleDepartmentChange(srvIdx, e.target.value)}
                          style={{ ...styles.dropdownInput, flex: '0 1 190px', minWidth: '135px' }} 
                          required
                        >
                          <option value="" disabled>Select Department</option>
                          {departments.map(dept => (
                            <option key={dept.department_id} value={dept.department_id}>
                              {dept.name}
                            </option>
                          ))}
                        </select>

                        {srvBlock.is_custom ? (
                          <div style={{ display: 'flex', flex: '1 1 0', minWidth: 0, gap: '6px', alignItems: 'center' }}>
                            <input
                              type="text"
                              placeholder="Type Custom Service Name (e.g. Specialized Advisory)"
                              value={srvBlock.custom_service_name || ''}
                              onChange={(e) => handleCustomNameChange(srvIdx, e.target.value)}
                              required
                              style={{ ...styles.dropdownInput, flex: 1, minWidth: 0, borderColor: '#0284c7', background: '#f0f9ff' }}
                            />
                            <button
                              type="button"
                              onClick={() => handleSwitchToStandard(srvIdx)}
                              style={styles.switchModeBtn}
                              title="Switch back to predefined standard services"
                            >
                              Standard ↻
                            </button>
                          </div>
                        ) : (
                          <div style={{ display: 'flex', flex: '1 1 0', minWidth: 0, gap: '6px', alignItems: 'center' }}>
                            <select 
                              value={srvBlock.service_id || ''} 
                              onChange={(e) => handleServiceChange(srvIdx, e.target.value)}
                              style={{ ...styles.dropdownInput, flex: 1, minWidth: 0 }} 
                              disabled={!srvBlock.department_id}
                              required
                            >
                              <option value="" disabled>
                                {!srvBlock.department_id 
                                  ? 'Select Dept First' 
                                  : departmentServices.length === 0 
                                    ? 'No standard services found' 
                                    : 'Select Service'}
                              </option>
                              {departmentServices.map(srv => (
                                <option key={srv.service_id} value={srv.service_id}>
                                  {srv.name} (Base: {activeSymbol}{Number(srv.price || 0).toFixed(2)})
                                </option>
                              ))}
                              <option value="__CUSTOM__" style={{ fontWeight: 'bold', color: '#0284c7' }}>
                                + Create Custom Service (Client Specific)
                              </option>
                            </select>
                            {srvBlock.department_id && (
                              <button
                                type="button"
                                onClick={() => handleSwitchToCustom(srvIdx)}
                                style={styles.customPillBtn}
                                title="Type a custom service name for this client"
                              >
                                + Custom
                              </button>
                            )}
                          </div>
                        )}

                        <div style={styles.priceInputWrapper}>
                          <span style={styles.currencyPrefix}>{activeSymbol}</span>
                          <input
                            type="number"
                            step="0.01"
                            min="0"
                            placeholder="Price"
                            value={srvBlock.amount !== undefined ? srvBlock.amount : ''}
                            onChange={(e) => handleAmountChange(srvIdx, e.target.value)}
                            required
                            style={styles.servicePriceInput}
                            title={`Price in ${formData.currency}`}
                          />
                        </div>

                        {formData.loe_services.length > 1 && (
                          <div style={{ display: 'flex', flexDirection: 'column', gap: '2px' }}>
                            <button
                              type="button"
                              onClick={() => moveService(srvIdx, -1)}
                              disabled={srvIdx === 0}
                              style={{
                                ...styles.serviceMoveBtn,
                                opacity: srvIdx === 0 ? 0.25 : 1,
                                cursor: srvIdx === 0 ? 'default' : 'pointer'
                              }}
                              title="Move service card up"
                            >
                              ▲
                            </button>
                            <button
                              type="button"
                              onClick={() => moveService(srvIdx, 1)}
                              disabled={srvIdx === formData.loe_services.length - 1}
                              style={{
                                ...styles.serviceMoveBtn,
                                opacity: srvIdx === formData.loe_services.length - 1 ? 0.25 : 1,
                                cursor: srvIdx === formData.loe_services.length - 1 ? 'default' : 'pointer'
                              }}
                              title="Move service card down"
                            >
                              ▼
                            </button>
                          </div>
                        )}
                        <button 
                          type="button" 
                          onClick={() => removeServiceCard(srvIdx)} 
                          style={styles.removeServiceBtn}
                          title="Remove Service"
                        >
                          ✕
                        </button>
                      </div>

                      {(selectedService || srvBlock.is_custom) && (
                        <div style={styles.scopeSelectionSection}>
                          {/* SELECTED SCOPES LIST (Rendered Above the Scope Toolbar) */}
                          <div style={{ ...styles.scopeListContainer, marginBottom: srvBlock.scopes.length > 0 ? '12px' : '8px' }}>
                            {srvBlock.scopes.length === 0 ? (
                              <p style={styles.emptyNotice}>
                                {srvBlock.is_custom
                                  ? 'No custom scopes added yet. Click "+ Add Custom Scope" below to type client deliverables.'
                                  : 'No scopes added yet. Select a scope from the dropdown below or click "+ Custom Scope".'}
                              </p>
                            ) : (
                              srvBlock.scopes.map((scopeText, scIdx) => {
                                const isDragging = draggedScope && draggedScope.srvIdx === srvIdx && draggedScope.scIdx === scIdx;
                                const isDragOver = dragOverScope && dragOverScope.srvIdx === srvIdx && dragOverScope.scIdx === scIdx;
                                const isEditingScope =
                                  activeScopeEditor?.srvIdx === srvIdx && activeScopeEditor?.scIdx === scIdx;
                                const hasVisibleScopeText =
                                  String(scopeText || '').replace(/<[^>]*>/g, '').trim().length > 0;

                                return (
                                  <div
                                    key={scIdx}
                                    ref={isEditingScope ? activeScopeRowRef : null}
                                    onDragOver={(e) => handleScopeDragOver(srvIdx, scIdx, e)}
                                    onDrop={(e) => handleScopeDrop(srvIdx, scIdx, e)}
                                    style={{
                                      ...styles.scopeItemRow,
                                      alignItems: isEditingScope ? 'flex-start' : 'center',
                                      border: isDragOver ? '2px dashed #0284c7' : isEditingScope ? '1.5px solid #0284c7' : '1px solid #e2e8f0',
                                      backgroundColor: isDragging ? '#f1f5f9' : isDragOver ? '#f0f9ff' : '#f8fafc',
                                      opacity: isDragging ? 0.45 : 1,
                                      transition: 'border 0.15s ease, background-color 0.15s ease'
                                    }}
                                  >
                                    {/* Left Reorder & Drag Handle Column */}
                                    <div style={styles.scopeControlCol}>
                                      <div
                                        draggable
                                        onDragStart={(e) => handleScopeDragStart(srvIdx, scIdx, e)}
                                        onDragEnd={handleScopeDragEnd}
                                        style={styles.dragBadgeWrap}
                                        title="Click and drag to reorder this scope deliverable"
                                      >
                                        <span style={styles.gripDots} aria-hidden="true">⠿</span>
                                        <span style={styles.scopeIndexBadge}>{scIdx + 1}</span>
                                      </div>

                                      {srvBlock.scopes.length > 1 && (
                                        <div style={styles.arrowControls}>
                                          <button
                                            type="button"
                                            onClick={() => moveScope(srvIdx, scIdx, -1)}
                                            disabled={scIdx === 0}
                                            style={{
                                              ...styles.arrowBtn,
                                              opacity: scIdx === 0 ? 0.25 : 1,
                                              cursor: scIdx === 0 ? 'default' : 'pointer'
                                            }}
                                            title="Move scope deliverable up"
                                          >
                                            ▲
                                          </button>
                                          <button
                                            type="button"
                                            onClick={() => moveScope(srvIdx, scIdx, 1)}
                                            disabled={scIdx === srvBlock.scopes.length - 1}
                                            style={{
                                              ...styles.arrowBtn,
                                              opacity: scIdx === srvBlock.scopes.length - 1 ? 0.25 : 1,
                                              cursor: scIdx === srvBlock.scopes.length - 1 ? 'default' : 'pointer'
                                            }}
                                            title="Move scope deliverable down"
                                          >
                                            ▼
                                          </button>
                                        </div>
                                      )}
                                    </div>

                                    {/* Scope Content: Expanded Editor or Compact Preview */}
                                    <div style={{ flex: 1, minWidth: 0 }}>
                                      {isEditingScope ? (
                                        <ScopeRichEditor
                                          value={scopeText}
                                          onChange={(newVal) => handleScopeTextChange(srvIdx, scIdx, newVal)}
                                          placeholder={srvBlock.is_custom ? "Type client-specific scope deliverable..." : "Enter or customize scope details for this engagement..."}
                                          minHeight="80px"
                                        />
                                      ) : (
                                        <div style={styles.scopeCollapsedBox}>
                                          {hasVisibleScopeText ? (
                                            <div
                                              className="draft-rich-html"
                                              style={styles.scopeCollapsedText}
                                              dangerouslySetInnerHTML={{ __html: scopeText }}
                                            />
                                          ) : (
                                            <span style={styles.scopeCollapsedPlaceholder}>
                                              Empty scope — click Edit to add details
                                            </span>
                                          )}
                                        </div>
                                      )}
                                    </div>

                                    {/* Right Action Controls: Edit / Done + Delete */}
                                    <div style={styles.scopeRightActions}>
                                      {isEditingScope ? (
                                        <button
                                          type="button"
                                          onClick={() => setActiveScopeEditor(null)}
                                          style={styles.scopeDoneBtn}
                                          title="Finish editing"
                                        >
                                          Done
                                        </button>
                                      ) : (
                                        <button
                                          type="button"
                                          onClick={() => setActiveScopeEditor({ srvIdx, scIdx })}
                                          style={styles.scopeEditBtn}
                                          title="Click to edit scope"
                                        >
                                          Edit
                                        </button>
                                      )}
                                      <button
                                        type="button"
                                        onClick={() => removeScopeItem(srvIdx, scIdx)}
                                        style={styles.removeScopeBtn}
                                        title="Delete scope"
                                      >
                                        ✕
                                      </button>
                                    </div>
                                  </div>
                                );
                              })
                            )}
                          </div>

                          {/* SCOPE SELECTION TOOLBAR (Rendered Under the Selected Scopes) */}
                          {srvBlock.is_custom ? (
                            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                              <span style={{ fontSize: '13px', fontWeight: 'bold', color: '#0369a1' }}>
                                 Custom Scope Deliverables for Client:
                              </span>
                              <button
                                type="button"
                                onClick={() => addCustomScope(srvIdx)}
                                style={styles.addCustomBtn}
                              >
                                + Add Custom Scope
                              </button>
                            </div>
                          ) : (
                            <div style={styles.scopeToolbar}>
                              <select
                                value={srvBlock.selectedScopeChoice || ''}
                                onChange={(e) => {
                                  const val = e.target.value;
                                  setFormData(prev => {
                                    const updated = [...prev.loe_services];
                                    updated[srvIdx].selectedScopeChoice = val;
                                    return { ...prev, loe_services: updated };
                                  });
                                }}
                                style={styles.dropdownInput}
                              >
                                <option value="" disabled>Select Scope Template...</option>
                                {templateScopes.length > 0 && (
                                  <option value="__ALL_SCOPES__" style={{ fontWeight: 'bold', color: '#0284c7' }}>
                                    Select All Scopes ({templateScopes.length} Deliverables)
                                  </option>
                                )}
                                {templateScopes.map((sc, i) => (
                                  <option key={i} value={sc}>
                                    {String(sc).replace(/<[^>]*>/g, '').trim() || sc}
                                  </option>
                                ))}
                              </select>

                              <button
                                type="button"
                                onClick={() => addSelectedScope(srvIdx, templateScopes)}
                                disabled={!srvBlock.selectedScopeChoice}
                                style={styles.addScopeBtn}
                              >
                                {srvBlock.selectedScopeChoice === '__ALL_SCOPES__' ? '+ Add All Scopes' : '+ Add Selected Scope'}
                              </button>

                              {templateScopes.length > 1 && (
                                <button
                                  type="button"
                                  onClick={() => addAllScopes(srvIdx, templateScopes)}
                                  style={styles.addAllBtn}
                                  title="Add all template scopes at once"
                                >
                                  + Select All Scopes
                                </button>
                              )}

                              <button
                                type="button"
                                onClick={() => addCustomScope(srvIdx)}
                                style={styles.addCustomBtn}
                              >
                                + Custom Scope
                              </button>
                            </div>
                          )}
                        </div>
                      )}
                    </div>
                  );
                })}

                <button type="button" onClick={addServiceCard} style={styles.addCardBtn}>
                  + Add Service
                </button>

                {/* Authorized Signature Attachment (placed under Yours Sincerely in LOE) */}
                <div style={styles.signatureUploadCard}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '10px' }}>
                    <div>
                      <label style={{ ...styles.label, marginBottom: '2px', display: 'block' }}>
                        Signature Attachment (Optional)
                      </label>
                      <span style={{ fontSize: '12px', color: '#64748b' }}>
                        Placed above &ldquo;Frontier Advisory (Private) Limited&rdquo; under &ldquo;Yours Sincerely,&rdquo; in the LOE document &amp; PDF.
                      </span>
                    </div>

                    <label style={styles.signatureUploadBtn}>
                      <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
                        <path d="M21.44 11.05l-9.19 9.19a6 6 0 0 1-8.49-8.49l9.19-9.19a4 4 0 0 1 5.66 5.66l-9.2 9.19a2 2 0 0 1-2.83-2.83l8.49-8.48" />
                      </svg>
                      {formData.signature_image ? 'Change Attachment' : 'Attach Signature'}
                      <input
                        type="file"
                        accept="image/png,image/jpeg,image/webp,image/gif,image/svg+xml"
                        onChange={handleSignatureFileChange}
                        style={{ display: 'none' }}
                      />
                    </label>
                  </div>

                  {formData.signature_image && (
                    <div style={styles.signaturePreviewBox}>
                      <div style={{ display: 'flex', alignItems: 'center', gap: '14px', minWidth: 0 }}>
                        <div style={styles.signatureThumbWrap}>
                          <img
                            src={formData.signature_image}
                            alt="Attached Signature Preview"
                            style={{ maxHeight: '48px', maxWidth: '160px', width: 'auto', height: 'auto', objectFit: 'contain', display: 'block' }}
                          />
                        </div>
                        <div style={{ minWidth: 0 }}>
                          <div style={{ fontSize: '12.5px', fontWeight: '600', color: '#0f172a', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                            {formData.signature_name || 'Attached Signature Image'}
                          </div>
                          <div style={{ fontSize: '11.5px', color: '#059669', fontWeight: '500' }}>
                            Ready to embed in LOE signature block
                          </div>
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={handleRemoveSignature}
                        style={styles.signatureRemoveBtn}
                        title="Remove attached signature"
                      >
                        Remove
                      </button>
                    </div>
                  )}
                </div>
              </div>

              <div style={styles.buttonGroup}>
                <button
                  type="button"
                  onClick={() => setShowDraftPreview(true)}
                  style={styles.viewDraftButton}
                  title="View full draft Letter of Engagement before submitting"
                >
                  <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" style={{ marginRight: '6px' }}>
                    <path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z" />
                    <circle cx="12" cy="12" r="3" />
                  </svg>
                  View Draft
                </button>
                <button type="submit" disabled={submitting} style={styles.button}>
                  {submitting ? (
                    <BlobLoader inline size={14} light message={editingId ? 'Resubmitting...' : 'Submitting...'} />
                  ) : (
                    editingId ? 'Resubmit for Approval' : 'Submit for Approval'
                  )}
                </button>
                <button 
                  type="button" 
                  onClick={closeModal} 
                  style={styles.cancelButton}
                >
                  Cancel
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Embedded style for rendered rich HTML in draft preview */}
      <style>{`
        .draft-rich-html p { margin: 0 0 6px 0; }
        .draft-rich-html p:last-child { margin-bottom: 0; }
        .draft-rich-html h2 { font-size: 14.5px; font-weight: bold; margin: 8px 0 4px 0; color: #0f172a; }
        .draft-rich-html h3 { font-size: 13.5px; font-weight: bold; margin: 6px 0 3px 0; color: #1e293b; }
        .draft-rich-html ul, .draft-rich-html ol { margin: 4px 0 6px 20px; padding-left: 0; }
        .draft-rich-html li { margin-bottom: 3px; }
        .draft-rich-html pre { background: #f1f5f9; padding: 6px 8px; border-radius: 4px; font-size: 11px; white-space: pre-wrap; font-family: monospace; }
        .draft-rich-html a { color: #0284c7; text-decoration: underline; }
        @media print {
          .no-print { display: none !important; }
        }
      `}</style>

      {/* Comprehensive Full Draft Document Preview Modal with Watermark */}
      {showDraftPreview && canEdit && (
        <div style={styles.draftModalOverlay} className="draft-modal-overlay" onClick={() => setShowDraftPreview(false)}>
          <div style={styles.draftModalContainer} className="draft-modal-container" onClick={(e) => e.stopPropagation()}>
            {/* Modal Header Bar */}
            <div style={styles.draftModalHeader} className="no-print">
              <div style={{ display: 'flex', alignItems: 'center', gap: '12px' }}>
                <button
                  type="button"
                  onClick={() => setShowDraftPreview(false)}
                  style={styles.draftBackBtn}
                  title="Return to form editing"
                >
                  ← Back to Edit
                </button>
                <div>
                  <div style={{ fontSize: '15px', fontWeight: 'bold', color: '#0f172a' }}>
                    Draft Letter of Engagement Preview
                  </div>
                  <div style={{ fontSize: '11px', color: '#64748b' }}>
                    Read through full engagement terms, pricing, and formatted deliverables before submitting.
                  </div>
                </div>
              </div>

              <div style={{ display: 'flex', gap: '8px', alignItems: 'center' }}>
                <button
                  type="button"
                  onClick={() => printOfficialLoeDocument('official-loe-document-sheet')}
                  style={styles.draftPrintBtn}
                  title="Print or save as PDF"
                >
                  🖨 Print / Export
                </button>
                <button
                  type="button"
                  onClick={async () => {
                    setShowDraftPreview(false);
                    await handleSubmit();
                  }}
                  disabled={submitting}
                  style={styles.draftSubmitBtn}
                >
                  {submitting ? (
                    <BlobLoader inline size={13} light message={editingId ? 'Resubmitting...' : 'Submitting...'} />
                  ) : (
                    editingId ? 'Resubmit for Approval' : 'Submit for Approval'
                  )}
                </button>
                <button
                  type="button"
                  onClick={() => setShowDraftPreview(false)}
                  style={styles.closeBtn}
                  title="Close draft preview"
                >
                  ✕
                </button>
              </div>
            </div>

            {/* Scrollable Document Container */}
            <div style={styles.draftDocumentScrollWrap} className="draft-document-scroll-wrap">
              <OfficialLoeDocument
                loe={{
                  ...formData,
                  loe_id: editingId,
                  loe_code: editingId ? (loes.find(l => l.loe_id === editingId)?.loe_code || `#${String(editingId).padStart(7, '0')}`) : 'LOE - DRAFT'
                }}
                company={selectedCompany}
                services={services}
                departments={departments}
                isDraft={true}
              />
            </div>

            {/* Modal Bottom Action Footer */}
            <div style={styles.draftModalFooter} className="no-print">
              <button
                type="button"
                onClick={() => setShowDraftPreview(false)}
                style={styles.draftBackBtn}
              >
                ← Back to Edit
              </button>
              <div style={{ display: 'flex', gap: '10px' }}>
                <button
                  type="button"
                  onClick={async () => {
                    setShowDraftPreview(false);
                    await handleSubmit();
                  }}
                  disabled={submitting}
                  style={styles.button}
                >
                  {submitting ? (
                    <BlobLoader inline size={14} light message={editingId ? 'Resubmitting...' : 'Submitting...'} />
                  ) : (
                    editingId ? 'Resubmit for Approval' : 'Submit for Approval'
                  )}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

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
  contentWrapper: {
    maxWidth: '1280px',
    margin: '0 auto',
    padding: '35px 40px'
  },
  headerRow: {
    display: 'flex',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: '20px',
    flexWrap: 'wrap',
    gap: '16px'
  },
  pageTitle: {
    margin: 0,
    fontSize: '24px',
    fontWeight: '700',
    color: '#0f172a'
  },
  pageSubtitle: {
    margin: '4px 0 0 0',
    color: '#64748b',
    fontSize: '14px'
  },
  countBadge: {
    background: '#e0f2fe',
    color: '#0369a1',
    border: '1px solid #bae6fd',
    padding: '3px 10px',
    borderRadius: '14px',
    fontSize: '12px',
    fontWeight: 'bold'
  },
  primaryActionBtn: {
    padding: '10px 20px',
    background: '#0284c7',
    color: '#ffffff',
    border: 'none',
    borderRadius: '6px',
    cursor: 'pointer',
    fontWeight: 'bold',
    fontSize: '13.5px',
    display: 'inline-flex',
    alignItems: 'center',
    gap: '6px',
    boxShadow: '0 2px 4px rgba(2, 132, 199, 0.25)',
    transition: 'background 0.15s ease'
  },
  filterBar: {
    display: 'flex',
    flexWrap: 'wrap',
    gap: '10px',
    alignItems: 'flex-end',
    background: '#ffffff',
    padding: '16px',
    borderRadius: '8px',
    border: '1px solid #e2e8f0',
    marginBottom: '22px',
    boxShadow: '0 1px 3px rgba(15, 23, 42, 0.03)'
  },
  filterField: {
    display: 'flex',
    flexDirection: 'column',
    gap: '4px',
    flex: '1',
    minWidth: '130px'
  },
  filterLabel: {
    fontSize: '11.5px',
    fontWeight: 'bold',
    color: '#475569'
  },
  filterInput: {
    padding: '8px 10px',
    borderRadius: '5px',
    border: '1px solid #cbd5e1',
    fontSize: '12.5px',
    background: '#ffffff',
    color: '#0f172a'
  },
  filterSelect: {
    padding: '8px 10px',
    borderRadius: '5px',
    border: '1px solid #cbd5e1',
    fontSize: '12.5px',
    background: '#ffffff',
    color: '#0f172a'
  },
  clearFilterBtn: {
    padding: '8px 14px',
    background: '#fff1f2',
    color: '#e11d48',
    border: '1px solid #fecdd3',
    borderRadius: '5px',
    fontWeight: 'bold',
    fontSize: '12px',
    cursor: 'pointer',
    height: '35px'
  },
  actionErrorBox: {
    background: '#fff1f2',
    color: '#e11d48',
    padding: '12px 16px',
    borderRadius: '6px',
    marginBottom: '18px',
    border: '1px solid #fecdd3',
    fontSize: '13.5px'
  },
  listSection: {
    width: '100%'
  },
  emptyCard: {
    background: '#ffffff',
    padding: '40px',
    textAlign: 'center',
    borderRadius: '8px',
    color: '#64748b',
    border: '1px solid #e2e8f0',
    fontSize: '14px'
  },
  grid: {
    display: 'grid',
    gridTemplateColumns: 'repeat(auto-fill, minmax(min(100%, 290px), 1fr))',
    gap: '20px'
  },
  card: {
    background: '#fff',
    padding: '18px',
    borderRadius: '8px',
    boxShadow: '0 1px 3px rgba(15, 23, 42, 0.04)',
    cursor: 'pointer',
    transition: 'transform 0.15s ease, box-shadow 0.15s ease',
    border: '1px solid #e2e8f0'
  },
  badge: {
    padding: '3px 8px',
    borderRadius: '4px',
    fontSize: '11px',
    fontWeight: 'bold'
  },
  cardItemsList: {
    margin: '10px 0',
    padding: '10px',
    background: '#f8fafc',
    borderRadius: '6px',
    border: '1px solid #f1f5f9'
  },
  miniItemRow: {
    display: 'flex',
    justifyContent: 'space-between',
    alignItems: 'center',
    fontSize: '12px'
  },
  cardActions: {
    display: 'flex',
    gap: '6px',
    marginTop: '14px',
    paddingTop: '12px',
    borderTop: '1px solid #f1f5f9'
  },
  editButton: {
    flex: '1',
    padding: '7px 10px',
    background: '#f0f9ff',
    color: '#0284c7',
    border: '1px solid #bae6fd',
    borderRadius: '4px',
    cursor: 'pointer',
    fontWeight: 'bold',
    fontSize: '12px'
  },
  downloadButton: {
    flex: '1',
    padding: '7px 10px',
    background: '#0891b2',
    color: '#fff',
    border: 'none',
    borderRadius: '4px',
    cursor: 'pointer',
    fontWeight: 'bold',
    fontSize: '12px'
  },
  deleteButton: {
    flex: '0.8',
    padding: '7px 10px',
    background: '#fff1f2',
    color: '#e11d48',
    border: '1px solid #fecdd3',
    borderRadius: '4px',
    cursor: 'pointer',
    fontWeight: 'bold',
    fontSize: '12px'
  },

  // Builder Modal Dialog Styles
  modalOverlay: {
    position: 'fixed',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    background: 'rgba(15, 23, 42, 0.55)',
    backdropFilter: 'blur(2px)',
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    zIndex: 10000,
    padding: '20px'
  },
  builderModalContent: {
    background: '#ffffff',
    borderRadius: '10px',
    width: '100%',
    maxWidth: '880px',
    maxHeight: '90vh',
    overflowY: 'auto',
    padding: '28px',
    boxShadow: '0 20px 40px -10px rgba(15, 23, 42, 0.25)',
    border: '1px solid #e2e8f0'
  },
  modalHeader: {
    display: 'flex',
    justifyContent: 'space-between',
    alignItems: 'flex-start',
    borderBottom: '1px solid #e2e8f0',
    paddingBottom: '16px',
    marginBottom: '18px'
  },
  modalTitle: {
    margin: 0,
    fontSize: '20px',
    fontWeight: '700',
    color: '#0f172a'
  },
  modalSubtitle: {
    margin: '4px 0 0',
    fontSize: '13px',
    color: '#64748b'
  },
  closeBtn: {
    background: '#f1f5f9',
    border: 'none',
    width: '32px',
    height: '32px',
    borderRadius: '50%',
    fontSize: '15px',
    cursor: 'pointer',
    color: '#475569',
    fontWeight: 'bold',
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center'
  },
  form: {
    display: 'flex',
    flexDirection: 'column',
    gap: '16px'
  },
  fieldGroup: {
    display: 'flex',
    flexDirection: 'column',
    gap: '5px'
  },
  label: {
    fontSize: '12.5px',
    fontWeight: 'bold',
    color: '#334155'
  },
  input: {
    padding: '10px 12px',
    borderRadius: '5px',
    border: '1px solid #cbd5e1',
    fontSize: '13.5px',
    background: '#ffffff',
    color: '#0f172a'
  },
  itemsWrapper: {
    padding: '18px',
    background: '#f8fafc',
    border: '1px solid #e2e8f0',
    borderRadius: '8px'
  },
  serviceCard: {
    background: '#fff',
    borderRadius: '6px',
    padding: '14px',
    marginBottom: '14px',
    boxShadow: '0 1px 3px rgba(15, 23, 42, 0.04)'
  },
  topSelectRow: {
    display: 'flex',
    gap: '8px',
    alignItems: 'center',
    flexWrap: 'nowrap',
    width: '100%'
  },
  dropdownInput: {
    flex: '1',
    minWidth: 0,
    height: '38px',
    padding: '0 10px',
    borderRadius: '6px',
    border: '1px solid #cbd5e1',
    fontSize: '13px',
    color: '#0f172a',
    background: '#ffffff',
    boxSizing: 'border-box'
  },
  priceInputWrapper: {
    display: 'flex',
    alignItems: 'center',
    background: '#ffffff',
    border: '1px solid #cbd5e1',
    borderRadius: '6px',
    padding: '0 8px',
    flex: '0 0 135px',
    width: '135px',
    height: '38px',
    boxSizing: 'border-box'
  },
  currencyPrefix: {
    fontSize: '12.5px',
    color: '#475569',
    fontWeight: '700',
    marginRight: '4px',
    flexShrink: 0,
    whiteSpace: 'nowrap'
  },
  servicePriceInput: {
    border: 'none',
    outline: 'none',
    padding: '0 2px',
    width: '100%',
    minWidth: 0,
    height: '100%',
    fontSize: '13px',
    fontWeight: '700',
    color: '#0f172a',
    background: 'transparent'
  },
  customPillBtn: {
    height: '38px',
    padding: '0 12px',
    background: '#f0f9ff',
    color: '#0284c7',
    border: '1px solid #bae6fd',
    borderRadius: '6px',
    fontWeight: '700',
    fontSize: '12px',
    cursor: 'pointer',
    whiteSpace: 'nowrap',
    flexShrink: 0,
    display: 'inline-flex',
    alignItems: 'center',
    justifyContent: 'center',
    boxSizing: 'border-box'
  },
  switchModeBtn: {
    height: '38px',
    padding: '0 12px',
    background: '#f8fafc',
    color: '#64748b',
    border: '1px solid #cbd5e1',
    borderRadius: '6px',
    fontWeight: '700',
    fontSize: '11.5px',
    cursor: 'pointer',
    whiteSpace: 'nowrap',
    flexShrink: 0,
    display: 'inline-flex',
    alignItems: 'center',
    justifyContent: 'center',
    boxSizing: 'border-box'
  },
  removeServiceBtn: {
    height: '38px',
    width: '38px',
    padding: 0,
    background: '#fff1f2',
    color: '#e11d48',
    border: '1px solid #fecdd3',
    borderRadius: '6px',
    cursor: 'pointer',
    fontWeight: 'bold',
    flexShrink: 0,
    display: 'inline-flex',
    alignItems: 'center',
    justifyContent: 'center',
    boxSizing: 'border-box'
  },
  scopeSelectionSection: {
    marginTop: '12px',
    borderTop: '1px dashed #e2e8f0',
    paddingTop: '12px'
  },
  scopeToolbar: {
    display: 'flex',
    gap: '8px',
    alignItems: 'center',
    marginTop: '4px',
    flexWrap: 'wrap'
  },
  addAllBtn: {
    padding: '8px 12px',
    background: '#f0f9ff',
    color: '#0284c7',
    border: '1px solid #bae6fd',
    borderRadius: '4px',
    cursor: 'pointer',
    fontSize: '12px',
    fontWeight: 'bold',
    whiteSpace: 'nowrap',
    transition: 'all 0.15s ease'
  },
  addScopeBtn: {
    padding: '8px 12px',
    background: '#0284c7',
    color: '#fff',
    border: 'none',
    borderRadius: '4px',
    cursor: 'pointer',
    fontSize: '12px',
    fontWeight: 'bold'
  },
  addCustomBtn: {
    padding: '8px 12px',
    background: '#f1f5f9',
    color: '#334155',
    border: '1px solid #cbd5e1',
    borderRadius: '4px',
    cursor: 'pointer',
    fontSize: '12px',
    fontWeight: 'bold'
  },
  scopeListContainer: {
    display: 'flex',
    flexDirection: 'column',
    gap: '8px'
  },
  scopeItemRow: {
    display: 'flex',
    gap: '8px',
    alignItems: 'flex-start',
    background: '#f8fafc',
    padding: '8px',
    borderRadius: '4px',
    border: '1px solid #e2e8f0'
  },
  scopeControlCol: {
    display: 'flex',
    flexDirection: 'column',
    alignItems: 'center',
    gap: '4px',
    flexShrink: 0,
    marginTop: '2px'
  },
  dragBadgeWrap: {
    display: 'flex',
    alignItems: 'center',
    gap: '3px',
    background: '#e2e8f0',
    borderRadius: '4px',
    padding: '3px 6px',
    cursor: 'grab',
    userSelect: 'none',
    transition: 'background 0.15s ease'
  },
  gripDots: {
    color: '#64748b',
    fontSize: '13px',
    lineHeight: 1,
    cursor: 'grab'
  },
  scopeIndexBadge: {
    color: '#0f172a',
    fontWeight: 'bold',
    fontSize: '11px'
  },
  arrowControls: {
    display: 'flex',
    gap: '2px'
  },
  arrowBtn: {
    background: '#ffffff',
    border: '1px solid #cbd5e1',
    borderRadius: '3px',
    width: '18px',
    height: '16px',
    fontSize: '7px',
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    color: '#475569',
    cursor: 'pointer',
    padding: 0,
    lineHeight: 1
  },
  serviceMoveBtn: {
    background: '#ffffff',
    border: '1px solid #cbd5e1',
    borderRadius: '3px',
    width: '24px',
    height: '16px',
    fontSize: '8px',
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    color: '#475569',
    cursor: 'pointer',
    padding: 0
  },
  scopeTextarea: {
    flex: '1',
    padding: '8px',
    borderRadius: '4px',
    border: '1px solid #cbd5e1',
    fontFamily: 'inherit',
    fontSize: '13px',
    resize: 'vertical',
    color: '#0f172a'
  },
  removeScopeBtn: {
    padding: '6px 10px',
    background: '#fff1f2',
    color: '#e11d48',
    border: '1px solid #fecdd3',
    borderRadius: '4px',
    cursor: 'pointer',
    fontWeight: 'bold',
    marginTop: '4px'
  },
  emptyNotice: {
    margin: 0,
    fontSize: '12.5px',
    color: '#64748b',
    fontStyle: 'italic',
    padding: '6px'
  },
  addCardBtn: {
    width: '100%',
    padding: '11px',
    background: '#f8fafc',
    color: '#0284c7',
    border: '1px dashed #bae6fd',
    borderRadius: '6px',
    cursor: 'pointer',
    fontWeight: 'bold',
    fontSize: '13px'
  },
  buttonGroup: {
    display: 'flex',
    gap: '10px',
    marginTop: '10px',
    paddingTop: '14px',
    borderTop: '1px solid #f1f5f9'
  },
  button: {
    flex: '1',
    padding: '11px',
    background: '#0284c7',
    color: '#fff',
    border: 'none',
    borderRadius: '6px',
    cursor: 'pointer',
    fontWeight: 'bold',
    fontSize: '13.5px'
  },
  cancelButton: {
    flex: '1',
    padding: '11px',
    background: '#f1f5f9',
    color: '#475569',
    border: '1px solid #cbd5e1',
    borderRadius: '6px',
    cursor: 'pointer',
    fontWeight: 'bold',
    fontSize: '13.5px'
  },
  viewDraftButton: {
    padding: '11px 20px',
    background: '#ffffff',
    color: '#0284c7',
    border: '1.5px solid #0284c7',
    borderRadius: '6px',
    cursor: 'pointer',
    fontWeight: 'bold',
    fontSize: '13.5px',
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    gap: '4px',
    transition: 'all 0.15s ease'
  },
  headerDraftBtn: {
    padding: '6px 12px',
    background: '#f0f9ff',
    color: '#0284c7',
    border: '1px solid #bae6fd',
    borderRadius: '5px',
    cursor: 'pointer',
    fontWeight: '600',
    fontSize: '12px',
    display: 'inline-flex',
    alignItems: 'center',
    gap: '4px',
    transition: 'all 0.15s ease'
  },
  draftModalOverlay: {
    position: 'fixed',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    background: 'rgba(15, 23, 42, 0.72)',
    backdropFilter: 'blur(3px)',
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    zIndex: 11000,
    padding: '20px'
  },
  draftModalContainer: {
    background: '#f8fafc',
    borderRadius: '12px',
    width: '100%',
    maxWidth: '960px',
    maxHeight: '94vh',
    display: 'flex',
    flexDirection: 'column',
    boxShadow: '0 25px 50px -12px rgba(15, 23, 42, 0.35)',
    border: '1px solid #cbd5e1',
    overflow: 'hidden'
  },
  draftModalHeader: {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'space-between',
    padding: '14px 22px',
    background: '#ffffff',
    borderBottom: '1px solid #e2e8f0',
    flexShrink: 0
  },
  draftBackBtn: {
    display: 'inline-flex',
    alignItems: 'center',
    gap: '6px',
    padding: '8px 14px',
    background: '#f1f5f9',
    color: '#334155',
    border: '1px solid #cbd5e1',
    borderRadius: '6px',
    fontWeight: '600',
    fontSize: '12px',
    cursor: 'pointer',
    transition: 'all 0.15s ease'
  },
  draftPrintBtn: {
    display: 'inline-flex',
    alignItems: 'center',
    gap: '5px',
    padding: '8px 14px',
    background: '#ffffff',
    color: '#475569',
    border: '1px solid #cbd5e1',
    borderRadius: '6px',
    fontWeight: '600',
    fontSize: '12px',
    cursor: 'pointer'
  },
  draftSubmitBtn: {
    display: 'inline-flex',
    alignItems: 'center',
    gap: '6px',
    padding: '8px 18px',
    background: '#0284c7',
    color: '#ffffff',
    border: 'none',
    borderRadius: '6px',
    fontWeight: 'bold',
    fontSize: '12px',
    cursor: 'pointer',
    boxShadow: '0 1px 2px rgba(2, 132, 199, 0.25)'
  },
  draftDocumentScrollWrap: {
    flex: 1,
    overflowY: 'auto',
    padding: '24px 20px',
    background: '#f1f5f9'
  },
  draftDocumentSheet: {
    background: '#ffffff',
    border: '1px solid #cbd5e1',
    boxShadow: '0 4px 20px rgba(15, 23, 42, 0.08)',
    borderRadius: '8px',
    padding: '40px 48px',
    maxWidth: '860px',
    margin: '0 auto',
    position: 'relative',
    overflow: 'hidden',
    fontFamily: "'Times New Roman', Times, serif"
  },
  draftWatermark: {
    position: 'absolute',
    top: '45%',
    left: '50%',
    transform: 'translate(-50%, -50%) rotate(-45deg)',
    fontSize: '84px',
    fontFamily: "'Times New Roman', Times, serif",
    fontWeight: '900',
    letterSpacing: '14px',
    color: 'rgba(225, 29, 72, 0.12)',
    textTransform: 'uppercase',
    pointerEvents: 'none',
    userSelect: 'none',
    zIndex: 10,
    whiteSpace: 'nowrap'
  },
  richScopeContent: {
    fontSize: '13px',
    color: '#334155',
    lineHeight: '1.6',
    margin: '4px 0'
  },
  draftNoticeBanner: {
    textAlign: 'center',
    background: '#fff1f2',
    border: '1px solid #fecdd3',
    color: '#be123c',
    padding: '7px 12px',
    borderRadius: '4px',
    fontWeight: 'bold',
    fontSize: '12px',
    marginBottom: '20px',
    letterSpacing: '0.5px'
  },
  draftLetterhead: {
    textAlign: 'center',
    marginBottom: '24px',
    borderBottom: '2px solid #0f172a',
    paddingBottom: '14px'
  },
  draftCompanyHeader: {
    fontSize: '20px',
    fontWeight: 'bold',
    color: '#0f172a',
    letterSpacing: '1px',
    textTransform: 'uppercase'
  },
  draftCompanySub: {
    fontSize: '11px',
    color: '#64748b',
    marginTop: '4px'
  },
  draftRefRow: {
    display: 'flex',
    justifyContent: 'space-between',
    marginBottom: '20px',
    fontSize: '13px',
    color: '#334155'
  },
  draftRecipientBox: {
    marginBottom: '20px',
    fontSize: '13px',
    color: '#334155',
    lineHeight: '1.5'
  },
  draftSectionText: {
    marginBottom: '16px',
    fontSize: '13px',
    color: '#334155',
    lineHeight: '1.6'
  },
  draftSubjectTitle: {
    fontWeight: 'bold',
    fontSize: '14px',
    color: '#0f172a',
    textDecoration: 'underline',
    marginBottom: '10px'
  },
  draftSectionHeading: {
    fontWeight: 'bold',
    fontSize: '13.5px',
    color: '#0f172a',
    marginBottom: '12px',
    borderBottom: '1px solid #e2e8f0',
    paddingBottom: '6px'
  },
  draftEmptyNotice: {
    padding: '24px',
    textAlign: 'center',
    color: '#64748b',
    background: '#f8fafc',
    borderRadius: '6px',
    border: '1px dashed #cbd5e1',
    fontSize: '13px',
    fontStyle: 'italic'
  },
  draftTable: {
    width: '100%',
    borderCollapse: 'collapse',
    fontSize: '12.5px',
    marginBottom: '16px'
  },
  draftTableHeaderRow: {
    background: '#f8fafc',
    borderBottom: '2px solid #cbd5e1'
  },
  draftTh: {
    padding: '8px 10px',
    textAlign: 'left',
    color: '#334155',
    fontWeight: 'bold'
  },
  draftTableRow: {
    borderBottom: '1px solid #f1f5f9'
  },
  draftTd: {
    padding: '10px 10px',
    verticalAlign: 'top',
    lineHeight: '1.5'
  },
  draftScopeDeliverable: {
    padding: '4px 0'
  },
  draftScopeNum: {
    fontSize: '11.5px',
    fontWeight: 'bold',
    color: '#0284c7',
    marginBottom: '2px'
  },
  draftRichHtml: {
    fontSize: '12.5px',
    color: '#334155',
    lineHeight: '1.6'
  },
  draftTotalRow: {
    borderTop: '2px solid #0f172a',
    background: '#f8fafc'
  },
  draftSignaturesGrid: {
    display: 'grid',
    gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 220px), 1fr))',
    gap: '40px',
    marginTop: '36px',
    paddingTop: '20px',
    borderTop: '1px solid #cbd5e1'
  },
  draftModalFooter: {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'space-between',
    padding: '14px 24px',
    background: '#ffffff',
    borderTop: '1px solid #e2e8f0',
    flexShrink: 0
  },
  resubmitNotice: {
    padding: '12px 14px',
    background: '#fffbeb',
    border: '1px solid #fde68a',
    color: '#d97706',
    borderRadius: '6px',
    fontSize: '13px',
    marginBottom: '14px'
  },
  approvedBanner: {
    padding: '6px 10px',
    background: '#ecfdf5',
    color: '#059669',
    borderRadius: '4px',
    fontSize: '12px',
    marginBottom: '10px',
    border: '1px solid #a7f3d0',
    fontWeight: 'bold'
  },
  rejectedItemNotice: {
    padding: '8px 12px',
    background: '#fff1f2',
    color: '#e11d48',
    borderRadius: '4px',
    fontSize: '12px',
    marginBottom: '10px',
    border: '1px solid #fecdd3'
  },
  errorBox: {
    padding: '10px 14px',
    background: '#fff1f2',
    color: '#e11d48',
    borderRadius: '6px',
    fontSize: '13px',
    border: '1px solid #fecdd3',
    marginBottom: '14px'
  },
  signatureUploadCard: {
    marginTop: '14px',
    padding: '14px 16px',
    background: '#f8fafc',
    border: '1px dashed #cbd5e1',
    borderRadius: '8px'
  },
  signatureUploadBtn: {
    display: 'inline-flex',
    alignItems: 'center',
    gap: '6px',
    padding: '8px 14px',
    background: '#ffffff',
    color: '#0284c7',
    border: '1px solid #bae6fd',
    borderRadius: '6px',
    fontSize: '12.5px',
    fontWeight: '600',
    cursor: 'pointer',
    whiteSpace: 'nowrap'
  },
  signaturePreviewBox: {
    marginTop: '12px',
    padding: '10px 12px',
    background: '#ffffff',
    border: '1px solid #e2e8f0',
    borderRadius: '6px',
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: '12px',
    flexWrap: 'wrap'
  },
  signatureThumbWrap: {
    padding: '6px 10px',
    background: '#f8fafc',
    border: '1px solid #e2e8f0',
    borderRadius: '4px',
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center'
  },
  signatureRemoveBtn: {
    padding: '6px 12px',
    background: '#fff1f2',
    color: '#e11d48',
    border: '1px solid #fecdd3',
    borderRadius: '6px',
    fontSize: '12px',
    fontWeight: '600',
    cursor: 'pointer'
  },
  scopeCollapsedBox: {
    background: '#ffffff',
    border: '1px solid #e2e8f0',
    borderRadius: '6px',
    padding: '8px 12px',
    minHeight: '36px',
    display: 'flex',
    alignItems: 'center'
  },
  scopeCollapsedText: {
    fontSize: '13px',
    color: '#0f172a',
    lineHeight: '1.45',
    wordBreak: 'break-word',
    width: '100%'
  },
  scopeCollapsedPlaceholder: {
    fontSize: '12.5px',
    color: '#94a3b8',
    fontStyle: 'italic'
  },
  scopeRightActions: {
    display: 'flex',
    alignItems: 'center',
    gap: '6px',
    flexShrink: 0
  },
  scopeEditBtn: {
    padding: '6px 10px',
    background: '#f0f9ff',
    color: '#0284c7',
    border: '1px solid #bae6fd',
    borderRadius: '6px',
    fontSize: '11.5px',
    fontWeight: '600',
    cursor: 'pointer',
    whiteSpace: 'nowrap'
  },
  scopeDoneBtn: {
    padding: '6px 10px',
    background: '#0284c7',
    color: '#ffffff',
    border: '1px solid #0284c7',
    borderRadius: '6px',
    fontSize: '11.5px',
    fontWeight: '600',
    cursor: 'pointer',
    whiteSpace: 'nowrap'
  }
};
