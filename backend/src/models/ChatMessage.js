import mongoose from 'mongoose';

const MAX_CHAT_LENGTH = 300;

const chatMessageSchema = new mongoose.Schema(
  {
    matchId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Match',
      required: true,
      index: true,
    },
    userId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true,
      index: true,
    },
    userName: {
      type: String,
      required: true,
      trim: true,
      maxlength: 100,
    },
    userRole: {
      type: String,
      enum: ['fan', 'admin'],
      default: 'fan',
    },
    content: {
      type: String,
      required: [true, 'Message content is required'],
      trim: true,
      minlength: [1, 'Message cannot be empty'],
      maxlength: [MAX_CHAT_LENGTH, `Message must not exceed ${MAX_CHAT_LENGTH} characters`],
    },
    clientMessageId: {
      type: String,
      default: undefined,
      trim: true,
      maxlength: 64,
    },
    isDeleted: {
      type: Boolean,
      default: false,
    },
    deletedBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      default: null,
    },
    deletedReason: {
      type: String,
      default: '',
      trim: true,
      maxlength: 120,
    },
  },
  {
    timestamps: true,
    toJSON: {
      transform(_doc, ret) {
        ret.id = ret._id.toString();
        ret.matchId = ret.matchId?.toString?.() ?? ret.matchId;
        ret.userId = ret.userId?.toString?.() ?? ret.userId;
        ret.deletedBy = ret.deletedBy?.toString?.() ?? ret.deletedBy ?? null;
        delete ret._id;
        delete ret.__v;
        return ret;
      },
    },
  }
);

// Fast reverse-chronological history pagination per match
chatMessageSchema.index({ matchId: 1, createdAt: -1, _id: -1 });

// Idempotent deduplication per user+match when clientMessageId is supplied
chatMessageSchema.index(
  { matchId: 1, userId: 1, clientMessageId: 1 },
  {
    unique: true,
    partialFilterExpression: { clientMessageId: { $type: 'string' } },
  }
);

export const ChatMessage = mongoose.model('ChatMessage', chatMessageSchema);
export { MAX_CHAT_LENGTH };
