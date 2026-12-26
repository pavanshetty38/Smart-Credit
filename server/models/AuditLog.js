import mongoose from 'mongoose';

const auditLogSchema = new mongoose.Schema({
  actor: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User',
    default: null
  },
  actorName: { type: String, default: 'System' },
  actorEmail: { type: String, default: '' },
  action: { type: String, required: true, index: true },
  targetType: {
    type: String,
    enum: ['user', 'transaction', 'settlement', 'system'],
    default: 'system'
  },
  targetId: { type: String, default: '' },
  targetLabel: { type: String, default: '' },
  details: { type: mongoose.Schema.Types.Mixed, default: {} },
  createdAt: { type: Date, default: Date.now, index: true }
});

auditLogSchema.index({ createdAt: -1 });

export default mongoose.model('AuditLog', auditLogSchema);

