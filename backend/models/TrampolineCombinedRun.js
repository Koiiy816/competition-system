const mongoose = require('mongoose');

// 现场出场场次独立保存，原赛程和成绩不因创建或调整场次而改写。
const TrampolineCombinedRunSchema = new mongoose.Schema({
  competition: { type: mongoose.Schema.Types.ObjectId, ref: 'Competition', required: true, index: true },
  name: { type: String, required: true, trim: true, maxlength: 100 },
  gender: { type: String, enum: ['male', 'female'], required: true },
  scheduleDate: { type: String, default: '' },
  timeSlot: { type: String, default: '' },
  exactTime: { type: String, default: '' },
  court: { type: String, default: '' },
  order: { type: Number, default: 0 },
  status: { type: String, enum: ['scheduled', 'completed'], default: 'scheduled' },
  orderMode: { type: String, enum: ['grouped', 'mixed'], default: 'grouped' },
  performanceOrder: [{ _id: false, schedule: { type: mongoose.Schema.Types.ObjectId, ref: 'Schedule', required: true }, participant: { type: mongoose.Schema.Types.ObjectId, ref: 'Participant', required: true } }],
  // 显式保存已确认的参赛者，新增报名不会悄悄加入现场名单。
  groups: [{
    schedule: { type: mongoose.Schema.Types.ObjectId, ref: 'Schedule', required: true },
    participants: [{ type: mongoose.Schema.Types.ObjectId, ref: 'Participant', required: true }]
  }]
}, { timestamps: true, optimisticConcurrency: true });

module.exports = mongoose.model('TrampolineCombinedRun', TrampolineCombinedRunSchema);
