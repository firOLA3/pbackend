import { type Request, type Response, type NextFunction } from 'express';
import bcrypt from 'bcryptjs';
import { OAuth2Client } from 'google-auth-library';
import { User, type IUser } from '../models/user.model.js';
import { ENV } from '../config/env.js';
import {
  generateAccessToken,
  generateRefreshToken,
  verifyRefreshToken,
} from '../utils/jwt.js';
import {
  generateSixDigitCode,
  verifySixDigitCode,
  sendVerificationEmail,
  sendPasswordResetEmail,
} from '../services/email.service.js';
import {
  signupSchema,
  signinSchema,
  verifyEmailSchema,
  resendCodeSchema,
  forgotPasswordSchema,
  verifyResetCodeSchema,
  resetPasswordSchema,
  oauthAuthSchema,
  refreshTokenSchema,
  deleteAccountSchema,
} from '../validations/auth.validation.js';
import { type AuthenticatedRequest } from '../middleware/auth.middleware.js';
import { removeLocalAvatarFile, sanitizeUser } from './user.controller.js';
import { removeLocalStaticFile } from '../utils/media.util.js';
import { Plan } from '../models/plan.model.js';
import { WorkoutSession } from '../models/session.model.js';
import { Notification } from '../models/notification.model.js';
import { SupportTicket } from '../models/support-ticket.model.js';
import {
  Block,
  Comment,
  Follow,
  HiddenPost,
  Like,
  Mute,
  Post,
  Report,
} from '../models/community.model.js';
import { Challenge, ChallengeParticipant } from '../models/challenge.model.js';

export const signup = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  try {
    const validated = signupSchema.parse(req.body);
    const existingUser = await User.findOne({ email: validated.email });

    if (existingUser) {
      if (existingUser.passwordHash) {
        res.status(400).json({
          success: false,
          message: 'An account with this email already exists. Please sign in.',
        });
        return;
      }
      // If user signed up previously via Google/Apple, add password credentials
      const passwordHash = await bcrypt.hash(validated.password, 12);
      existingUser.passwordHash = passwordHash;
      if (!existingUser.authProviders.some((p) => p.provider === 'email')) {
        existingUser.authProviders.push({ provider: 'email' });
      }
      await existingUser.save();
      res.status(200).json({
        success: true,
        message: 'Password linked to your existing account. Please sign in.',
      });
      return;
    }

    const passwordHash = await bcrypt.hash(validated.password, 12);
    const { rawCode, codeHash, expiresAt } = await generateSixDigitCode(15);

    const newUser = new User({
      email: validated.email,
      passwordHash,
      name: validated.name || '',
      timezone: validated.timezone || 'UTC',
      authProviders: [{ provider: 'email' }],
      isEmailVerified: false,
      verificationCode: {
        codeHash,
        expiresAt,
        lastSentAt: new Date(),
      },
    });

    await newUser.save();
    try {
      await sendVerificationEmail(validated.email, rawCode);
    } catch (emailErr) {
      await User.deleteOne({ _id: newUser._id }).catch(() => {});
      throw emailErr;
    }

    res.status(201).json({
      success: true,
      message: 'Account created. A 6-digit verification code has been sent to your email.',
      email: validated.email,
      cooldownSeconds: 30,
    });
  } catch (error) {
    next(error);
  }
};

