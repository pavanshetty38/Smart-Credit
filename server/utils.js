export const ref = (prefix) => `${prefix}-${Math.random().toString(36).slice(2, 10).toUpperCase()}`;

import Notification from './models/Notification.js';
import User from './models/User.js';
import Transaction from './models/Transaction.js';
import AuditLog from './models/AuditLog.js';
import { sendNotificationEmail } from './mailer.js';

const EMAIL_NOTIFICATION_ROLES = new Set(['customer', 'merchant']);

export function getCreditLockDays() {
  const raw = Number(process.env.CREDIT_LOCK_DAYS);
  return Number.isFinite(raw) && raw > 0 ? raw : 5;
}

export function getHighValueOtpThreshold() {
  const raw = Number(process.env.HIGH_VALUE_OTP_THRESHOLD);
  return Number.isFinite(raw) && raw > 0 ? raw : 5000;
}

export async function syncCustomerCreditLock(customerId, { notify = true } = {}) {
  const user = await User.findById(customerId);
  if (!user || user.role !== 'customer') {
    return {
      creditDisabled: false,
      creditDisabledReason: '',
      creditDisabledAt: null,
      totalOutstanding: 0,
      overdueLockCount: 0,
      lockDays: getCreditLockDays()
    };
  }

  const lockDays = getCreditLockDays();
  const cutoffMs = Date.now() - lockDays * 86400000;

  const approvedTxs = await Transaction.find({
    customer: user._id,
    status: 'approved'
  }).select('reference amount paidAmount createdAt');

  let totalOutstanding = 0;
  const overdueLockTxs = [];

  for (const tx of approvedTxs) {
    const remaining = Math.max(0, (Number(tx.amount) || 0) - (Number(tx.paidAmount) || 0));
    if (remaining <= 0) continue;
    totalOutstanding += remaining;

    const createdMs = tx.createdAt ? new Date(tx.createdAt).getTime() : 0;
    if (createdMs && createdMs <= cutoffMs) {
      overdueLockTxs.push({ reference: tx.reference, remaining, createdAt: tx.createdAt });
    }
  }

  const wasDisabled = Boolean(user.creditDisabled);
  const shouldDisable = overdueLockTxs.length > 0 || (wasDisabled && totalOutstanding > 0);

  let reason = '';
  if (shouldDisable) {
    if (overdueLockTxs.length > 0) {
      reason = `Unpaid credit from over ${lockDays} days ago (${overdueLockTxs.length} transaction${overdueLockTxs.length === 1 ? '' : 's'}). Repay your present balance of ₹${totalOutstanding.toLocaleString('en-IN')} to re-enable credit purchases.`;
    } else {
      reason = `Account remains disabled until your present credit balance of ₹${totalOutstanding.toLocaleString('en-IN')} is paid in full.`;
    }
  }

  const reasonChanged = (user.creditDisabledReason || '') !== reason;
  if (wasDisabled !== shouldDisable || reasonChanged) {
    user.creditDisabled = shouldDisable;
    user.creditDisabledReason = reason;
    user.creditDisabledAt = shouldDisable ? (user.creditDisabledAt || new Date()) : undefined;
    await user.save();
  }

  if (notify && wasDisabled !== shouldDisable) {
    if (shouldDisable) {
      await notifyUser(
        user,
        'Credit purchases disabled',
        reason,
        'account',
        { event: 'credit_disabled', overdueLockCount: overdueLockTxs.length, totalOutstanding, lockDays }
      );
      await logAudit({
        action: 'CREDIT_ACCOUNT_DISABLED',
        targetType: 'user',
        targetId: user._id,
        targetLabel: `${user.name} (${user.email})`,
        details: { overdueLockCount: overdueLockTxs.length, totalOutstanding, lockDays }
      });
    } else {
      await notifyUser(
        user,
        'Credit purchases re-enabled',
        'Thank you! Your present credit balance is fully paid and your account is now enabled for further credit purchases.',
        'account',
        { event: 'credit_enabled' }
      );
      await logAudit({
        action: 'CREDIT_ACCOUNT_ENABLED',
        targetType: 'user',
        targetId: user._id,
        targetLabel: `${user.name} (${user.email})`,
        details: { reason: 'Present credit paid in full' }
      });
    }
  }

  return {
    creditDisabled: shouldDisable,
    creditDisabledReason: reason,
    creditDisabledAt: user.creditDisabledAt || null,
    totalOutstanding,
    overdueLockCount: overdueLockTxs.length,
    lockDays
  };
}

