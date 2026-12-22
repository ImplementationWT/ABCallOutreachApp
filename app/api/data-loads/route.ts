import { getDb } from '@/lib/db/mongodb';
import { listLoads, runLoad } from '@/lib/db/data-loads';
import { HttpError } from '@/lib/db/server-state';
import { requirePerm } from '@/lib/auth/session';
import { LIMITS } from '@/lib/import/columns';

/* GET /api/data-loads: the loads already written (newest first).
 * POST /api/data-loads (multipart: file, and commit=1 to write): checks a property file (.csv or .xlsx)
 * and answers with the summary, the rows it skips and the rows it loads; with commit=1 it writes them
 * to MongoDB (nothing goes to monday). Reading needs Properties: see, loading needs Properties: change. */
export async function GET() {
  const a = await requirePerm('prp.view');
  if ('res' in a) return a.res;
  return Response.json({ loads: await listLoads(await getDb()) });
}

export async function POST(req: Request) {
  const a = await requirePerm('prp.edit');
  if ('res' in a) return a.res;
  const form = await req.formData().catch(() => null);
  const file = form?.get('file');
  if (!(file instanceof File)) return Response.json({ error: 'Choose a file' }, { status: 400 });
  if (file.size > LIMITS.bytes) return Response.json({ error: `The file is larger than ${LIMITS.bytes / 1024 / 1024} MB` }, { status: 400 });
  try {
    return Response.json(await runLoad(await getDb(), { name: file.name, data: Buffer.from(await file.arrayBuffer()) }, a.user.username, form?.get('commit') === '1'));
  } catch (e) {
    if (e instanceof HttpError) return Response.json({ error: e.message }, { status: e.status });
    console.error('POST /api/data-loads failed', e);
    return Response.json({ error: 'The load failed. Nothing was written' }, { status: 500 });
  }
}
