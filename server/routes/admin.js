import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Router } from 'express';
import { auth, roles } from '../middleware/auth.js';
import User from '../models/User.js';
import Transaction from '../models/Transaction.js';
import Repayment from '../models/Repayment.js';
import Settlement from '../models/Settlement.js';
import Notification from '../models/Notification.js';
import AuditLog from '../models/AuditLog.js';
import { notifyUser, logAudit, syncCustomerCreditLock } from '../utils.js';
import {
  runAutoSettlement,
  runAutoSettlementForCustomer,
  runDueDateReminders
} from '../jobs/autoSettlement.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const router = Router();
router.use(auth, roles('admin'));

router.get('/dashboard', async (_req, res) => {
  const customerIds = await User.find({ role: 'customer' }).select('_id').lean();
  await Promise.all(customerIds.map((c) => syncCustomerCreditLock(c._id)));

  const [users, transactions, repayments, settlements, auditLogs] = await Promise.all([
    User.find().select('-password').sort('-createdAt'),
    Transaction.find().populate('customer merchant', 'name email').sort('-createdAt').limit(100),
    Repayment.aggregate([{ $group: { _id: null, total: { $sum: '$amount' } } }]),
    Settlement.aggregate([{ $match: { status: 'completed' } }, { $group: { _id: null, total: { $sum: '$amount' } } }]),
    AuditLog.find().sort('-createdAt').limit(80)
  ]);

  const now = Date.now();
  const customers = users.filter(u => u.role === 'customer').length;
  const merchants = users.filter(u => u.role === 'merchant').length;
  const totalCredit = users.filter(u => u.role === 'customer').reduce((s, u) => s + (u.creditLimit || 0), 0);
  const totalSales = transactions.reduce((s, t) => s + t.amount, 0);
  const disputedCount = transactions.filter(t => t.status === 'disputed').length;
  const overdueCount = transactions.filter(t => t.status === 'approved' && t.dueDate && new Date(t.dueDate).getTime() < now).length;
  const autoSettlementEligible = users.filter(u => u.role === 'customer' && u.autoSettlementEnabled && u.kycStatus === 'approved').length;
  const disabledCustomers = users.filter(u => u.role === 'customer' && u.creditDisabled).length;

  res.json({
    users,
    transactions,
    auditLogs,
    stats: {
      customers,
      merchants,
      pendingKyc: users.filter(u => u.kycStatus === 'pending').length,
      totalCredit,
      totalSales,
      totalRepayments: repayments[0]?.total || 0,
      totalSettlements: settlements[0]?.total || 0,
      disputedCount,
      overdueCount,
      autoSettlementEligible,
      disabledCustomers
    }
  });
});

router.patch('/user/:id/kyc', async (req, res) => {
  try {
    const { status } = req.body;

    if (!['approved', 'rejected', 'pending'].includes(status)) {
      return res.status(400).json({
        message: 'Invalid KYC status'
      });
    }

    const u = await User.findById(req.params.id);

    if (!u) {
      return res.status(404).json({
        message: 'User not found'
      });
    }

    const previousStatus = u.kycStatus;
    u.kycStatus = status;
    await u.save();

    try {
      await notifyUser(
        u,
        `KYC ${status}`,
        status === 'approved'
          ? 'Your KYC documents have been approved. You can now use Smart Credit services.'
          : status === 'rejected'
            ? 'Your KYC documents were rejected. Please review your documents and upload them again.'
            : 'Your KYC status has been moved back to pending.',
        'kyc',
        { status }
      );
    } catch (notificationError) {
      console.error('KYC notification failed:', notificationError.message);
    }

    await logAudit({
      actor: req.user,
      action: status === 'approved' ? 'KYC_APPROVED' : status === 'rejected' ? 'KYC_REJECTED' : 'KYC_PENDING',
      targetType: 'user',
      targetId: u._id,
      targetLabel: `${u.name} (${u.email})`,
      details: { role: u.role, from: previousStatus, to: status }
    });

    const updatedUser = await User.findById(u._id).select('-password');

    res.json({
      success: true,
      message: `KYC ${status} successfully`,
      user: updatedUser
    });
  } catch (error) {
    console.error('KYC update error:', error);
    res.status(500).json({
      message: error.message || 'Unable to update KYC'
    });
  }
});