export const verifyEmail = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  try {
    const validated = verifyEmailSchema.parse(req.body);
    const user = await User.findOne({ email: validated.email });

    if (!user) {
      res.status(404).json({
        success: false,
        message: 'User not found.',
      });
      return;
    }

    if (user.isEmailVerified) {
      const accessToken = generateAccessToken({ userId: user._id.toString(), email: user.email, role: user.role });
      const refreshToken = generateRefreshToken({ userId: user._id.toString(), email: user.email, role: user.role });
      user.refreshTokens.push(refreshToken);
      await user.save();

      res.status(200).json({
        success: true,
        message: 'Email is already verified.',
        user: sanitizeUser(user),
        tokens: { accessToken, refreshToken },
      });
      return;
    }

    const verification = await verifySixDigitCode(
      validated.code,
      user.verificationCode?.codeHash,
      user.verificationCode?.expiresAt
    );

    if (!verification.valid) {
      res.status(400).json({
        success: false,
        message: verification.reason || 'Invalid verification code.',
      });
      return;
    }

    user.isEmailVerified = true;
    user.verificationCode = undefined; // single-use: cleared immediately

    const accessToken = generateAccessToken({ userId: user._id.toString(), email: user.email, role: user.role });
    const refreshToken = generateRefreshToken({ userId: user._id.toString(), email: user.email, role: user.role });

    user.refreshTokens = [refreshToken];
    await user.save();

    res.status(200).json({
      success: true,
      message: 'Email verified successfully.',
      user: sanitizeUser(user),
      tokens: { accessToken, refreshToken },
    });
  } catch (error) {
    next(error);
  }
};

export const resendVerificationCode = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  try {
    const validated = resendCodeSchema.parse(req.body);
    const user = await User.findOne({ email: validated.email });

    if (!user) {
      res.status(404).json({
        success: false,
        message: 'User with this email not found.',
      });
      return;
    }

    if (user.isEmailVerified) {
      res.status(400).json({
        success: false,
        message: 'Email is already verified.',
      });
      return;
    }

    // Enforce 30-second cooldown as specified in the design
    const lastSent = user.verificationCode?.lastSentAt;
    if (lastSent) {
      const elapsedSeconds = Math.floor((Date.now() - new Date(lastSent).getTime()) / 1000);
      if (elapsedSeconds < 30) {
        const remaining = 30 - elapsedSeconds;
        res.status(429).json({
          success: false,
          message: `Please wait ${remaining} seconds before requesting a new code.`,
          retryAfterSeconds: remaining,
        });
        return;
      }
    }

    const { rawCode, codeHash, expiresAt } = await generateSixDigitCode(15);
    user.verificationCode = {
      codeHash,
      expiresAt,
      lastSentAt: new Date(),
    };
    await user.save();
    await sendVerificationEmail(user.email, rawCode);

    res.status(200).json({
      success: true,
      message: 'A new 6-digit verification code has been sent.',
      cooldownSeconds: 30,
    });
  } catch (error) {
    next(error);
  }
};

export const signin = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  try {
    const validated = signinSchema.parse(req.body);
    const user = await User.findOne({ email: validated.email });

    if (!user || !user.passwordHash) {
      res.status(401).json({
        success: false,
        message: 'Invalid email or password.',
      });
      return;
    }

    const isMatch = await user.comparePassword(validated.password);
    if (!isMatch) {
      res.status(401).json({
        success: false,
        message: 'Invalid email or password.',
      });
      return;
    }

    if (!user.isEmailVerified) {
      res.status(403).json({
        success: false,
        message: 'Your email address has not been verified yet.',
        requiresVerification: true,
        email: user.email,
      });
      return;
    }

    const accessToken = generateAccessToken({ userId: user._id.toString(), email: user.email, role: user.role });
    const refreshToken = generateRefreshToken({ userId: user._id.toString(), email: user.email, role: user.role });

    user.refreshTokens.push(refreshToken);
    // Keep max 5 active devices/refresh tokens
    if (user.refreshTokens.length > 5) {
      user.refreshTokens = user.refreshTokens.slice(-5);
    }
    await user.save();

    res.status(200).json({
      success: true,
      user: sanitizeUser(user),
      tokens: { accessToken, refreshToken },
    });
  } catch (error) {
    next(error);
  }
};

