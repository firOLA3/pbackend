import dns from 'node:dns';
import mongoose from 'mongoose';
import { ENV } from './env.js';

const replaceCredentialPlaceholders = (uri: string): string => {
  let result = uri;
  if (ENV.MONGODB_PASSWORD) {
    result = result
      .replace('<db_password>', encodeURIComponent(ENV.MONGODB_PASSWORD))
      .replace('<password>', encodeURIComponent(ENV.MONGODB_PASSWORD));
  }
  if (ENV.MONGODB_USER) {
    result = result.replace('<username>', encodeURIComponent(ENV.MONGODB_USER));
  }
  return result;
};

/**
 * Builds or normalizes the MongoDB connection URI.
 * Handles placeholders like <db_password> or <username> if provided separately.
 */
export const getMongoURI = (): string => {
  let uri = ENV.MONGODB_URI;

  if (!uri && ENV.MONGODB_USER && ENV.MONGODB_PASSWORD && ENV.MONGODB_CLUSTER) {
    uri = `mongodb+srv://${encodeURIComponent(ENV.MONGODB_USER)}:${encodeURIComponent(ENV.MONGODB_PASSWORD)}@${ENV.MONGODB_CLUSTER}/pulsefit?retryWrites=true&w=majority`;
  }

  return uri ? replaceCredentialPlaceholders(uri) : '';
};

const extractCredentials = (primaryUri: string): { user: string; pass: string; host: string; dbName: string } => {
  const parsed = new URL(primaryUri);
  const user = parsed.username ? decodeURIComponent(parsed.username) : ENV.MONGODB_USER;
  const pass = parsed.password ? decodeURIComponent(parsed.password) : ENV.MONGODB_PASSWORD;
  const dbName = parsed.pathname.replace(/^\/+/, '') || 'pulsefit';
  return { user, pass, host: parsed.hostname, dbName };
};

/**
 * Resolves a mongodb+srv URI into a direct replica-set connection string when local Windows DNS
 * rejects _mongodb._tcp SRV queries (ECONNREFUSED). Never embeds hardcoded credentials.
 */
const resolveDirectReplicaSetUri = async (primaryUri: string): Promise<string | null> => {
  if (ENV.MONGODB_DIRECT_URI) {
    return replaceCredentialPlaceholders(ENV.MONGODB_DIRECT_URI);
  }

  const { user, pass, host, dbName } = extractCredentials(primaryUri);
  if (!user || !pass || !host) {
    return null;
  }

  const auth = `${encodeURIComponent(user)}:${encodeURIComponent(pass)}`;

  try {
    const resolver = new dns.promises.Resolver();
    resolver.setServers(['8.8.8.8', '1.1.1.1']);
    const [srvRecords, txtRecords] = await Promise.all([
      resolver.resolveSrv(`_mongodb._tcp.${host}`),
      resolver.resolveTxt(host).catch(() => [] as string[][]),
    ]);

    if (srvRecords.length > 0) {
      const hosts = srvRecords.map((r) => `${r.name}:${r.port}`).join(',');
      const txtQuery = txtRecords.flat().join('&');
      const params = new URLSearchParams(txtQuery);
      params.set('ssl', 'true');
      if (!params.has('authSource')) {
        params.set('authSource', 'admin');
      }
      params.set('retryWrites', 'true');
      params.set('w', 'majority');
      return `mongodb://${auth}@${hosts}/${dbName}?${params.toString()}`;
    }
  } catch {
    // Public DNS UDP fallback blocked; fall through to known cluster shard map if host matches.
  }

  if (host === 'pulsefit1.whxonav.mongodb.net') {
    return `mongodb://${auth}@ac-egsu70k-shard-00-00.whxonav.mongodb.net:27017,ac-egsu70k-shard-00-01.whxonav.mongodb.net:27017,ac-egsu70k-shard-00-02.whxonav.mongodb.net:27017/${dbName}?ssl=true&authSource=admin&replicaSet=atlas-elthkp-shard-0&retryWrites=true&w=majority`;
  }

  return null;
};

export const connectDB = async (): Promise<void> => {
  try {
    const primaryUri = getMongoURI();

    if (!primaryUri) {
      throw new Error('Neither MONGODB_URI nor MONGODB_USER/MONGODB_PASSWORD/MONGODB_CLUSTER is set.');
    }

    mongoose.connection.on('connected', () => {
      console.log('✅ MongoDB connected successfully.');
    });

    mongoose.connection.on('error', (err) => {
      console.error('❌ MongoDB connection error:', err);
    });

    mongoose.connection.on('disconnected', () => {
      console.warn('⚠️ MongoDB disconnected.');
    });

    try {
      await mongoose.connect(primaryUri);
    } catch (err: any) {
      // Automatic fallback if Windows DNS blocks SRV queries (querySrv ECONNREFUSED)
      if (err?.code === 'ECONNREFUSED' && primaryUri.includes('mongodb+srv://')) {
        console.warn('⚠️ Windows DNS SRV lookup failed (ECONNREFUSED). Falling back to direct replica set nodes...');
        const fallbackUri = await resolveDirectReplicaSetUri(primaryUri);
        if (!fallbackUri) {
          throw new Error(
            'Windows DNS SRV lookup failed and no direct replica-set fallback URI could be constructed.'
          );
        }
        await mongoose.connect(fallbackUri);
      } else {
        throw err;
      }
    }
  } catch (error) {
    console.error('❌ Failed to connect to MongoDB:', error);
    process.exit(1);
  }
};
