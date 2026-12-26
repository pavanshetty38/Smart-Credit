import User from '../models/User.js';
import Transaction from '../models/Transaction.js';
import Repayment from '../models/Repayment.js';
import Settlement from '../models/Settlement.js';
import { ref, notifyUser, syncCustomerCreditLock } from '../utils.js';

let lastRunKey = '';
let lastReminderRunKey = '';
let lastLockCheckKey = '';

/**
 * Get current hour in the configured timezone (default Asia/Kolkata for IST 8:00 AM)
 */
function getCurrentTzHour(date) {
  const tz = process.env.TIMEZONE || 'Asia/Kolkata';
  try {
    const formatter = new Intl.DateTimeFormat('en-US', {
      timeZone: tz,
      hour: 'numeric',
      hour12: false,
    });
    return Number(formatter.format(date));
  } catch (e) {
    return date.getHours();
  }
}

function getDateKey(date) {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
}

/**
 * Settle outstanding transactions for a specific customer
 */
export async function runAutoSettlementForCustomer(customerId, force = false) {
  const customer = await User.findById(customerId);
  if (!customer || customer.role !== 'customer') {
    throw new Error('Customer not found');
  }

  // Find all approved unpaid transactions
  const txs = await Transaction.find({
    customer: customer._id,
    status: 'approved',
  }).sort('createdAt');

  let totalOutstanding = 0;
  for (const tx of txs) {
    const rem = Math.max(0, (Number(tx.amount) || 0) - (Number(tx.paidAmount) || 0));
    totalOutstanding += rem;
  }

  if (totalOutstanding <= 0) {
    return {
      settled: false,
      message: 'No outstanding dues to settle',
      settledAmount: 0,
      transactionsCount: 0,
    };
  }

  const now = new Date();
  const method = customer.autoSettlementMethod || 'SIMULATED_AUTO_DEBIT';

  // 1. Create Repayment record
  const repayment = await Repayment.create({
    reference: ref('AUTO'),
    customer: customer._id,
    amount: totalOutstanding,
    method: method,
  });

  // 2. Create Settlement record
  const settlement = await Settlement.create({
    reference: ref('SET'),
    customer: customer._id,
    amount: totalOutstanding,
    method: method,
    type: 'auto',
    status: 'completed',
    createdAt: now,
  });

  // 3. Mark transactions as paid & settled
  for (const tx of txs) {
    tx.paidAmount = tx.amount;
    tx.status = 'paid';
    tx.settlementStatus = 'settled';
    tx.settledAt = now;
    await tx.save();
  }

  // 4. Send notification to Customer
  try {
    await notifyUser(
      customer,
      'Auto Settlement completed',
      `Your outstanding credit of ₹${totalOutstanding.toLocaleString('en-IN')} was automatically settled via ${method.replace('SIMULATED_', '')} at 08:00 AM.`,
      'settlement',
      {
        amount: totalOutstanding,
        method: method,
        settlementId: settlement._id,
        repaymentId: repayment._id,
      }
    );
  } catch (err) {
    console.error('Customer auto settlement notification error:', err);
  }

  // 5. Send notification to Merchants
  try {
    const merchantIds = [...new Set(txs.map((tx) => String(tx.merchant)))];
    await Promise.all(
      merchantIds.map(async (merchantId) => {
        const merchantAmount = txs
          .filter((tx) => String(tx.merchant) === merchantId)
          .reduce((sum, tx) => sum + Number(tx.amount || 0), 0);

        return notifyUser(
          merchantId,
          'Credit Sales Settled',
          `Auto settlement completed for ₹${merchantAmount.toLocaleString('en-IN')} of credit sales from ${customer.name}.`,
          'settlement',
          {
            amount: merchantAmount,
            customerId: customer._id,
          }
        );
      })
    );
  } catch (err) {
    console.error('Merchant auto settlement notification error:', err);
  }

  console.log(`[AutoSettlement] Settled ₹${totalOutstanding.toFixed(2)} for customer: ${customer.email}`);

  await syncCustomerCreditLock(customer._id);

  return {
    settled: true,
    settledAmount: totalOutstanding,
    transactionsCount: txs.length,
    settlement,
    repayment,
  };
}

/**
 * Send due-date reminders (3 days before, due today, and overdue) for approved unpaid transactions
 */
