import express, { type Request, type Response, type NextFunction } from 'express';
import compression from 'compression';
import cors from 'cors';
import helmet from 'helmet';
import morgan from 'morgan';
import mongoose from 'mongoose';
import path from 'path';
import { ZodError } from 'zod';
import { ENV } from './config/env.js';
import exerciseRoutes from './routes/exercise.routes.js';
import authRoutes from './routes/auth.routes.js';
import userRoutes from './routes/user.routes.js';
import workoutRoutes from './routes/workout.routes.js';
import programRoutes from './routes/program.routes.js';
import planRoutes from './routes/plan.routes.js';
import notificationRoutes from './routes/notification.routes.js';
import achievementRoutes from './routes/achievement.routes.js';
import supportRoutes from './routes/support.routes.js';
import communityRoutes from './routes/community.routes.js';
import challengeRoutes from './routes/challenge.routes.js';
import webhookRoutes from './routes/webhook.routes.js';

const buildAllowedOrigins = (): Set<string> => {
  const origins = new Set<string>();
  const rawList = [ENV.CLIENT_URL, ...ENV.ALLOWED_ORIGINS.split(',')];

  if (ENV.NODE_ENV !== 'production') {
    rawList.push('http://localhost:8081', 'http://localhost:19006', 'http://localhost:3000');
  }

  for (const entry of rawList) {
    const trimmed = entry.trim();
    if (trimmed && trimmed !== '*') {
      origins.add(trimmed);
    }
  }

  return origins;
};

export const createApp = () => {
  const app = express();
  const allowedOrigins = buildAllowedOrigins();

  app.disable('x-powered-by');
  // Trust the first reverse-proxy hop (Render / Koyeb / Nginx) so express-rate-limit uses real client IPs
  app.set('trust proxy', 1);

  // Security & utility middleware
  app.use(helmet({ crossOriginResourcePolicy: false }));
  app.use(compression());
  app.use(
    cors({
      origin: (origin, callback) => {
        if (!origin || allowedOrigins.has(origin)) {
          callback(null, true);
          return;
        }
        callback(null, false);
      },
      credentials: true,
    })
  );
  app.use(express.json({ limit: '10mb' }));
  app.use(express.urlencoded({ extended: true, limit: '10mb' }));

  // Serve static assets (exercise illustrations, animations, videos) with HTTP caching
  app.use(
    '/static',
    express.static(path.join(process.cwd(), 'public'), {
      maxAge: ENV.NODE_ENV === 'production' ? '7d' : '1d',
      etag: true,
    })
  );

  if (ENV.NODE_ENV !== 'test') {
    app.use(morgan('dev'));
  }

  // Health check routes
  app.get('/health', (_req: Request, res: Response) => {
    res.status(200).json({
      status: 'ok',
      service: 'pulsefit-api',
      database: mongoose.connection.readyState === 1 ? 'connected' : 'disconnected',
      timestamp: new Date().toISOString(),
      uptime: process.uptime(),
    });
  });

  app.get('/api/health', (_req: Request, res: Response) => {
    res.status(200).json({
      status: 'ok',
      service: 'pulsefit-api',
      environment: ENV.NODE_ENV,
      database: mongoose.connection.readyState === 1 ? 'connected' : 'disconnected',
      timestamp: new Date().toISOString(),
    });
  });

  // API Routes
  app.use('/api/auth', authRoutes);
  app.use('/api/users', userRoutes);
  app.use('/api/exercises', exerciseRoutes);
  app.use('/api/workouts', workoutRoutes);
  app.use('/api/programs', programRoutes);
  app.use('/api/plans', planRoutes);
  app.use('/api/notifications', notificationRoutes);
  app.use('/api/achievements', achievementRoutes);
  app.use('/api/support', supportRoutes);
  app.use('/api/community', communityRoutes);
  app.use('/api/challenges', challengeRoutes);
  app.use('/api/webhooks', webhookRoutes);

  // 404 Route
  app.use((req: Request, res: Response) => {
    res.status(404).json({
      success: false,
      message: `Route not found: ${req.method} ${req.originalUrl}`,
    });
  });

  // Global Error Handler
  app.use((err: any, _req: Request, res: Response, _next: NextFunction) => {
    if (err instanceof SyntaxError && 'body' in err) {
      res.status(400).json({
        success: false,
        message: 'Invalid JSON payload',
      });
      return;
    }

    // Handle Zod validation errors
    if (err instanceof ZodError || err.name === 'ZodError') {
      res.status(400).json({
        success: false,
        message: err.errors?.[0]?.message || 'Validation error',
        errors: err.errors,
      });
      return;
    }

    console.error('Unhandled error:', err);
    const status = err.status || err.statusCode || 500;
    const hideDetails = ENV.NODE_ENV === 'production' && status >= 500;
    res.status(status).json({
      success: false,
      message: hideDetails ? 'Internal Server Error' : err.message || 'Internal Server Error',
      ...(ENV.NODE_ENV === 'development' && { stack: err.stack }),
    });
  });

  return app;
};

