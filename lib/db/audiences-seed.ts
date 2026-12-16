/* Seed of the `audiences` collection: the four fire zones, with the keys the campaigns already use.
 * Only when it is empty. No 'server-only' here, so scripts/db-migrate.mts can use it. */
import { MongoServerError, type Db } from 'mongodb';
import { defaultAudiences } from '../domain/audiences';

export async function seedAudiences(db: Db) {
  const col = db.collection<{ _id: string }>('audiences');
  if (await col.estimatedDocumentCount()) return false;
  try { await col.insertMany(defaultAudiences().map(({ k, ...a }, pos) => ({ _id: k, ...a, pos }))); }
  catch (e) { if (e instanceof MongoServerError && e.code === 11000) return false; throw e; } // another request seeded it
  return true;
}
