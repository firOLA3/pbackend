import mongoose, { Document, Schema, Types } from 'mongoose';

export interface ISupportDeviceInfo {
  platform?: string;
  osVersion?: string;
  appVersion?: string;
  modelName?: string;
}

export interface ISupportTicket extends Document {
  userId?: Types.ObjectId;
  type: 'support' | 'feedback' | 'rating';
  topic?: string;
  email?: string;
  rating?: number;
  category?: string;
  tags: string[];
  message?: string;
  screenshotUrl?: string;
  includeDeviceInfo: boolean;
  deviceInfo?: ISupportDeviceInfo;
  status: 'open' | 'reviewed' | 'resolved';
  createdAt: Date;
  updatedAt: Date;
}

const SupportDeviceInfoSchema = new Schema<ISupportDeviceInfo>(
  {
    platform: { type: String },
    osVersion: { type: String },
    appVersion: { type: String },
    modelName: { type: String },
  },
  { _id: false }
);

const SupportTicketSchema = new Schema<ISupportTicket>(
  {
    userId: {
      type: Schema.Types.ObjectId,
      ref: 'User',
      index: true,
    },
    type: {
      type: String,
      enum: ['support', 'feedback', 'rating'],
      required: true,
      index: true,
    },
    topic: { type: String, trim: true },
    email: { type: String, lowercase: true, trim: true },
    rating: { type: Number, min: 1, max: 5 },
    category: { type: String, trim: true },
    tags: [{ type: String, trim: true }],
    message: { type: String, trim: true, default: '' },
    screenshotUrl: { type: String },
    includeDeviceInfo: { type: Boolean, default: false },
    deviceInfo: { type: SupportDeviceInfoSchema },
    status: {
      type: String,
      enum: ['open', 'reviewed', 'resolved'],
      default: 'open',
      index: true,
    },
  },
  { timestamps: true }
);

export const SupportTicket = mongoose.model<ISupportTicket>('SupportTicket', SupportTicketSchema);