export const forgotPassword = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  try {
    const validated = forgotPasswordSchema.parse(req.body);
    const user = await User.findOne({ email: validated.email });

    // Prevent user enumeration: always return 200 even if email not registered
    if (!user) {
      res.status(200).json({
        success: true,
        message: 'If an account exists with this email, a 6-digit password reset code has been sent.',
        cooldownSeconds: 30,
      });
      return;
    }

    // 30-second cooldown
    const lastSent = user.passwordResetCode?.lastSentAt;
    if (lastSent) {
      const elapsedSeconds = Math.floor((Date.now() - new Date(lastSent).getTime()) / 1000);
      if (elapsedSeconds < 30) {
        const remaining = 30 - elapsedSeconds;
        res.status(429).json({
          success: false,
          message: `Please wait ${remaining} seconds before requesting another code.`,
          retryAfterSeconds: remaining,
        });
        return;
      }
    }

    const { rawCode, codeHash, expiresAt } = await generateSixDigitCode(15);
    user.passwordResetCode = {
      codeHash,
      expiresAt,
      lastSentAt: new Date(),
    };
    await user.save();
    await sendPasswordResetEmail(user.email, rawCode);

    res.status(200).json({
      success: true,
      message: 'If an account exists with this email, a 6-digit password reset code has been sent.',
      cooldownSeconds: 30,
    });
  } catch (error) {
    next(error);
  }
};

export const verifyResetCode = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  try {
    const validated = verifyResetCodeSchema.parse(req.body);
    const user = await User.findOne({ email: validated.email });

    if (!user) {
      res.status(400).json({
        success: false,
        message: 'Invalid code or email.',
      });
      return;
    }

    const verification = await verifySixDigitCode(
      validated.code,
      user.passwordResetCode?.codeHash,
      user.passwordResetCode?.expiresAt
    );

    if (!verification.valid) {
      res.status(400).json({
        success: false,
        message: verification.reason || 'Invalid reset code.',
      });
      return;
    }

    res.status(200).json({
      success: true,
      message: 'Code verified successfully. You may now reset your password.',
    });
  } catch (error) {
    next(error);
  }
};

export const resetPassword = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  try {
    const validated = resetPasswordSchema.parse(req.body);
    const user = await User.findOne({ email: validated.email });

    if (!user) {
      res.status(400).json({
        success: false,
        message: 'Invalid code or email.',
      });
      return;
    }

    const verification = await verifySixDigitCode(
      validated.code,
      user.passwordResetCode?.codeHash,
      user.passwordResetCode?.expiresAt
    );

    if (!verification.valid) {
      res.status(400).json({
        success: false,
        message: verification.reason || 'Invalid reset code.',
      });
      return;
    }

    const newPasswordHash = await bcrypt.hash(validated.newPassword, 12);
    user.passwordHash = newPasswordHash;
    user.passwordResetCode = undefined;
    // Invalidate all active sessions upon password reset for security
    user.refreshTokens = [];
    await user.save();

    res.status(200).json({
      success: true,
      message: 'Password has been reset successfully. Please sign in with your new password.',
    });
  } catch (error) {
    next(error);
  }
};

const googleOAuthClient = new OAuth2Client();

interface VerifiedOAuthIdentity {
  providerId: string;
  email: string;
  name?: string;
  avatarUrl?: string;
}

const createHttpError = (status: number, message: string): Error & { status: number } => {
  const error = new Error(message) as Error & { status: number };
  error.status = status;
  return error;
};

const verifyGoogleIdentityToken = async (idToken: string): Promise<VerifiedOAuthIdentity> => {
  const audiences = [
    ENV.GOOGLE_WEB_CLIENT_ID,
    ENV.GOOGLE_ANDROID_CLIENT_ID,
    ENV.GOOGLE_IOS_CLIENT_ID,
  ]
    .map((id) => id.trim())
    .filter(Boolean);

  if (audiences.length === 0) {
    throw createHttpError(
      503,
      'Google Sign-In is not configured on the server yet. Add GOOGLE_WEB_CLIENT_ID to pbackend/.env.'
    );
  }

  let payload;
  try {
    const ticket = await googleOAuthClient.verifyIdToken({
      idToken,
      audience: audiences,
    });
    payload = ticket.getPayload();
  } catch {
    throw createHttpError(401, 'Invalid or expired Google sign-in token.');
  }

  if (!payload || !payload.sub || !payload.email) {
    throw createHttpError(401, 'Google token is missing required account information.');
  }

  if (!payload.email_verified) {
    throw createHttpError(403, 'Google account email address is not verified.');
  }

  return {
    providerId: payload.sub,
    email: payload.email.toLowerCase(),
    name: payload.name,
    avatarUrl: payload.picture,
  };
};