export async function runDueDateReminders(force = false) {
  const now = new Date();
  const todayStart = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const todayKey = getDateKey(todayStart);

  const txs = await Transaction.find({ status: 'approved' })
    .populate('customer', 'name email role')
    .populate('merchant', 'name email');

  let sent = 0;
  let overdue = 0;
  let dueSoon = 0;

  for (const tx of txs) {
    const remaining = Math.max(0, (Number(tx.amount) || 0) - (Number(tx.paidAmount) || 0));
    if (remaining <= 0 || !tx.dueDate || !tx.customer) continue;

    const due = new Date(tx.dueDate);
    const dueStart = new Date(due.getFullYear(), due.getMonth(), due.getDate());
    const daysUntilDue = Math.round((dueStart.getTime() - todayStart.getTime()) / 86400000);

    let bucket = '';
    let title = '';
    let message = '';

    const dueFormatted = due.toLocaleDateString('en-IN');
    const merchantLabel = tx.merchant?.name || 'a merchant';

    if (daysUntilDue < 0) {
      const overdueDays = Math.abs(daysUntilDue);
      bucket = 'overdue';
      overdue += 1;
      title = `Overdue payment reminder (${tx.reference})`;
      message = `Your credit purchase of ₹${remaining.toLocaleString('en-IN')} at ${merchantLabel} is overdue by ${overdueDays} day${overdueDays === 1 ? '' : 's'} (due ${dueFormatted}). Please repay promptly to protect your credit score.`;
    } else if (daysUntilDue === 0) {
      bucket = 'due';
      dueSoon += 1;
      title = `Payment due today (${tx.reference})`;
      message = `Your credit purchase of ₹${remaining.toLocaleString('en-IN')} at ${merchantLabel} is due today (${dueFormatted}).`;
    } else if (daysUntilDue <= 3) {
      bucket = '3d';
      dueSoon += 1;
      title = `Upcoming due date (${tx.reference})`;
      message = `Reminder: ₹${remaining.toLocaleString('en-IN')} for your purchase at ${merchantLabel} is due in ${daysUntilDue} day${daysUntilDue === 1 ? '' : 's'} (${dueFormatted}).`;
    } else {
      continue;
    }

    const reminderKey = `${bucket}:${todayKey}`;
    if (!force && tx.lastReminderKey === reminderKey) {
      continue;
    }

    await notifyUser(tx.customer, title, message, 'reminder', {
      transactionId: tx._id,
      reference: tx.reference,
      bucket,
      dueDate: tx.dueDate,
      remainingAmount: remaining,
    });

    tx.lastReminderKey = reminderKey;
    await tx.save();
    sent += 1;
  }

  console.log(`[DueReminders] Completed. Sent ${sent} reminder(s) (${dueSoon} due soon, ${overdue} overdue).`);
  return { sent, dueSoon, overdue };
}

/**
 * Main auto settlement runner executed by the scheduler
 */
export async function runAutoSettlement(force = false) {
  const now = new Date();
  const runKey = getDateKey(now);
  const targetHour = Number(process.env.AUTO_SETTLEMENT_HOUR || 8);
  const tzHour = getCurrentTzHour(now);
  const localHour = now.getHours();

  // Match target hour either in configured timezone (IST) or server local time
  const isTargetHour = tzHour === targetHour || localHour === targetHour;

  if (!force && (!isTargetHour || lastRunKey === runKey)) {
    return { processed: 0, reason: !isTargetHour ? 'Not target hour' : 'Already ran today' };
  }

  lastRunKey = runKey;
  console.log(`[AutoSettlement] Starting daily auto settlement job at ${targetHour}:00 AM (Date: ${runKey})...`);

  const customers = await User.find({
    role: 'customer',
    autoSettlementEnabled: true,
    kycStatus: 'approved',
  });

  let processed = 0;
  let totalAmountSettled = 0;

  for (const customer of customers) {
    try {
      const result = await runAutoSettlementForCustomer(customer._id, force);
      if (result.settled) {
        processed += 1;
        totalAmountSettled += result.settledAmount;
      }
    } catch (e) {
      console.error(`[AutoSettlement] Error settling customer ${customer.email}:`, e);
    }
  }

  console.log(`[AutoSettlement] Completed. ${processed} customer(s) settled for total ₹${totalAmountSettled.toFixed(2)}`);
  return { processed, totalAmountSettled };
}

/**
 * Check all customers and disable/re-enable accounts based on the 5-day unpaid rule
 */
export async function syncAllCustomerCreditLocks() {
  const customers = await User.find({ role: 'customer' }).select('_id');
  let disabledCount = 0;
  for (const c of customers) {
    try {
      const lock = await syncCustomerCreditLock(c._id);
      if (lock.creditDisabled) disabledCount += 1;
    } catch (e) {
      console.error(`[CreditLock] Error syncing customer ${c._id}:`, e.message);
    }
  }
  return { checked: customers.length, disabledCount };
}

/**
 * Starts the interval timer scheduler running every 60s
 */
export function startAutoSettlementScheduler() {
  const tick = async () => {
    try {
      await runAutoSettlement(false);

      const now = new Date();
      const todayKey = getDateKey(now);
      const targetHour = Number(process.env.AUTO_SETTLEMENT_HOUR || 8);
      const tzHour = getCurrentTzHour(now);
      const localHour = now.getHours();

      if ((tzHour === targetHour || localHour === targetHour) && lastReminderRunKey !== todayKey) {
        lastReminderRunKey = todayKey;
        await runDueDateReminders(false);
      }

      if (lastLockCheckKey !== todayKey) {
        lastLockCheckKey = todayKey;
        const lockStats = await syncAllCustomerCreditLocks();
        console.log(`[CreditLock] Synced ${lockStats.checked} customer(s); ${lockStats.disabledCount} currently disabled.`);
      }
    } catch (e) {
      console.error('[AutoSettlement] Scheduler tick error:', e);
    }
  };

  // Run initial tick on boot
  tick();

  // Tick every 60 seconds
  setInterval(tick, 60 * 1000);
  console.log(`[AutoSettlement] Daily scheduler active. Auto-settles & sends reminders at ${process.env.AUTO_SETTLEMENT_HOUR || 8}:00 AM.`);
}