router.patch('/user/:id/limit', async (req, res) => {
  try {
    const limit = Number(req.body.creditLimit);
    const u = await User.findById(req.params.id);
    if (!u || u.role !== 'customer' || !Number.isFinite(limit) || limit < 0) {
      return res.status(400).json({ message: 'Invalid customer or limit' });
    }

    const previousLimit = u.creditLimit || 0;
    u.creditLimit = limit;
    await u.save();

    await notifyUser(
      u,
      'Credit limit updated',
      `Your Smart Credit limit has been updated from ₹${previousLimit.toLocaleString('en-IN')} to ₹${limit.toLocaleString('en-IN')}.`,
      'account',
      { previousLimit, creditLimit: limit }
    );

    await logAudit({
      actor: req.user,
      action: 'CREDIT_LIMIT_UPDATED',
      targetType: 'user',
      targetId: u._id,
      targetLabel: `${u.name} (${u.email})`,
      details: { previousLimit, creditLimit: limit }
    });

    const safeUser = await User.findById(u._id).select('-password');
    res.json(safeUser);
  } catch (error) {
    console.error('Credit limit update error:', error);
    res.status(500).json({ message: error.message || 'Unable to update credit limit' });
  }
});

router.patch('/transaction/:id/dispute', async (req, res) => {
  try {
    const note = String(req.body.note || 'Admin marked disputed').trim();
    const t = await Transaction.findByIdAndUpdate(
      req.params.id,
      {
        status: 'disputed',
        disputeNote: note,
        disputeRaisedBy: 'admin',
        disputeRaisedAt: new Date(),
        disputeResolution: '',
        disputeResolvedAt: undefined
      },
      { new: true }
    ).populate('customer merchant', 'name email role');

    if (!t) return res.status(404).json({ message: 'Transaction not found' });

    if (t.customer) {
      await notifyUser(
        t.customer,
        `Transaction disputed (${t.reference})`,
        `Your transaction ${t.reference} (₹${Number(t.amount || 0).toLocaleString('en-IN')}) has been marked as disputed. Note: ${note}`,
        'dispute',
        { transactionId: t._id, reference: t.reference, note }
      );
    }

    if (t.merchant) {
      await notifyUser(
        t.merchant,
        `Transaction disputed (${t.reference})`,
        `Sale ${t.reference} (₹${Number(t.amount || 0).toLocaleString('en-IN')}) with ${t.customer?.name || 'customer'} has been marked as disputed. Note: ${note}`,
        'dispute',
        { transactionId: t._id, reference: t.reference, note }
      );
    }

    await logAudit({
      actor: req.user,
      action: 'TRANSACTION_DISPUTED',
      targetType: 'transaction',
      targetId: t._id,
      targetLabel: t.reference,
      details: { note, amount: t.amount, customer: t.customer?.email, merchant: t.merchant?.email }
    });

    res.json(t);
  } catch (error) {
    console.error('Dispute transaction error:', error);
    res.status(500).json({ message: error.message || 'Unable to mark transaction disputed' });
  }
});

router.patch('/transaction/:id/dispute/resolve', async (req, res) => {
  try {
    const resolution = req.body.resolution;
    const note = String(req.body.note || '').trim();

    if (!['refunded', 'rejected'].includes(resolution)) {
      return res.status(400).json({ message: 'Resolution must be "refunded" or "rejected".' });
    }

    const t = await Transaction.findById(req.params.id).populate('customer merchant', 'name email role');
    if (!t) return res.status(404).json({ message: 'Transaction not found' });

    if (resolution === 'refunded') {
      t.status = 'paid';
      t.paidAmount = t.amount;
      t.settlementStatus = 'settled';
      t.settledAt = new Date();
    } else {
      t.status = (Number(t.paidAmount) || 0) >= (Number(t.amount) || 0) ? 'paid' : 'approved';
    }

    t.disputeResolution = resolution;
    t.disputeResolvedAt = new Date();
    if (note) {
      t.disputeNote = note;
    }
    await t.save();

    if (t.customer) {
      await syncCustomerCreditLock(t.customer._id || t.customer);
    }

    const resolutionText = resolution === 'refunded'
      ? `Dispute resolved in customer's favor (waived / refunded). Available credit restored.`
      : `Dispute rejected and transaction restored to ${t.status.toUpperCase()}.`;

    if (t.customer) {
      await notifyUser(
        t.customer,
        `Dispute resolved (${t.reference})`,
        `${resolutionText}${note ? ` Admin note: ${note}` : ''}`,
        'dispute',
        { transactionId: t._id, reference: t.reference, resolution }
      );
    }

    if (t.merchant) {
      await notifyUser(
        t.merchant,
        `Dispute resolved (${t.reference})`,
        `${resolutionText}${note ? ` Admin note: ${note}` : ''}`,
        'dispute',
        { transactionId: t._id, reference: t.reference, resolution }
      );
    }

    await logAudit({
      actor: req.user,
      action: 'DISPUTE_RESOLVED',
      targetType: 'transaction',
      targetId: t._id,
      targetLabel: t.reference,
      details: { resolution, note, amount: t.amount }
    });

    res.json({
      transaction: t,
      message: `Dispute for ${t.reference} marked as ${resolution}.`
    });
  } catch (error) {
    console.error('Resolve dispute error:', error);
    res.status(500).json({ message: error.message || 'Unable to resolve dispute' });
  }
});

