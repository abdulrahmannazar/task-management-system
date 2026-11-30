const prisma = require('../config/db');
const asyncHandler = require('../middlewares/asyncHandler');
const { generateJobCode, enrichLoeWithCode } = require('../utils/taskCodeHelper');

const JOB_INCLUDE = {
  loe: {
    include: {
      company: true,
      creator: { select: { emp_id: true, name: true, email: true, role: true } },
      approver: { select: { emp_id: true, name: true, email: true, role: true } },
      partner: { select: { emp_id: true, name: true, email: true, role: true } },
      loe_items: {
        include: {
          service: {
            include: { department: true }
          }
        }
      }
    }
  },
  manager: { select: { emp_id: true, name: true, email: true, role: true, department_id: true } },
  partner: { select: { emp_id: true, name: true, email: true, role: true, department_id: true } },
  tasks: {
    include: {
      service: { include: { department: true } },
      assignees: { select: { emp_id: true, name: true, email: true, department_id: true } }
    },
    orderBy: { task_id: 'asc' }
  },
  invoices: {
    include: {
      payments: { orderBy: { payment_id: 'desc' } }
    },
    orderBy: { invoice_id: 'desc' }
  }
};

const clearRelatedCaches = () => {
  try {
    const loeCtrl = require('./loeController');
    if (loeCtrl.clearLoeCache) loeCtrl.clearLoeCache();
  } catch (_) {}
  try {
    const invCtrl = require('./invoiceController');
    if (invCtrl.clearInvoiceCache) invCtrl.clearInvoiceCache();
  } catch (_) {}
  try {
    const taskCtrl = require('./taskController');
    if (taskCtrl.clearTaskCache) taskCtrl.clearTaskCache();
  } catch (_) {}
};

const enrichJob = (job) => {
  if (!job) return job;
  const enrichedLoe = job.loe ? enrichLoeWithCode(job.loe) : job.loe;
  const jobCode = job.job_code
    ? String(job.job_code).toUpperCase()
    : generateJobCode(job.loe?.company?.name, job.loe?.start_date, job.job_id);

  const enrichedTasks = Array.isArray(job.tasks)
    ? job.tasks.map((t) => ({
        ...t,
        task_code: t.task_code ? String(t.task_code).toUpperCase() : t.task_code
      }))
    : job.tasks;

  return {
    ...job,
    job_code: jobCode,
    loe: enrichedLoe,
    tasks: enrichedTasks
  };
};

exports.create = asyncHandler(async (req, res) => {
  clearRelatedCaches();
  const {
    loe_id,
    status,
    deadline,
    manager_id,
    partner_id,
    invoicing_status,
    not_invoiced_reason
  } = req.body;

  const parsedLoeId = Number(loe_id);
  const loe = await prisma.loe.findUnique({
    where: { loe_id: parsedLoeId },
    include: { company: true }
  });

  const job = await prisma.job.create({
    data: {
      loe_id: parsedLoeId,
      status: status || 'In-Progress',
      deadline: deadline ? new Date(deadline) : null,
      manager_id: manager_id ? Number(manager_id) : (loe?.created_by || 1),
      partner_id: partner_id !== undefined ? (partner_id ? Number(partner_id) : null) : (loe?.partner_id || null),
      invoicing_status: invoicing_status || 'Not Invoiced',
      not_invoiced_reason: not_invoiced_reason ? String(not_invoiced_reason).trim() : null
    },
    include: JOB_INCLUDE
  });

  const computedCode = generateJobCode(loe?.company?.name, loe?.start_date, job.job_id);
  const finalJob = await prisma.job.update({
    where: { job_id: job.job_id },
    data: { job_code: computedCode },
    include: JOB_INCLUDE
  });

  res.status(201).json(enrichJob(finalJob));
});

exports.getAll = asyncHandler(async (req, res) => {
  const role = req.query.role;
  const deptId = parseInt(req.query.department_id);
  const empId = parseInt(req.query.emp_id);

  const query = {
    include: JOB_INCLUDE,
    orderBy: { job_id: 'desc' }
  };

  if (role && role !== 'ADMIN') {
    const orConditions = [];
    if (!isNaN(deptId)) {
      orConditions.push({
        loe: {
          loe_items: {
            some: { service: { department_id: deptId } }
          }
        }
      });
    }
    if (!isNaN(empId)) {
      orConditions.push({ manager_id: empId });
      orConditions.push({ partner_id: empId });
      orConditions.push({ loe: { created_by: empId } });
      orConditions.push({ loe: { partner_id: empId } });
    }
    if (orConditions.length > 0) {
      query.where = { OR: orConditions };
    }
  }

  const jobs = await prisma.job.findMany(query);
  res.status(200).json(jobs.map(enrichJob));
});

