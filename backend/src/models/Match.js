import mongoose from 'mongoose';

const teamSchema = new mongoose.Schema(
  {
    name: { type: String, required: true, trim: true },
    shortName: { type: String, required: true, trim: true, uppercase: true, maxlength: 6 },
    color: { type: String, default: '#10b981' },
  },
  { _id: false }
);

const scoreSummarySchema = new mongoose.Schema(
  {
    inningsNumber: { type: Number, default: 1 },
    battingTeam: { type: String, default: '' },
    bowlingTeam: { type: String, default: '' },
    totalRuns: { type: Number, default: 0 },
    wickets: { type: Number, default: 0 },
    legalBalls: { type: Number, default: 0 },
    overs: { type: String, default: '0.0' },
    runRate: { type: Number, default: 0 },
    target: { type: Number, default: null },
    requiredRunRate: { type: Number, default: null },
  },
  { _id: false }
);

const matchSchema = new mongoose.Schema(
  {
    title: { type: String, required: true, trim: true },
    series: { type: String, default: 'India AI Open Live Series', trim: true },
    format: { type: String, enum: ['T20', 'ODI', 'DEMO'], default: 'T20' },
    oversLimit: { type: Number, required: true, min: 1, max: 50, default: 5 },
    venue: { type: String, required: true, trim: true },
    teams: {
      home: { type: teamSchema, required: true },
      away: { type: teamSchema, required: true },
    },
    tossWinner: { type: String, default: '' },
    tossDecision: { type: String, enum: ['bat', 'bowl'], default: 'bat' },
    status: {
      type: String,
      enum: ['upcoming', 'live', 'completed'],
      default: 'live',
      index: true,
    },
    currentInnings: { type: Number, enum: [1, 2], default: 1 },
    edition: { type: Number, default: 1, min: 1 },
    // Strictly monotonically increasing sequence number across all balls of this match
    lastSeq: { type: Number, default: 0, min: 0 },
    result: { type: String, default: '' },
    isDemo: { type: Boolean, default: false, index: true },
    scoreSummary: { type: scoreSummarySchema, default: () => ({}) },
    inningsSnapshots: {
      type: [scoreSummarySchema],
      default: [],
    },
  },
  {
    timestamps: true,
    toJSON: {
      transform(_doc, ret) {
        ret.id = ret._id.toString();
        delete ret._id;
        delete ret.__v;
        return ret;
      },
    },
  }
);

matchSchema.index({ isDemo: 1, status: 1 });
matchSchema.index({ updatedAt: -1 });

export const Match = mongoose.model('Match', matchSchema);
