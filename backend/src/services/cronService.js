const cron = require('node-cron');
const prisma = require('../config/db');
const { generateTaskCode, computeJobInvoicingStatus } = require('../utils/taskCodeHelper');

async function getManagersAndAdmins() {
  return prisma.employee.findMany({
    where: { role: { in: ['ADMIN', 'MANAGER'] }, is_active: true },
    select: { emp_id: true, name: true, email: true }
  });
}

function getCycleLabel(date, frequency) {
  const d = new Date(date);
  const year = d.getFullYear();
  const month = String(d.getMonth() + 1).padStart(2, '0');
  if (frequency === 'Monthly') return `${year}-${month}`;
  if (frequency === 'Quarterly') {
    const q = Math.floor(d.getMonth() / 3) + 1;
    return `${year}-Q${q}`;
  }
  return `${year}`;
}

function addRecurrencePeriod(baseDate, frequency) {
  const next = new Date(baseDate);
  if (frequency === 'Monthly') next.setMonth(next.getMonth() + 1);
  else if (frequency === 'Quarterly') next.setMonth(next.getMonth() + 3);
  else if (frequency === 'Annually') next.setFullYear(next.getFullYear() + 1);
  return next;
}

async function runAutomationSweep() {
  console.log('[Cron] Running automation sweep...');
  try {
    const today = new Date();
    const currentDay = new Date();
    currentDay.setHours(0, 0, 0, 0);

    const twentyFourHoursAgo = new Date(today.getTime() - 24 * 60 * 60 * 1000);
    const twoDaysAgo = new Date(currentDay.getTime() - 2 * 24 * 60 * 60 * 1000);
    const leaders = await getManagersAndAdmins();

    // 1. RECURRING INVOICES & RECURRING TASKS (Monthly, Quarterly, Annually)
    const recurringLoes = await prisma.loe.findMany({
      where: {
        status: 'Approved',
        billing_frequency: { in: ['Monthly', 'Quarterly', 'Annually'] },
        job: { isNot: null }
      },
      include: {
        job: {
          include: {
            invoices: { orderBy: { issued_date: 'desc' }, take: 5 },
            tasks: {
              include: { assignees: { select: { emp_id: true } } },
              orderBy: { task_id: 'desc' }
            }
          }
        },
        company: true,
        creator: true,
        loe_items: { include: { service: true } }
      }
    });

    for (const loe of recurringLoes) {
      if (loe.end_date && new Date(loe.end_date) < currentDay) continue;
      if (!loe.job || loe.job.status === 'Discontinued') continue;

      const cycleLabel = getCycleLabel(currentDay, loe.billing_frequency);
      const latestInvoice = loe.job.invoices[0];
      const baseDate = latestInvoice ? new Date(latestInvoice.issued_date) : new Date(loe.start_date);
      const nextIssueDate = addRecurrencePeriod(baseDate, loe.billing_frequency);

      if (nextIssueDate <= currentDay) {
        const alreadyInvoicedForCycle = loe.job.invoices.some(
          (inv) =>
            (inv.notes && inv.notes.includes(`[Cycle: ${cycleLabel}]`)) ||
            getCycleLabel(inv.issued_date, loe.billing_frequency) === cycleLabel
        );

        const recipientIds = new Set(leaders.map((l) => l.emp_id));
        if (loe.job.manager_id) recipientIds.add(loe.job.manager_id);
        if (loe.job.partner_id) recipientIds.add(loe.job.partner_id);

        if (!alreadyInvoicedForCycle) {
          const totalAmount = loe.loe_items.reduce((sum, item) => sum + Number(item.amount || 0), 0);
          const dueDate = new Date(currentDay);
          dueDate.setDate(dueDate.getDate() + 30);
          const currency = loe.currency || 'LKR';

          const newInvoice = await prisma.invoice.create({
            data: {
              job_id: loe.job.job_id,
              total_amount: totalAmount,
              status: 'Not Paid',
              issued_date: currentDay,
              due_date: dueDate,
              is_sent_to_client: false,
              sent_at: null,
              notes: `[Cycle: ${cycleLabel}] Recurring ${loe.billing_frequency} Invoice`
            }
          });

          const allJobInvoices = await prisma.invoice.findMany({ where: { job_id: loe.job.job_id } });
          const invStatus = computeJobInvoicingStatus(loe.loe_items, allJobInvoices);
          await prisma.job.update({
            where: { job_id: loe.job.job_id },
            data: { invoicing_status: invStatus }
          });

          // Dashboard-first in-app alert (no inbox flooding)
          for (const empId of recipientIds) {
            await prisma.notification.create({
              data: {
                emp_id: empId,
                title: 'Recurring Invoice Generated',
                message: `Recurring ${loe.billing_frequency} Invoice INV-${String(newInvoice.invoice_id).padStart(5, '0')} (${cycleLabel}) generated for ${loe.company.name} (${currency} ${Number(totalAmount).toFixed(2)}). Pending dispatch to client.`
              }
            });
          }
        }

        // Generate recurring Task instances for each LOE deliverable without duplicating the cycle
        let currentTaskCount = loe.job.tasks.length;
        const nextTaskDeadline = addRecurrencePeriod(currentDay, loe.billing_frequency);
        let createdTasksCount = 0;

        for (const item of loe.loe_items) {
          const cycleTag = `[Cycle: ${cycleLabel}]`;
          const alreadyHasCycleTask = loe.job.tasks.some(
            (t) =>
              t.service_id === item.service_id &&
              ((t.comments && t.comments.includes(cycleTag)) ||
                (t.scope && t.scope.includes(cycleTag)))
          );

          if (alreadyHasCycleTask) continue;

          // Inherit assignees from the most recent prior task for this service on the same job
          const previousTask = loe.job.tasks.find((t) => t.service_id === item.service_id);
          const priorAssigneeIds = (previousTask?.assignees || []).map((a) => ({ emp_id: a.emp_id }));

          currentTaskCount += 1;
          const taskCode = generateTaskCode(
            loe.company?.name,
            item.custom_scope || item.service?.name,
            currentTaskCount
          ).toUpperCase();

          await prisma.task.create({
            data: {
              task_code: taskCode,
              job_id: loe.job.job_id,
              service_id: item.service_id,
              scope: item.custom_scope || item.service?.name || 'Recurring Deliverable',
              status: 'Pending',
              deadline: nextTaskDeadline,
              service_deadline: nextTaskDeadline,
              is_recurring: true,
              recurrence_interval: loe.billing_frequency,
              comments: `${cycleTag} Auto-generated ${loe.billing_frequency} recurring task`,
              ...(priorAssigneeIds.length > 0 ? { assignees: { connect: priorAssigneeIds } } : {})
            }
          });
          createdTasksCount += 1;
        }

        if (createdTasksCount > 0) {
          for (const empId of recipientIds) {
            await prisma.notification.create({
              data: {
                emp_id: empId,
                title: 'Recurring Tasks Generated',
                message: `${createdTasksCount} recurring ${loe.billing_frequency} task(s) (${cycleLabel}) generated for ${loe.company.name} (${loe.job.job_code || `Job #${loe.job.job_id}`}).`
              }
            });
          }
        }
      }
    }

    // 2. UNPAID INVOICE IN-APP ALERTS (Dashboard-First, No Email Spam)
    const unpaidInvoices = await prisma.invoice.findMany({
      where: {
        status: { not: 'Paid' },
        due_date: { lt: currentDay },
        OR: [
          { last_reminded_at: null },
          { last_reminded_at: { lte: twentyFourHoursAgo } }
        ]
      },
      include: { job: { include: { loe: { include: { company: true } } } } }
    });

    for (const inv of unpaidInvoices) {
      const company = inv.job?.loe?.company;
      if (!company) continue;
      const currency = inv.job?.loe?.currency || 'LKR';

      for (const leader of leaders) {
        await prisma.notification.create({
          data: {
            emp_id: leader.emp_id,
            title: 'Overdue Invoice Alert',
            message: `Invoice INV-${String(inv.invoice_id).padStart(5, '0')} for ${company.name} (${currency} ${Number(inv.total_amount).toFixed(2)}) is overdue.`
          }
        });
      }

      await prisma.invoice.update({
        where: { invoice_id: inv.invoice_id },
        data: { last_reminded_at: today }
      });
    }

    // 3. LOE PENDING APPROVAL IN-APP ALERTS (> 2 Days, Dashboard-First)
    const pendingLoes = await prisma.loe.findMany({
      where: {
        status: 'Approval Pending',
        start_date: { lte: twoDaysAgo }
      },
      include: { company: true }
    });

    for (const loe of pendingLoes) {
      const alreadyReminded = await prisma.notification.findFirst({
        where: {
          title: 'LOE Pending Approval Reminder',
          message: { contains: `LOE-${String(loe.loe_id).padStart(5, '0')}` },
          created_at: { gte: twentyFourHoursAgo }
        }
      });

      if (alreadyReminded) continue;

      for (const leader of leaders) {
        await prisma.notification.create({
          data: {
            emp_id: leader.emp_id,
            title: 'LOE Pending Approval Reminder',
            message: `LOE-${String(loe.loe_id).padStart(5, '0')} for ${loe.company.name} has been pending approval for more than 2 days.`
          }
        });
      }
    }

    // 4. TASK DEADLINE IN-APP ALERTS (Dashboard-First)
    const upcomingTasks = await prisma.task.findMany({
      where: {
        status: { notIn: ['Completed', 'Discontinued'] },
        deadline: { not: null, lte: new Date(currentDay.getTime() + 2 * 24 * 60 * 60 * 1000) },
        OR: [
          { last_reminded_at: null },
          { last_reminded_at: { lte: twentyFourHoursAgo } }
        ]
      },
      include: { assignees: true }
    });

    for (const task of upcomingTasks) {
      for (const emp of task.assignees) {
        await prisma.notification.create({
          data: {
            emp_id: emp.emp_id,
            title: 'Task Deadline Approaching',
            message: `Reminder: Task ${String(task.task_code || '').toUpperCase()} is due on ${task.deadline ? new Date(task.deadline).toLocaleDateString() : 'N/A'}.`
          }
        });
      }

      await prisma.task.update({
        where: { task_id: task.task_id },
        data: { last_reminded_at: today }
      });
    }

    console.log('[Cron] Sweep completed successfully.');
  } catch (err) {
    console.error('[Cron Error] Failed during automation sweep:', err);
  }
}

cron.schedule('*/5 * * * *', runAutomationSweep);

module.exports = { runAutomationSweep };