exports.getById = asyncHandler(async (req, res) => {
  const jobId = parseInt(req.params.id);
  if (isNaN(jobId)) return res.status(400).json({ error: 'Invalid Job ID' });

  const job = await prisma.job.findUnique({
    where: { job_id: jobId },
    include: JOB_INCLUDE
  });
  if (!job) return res.status(404).json({ error: 'Job not found' });

  res.status(200).json(enrichJob(job));
});

exports.update = asyncHandler(async (req, res) => {
  clearRelatedCaches();
  const jobId = parseInt(req.params.id);
  if (isNaN(jobId)) return res.status(400).json({ error: 'Invalid Job ID' });

  const {
    status,
    deadline,
    manager_id,
    partner_id,
    job_code,
    invoicing_status,
    not_invoiced_reason
  } = req.body;

  const data = {};
  if (status !== undefined) data.status = status;
  if (deadline !== undefined) data.deadline = deadline ? new Date(deadline) : null;
  if (manager_id !== undefined && manager_id !== '') data.manager_id = parseInt(manager_id);
  if (partner_id !== undefined) data.partner_id = partner_id ? parseInt(partner_id) : null;
  if (job_code !== undefined && String(job_code).trim()) {
    data.job_code = String(job_code).trim().toUpperCase();
  }
  if (invoicing_status !== undefined) {
    const allowed = ['Not Invoiced', 'Partially Invoiced', 'Invoiced'];
    if (!allowed.includes(invoicing_status)) {
      return res.status(400).json({ error: `Invalid invoicing_status. Must be one of: ${allowed.join(', ')}` });
    }
    data.invoicing_status = invoicing_status;
    if (invoicing_status === 'Not Invoiced') {
      const reasonStr = not_invoiced_reason !== undefined ? String(not_invoiced_reason || '').trim() : undefined;
      if (reasonStr !== undefined && !reasonStr) {
        return res.status(400).json({ error: 'A reason is required when marking a job as Not Invoiced.' });
      }
      if (reasonStr !== undefined) data.not_invoiced_reason = reasonStr;
    } else if (not_invoiced_reason !== undefined) {
      data.not_invoiced_reason = not_invoiced_reason ? String(not_invoiced_reason).trim() : null;
    }
  } else if (not_invoiced_reason !== undefined) {
    data.not_invoiced_reason = not_invoiced_reason ? String(not_invoiced_reason).trim() : null;
  }

  const job = await prisma.job.update({
    where: { job_id: jobId },
    data,
    include: JOB_INCLUDE
  });

  // Sync partner_id to parent LOE if updated on Job
  if (partner_id !== undefined && job.loe_id) {
    await prisma.loe.update({
      where: { loe_id: job.loe_id },
      data: { partner_id: data.partner_id }
    });
  }

  res.status(200).json(enrichJob(job));
});

// PUT /api/jobs/:id/invoicing-status
exports.updateInvoicingStatus = asyncHandler(async (req, res) => {
  clearRelatedCaches();
  const jobId = parseInt(req.params.id);
  if (isNaN(jobId)) return res.status(400).json({ error: 'Invalid Job ID' });

  const { invoicing_status, not_invoiced_reason } = req.body || {};
  const allowed = ['Not Invoiced', 'Partially Invoiced', 'Invoiced'];
  if (!allowed.includes(invoicing_status)) {
    return res.status(400).json({ error: `invoicing_status must be one of: ${allowed.join(', ')}` });
  }

  const trimmedReason = String(not_invoiced_reason || '').trim();
  if (invoicing_status === 'Not Invoiced' && !trimmedReason) {
    return res.status(400).json({ error: 'Please provide an explanation (not_invoiced_reason) when status is Not Invoiced.' });
  }

  const job = await prisma.job.update({
    where: { job_id: jobId },
    data: {
      invoicing_status,
      not_invoiced_reason: invoicing_status === 'Not Invoiced' ? trimmedReason : (trimmedReason || null)
    },
    include: JOB_INCLUDE
  });

  res.status(200).json({
    message: `Job ${job.job_code || job.job_id} invoicing status updated to ${invoicing_status}.`,
    job: enrichJob(job)
  });
});

exports.remove = asyncHandler(async (req, res) => {
  clearRelatedCaches();
  await prisma.job.delete({
    where: { job_id: parseInt(req.params.id) }
  });
  res.status(204).send();
});
