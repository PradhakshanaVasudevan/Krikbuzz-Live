import mongoose from 'mongoose';

const predictionSchema = new mongoose.Schema(
  {
    matchId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Match',
      required: true,
      index: true,
    },
    edition: {
      type: Number,
      required: true,
      default: 1,
      min: 1,
    },
    userId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true,
      index: true,
    },
    predictedWinner: {
      type: String,
      required: [true, 'Predicted winner is required'],
      trim: true,
      maxlength: 80,
    },
    predictedTotalRuns: {
      type: Number,
      default: null,
      min: [0, 'Predicted runs cannot be negative'],
      max: [600, 'Predicted runs must not exceed 600'],
    },
    note: {
      type: String,
      default: '',
      trim: true,
      maxlength: [160, 'Prediction note must not exceed 160 characters'],
    },
    status: {
      type: String,
      enum: ['pending', 'correct', 'incorrect', 'void'],
      default: 'pending',
    },
  },
  {
    timestamps: true,
    toJSON: {
      transform(_doc, ret) {
        ret.id = ret._id.toString();
        ret.matchId = ret.matchId?.toString?.() ?? ret.matchId;
        ret.userId = ret.userId?.toString?.() ?? ret.userId;
        delete ret._id;
        delete ret.__v;
        return ret;
      },
    },
  }
);

// One prediction per user per match edition
predictionSchema.index({ matchId: 1, edition: 1, userId: 1 }, { unique: true });
predictionSchema.index({ matchId: 1, edition: 1, predictedWinner: 1 });

export const Prediction = mongoose.model('Prediction', predictionSchema);