async function dispatchNotificationEmail(user, title, message, type) {
  try {
    let target = user;
    const userId = user?._id || user;

    if (!target || typeof target !== 'object' || !target.email || !target.role) {
      if (!userId) return;
      target = await User.findById(userId).select('name email role').lean();
    }

    if (!target?.email || !EMAIL_NOTIFICATION_ROLES.has(target.role)) {
      return;
    }

    await sendNotificationEmail({
      to: target.email,
      name: target.name,
      role: target.role,
      title,
      message,
      type
    });
  } catch (error) {
    console.error('Notification email error:', error.message);
  }
}

export async function notifyUser(user, title, message, type = 'system', metadata = {}) {
  try {
    const userId = user?._id || user;
    if (!userId) return null;

    const notification = await Notification.create({
      user: userId,
      title,
      message,
      type,
      metadata
    });

    // Send email asynchronously for customers and merchants without blocking API responses
    void dispatchNotificationEmail(user, title, message, type);

    return notification;
  } catch (error) {
    console.error('Notification error:', error);
    return null;
  }
}

export async function logAudit({
  actor = null,
  action,
  targetType = 'system',
  targetId = '',
  targetLabel = '',
  details = {}
}) {
  try {
    return await AuditLog.create({
      actor: actor?._id || actor || null,
      actorName: actor?.name || 'System',
      actorEmail: actor?.email || '',
      action,
      targetType,
      targetId: targetId ? String(targetId) : '',
      targetLabel,
      details
    });
  } catch (error) {
    console.error('Audit log error:', error.message);
    return null;
  }
}

export function calculateCreditScore({
  creditLimit = 0,
  outstanding = 0,
  transactions = [],
  repayments = []
}) {
  const limit = Math.max(0, Number(creditLimit) || 0);
  const due = Math.max(0, Number(outstanding) || 0);
  const utilizationPct = limit > 0 ? Math.min(100, Math.round((due / limit) * 100)) : 0;
  const now = Date.now();

  let onTimePaid = 0;
  let latePaid = 0;
  let overdueCount = 0;
  let disputedCount = 0;

  for (const tx of transactions) {
    if (tx.status === 'disputed') {
      disputedCount += 1;
      continue;
    }
    const dueTime = tx.dueDate ? new Date(tx.dueDate).getTime() : 0;
    if (tx.status === 'paid') {
      const settledTime = tx.settledAt ? new Date(tx.settledAt).getTime() : 0;
      if (dueTime && settledTime && settledTime <= dueTime) {
        onTimePaid += 1;
      } else if (dueTime && settledTime && settledTime > dueTime) {
        latePaid += 1;
      } else {
        onTimePaid += 1;
      }
    } else if (tx.status === 'approved' && dueTime && dueTime < now) {
      overdueCount += 1;
    }
  }

  let score = 650;

  // Credit utilization adjustment
  if (limit === 0) {
    score -= 20;
  } else if (utilizationPct <= 30) {
    score += 75;
  } else if (utilizationPct <= 50) {
    score += 35;
  } else if (utilizationPct <= 70) {
    score -= 10;
  } else if (utilizationPct <= 90) {
    score -= 45;
  } else {
    score -= 80;
  }

  // Payment history adjustment
  score += Math.min(100, onTimePaid * 15);
  score -= Math.min(60, latePaid * 15);
  score -= Math.min(150, overdueCount * 40);
  score -= Math.min(120, disputedCount * 35);
  score += Math.min(60, (repayments?.length || 0) * 8);

  score = Math.max(300, Math.min(900, Math.round(score)));

  let rating = 'Fair';
  if (score >= 780) rating = 'Excellent';
  else if (score >= 700) rating = 'Good';
  else if (score >= 600) rating = 'Fair';
  else rating = 'Needs Attention';

  const factors = [
    {
      label: 'Credit Utilization',
      status: utilizationPct <= 30 ? 'good' : utilizationPct <= 70 ? 'warn' : 'bad',
      detail: `${utilizationPct}% used (target under 30%)`
    },
    {
      label: 'On-Time Payments',
      status: overdueCount === 0 && latePaid === 0 ? 'good' : overdueCount > 0 ? 'bad' : 'warn',
      detail: `${onTimePaid} on-time${overdueCount > 0 ? `, ${overdueCount} overdue` : ''}`
    },
    {
      label: 'Disputed Transactions',
      status: disputedCount === 0 ? 'good' : 'warn',
      detail: disputedCount === 0 ? 'No active disputes' : `${disputedCount} dispute(s)`
    },
    {
      label: 'Repayment Activity',
      status: (repayments?.length || 0) > 0 ? 'good' : 'neutral',
      detail: `${repayments?.length || 0} repayment(s) recorded`
    }
  ];

  return {
    score,
    rating,
    utilizationPct,
    onTimePaid,
    latePaid,
    overdueCount,
    disputedCount,
    factors
  };
}