export const oauthLogin = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  try {
    const validated = oauthAuthSchema.parse(req.body);

    if (validated.provider !== 'google') {
      res.status(501).json({
        success: false,
        message: 'Sign in with Apple verification is not configured yet.',
      });
      return;
    }

    if (!validated.idToken) {
      res.status(400).json({
        success: false,
        message: 'Google idToken is required for authentication.',
      });
      return;
    }

    const identity = await verifyGoogleIdentityToken(validated.idToken);
    let user = await User.findOne({ email: identity.email });

    if (user) {
      // Account linking: if user exists, link provider if not already linked
      const hasProvider = user.authProviders.some(
        (p) => p.provider === 'google' && p.providerId === identity.providerId
      );

      if (!hasProvider) {
        user.authProviders.push({
          provider: 'google',
          providerId: identity.providerId,
        });
      }

      // Google has verified this email
      user.isEmailVerified = true;
      if (!user.name && (identity.name || validated.name)) {
        user.name = identity.name || validated.name || '';
      }
      if (!user.avatarUrl && (identity.avatarUrl || validated.avatarUrl)) {
        user.avatarUrl = identity.avatarUrl || validated.avatarUrl;
      }
    } else {
      // Create new user via verified Google identity
      user = new User({
        email: identity.email,
        name: identity.name || validated.name || '',
        avatarUrl: identity.avatarUrl || validated.avatarUrl || '',
        isEmailVerified: true,
        authProviders: [
          {
            provider: 'google',
            providerId: identity.providerId,
          },
        ],
      });
    }

    const accessToken = generateAccessToken({ userId: user._id.toString(), email: user.email, role: user.role });
    const refreshToken = generateRefreshToken({ userId: user._id.toString(), email: user.email, role: user.role });

    user.refreshTokens.push(refreshToken);
    if (user.refreshTokens.length > 5) {
      user.refreshTokens = user.refreshTokens.slice(-5);
    }
    await user.save();

    res.status(200).json({
      success: true,
      user: sanitizeUser(user),
      tokens: { accessToken, refreshToken },
    });
  } catch (error) {
    next(error);
  }
};

export const refreshToken = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  try {
    const validated = refreshTokenSchema.parse(req.body);
    let payload;

    try {
      payload = verifyRefreshToken(validated.refreshToken);
    } catch {
      res.status(401).json({
        success: false,
        message: 'Invalid or expired refresh token.',
      });
      return;
    }

    const user = await User.findById(payload.userId);
    if (!user || !user.refreshTokens.includes(validated.refreshToken)) {
      res.status(401).json({
        success: false,
        message: 'Refresh token has been revoked or is invalid.',
      });
      return;
    }

    // Issue new access token and rotate refresh token
    const newAccessToken = generateAccessToken({ userId: user._id.toString(), email: user.email, role: user.role });
    const newRefreshToken = generateRefreshToken({ userId: user._id.toString(), email: user.email, role: user.role });

    user.refreshTokens = user.refreshTokens.filter((t) => t !== validated.refreshToken);
    user.refreshTokens.push(newRefreshToken);
    await user.save();

    res.status(200).json({
      success: true,
      tokens: {
        accessToken: newAccessToken,
        refreshToken: newRefreshToken,
      },
    });
  } catch (error) {
    next(error);
  }
};

export const logout = async (req: AuthenticatedRequest, res: Response, next: NextFunction): Promise<void> => {
  try {
    const user = req.user;
    const { refreshToken: tokenToRevoke } = req.body;

    if (user) {
      if (tokenToRevoke) {
        user.refreshTokens = user.refreshTokens.filter((t) => t !== tokenToRevoke);
      } else {
        user.refreshTokens = [];
      }
      await user.save();
    }

    res.status(200).json({
      success: true,
      message: 'Logged out successfully.',
    });
  } catch (error) {
    next(error);
  }
};

