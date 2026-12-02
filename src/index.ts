import mongoose from 'mongoose';
import { createApp } from './app.js';
import { connectDB } from './config/db.js';
import { ENV, requireProductionEnv } from './config/env.js';

const startServer = async () => {
  requireProductionEnv();
  await connectDB();

  const app = createApp();

  const server = app.listen(ENV.PORT, '0.0.0.0', () => {
    console.log(`🚀 PulseFit API server listening on http://0.0.0.0:${ENV.PORT}`);
    console.log(`📋 Health check: http://localhost:${ENV.PORT}/health`);
  });

  const shutdown = async (signal: string) => {
    console.log(`\n🛑 Received ${signal}. Shutting down gracefully...`);
    const forceTimer = setTimeout(() => {
      console.error('Forced shutdown after timeout.');
      process.exit(1);
    }, 10000);
    forceTimer.unref();

    server.close(async () => {
      try {
        await mongoose.disconnect();
      } catch (err) {
        console.error('Error disconnecting MongoDB during shutdown:', err);
      }
      console.log('HTTP server and database closed.');
      process.exit(0);
    });
  };

  process.on('SIGINT', () => shutdown('SIGINT'));
  process.on('SIGTERM', () => shutdown('SIGTERM'));
  process.on('unhandledRejection', (reason) => {
    console.error('Unhandled Promise Rejection:', reason);
  });
};

startServer().catch((err) => {
  console.error('Fatal startup error:', err);
  process.exit(1);
});

