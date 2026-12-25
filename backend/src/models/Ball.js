import mongoose from 'mongoose';
import { EXTRA_TYPES, WICKET_TYPES } from '../utils/cricketScoring.js';

const ballSchema = new mongoose.Schema(
  {
    matchId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Match',
      required: true,
    },
    inningsId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Innings',
      required: true,
    },
    edition: { type: Number, required: true, default: 1, min: 1 },
    inningsNumber: { type: Number, enum: [1, 2], required: true },
    // Strictly increasing integer sequence number per match (never resets on loop)
    seq: { type: Number, required: true, min: 1 },
    over: { type: Number, required: true, min: 0 },
    ballInOver: { type: Number, required: true, min: 1 },
    displayOver: { type: String, required: true },
    runsOffBat: { type: Number, default: 0, min: 0, max: 6 },
    extras: {
      type: { type: String, enum: EXTRA_TYPES, default: 'none' },
      runs: { type: Number, default: 0, min: 0 },
    },
    totalRuns: { type: Number, required: true, min: 0 },
    isLegal: { type: Boolean, required: true },
    isWicket: { type: Boolean, default: false },
    wicketType: { type: String, enum: WICKET_TYPES, default: 'none' },
    dismissedBatter: { type: String, default: '' },
    batter: { type: String, required: true, trim: true },
    bowler: { type: String, required: true, trim: true },
    badge: { type: String, required: true },
    commentary: { type: String, required: true },
    scoreSnapshot: {
      totalRuns: { type: Number, required: true },
      wickets: { type: Number, required: true },
      legalBalls: { type: Number, required: true },
      overs: { type: String, required: true },
      runRate: { type: Number, required: true },
    },
  },
  {
    timestamps: true,
    toJSON: {
      transform(_doc, ret) {
        ret.id = ret._id.toString();
        ret.matchId = ret.matchId?.toString?.() ?? ret.matchId;
        ret.inningsId = ret.inningsId?.toString?.() ?? ret.inningsId;
        delete ret._id;
        delete ret.__v;
        return ret;
      },
    },
  }
);

// Prevents duplicate sequence numbers even if simulator restarts concurrently
ballSchema.index({ matchId: 1, seq: 1 }, { unique: true });
ballSchema.index({ matchId: 1, edition: 1, inningsNumber: 1, seq: 1 });

export const Ball = mongoose.model('Ball', ballSchema);
