import 'server-only';
/* The property loads of the Data loads page: read the file, check it, and, when asked, write it.
 * The rules are in lib/import/properties.ts (the same ones the script uses). Only MongoDB is written:
 * nothing goes to monday. Every load that is written leaves a line in `data_loads`. */
import type { Db } from 'mongodb';
import { nowPT } from '@/lib/domain';
import { analyze, buildPlan, commit, type Summary } from '@/lib/import/properties';
import { FileError, readTable } from '@/lib/import/read-file';
import { HttpError, locked } from './server-state';

export type LoadDoc = { _id: string; at: string; by: string; file: string; rows: number; skipped: number; warnings: number; props: { new: number; updated: number }; contacts: { new: number; updated: number }; phones: number };
export type LoadResult = {
  committed: boolean; file: string; /** The database it is written to. */ db: string; header: string[]; ignored: string[]; summary: Summary;
  /** The rows left out, with the reason. */
  skipped: { line: number; id: string; why: string; cells: string[] }[];
  /** The rows that are loaded (or would be), with what happened to their property and what was left out of them. */
  loaded: { line: number; id: string; action: 'new' | 'update'; warnings: string[]; cells: string[] }[];
};

export async function listLoads(db: Db) {
  return db.collection<LoadDoc>('data_loads').find({}).sort({ _id: -1 }).limit(100).toArray();
}

/** commit false: only checks (reads the database, writes nothing). commit true: checks again and writes. */
export async function runLoad(db: Db, file: { name: string; data: Buffer }, by: string, write: boolean): Promise<LoadResult> {
  let table: string[][];
  try { table = await readTable(file.name, file.data); } catch (e) { if (e instanceof FileError) throw new HttpError(400, e.message); throw e; }
  const plan = buildPlan(table);
  if (plan.fileError) throw new HttpError(400, plan.fileError);
  const run = async () => {
    const a = await analyze(db, plan);
    const result: LoadResult = {
      committed: false, file: file.name, db: db.databaseName, header: plan.header, ignored: plan.ignored, summary: a.summary,
      skipped: a.reports.filter(r => r.error).map(r => ({ line: r.line, id: r.id, why: r.error, cells: r.cells })),
      loaded: a.reports.filter(r => !r.error).map(r => ({ line: r.line, id: r.id, action: r.action!, warnings: r.warnings, cells: r.cells })),
    };
    if (!write) return result;
    if (!result.loaded.length) throw new HttpError(400, 'No row can be loaded: every row has an error');
    await commit(db.client, db, a, false);
    const s = a.summary;
    await db.collection<LoadDoc>('data_loads').insertOne({
      _id: `L-${Date.now()}`, at: nowPT(), by, file: file.name, rows: s.rows, skipped: s.skipped, warnings: s.warnings,
      props: { new: s.properties.new, updated: s.properties.updated }, contacts: { new: s.contacts.new, updated: s.contacts.updated }, phones: s.phonesNew,
    });
    return { ...result, committed: true };
  };
  // A write waits for the app's own actions, so a rep's save never meets half a load
  return write ? locked(run) : run();
}