export const deleteAccount = async (req: AuthenticatedRequest, res: Response, next: NextFunction): Promise<void> => {
  try {
    const validated = deleteAccountSchema.parse(req.body);
    const user = req.user;

    if (!user) {
      res.status(401).json({ success: false, message: 'Unauthorized' });
      return;
    }

    // Double check confirmation: must type DELETE
    if (validated.confirmText !== 'DELETE') {
      res.status(400).json({
        success: false,
        message: 'You must type DELETE to confirm account deletion.',
      });
      return;
    }

    const userId = user._id;

    // Cascade deletion across user-owned collections & local uploads:
    await removeLocalAvatarFile(user.avatarUrl);
    const [supportTickets, userPosts, participatedChallenges] = await Promise.all([
      SupportTicket.find({ userId }).select('screenshotUrl').lean(),
      Post.find({ authorId: userId }).select('_id photoUrl').lean(),
      ChallengeParticipant.find({ userId }).select('challengeId').lean(),
    ]);

    await Promise.allSettled([
      ...supportTickets
        .filter((t) => t.screenshotUrl)
        .map((t) => removeLocalStaticFile(t.screenshotUrl, 'support')),
      ...userPosts
        .filter((p) => p.photoUrl)
        .map((p) => removeLocalStaticFile(p.photoUrl, 'community')),
    ]);

    const userPostIds = userPosts.map((p) => p._id);

    // Delete user document
    await User.findByIdAndDelete(userId);

    // Delete related plans, sessions, notifications, support tickets, and community data
    try {
      const db = user.db;
      await Promise.allSettled([
        Plan.deleteMany({ userId }),
        WorkoutSession.deleteMany({ userId }),
        Notification.deleteMany({ userId }),
        SupportTicket.deleteMany({ userId }),
        Post.deleteMany({ authorId: userId }),
        Comment.deleteMany({ $or: [{ authorId: userId }, { postId: { $in: userPostIds } }] }),
        Like.deleteMany({ $or: [{ userId }, { targetType: 'post', targetId: { $in: userPostIds } }] }),
        Follow.deleteMany({ $or: [{ followerId: userId }, { followingId: userId }] }),
        Block.deleteMany({ $or: [{ blockerId: userId }, { blockedId: userId }] }),
        Mute.deleteMany({ $or: [{ muterId: userId }, { mutedId: userId }] }),
        HiddenPost.deleteMany({ $or: [{ userId }, { postId: { $in: userPostIds } }] }),
        Report.deleteMany({ reporterId: userId }),
        ChallengeParticipant.deleteMany({ userId }),
        db.collection('userplans').deleteMany({ userId }),
        db.collection('workoutsessions').deleteMany({ userId }),
        db.collection('savedworkouts').deleteMany({ userId }),
      ]);

      // Refresh participant counts for any challenges the deleted user had joined
      if (participatedChallenges.length > 0) {
        await Promise.allSettled(
          participatedChallenges.map(async (cp) => {
            const count = await ChallengeParticipant.countDocuments({
              challengeId: cp.challengeId,
            });
            await Challenge.findByIdAndUpdate(cp.challengeId, { participantCount: count });
          })
        );
      }
    } catch {
      // Ignore cleanup errors on optional legacy collections
    }

    res.status(200).json({
      success: true,
      message: 'Your account and all associated data have been permanently deleted.',
    });
  } catch (error) {
    next(error);
  }
};

export const getMe = async (req: AuthenticatedRequest, res: Response, next: NextFunction): Promise<void> => {
  try {
    if (!req.user) {
      res.status(401).json({ success: false, message: 'Unauthorized' });
      return;
    }
    res.status(200).json({
      success: true,
      data: sanitizeUser(req.user),
    });
  } catch (error) {
    next(error);
  }
};

