import mongoose from 'mongoose';

/**
 * Connects to MongoDB Atlas using MONGO_URI.
 * Never falls back to a local MongoDB instance.
 */
export async function connectDB(mongoUri) {
  if (!mongoUri || typeof mongoUri !== 'string' || !mongoUri.trim()) {
    throw new Error('MONGO_URI is required to connect to MongoDB Atlas.');
  }

  try {
    const conn = await mongoose.connect(mongoUri.trim(), {
      serverSelectionTimeoutMS: 10000,
    });
    console.log(`MongoDB connected (host: ${conn.connection.host}, db: ${conn.connection.name})`);
    return conn;
  } catch (err) {
    // Log a clear error without exposing credentials or the connection string
    console.error(`MongoDB connection failed: ${err.message}`);
    throw err;
  }
}

export async function disconnectDB() {
  if (mongoose.connection.readyState !== 0) {
    await mongoose.disconnect();
  }
}