router.post('/auto-settlement/run', async (req, res) => {
  try {
    const customerId = req.body?.customerId;
    let result;
    let message;

    if (customerId) {
      result = await runAutoSettlementForCustomer(customerId, true);
      message = result.settled
        ? `Auto settlement completed for ₹${result.settledAmount.toLocaleString('en-IN')} (${result.transactionsCount} transaction(s)).`
        : (result.message || 'No outstanding dues to settle.');
    } else {
      result = await runAutoSettlement(true);
      message = result.processed > 0
        ? `Auto settlement ran for ${result.processed} customer(s), totaling ₹${result.totalAmountSettled.toLocaleString('en-IN')}.`
        : 'No eligible customers had outstanding dues to settle.';
    }

    await logAudit({
      actor: req.user,
      action: 'AUTO_SETTLEMENT_TRIGGERED',
      targetType: customerId ? 'user' : 'system',
      targetId: customerId || '',
      targetLabel: customerId ? `Customer ${customerId}` : 'All eligible customers',
      details: result
    });

    res.json({ success: true, message, result });
  } catch (error) {
    console.error('Admin auto settlement trigger error:', error);
    res.status(500).json({ message: error.message || 'Failed to trigger auto settlement' });
  }
});

router.post('/reminders/run', async (req, res) => {
  try {
    const result = await runDueDateReminders(true);
    await logAudit({
      actor: req.user,
      action: 'DUE_REMINDERS_SENT',
      targetType: 'system',
      targetLabel: 'Due & Overdue Transactions',
      details: result
    });

    res.json({
      success: true,
      result,
      message: result.sent > 0
        ? `Sent ${result.sent} due-date / overdue reminder(s).`
        : 'No due-soon or overdue transactions found.'
    });
  } catch (error) {
    console.error('Admin reminders run error:', error);
    res.status(500).json({ message: error.message || 'Failed to send due-date reminders' });
  }
});

router.get('/user/:id/kyc-documents', async (req, res) => {
  const u = await User.findById(req.params.id).select('name email role kycStatus kycDocuments');
  if (!u) return res.status(404).json({ message: 'User not found' });
  res.json(u);
});

router.delete('/user/:id', async (req, res) => {
  try {
    const user = await User.findById(req.params.id);

    if (!user) {
      return res.status(404).json({ message: 'User not found' });
    }

    if (user.role === 'admin') {
      return res.status(400).json({ message: 'Admin accounts cannot be deleted' });
    }

    // Clean up KYC files from disk if any exist
    if (Array.isArray(user.kycDocuments)) {
      for (const doc of user.kycDocuments) {
        if (doc.filename) {
          try {
            const filePath = path.join(__dirname, '..', 'uploads', 'kyc', doc.filename);
            if (fs.existsSync(filePath)) {
              fs.unlinkSync(filePath);
            }
          } catch (fileErr) {
            console.error('Error removing KYC file from disk:', fileErr.message);
          }
        }
      }
    }

    const roleName = user.role === 'merchant' ? 'Merchant' : 'Customer';
    const userName = user.name;
    const userEmail = user.email;
    const userRole = user.role;
    const userId = user._id;

    await Promise.all([
      Notification.deleteMany({ user: user._id }),
      Transaction.deleteMany({ $or: [{ customer: user._id }, { merchant: user._id }] }),
      Repayment.deleteMany({ customer: user._id }),
      Settlement.deleteMany({ customer: user._id }),
      User.findByIdAndDelete(user._id)
    ]);

    await logAudit({
      actor: req.user,
      action: 'USER_DELETED',
      targetType: 'user',
      targetId: userId,
      targetLabel: `${userName} (${userEmail})`,
      details: { role: userRole }
    });

    res.json({
      success: true,
      message: `${roleName} "${userName}" and all associated records deleted successfully.`
    });
  } catch (error) {
    console.error('Delete user error:', error);
    res.status(500).json({
      message: error.message || 'Unable to delete user'
    });
  }
});

export default router;
