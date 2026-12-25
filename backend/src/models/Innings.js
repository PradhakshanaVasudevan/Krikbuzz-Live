import mongoose from 'mongoose';

const inningsSchema = new mongoose.Schema(
  {
    matchId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Match',
      required: true,
      index: true,
    },
    edition: { type: Number, required: true, default: 1, min: 1 },
    inningsNumber: { type: Number, enum: [1, 2], required: true },
    battingTeam: { type: String, required: true, trim: true },
    bowlingTeam: { type: String, required: true, trim: true },
    totalRuns: { type: Number, default: 0, min: 0 },
    wickets: { type: Number, default: 0, min: 0, max: 10 },
    legalBalls: { type: Number, default: 0, min: 0 },
    overs: { type: String, default: '0.0' },
    runRate: { type: Number, default: 0, min: 0 },
    target: { type: Number, default: null },
    requiredRunRate: { type: Number, default: null },
    extras: {
      wides: { type: Number, default: 0 },
      noBalls: { type: Number, default: 0 },
      byes: { type: Number, default: 0 },
      legByes: { type: Number, default: 0 },
      total: { type: Number, default: 0 },
    },
    status: {
      type: String,
      enum: ['in_progress', 'completed'],
      default: 'in_progress',
    },
    currentBatters: {
      striker: { type: String, default: '' },
      nonStriker: { type: String, default: '' },
    },
    currentBowler: { type: String, default: '' },
  },
  {
    timestamps: true,
    toJSON: {
      transform(_doc, ret) {
        ret.id = ret._id.toString();
        ret.matchId = ret.matchId?.toString?.() ?? ret.matchId;
        delete ret._id;
        delete ret.__v;
        return ret;
      },
    },
  }
);

inningsSchema.index({ matchId: 1, edition: 1, inningsNumber: 1 }, { unique: true });

export const Innings = mongoose.model('Innings', inningsSchema);
