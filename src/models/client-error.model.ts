import mongoose, { type Document, Schema } from 'mongoose';

export interface IClientErrorLog extends Document {
  userId?: mongoose.Types.ObjectId;
  message: string;
  stack?: string;
  screen?: string;
  platform?: string;
  appVersion?: string;
  isFatal: boolean;
  createdAt: Date;
}

const ClientErrorLogSchema = new Schema<IClientErrorLog>(
  {
    userId: { type: Schema.Types.ObjectId, ref: 'User', index: true },
    message: { type: String, required: true, maxlength: 600 },
    stack: { type: String, maxlength: 2500 },
    screen: { type: String, maxlength: 80 },
    platform: { type: String, maxlength: 30 },
    appVersion: { type: String, maxlength: 30 },
    isFatal: { type: Boolean, default: false },
  },
  { timestamps: { createdAt: true, updatedAt: false } }
);

// Automatically expire crash logs after 30 days to preserve free Atlas quota
ClientErrorLogSchema.index({ createdAt: 1 }, { expireAfterSeconds: 60 * 60 * 24 * 30 });

export const ClientErrorLog = mongoose.model<IClientErrorLog>(
  'ClientErrorLog',
  ClientErrorLogSchema
);
